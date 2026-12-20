const express = require('express');
const path = require('path');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { users, publicUser } = require('./users');
const { MATRIX } = require('./permissions');
const { createStore } = require('./store');
const { validateEvent } = require('./validate');
const { SEED_EVENTS } = require('./seedEvents');
const { generateTimetable, DEFAULT_VENUES } = require('../../../e1/e1');

const VENUE_CATALOG = [
  { name: 'Main Auditorium', category: 'Auditorium & Stage', capacity: 500 },
  { name: 'Seminar Hall', category: 'Presentation Hall', capacity: 120 },
  { name: 'Lab 1', category: 'Computer Lab', capacity: 60 },
  { name: 'Lab 2', category: 'Computer Lab', capacity: 60 },
  { name: 'Open Grounds', category: 'Outdoor Amphitheatre', capacity: 300 },
];

const RESOURCE_CATALOG = [
  { name: 'Projector / 4K Display', category: 'Visual', totalUnits: 5, keywords: ['projector', 'display', 'hdmi', '4k'] },
  { name: 'Wireless / Collar Mics', category: 'Audio', totalUnits: 10, keywords: ['mic', 'mics', 'collar'] },
  { name: 'Stage Audio & Mixing Console', category: 'Audio', totalUnits: 3, keywords: ['audio', 'sound', 'console', 'amplifiers', 'drum'] },
  { name: 'Computer Workstations / LAN', category: 'IT & Lab', totalUnits: 90, keywords: ['workstation', 'systems', 'pcs', 'lan', 'wi-fi', 'docker', 'server'] },
  { name: 'Stage Lights & Podium', category: 'Stage', totalUnits: 4, keywords: ['lights', 'podium', 'props'] },
  { name: 'Buzzer, Timer & Scoreboard Kits', category: 'Competition Gear', totalUnits: 4, keywords: ['buzzer', 'timer', 'scoreboard', 'clicker'] },
  { name: 'Tablets, Whiteboards & Walkie-Talkies', category: 'Logistics', totalUnits: 15, keywords: ['tablet', 'whiteboard', 'walkie', 'checkpoints', 'sheets', 'envelopes', 'power'] },
];

const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-secret-change-me';

