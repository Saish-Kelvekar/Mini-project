// In-memory store behind a small interface.
function createStore() {
  // Centralized in-memory state holding events, generated timetable, audit trail, sessions, and notifications
  const state = {
    events: [],
    nextEventId: 1,
    timetable: null,
    audit: [],
    sessions: {},
    notifications: [],
    nextNotificationId: 1,
  };
  return {
    state,
    addNotification({ recipientId, eventId, eventName, type, title, message, oldTiming = null, newTiming = null }) {
      // Prepend a new notification and cap history at 200 items
      const note = {
        id: state.nextNotificationId++,
        recipientId,
        eventId,
        eventName,
        type,
        title,
        message,
        oldTiming,
        newTiming,
        read: false,
        createdAt: new Date().toISOString(),
      };
      state.notifications.unshift(note);
      if (state.notifications.length > 200) state.notifications.pop();
      return note;
    },
    getNotifications(recipientId) {
      // Return all notifications addressed to a specific user ID
      return state.notifications.filter((n) => n.recipientId === recipientId);
    },
    markNotificationRead(id, recipientId) {
      // Mark a single notification as read if owned by recipientId
      const note = state.notifications.find((n) => n.id === id && n.recipientId === recipientId);
      if (note) note.read = true;
      return note || null;
    },
    markAllNotificationsRead(recipientId) {
      // Bulk-mark all notifications for recipientId as read
      state.notifications.forEach((n) => {
        if (n.recipientId === recipientId) n.read = true;
      });
    },
    recordLogin(user) {
      // Track active session status, login timestamp, and total login count
      const now = new Date().toISOString();
      const prev = state.sessions[user.id];
      state.sessions[user.id] = {
        userId: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        active: true,
        lastLoginAt: now,
        lastLogoutAt: prev?.lastLogoutAt || null,
        loginCount: (prev?.loginCount || 0) + 1,
      };
    },
    recordLogout(userId) {
      // Mark the user's session as signed out while preserving login history
      if (state.sessions[userId]) {
        state.sessions[userId].active = false;
        state.sessions[userId].lastLogoutAt = new Date().toISOString();
      }
    },
    addEvent(fields, ownerId) {
      // Assign an auto-incrementing ID and initialize event status, registrations, and judges
      const ev = { id: state.nextEventId++, ...fields, status: 'Submitted', ownerId,
                   registrations: [],
                   assignedJudges: [],
                   assignedJudgeNames: [],
                   createdAt: new Date().toISOString() };
      state.events.push(ev);
      return ev;
    },
    getEvent: (id) => state.events.find((e) => e.id === id),
    deleteEvent(id) {
      // Remove the event and purge any corresponding slot from the current timetable
      const idx = state.events.findIndex((e) => e.id === id);
      if (idx === -1) return null;
      const [removed] = state.events.splice(idx, 1);
      if (state.timetable && Array.isArray(state.timetable.entries)) {
        state.timetable.entries = state.timetable.entries.filter((en) => en.eventId !== id);
      }
      return removed;
    },
    logAudit(entry) {
      // Prepend a timestamped security/action audit record (capped at 200 entries)
      state.audit.unshift({ at: new Date().toISOString(), ...entry });
      if (state.audit.length > 200) state.audit.pop();
    },
  };
}

module.exports = { createStore };