function createApp(options = {}) {
  const app = express();
  const store = createStore();
  const pg = options.pg || null;
  if (options.initialState) {
    Object.assign(store.state, options.initialState);
  }
  const persist = () => {
    if (pg) pg.saveState(store.state);
  };
  const origLogAudit = store.logAudit.bind(store);
  store.logAudit = (entry) => {
    origLogAudit(entry);
    if (pg) pg.logAuditRow({ action: entry.action, endpoint: entry.action, result: entry.result });
    persist();
  };
  app.use(express.json());

  app.use((req, res, next) => {
    if (pg && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      res.on('finish', () => {
        if (res.statusCode < 400) persist();
      });
    }
    next();
  });

  // Transparently support both /api/* requests (from React client) and /* requests (from direct API/tests)
  // by stripping the /api prefix before route matching so every endpoint is defined once.
  app.use((req, res, next) => {
    if (req.url.startsWith('/api/')) {
      req.url = req.url.replace(/^\/api/, '');
    }
    next();
  });

  // --- Auth + role enforcement (NFR-04): 401 = not authenticated, 403 = wrong role ---
  const guard = (key) => (req, res, next) => {
    // Reject requests without a Bearer token immediately with 401 before touching any route logic
    const [scheme, token] = (req.headers.authorization || '').split(' ');
    if (scheme !== 'Bearer' || !token) return res.status(401).json({ error: 'Sign in to continue.' });

    // Pin algorithms to ['HS256'] so tokens signed with 'none' or key-confusion attacks are rejected
    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    } catch {
      return res.status(401).json({ error: 'Your session is invalid or has expired. Sign in again.' });
    }

    // Default-deny RBAC: any route missing from MATRIX resolves to [] and returns 403;
    // denied attempts are written to the audit log for security monitoring.
    const allowed = MATRIX[key] || []; // not in matrix => denied for everyone
    if (!allowed.includes(payload.role)) {
      store.logAudit({ user: payload.name, role: payload.role, action: key, result: 'DENIED (role)' });
      return res.status(403).json({ error: 'Your role is not allowed to do this.' });
    }
    req.user = payload;
    next();
  };

  app.post('/auth/login', (req, res) => {
    const { email, password } = req.body || {};
    const user = users.find((u) => u.email === String(email || '').toLowerCase());
    // Same message for unknown user and wrong password, so accounts cannot be probed.
    if (!user || !bcrypt.compareSync(String(password || ''), user.passwordHash))
      return res.status(401).json({ error: 'Email or password is incorrect.' });
    // Sign a 1-hour JWT containing user identity and role, then record session + audit entry
    const token = jwt.sign({ sub: user.id, role: user.role, name: user.name, email: user.email }, JWT_SECRET,
                           { algorithm: 'HS256', expiresIn: '1h' });
    store.recordLogin(user);
    store.logAudit({ user: `${user.name} (${user.email})`, role: user.role, action: 'POST /auth/login', result: 'LOGGED IN' });
    res.json({ token, user: publicUser(user) });
  });

  app.post('/auth/logout', guard('POST /auth/logout'), (req, res) => {
    // Mark user session inactive and write a logout entry to the audit log
    const user = users.find((u) => u.id === req.user.sub);
    store.recordLogout(req.user.sub);
    store.logAudit({
      user: user ? `${user.name} (${user.email})` : req.user.name,
      role: req.user.role,
      action: 'POST /auth/logout',
      result: 'LOGGED OUT',
    });
    res.json({ ok: true });
  });

  app.get('/auth/me', guard('GET /auth/me'), (req, res) => {
    // Return public profile fields for the currently authenticated user
    res.json({ user: publicUser(users.find((u) => u.id === req.user.sub)) });
  });

  app.post('/auth/change-password', guard('POST /auth/change-password'), (req, res) => {
    // Verify current password before hashing and saving the new password
    const { currentPassword, newPassword } = req.body || {};
    const user = users.find((u) => u.id === req.user.sub);
    if (!user || !bcrypt.compareSync(String(currentPassword || ''), user.passwordHash))
      return res.status(400).json({ error: 'Current password is incorrect.' });
    if (!newPassword || String(newPassword).length < 8)
      return res.status(400).json({ error: 'New password must be at least 8 characters.' });
    user.passwordHash = bcrypt.hashSync(String(newPassword), 8);
    res.json({ ok: true });
  });

  // --- Events (FR-01) ---
  app.get('/events', guard('GET /events'), (req, res) => {
    // Scope visible events based on the caller's role (coordinator=own, student=published, judge=assigned)
    const { role, sub, name } = req.user;
    let list = store.state.events;
    if (role === 'coordinator') list = list.filter((e) => e.ownerId === sub);
    if (role === 'student') list = list.filter((e) => e.status === 'Published');
    if (role === 'judge') {
      // Judge only sees events allocated to them!
      list = list.filter((e) => {
        const assignedIds = e.assignedJudges || [];
        const assignedNames = e.assignedJudgeNames || [];
        return assignedIds.includes(sub) || assignedNames.includes(name);
      });
    }
    // Strip internal fields (resourcesRequired, status) and registrant PII for students
    // so students only see public event details and their own registration state.
    const formatted = list.map((e) => {
      const base = {
        ...e,
        registered: role === 'student' && Array.isArray(e.registrations)
          ? e.registrations.some((r) => r.studentId === sub)
          : false,
        registeredCount: Array.isArray(e.registrations) ? e.registrations.length : 0,
        registrations: (role === 'admin' || role === 'coordinator') ? (e.registrations || []) : undefined,
      };
      if (role === 'student') {
        delete base.resourcesRequired;
        delete base.status;
      }
      return base;
    });
    res.json({ events: formatted });
  });

  app.post('/events', guard('POST /events'), (req, res) => {
    // Validate proposal payload and create a new event owned by the coordinator
    const { errors, value, ok } = validateEvent(req.body);
    if (!ok) return res.status(400).json({ error: 'Fix the highlighted fields.', errors });
    res.status(201).json({ event: store.addEvent(value, req.user.sub) });
  });

  app.put('/events/:id', guard('PUT /events/:id'), (req, res) => {
    // Enforce ownership for coordinators, validate fields, and re-submit if previously rejected/cancelled
    const ev = store.getEvent(Number(req.params.id));
    if (!ev) return res.status(404).json({ error: 'Event not found.' });
    // Prevent coordinators from modifying another coordinator's event (IDOR protection)
    // and log the unauthorized attempt in the audit trail.
    if (req.user.role === 'coordinator' && ev.ownerId !== req.user.sub) {
      store.logAudit({ user: req.user.name, role: req.user.role, action: `PUT /events/${ev.id}`,
                       result: 'DENIED (not owner)' });
      return res.status(403).json({ error: 'You can only edit your own events.' });
    }
    const { errors, value, ok } = validateEvent(req.body);
    if (!ok) return res.status(400).json({ error: 'Fix the highlighted fields.', errors });
    Object.assign(ev, value, { adminModified: false });
    if (ev.status === 'Rejected' || ev.status === 'Cancelled') {
      ev.status = 'Submitted';
      ev.approvalStatus = 'Pending';
    }
    res.json({ event: ev });
  });

  // --- Admin Approve / Reject Event ---
  app.patch('/events/:id/status', guard('PATCH /events/:id/status'), (req, res) => {
    const ev = store.getEvent(Number(req.params.id));
    if (!ev) return res.status(404).json({ error: 'Event not found.' });
    const { status, remarks } = req.body || {};
    if (status !== 'Approved' && status !== 'Rejected') {
      return res.status(400).json({ error: 'Status must be Approved or Rejected.' });
    }
    ev.status = status;
    ev.approvalStatus = status;
    ev.adminRemarks = typeof remarks === 'string' ? remarks.trim() : '';
    ev.approvedBy = req.user.name;
    ev.approvedAt = new Date().toISOString();

    if (status === 'Rejected') {
      ev.assignedJudges = [];
      ev.assignedJudgeNames = [];
      if (store.state.timetable && Array.isArray(store.state.timetable.entries)) {
        store.state.timetable.entries = store.state.timetable.entries.filter((en) => en.eventId !== ev.id);
      }
    }

    store.addNotification({
      recipientId: ev.ownerId,
      eventId: ev.id,
      eventName: ev.name,
      type: status === 'Approved' ? 'approved' : 'rejected',
      title: `Event ${status} by Admin`,
      message: `Your event "${ev.name}" has been ${status} by ${req.user.name}.${ev.adminRemarks ? ` Remarks: ${ev.adminRemarks}` : ''}`,
    });
    store.logAudit({
      user: req.user.name,
      role: req.user.role,
      action: `PATCH /events/${ev.id}/status`,
      result: `${status.toUpperCase()} "${ev.name}"`,
    });
    res.json({ event: ev });
  });

  // --- Admin Change Event Timing / Venue (notifies coordinator) ---
  app.patch('/events/:id/timing', guard('PATCH /events/:id/timing'), (req, res) => {
    const ev = store.getEvent(Number(req.params.id));
    if (!ev) return res.status(404).json({ error: 'Event not found.' });
    const b = req.body || {};
    const errors = {};

    const nextDate = b.preferredDate !== undefined ? String(b.preferredDate).trim() : (ev.preferredDate || '');
    if (nextDate && !/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) errors.preferredDate = 'Use YYYY-MM-DD format.';

    const nextStart = b.preferredStartTime !== undefined ? String(b.preferredStartTime).trim() : (ev.preferredStartTime || '');
    if (nextStart && !/^([01]\d|2[0-3]):[0-5]\d$/.test(nextStart)) errors.preferredStartTime = 'Use 24-hour HH:MM format.';

    const nextVenue = b.preferredVenue !== undefined ? String(b.preferredVenue).trim() : (ev.preferredVenue || '');
    if (nextVenue.length > 80) errors.preferredVenue = 'Venue must be 80 characters or fewer.';

    const nextHours = b.durationHours !== undefined ? Number(b.durationHours) : Number(ev.durationHours);
    if (isNaN(nextHours) || nextHours < 0.25 || nextHours > 24) errors.durationHours = 'Enter duration between 0.5 and 24 hours.';

    if (Object.keys(errors).length) {
      return res.status(400).json({ error: 'Fix the highlighted timing fields.', errors });
    }

    const oldTiming = {
      date: ev.scheduledDate || ev.preferredDate || 'Unset',
      startTime: ev.scheduledStart || ev.preferredStartTime || 'Auto',
      venue: ev.scheduledVenue || ev.preferredVenue || 'Auto',
      durationHours: ev.durationHours,
    };

    ev.preferredDate = nextDate;
    ev.preferredStartTime = nextStart;
    ev.preferredVenue = nextVenue;
    ev.durationHours = nextHours;
    ev.durationMinutes = Math.round(nextHours * 60);
    ev.adminModified = true;
    if (typeof b.reason === 'string' && b.reason.trim()) {
      ev.adminRemarks = b.reason.trim();
    }

    if (store.state.timetable) {
      buildAndStoreTimetable({ notifyOwnerOnConflict: false });
    }

    const newTiming = {
      date: ev.scheduledDate || ev.preferredDate || 'Unset',
      startTime: ev.scheduledStart || ev.preferredStartTime || 'Auto',
      venue: ev.scheduledVenue || ev.preferredVenue || 'Auto',
      durationHours: ev.durationHours,
    };

    store.addNotification({
      recipientId: ev.ownerId,
      eventId: ev.id,
      eventName: ev.name,
      type: 'time_change',
      title: 'Event Timing Changed by Admin',
      message: `Admin updated "${ev.name}" from ${oldTiming.date} ${oldTiming.startTime} (${oldTiming.venue}) to ${newTiming.date} ${newTiming.startTime} (${newTiming.venue}). You can edit or cancel this event if the new slot does not work.`,
      oldTiming,
      newTiming,
    });
    store.logAudit({
      user: req.user.name,
      role: req.user.role,
      action: `PATCH /events/${ev.id}/timing`,
      result: `TIMING UPDATED "${ev.name}"`,
    });

    res.json({ event: ev, timetable: store.state.timetable });
  });

  // --- Cancel Event (Coordinator can cancel own event e.g. after admin changes; Admin can cancel any) ---
  app.post('/events/:id/cancel', guard('POST /events/:id/cancel'), (req, res) => {
    const id = Number(req.params.id);
    const ev = store.getEvent(id);
    if (!ev) return res.status(404).json({ error: 'Event not found.' });
    if (req.user.role === 'coordinator' && ev.ownerId !== req.user.sub) {
      store.logAudit({ user: req.user.name, role: req.user.role, action: `POST /events/${id}/cancel`,
                       result: 'DENIED (not owner)' });
      return res.status(403).json({ error: 'You can only cancel your own events.' });
    }

    ev.status = 'Cancelled';
    ev.cancelledAt = new Date().toISOString();
    ev.cancelledBy = req.user.name;
    ev.assignedJudges = [];
    ev.assignedJudgeNames = [];
    ev.scheduledDate = null;
    ev.scheduledStart = null;
    ev.scheduledEnd = null;
    ev.scheduledVenue = null;

    if (store.state.timetable && Array.isArray(store.state.timetable.entries)) {
      store.state.timetable.entries = store.state.timetable.entries.filter((en) => en.eventId !== id);
    }

    if (req.user.role === 'coordinator') {
      store.addNotification({
        recipientId: 'u1',
        eventId: ev.id,
        eventName: ev.name,
        type: 'cancelled',
        title: 'Event Cancelled by Coordinator',
        message: `${req.user.name} cancelled "${ev.name}".`,
      });
    } else {
      store.addNotification({
        recipientId: ev.ownerId,
        eventId: ev.id,
        eventName: ev.name,
        type: 'cancelled',
        title: 'Event Cancelled by Admin',
        message: `Admin cancelled "${ev.name}".`,
      });
    }

    store.logAudit({
      user: req.user.name,
      role: req.user.role,
      action: `POST /events/${id}/cancel`,
      result: `CANCELLED "${ev.name}"`,
    });
    res.json({ ok: true, event: ev, message: `Event "${ev.name}" has been cancelled.` });
  });

  // --- Delete Event (Admin can delete any event; Coordinator can delete own event) ---
  app.delete('/events/:id', guard('DELETE /events/:id'), (req, res) => {
    const id = Number(req.params.id);
    const ev = store.getEvent(id);
    if (!ev) return res.status(404).json({ error: 'Event not found.' });

    if (req.user.role === 'coordinator' && ev.ownerId !== req.user.sub) {
      store.logAudit({ user: req.user.name, role: req.user.role, action: `DELETE /events/${id}`,
                       result: 'DENIED (not owner)' });
      return res.status(403).json({ error: 'You can only delete your own events.' });
    }

    store.deleteEvent(id);
    store.logAudit({ user: req.user.name, role: req.user.role, action: `DELETE /events/${id}`,
                     result: `DELETED event "${ev.name}"` });
    res.json({ ok: true, message: `Event "${ev.name}" deleted successfully.` });
  });

  // --- Student Event Registration ---
  app.post('/events/:id/register', guard('POST /events/:id/register'), (req, res) => {
    const ev = store.getEvent(Number(req.params.id));
    if (!ev) return res.status(404).json({ error: 'Event not found.' });
    if (!Array.isArray(ev.registrations)) ev.registrations = [];

    const studentId = req.user.sub;
    const exists = ev.registrations.some((r) => r.studentId === studentId);
    if (exists) return res.status(409).json({ error: 'You are already registered for this event.' });

    const b = req.body || {};
    const hasDetails = Object.keys(b).length > 0;
    if (hasDetails) {
      const errors = {};
      const name = typeof b.name === 'string' ? b.name.trim() : '';
      const email = typeof b.email === 'string' ? b.email.trim() : '';
      const phoneNum = typeof b.phoneNum === 'string' ? b.phoneNum.trim() : '';
      const usn = typeof b.usn === 'string' ? b.usn.trim() : '';
      const department = typeof b.department === 'string' ? b.department.trim() : '';

      if (name.length < 2 || name.length > 100) errors.name = 'Enter your full name.';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Enter a valid email address.';
      if (!/^\d{10}$/.test(phoneNum)) errors.phoneNum = 'Enter a 10-digit phone number.';
      if (usn.length < 3 || usn.length > 30) errors.usn = 'Enter a valid USN.';
      if (department.length < 2 || department.length > 80) errors.department = 'Enter your department.';

      if (Object.keys(errors).length) {
        return res.status(400).json({ error: 'Fix the highlighted registration fields.', errors });
      }
      ev.registrations.push({
        studentId,
        studentName: name,
        name,
        email,
        phoneNum,
        usn,
        department,
        registeredAt: new Date().toISOString(),
      });
    } else {
      ev.registrations.push({
        studentId,
        studentName: req.user.name,
        registeredAt: new Date().toISOString(),
      });
    }

    res.status(201).json({
      ok: true,
      message: `Registered for ${ev.name}!`,
      event: { ...ev, registered: true, registeredCount: ev.registrations.length },
    });
  });

  app.delete('/events/:id/register', guard('DELETE /events/:id/register'), (req, res) => {
    const ev = store.getEvent(Number(req.params.id));
    if (!ev) return res.status(404).json({ error: 'Event not found.' });
    if (!Array.isArray(ev.registrations)) ev.registrations = [];

    const studentId = req.user.sub;
    const idx = ev.registrations.findIndex((r) => r.studentId === studentId);
    if (idx === -1) return res.status(404).json({ error: 'You are not registered for this event.' });

    ev.registrations.splice(idx, 1);
    res.json({
      ok: true,
      message: `Cancelled registration for ${ev.name}.`,
      event: { ...ev, registered: false, registeredCount: ev.registrations.length },
    });
  });

  // --- Timetable: E1 generates conflict-free schedule with venue & judge mutual exclusion ---
  const buildAndStoreTimetable = ({ notifyOwnerOnConflict = false } = {}) => {
    // Exclude cancelled or rejected events before invoking E1
    const schedulableEvents = store.state.events.filter(
      (e) => e.status !== 'Cancelled' && e.status !== 'Rejected',
    );
    const prev = store.state.timetable;

    if (!schedulableEvents.length) {
      store.state.timetable = {
        version: prev ? prev.version : 0,
        published: false,
        entries: [],
        unscheduled: [],
        conflictsResolved: [],
        stats: { totalEvents: 0, scheduledCount: 0, unscheduledCount: 0, conflictsResolvedCount: 0, venuesUsed: [], datesUsed: [] },
        engine: 'E1 Timetable Generation Engine (powered by E2 ResourceEngine)',
        summary: 'No active events to schedule.',
        stub: 'No active events to schedule.',
      };
      return store.state.timetable;
    }

    // Filter available judges from registered judge accounts
    const judgeAccounts = users
      .filter((u) => u.role === 'judge')
      .map((u) => ({ id: u.id, name: u.name, email: u.email }));

    // Run E1 (backed by E2 ResourceEngine) to produce a conflict-free timetable
    const generated = generateTimetable(schedulableEvents, {
      judges: judgeAccounts.length ? judgeAccounts : undefined,
    });

    // Write scheduled slots and assigned judges back onto each event record
    generated.entries.forEach((en) => {
      const ev = store.getEvent(en.eventId);
      if (ev) {
        ev.status = 'Scheduled';
        ev.assignedJudges = en.assignedJudges || [];
        ev.assignedJudgeNames = en.assignedJudgeNames || [];
        ev.scheduledDate = en.date;
        ev.scheduledStart = en.start;
        ev.scheduledEnd = en.end;
        ev.scheduledVenue = en.venue;
      }
    });

    // Notify event coordinators whenever E1 had to relocate/shift their event to resolve a conflict
    if (notifyOwnerOnConflict && Array.isArray(generated.conflictsResolved)) {
      for (const c of generated.conflictsResolved) {
        const ev = store.getEvent(c.eventId);
        if (ev) {
          store.addNotification({
            recipientId: ev.ownerId,
            eventId: ev.id,
            eventName: ev.name,
            type: 'time_change',
            title: `Schedule Adjusted (${c.conflictType})`,
            message: `${c.resolution} (Requested: ${c.requested.date} ${c.requested.startTime} at ${c.requested.venue}). You may edit or cancel if this does not suit you.`,
            oldTiming: c.requested,
            newTiming: c.resolved,
          });
        }
      }
    }

    store.state.timetable = {
      version: prev ? prev.version : 0,
      published: false,
      entries: generated.entries,
      unscheduled: generated.unscheduled || [],
      conflictsResolved: generated.conflictsResolved || [],
      stats: generated.stats,
      summary: generated.summary,
      engine: generated.engine,
      stub: generated.summary,
    };
    return store.state.timetable;
  };

  if (options.seed && !options.initialState) {
    SEED_EVENTS.forEach((ev, idx) => {
      const { ownerId, ...fields } = ev;
      const created = store.addEvent(fields, ownerId);
      // Leave the last 2 events pending approval so Admin can demonstrate Approve/Reject live
      created.approvalStatus = idx < SEED_EVENTS.length - 2 ? 'Approved' : 'Pending';
    });
    buildAndStoreTimetable({ notifyOwnerOnConflict: true });
    // Add initial approval status notifications for seeded events
    store.state.events.forEach((ev) => {
      if (ev.approvalStatus === 'Approved') {
        store.addNotification({
          recipientId: ev.ownerId,
          eventId: ev.id,
          eventName: ev.name,
          type: 'approved',
          title: 'Event Approved by Admin',
          message: `Your event "${ev.name}" was Approved and scheduled for ${ev.scheduledDate} ${ev.scheduledStart}–${ev.scheduledEnd} (${ev.scheduledVenue}).`,
        });
      }
    });
    if (pg) persist();
  }

  app.post('/timetable/generate', guard('POST /timetable/generate'), (req, res) => {
    const active = store.state.events.filter((e) => e.status !== 'Cancelled' && e.status !== 'Rejected');
    if (!active.length) return res.status(409).json({ error: 'No events to schedule.' });
    res.json({ timetable: buildAndStoreTimetable({ notifyOwnerOnConflict: true }) });
  });

  app.post('/timetable/publish', guard('POST /timetable/publish'), (req, res) => {
    const tt = store.state.timetable;
    if (!tt) return res.status(409).json({ error: 'Generate a timetable before publishing.' });
    tt.version += 1;
    tt.published = true;
    tt.entries.forEach((en) => {
      const ev = store.getEvent(en.eventId);
      if (ev) ev.status = 'Published';
    });
    res.json({ timetable: tt });
  });

  app.get('/timetable', guard('GET /timetable'), (req, res) => {
    const tt = store.state.timetable;
    if (!tt || (!tt.published && req.user.role !== 'admin')) return res.json({ timetable: null });

    if (req.user.role === 'student') {
      const registeredIds = new Set(
        store.state.events
          .filter((ev) => Array.isArray(ev.registrations) && ev.registrations.some((r) => r.studentId === req.user.sub))
          .map((ev) => ev.id),
      );
      const studentEntries = (tt.entries || [])
        .filter((en) => registeredIds.has(en.eventId))
        .map(({ resources, ...rest }) => rest);
      return res.json({
        timetable: {
          version: tt.version,
          published: tt.published,
          entries: studentEntries,
          summary: `Showing ${studentEntries.length} registered event(s) in your calendar.`,
        },
      });
    }

    if (req.user.role === 'judge') {
      const judgeEntries = (tt.entries || []).filter((en) => {
        const ids = en.assignedJudges || [];
        const names = en.assignedJudgeNames || [];
        return ids.includes(req.user.sub) || names.includes(req.user.name);
      });
      return res.json({
        timetable: {
          version: tt.version,
          published: tt.published,
          entries: judgeEntries,
          summary: `Showing ${judgeEntries.length} event(s) allocated to you.`,
        },
      });
    }

    if (req.user.role === 'coordinator') {
      const { conflictsResolved, ...rest } = tt;
      return res.json({ timetable: rest });
    }

    res.json({ timetable: tt });
  });

  // --- Judge schedule: Filtered strictly to events allocated to THIS judge ---
  app.get('/schedule/me', guard('GET /schedule/me'), (req, res) => {
    const tt = store.state.timetable;
    if (!tt || !tt.published) {
      return res.json({
        entries: [],
        stub: 'Timetable is not published yet. Your schedule will appear once published.',
      });
    }

    const myEntries = (tt.entries || []).filter((en) => {
      const ids = en.assignedJudges || [];
      const names = en.assignedJudgeNames || [];
      return ids.includes(req.user.sub) || names.includes(req.user.name);
    });

    res.json({
      entries: myEntries,
      stub: myEntries.length
        ? `You are assigned to evaluate ${myEntries.length} event(s).`
        : 'No events currently assigned to you in the published timetable.',
    });
  });

  app.get('/audit', guard('GET /audit'), (req, res) => {
    const judges = users
      .filter((u) => u.role === 'judge')
      .map((u) => {
        const sess = store.state.sessions[u.id];
        const assignedEvents = store.state.events
          .filter((ev) => (ev.assignedJudges || []).includes(u.id) || (ev.assignedJudgeNames || []).includes(u.name))
          .map((ev) => ev.name);
        return {
          id: u.id,
          name: u.name,
          email: u.email,
          status: sess ? (sess.active ? 'Logged in' : 'Signed out') : 'Never logged in',
          active: Boolean(sess?.active),
          lastLoginAt: sess?.lastLoginAt || null,
          lastLogoutAt: sess?.lastLogoutAt || null,
          loginCount: sess?.loginCount || 0,
          assignedEvents,
        };
      });
    res.json({ audit: store.state.audit, judges });
  });

  // --- Notifications for Coordinator & Admin ---
  app.get('/notifications', guard('GET /notifications'), (req, res) => {
    const notifications = store.getNotifications(req.user.sub);
    res.json({
      notifications,
      unreadCount: notifications.filter((n) => !n.read).length,
    });
  });

  app.post('/notifications/read', guard('POST /notifications/read'), (req, res) => {
    const { id } = req.body || {};
    if (id !== undefined && id !== null) {
      store.markNotificationRead(Number(id), req.user.sub);
    } else {
      store.markAllNotificationsRead(req.user.sub);
    }
    const notifications = store.getNotifications(req.user.sub);
    res.json({
      ok: true,
      notifications,
      unreadCount: notifications.filter((n) => !n.read).length,
    });
  });

  // --- Admin Overview: consolidated dashboard for demo (judges + timetable, venues, resources, events) ---
  app.get('/admin/overview', guard('GET /admin/overview'), (req, res) => {
    const tt = store.state.timetable;
    const entries = tt?.entries || [];
    const ownerNameById = new Map(users.map((u) => [u.id, u.name]));

    const judges = users
      .filter((u) => u.role === 'judge')
      .map((u) => {
        const sess = store.state.sessions[u.id];
        const judgeEntries = entries
          .filter((en) => (en.assignedJudges || []).includes(u.id) || (en.assignedJudgeNames || []).includes(u.name))
          .map((en) => ({
            eventId: en.eventId,
            eventName: en.name,
            date: en.date,
            start: en.start,
            end: en.end,
            venue: en.venue,
          }));
        return {
          id: u.id,
          name: u.name,
          email: u.email,
          loginStatus: sess ? (sess.active ? 'Logged in' : 'Signed out') : 'Never logged in',
          active: Boolean(sess?.active),
          lastLoginAt: sess?.lastLoginAt || null,
          timetable: judgeEntries,
        };
      });

    // Include default venues plus any custom venue names submitted in events
    const knownNames = new Set(VENUE_CATALOG.map((v) => v.name.toLowerCase()));
    const extraVenues = [];
    for (const vName of DEFAULT_VENUES) {
      if (!knownNames.has(vName.toLowerCase())) {
        knownNames.add(vName.toLowerCase());
        extraVenues.push({ name: vName, category: 'Campus Venue', capacity: null });
      }
    }
    for (const en of entries) {
      if (en.venue && !knownNames.has(en.venue.toLowerCase())) {
        knownNames.add(en.venue.toLowerCase());
        extraVenues.push({ name: en.venue, category: 'Custom Venue', capacity: null });
      }
    }

    const venues = [...VENUE_CATALOG, ...extraVenues].map((v) => {
      const bookedSlots = entries
        .filter((en) => en.venue && en.venue.toLowerCase() === v.name.toLowerCase())
        .map((en) => ({
          eventId: en.eventId,
          eventName: en.name,
          date: en.date,
          start: en.start,
          end: en.end,
        }));
      return {
        ...v,
        bookedSlots,
        status: bookedSlots.length ? `Booked (${bookedSlots.length} slot${bookedSlots.length === 1 ? '' : 's'})` : 'Available',
      };
    });

    const activeEvents = store.state.events.filter((e) => e.status !== 'Cancelled' && e.status !== 'Rejected');
    const resources = RESOURCE_CATALOG.map((r) => {
      const requestedBy = activeEvents
        .filter((ev) => {
          const txt = (ev.resourcesRequired || '').toLowerCase();
          return r.keywords.some((kw) => txt.includes(kw));
        })
        .map((ev) => ({
          eventId: ev.id,
          eventName: ev.name,
          details: ev.resourcesRequired,
          date: ev.scheduledDate || ev.preferredDate || '—',
          time: ev.scheduledStart ? `${ev.scheduledStart}–${ev.scheduledEnd}` : (ev.preferredStartTime || 'Auto'),
        }));
      return {
        name: r.name,
        category: r.category,
        totalUnits: r.totalUnits,
        requestedBy,
      };
    });

    const events = store.state.events.map((ev) => ({
      ...ev,
      ownerName: ownerNameById.get(ev.ownerId) || ev.ownerId,
      registeredCount: Array.isArray(ev.registrations) ? ev.registrations.length : 0,
    }));

    res.json({
      judges,
      venues,
      resources,
      events,
      timetable: tt
        ? {
            published: Boolean(tt.published),
            version: tt.version,
            summary: tt.summary,
            conflictsResolvedCount: (tt.conflictsResolved || []).length,
          }
        : null,
    });
  });

  const clientDist = path.join(__dirname, '../../client/dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get('/', (req, res) => res.sendFile(path.join(clientDist, 'index.html')));
  }

  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  return app;
}

module.exports = { createApp };
