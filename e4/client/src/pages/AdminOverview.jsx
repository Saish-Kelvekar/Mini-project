import { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function AdminOverview({ goTo }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [page, setPage] = useState(0); // 0: Judges, 1: Events, 2: Venues, 3: Resources
  const [editing, setEditing] = useState(null); // { id, name, preferredDate, preferredStartTime, preferredVenue, durationHours, reason }

  // Fetch consolidated admin overview (judges, venues, resources, events, timetable summary)
  const load = () => {
    api.adminOverview().then(setData).catch((e) => setError(e.message));
  };
  useEffect(() => { load(); }, []);

  // Auto-dismiss status toast after 4.5 seconds
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(''), 4500);
    return () => clearTimeout(t);
  }, [toast]);

  const handleStatus = async (ev, status) => {
    // Approve or reject an event proposal and refresh the overview
    setBusyId(ev.id);
    setError('');
    try {
      await api.setEventStatus(ev.id, status);
      setToast(`Event "${ev.name}" marked ${status} and Coordinator notified.`);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const openTimeEditor = (ev) => {
    // Populate inline timing editor with the event's current scheduled or preferred values
    setEditing({
      id: ev.id,
      name: ev.name,
      preferredDate: ev.scheduledDate || ev.preferredDate || '',
      preferredStartTime: ev.scheduledStart || ev.preferredStartTime || '',
      preferredVenue: ev.scheduledVenue || ev.preferredVenue || '',
      durationHours: ev.durationHours ?? 1,
      reason: '',
    });
  };

  const saveTiming = async (e) => {
    // Submit admin timing/venue override, trigger timetable rebuild, and notify coordinator
    e.preventDefault();
    if (!editing) return;
    setBusyId(editing.id);
    setError('');
    try {
      await api.updateEventTiming(editing.id, {
        preferredDate: editing.preferredDate,
        preferredStartTime: editing.preferredStartTime,
        preferredVenue: editing.preferredVenue,
        durationHours: Number(editing.durationHours),
        reason: editing.reason,
      });
      setToast(`Updated timing for "${editing.name}" and notified Coordinator.`);
      setEditing(null);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  if (error && !data) return <p className="alert" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading admin overview…</p>;

  const { judges, venues, resources, events, timetable } = data;
  const activeCount = events.filter((e) => e.status !== 'Cancelled' && e.status !== 'Rejected').length;
  const loggedInJudges = judges.filter((j) => j.active).length;

  return (
    <section className="panel">
      {toast && (
        <div className="toast toast-success" role="status">
          <span>{toast}</span>
          <button type="button" className="toast-x" onClick={() => setToast('')} aria-label="Dismiss notification">×</button>
        </div>
      )}

      <div className="panel-head">
        <h2>Admin Overview — Master Resources, Judges &amp; Events</h2>
        <div className="actions">
          <button type="button" className="sm" onClick={load}>Refresh</button>
          <button type="button" className="primary sm" onClick={() => goTo('timetable')}>Open Calendar &amp; Publish</button>
        </div>
      </div>

      {error && <p className="alert" role="alert">{error}</p>}

      <div className="kpi-grid">
        <button type="button" className={`kpi-card kpi-btn ${page === 1 ? 'kpi-active' : ''}`} onClick={() => setPage(1)}>
          <span className="kpi-val">{activeCount} / {events.length}</span>
          <span className="kpi-lbl">Active / Total Events</span>
        </button>
        <button type="button" className={`kpi-card kpi-btn ${page === 0 ? 'kpi-active' : ''}`} onClick={() => setPage(0)}>
          <span className="kpi-val">{judges.length} ({loggedInJudges} online)</span>
          <span className="kpi-lbl">Available Judges</span>
        </button>
        <button type="button" className={`kpi-card kpi-btn ${page === 2 ? 'kpi-active' : ''}`} onClick={() => setPage(2)}>
          <span className="kpi-val">{venues.length}</span>
          <span className="kpi-lbl">Campus Venues</span>
        </button>
        <button type="button" className={`kpi-card kpi-btn ${page === 3 ? 'kpi-active' : ''}`} onClick={() => setPage(3)}>
          <span className="kpi-val">{resources.length} Categories</span>
          <span className="kpi-lbl">Equipment Inventory</span>
        </button>
        <button type="button" className="kpi-card kpi-btn" onClick={() => goTo('timetable')}>
          <span className="kpi-val">{timetable ? (timetable.published ? `Published v${timetable.version}` : 'Draft Ready') : 'Not Generated'}</span>
          <span className="kpi-lbl">Timetable ({timetable?.conflictsResolvedCount || 0} conflicts resolved)</span>
        </button>
      </div>

      <div className="subtabs" role="tablist" aria-label="Admin resource pages">
        {[
          `1. Judges & Timetables (${judges.length})`,
          `2. Events & Approvals (${events.length})`,
          `3. Venues & Bookings (${venues.length})`,
          `4. Resources & Equipment (${resources.length})`,
        ].map((label, idx) => (
          <button
            key={label}
            type="button"
            role="tab"
            aria-selected={page === idx}
            className={page === idx ? 'primary sm' : 'sm'}
            onClick={() => setPage(idx)}
          >
            {label}
          </button>
        ))}
      </div>

      {editing && page === 1 && (
        <form className="edit-box" onSubmit={saveTiming}>
          <h3>Edit Timing / Venue for &ldquo;{editing.name}&rdquo; (Notifies Coordinator)</h3>
          <div className="row">
            <label>Date
              <input type="date" value={editing.preferredDate} onChange={(e) => setEditing({ ...editing, preferredDate: e.target.value })} />
            </label>
            <label>Start Time (24h)
              <input type="time" value={editing.preferredStartTime} onChange={(e) => setEditing({ ...editing, preferredStartTime: e.target.value })} />
            </label>
          </div>
          <div className="row">
            <label>Venue
              <input value={editing.preferredVenue} onChange={(e) => setEditing({ ...editing, preferredVenue: e.target.value })} />
            </label>
            <label>Duration (hours)
              <input type="number" step="0.5" min="0.5" max="24" value={editing.durationHours} onChange={(e) => setEditing({ ...editing, durationHours: e.target.value })} />
            </label>
          </div>
          <label>Reason / Note for Coordinator (optional)
            <input placeholder="e.g., Avoided clash with Auditorium sound check" value={editing.reason} onChange={(e) => setEditing({ ...editing, reason: e.target.value })} />
          </label>
          <div className="actions">
            <button type="submit" className="primary sm" disabled={busyId === editing.id}>
              {busyId === editing.id ? 'Saving…' : 'Save & Notify Coordinator'}
            </button>
            <button type="button" className="sm" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      )}

      {/* Page 1: Available Judges & Their Respective Timetable */}
      {page === 0 && (
        <>
          <h3 className="sec-head">Available Judges &amp; Respective Timetables</h3>
          <table>
            <thead>
              <tr>
                <th>Judge</th>
                <th>Email</th>
                <th>Login Status</th>
                <th>Assigned Slots</th>
                <th>Respective Timetable</th>
              </tr>
            </thead>
            <tbody>
              {judges.map((j) => (
                <tr key={j.id}>
                  <td><strong>{j.name}</strong> <span className="muted">({j.id})</span></td>
                  <td><code>{j.email}</code></td>
                  <td>
                    <span className={`status ${j.active ? 's-published' : j.loginStatus === 'Signed out' ? 's-submitted' : 's-scheduled'}`}>
                      {j.loginStatus}
                    </span>
                  </td>
                  <td>{j.timetable.length}</td>
                  <td>
                    {j.timetable.length === 0 ? (
                      <span className="muted">Free / No slots assigned</span>
                    ) : (
                      <ul className="mini-list">
                        {j.timetable.map((slot) => (
                          <li key={slot.eventId}>
                            <strong>{slot.eventName}</strong>: {slot.date} ({slot.start}–{slot.end}) @ {slot.venue}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {/* Page 2: Events, Timings & Admin Actions */}
      {page === 1 && (
        <>
          <h3 className="sec-head">All Events, Timings &amp; Approval Status</h3>
          <table>
            <thead>
              <tr>
                <th>Event</th>
                <th>Coordinator</th>
                <th>Requested</th>
                <th>Scheduled Slot</th>
                <th>Judges</th>
                <th>Resources</th>
                <th>Status</th>
                <th>Admin Actions</th>
              </tr>
            </thead>
            <tbody>
              {events.map((ev) => (
                <tr key={ev.id}>
                  <td>
                    <strong>{ev.name}</strong>
                    <div className="muted" style={{ fontSize: '.8rem' }}>{ev.type} • {ev.durationHours}h</div>
                  </td>
                  <td>{ev.ownerName}</td>
                  <td>
                    {[ev.preferredDate, ev.preferredStartTime].filter(Boolean).join(' ') || '—'}
                    <div className="muted" style={{ fontSize: '.8rem' }}>{ev.preferredVenue || 'Any venue'}</div>
                  </td>
                  <td>
                    {ev.scheduledDate ? (
                      <>
                        <strong>{ev.scheduledDate}</strong> {ev.scheduledStart}–{ev.scheduledEnd}
                        <div className="muted" style={{ fontSize: '.8rem' }}>{ev.scheduledVenue}</div>
                      </>
                    ) : '—'}
                  </td>
                  <td>
                    {ev.assignedJudgeNames?.length
                      ? ev.assignedJudgeNames.join(', ')
                      : `${ev.judgesRequired || 0} required`}
                  </td>
                  <td style={{ maxWidth: '180px', whiteSpace: 'pre-wrap', fontSize: '.85rem' }}>
                    {ev.resourcesRequired || '—'}
                  </td>
                  <td>
                    <span className={`status s-${(ev.status || 'submitted').toLowerCase()}`}>{ev.status}</span>
                    {ev.approvalStatus && ev.status !== 'Cancelled' && ev.status !== 'Rejected' && (
                      <div className="muted" style={{ fontSize: '.75rem', marginTop: '2px' }}>
                        Approval: {ev.approvalStatus}
                      </div>
                    )}
                  </td>
                  <td>
                    <div className="actions" style={{ gap: '.3rem' }}>
                      {ev.status !== 'Cancelled' && (
                        <>
                          <button
                            type="button"
                            className="sm"
                            style={{ background: '#1e5a38', color: '#fff', borderColor: '#1e5a38' }}
                            disabled={busyId === ev.id}
                            onClick={() => handleStatus(ev, 'Approved')}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            className="sm"
                            style={{ background: '#a4161a', color: '#fff', borderColor: '#a4161a' }}
                            disabled={busyId === ev.id}
                            onClick={() => handleStatus(ev, 'Rejected')}
                          >
                            Reject
                          </button>
                          <button
                            type="button"
                            className="sm"
                            disabled={busyId === ev.id}
                            onClick={() => openTimeEditor(ev)}
                          >
                            Edit Time
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {/* Page 3: Venue List & Bookings */}
      {page === 2 && (
        <>
          <h3 className="sec-head">Available Venues &amp; Bookings</h3>
          <table>
            <thead>
              <tr>
                <th>Venue</th>
                <th>Category</th>
                <th>Capacity</th>
                <th>Availability</th>
                <th>Booked Time Slots</th>
              </tr>
            </thead>
            <tbody>
              {venues.map((v) => (
                <tr key={v.name}>
                  <td><strong>{v.name}</strong></td>
                  <td>{v.category}</td>
                  <td>{v.capacity ?? '—'}</td>
                  <td>
                    <span className={`status ${v.bookedSlots.length ? 's-scheduled' : 's-published'}`}>
                      {v.status}
                    </span>
                  </td>
                  <td>
                    {v.bookedSlots.length === 0 ? (
                      <span className="muted">All slots open</span>
                    ) : (
                      <ul className="mini-list">
                        {v.bookedSlots.map((b) => (
                          <li key={b.eventId}>
                            <strong>{b.eventName}</strong>: {b.date} ({b.start}–{b.end})
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {/* Page 4: Available Resources & Equipment */}
      {page === 3 && (
        <>
          <h3 className="sec-head">Available Resources &amp; Equipment Allocation</h3>
          <table>
            <thead>
              <tr>
                <th>Resource / Equipment</th>
                <th>Category</th>
                <th>Total Available</th>
                <th>Events Using / Requesting</th>
              </tr>
            </thead>
            <tbody>
              {resources.map((r) => (
                <tr key={r.name}>
                  <td><strong>{r.name}</strong></td>
                  <td>{r.category}</td>
                  <td>{r.totalUnits} units</td>
                  <td>
                    {r.requestedBy.length === 0 ? (
                      <span className="muted">Unused (all {r.totalUnits} available)</span>
                    ) : (
                      <ul className="mini-list">
                        {r.requestedBy.map((u) => (
                          <li key={u.eventId}>
                            <strong>{u.eventName}</strong> ({u.date} {u.time}): <span className="muted">{u.details}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <div className="pager">
        <button type="button" className="sm" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
          ‹ Previous Page
        </button>
        <span className="muted">Page {page + 1} of 4</span>
        <button type="button" className="sm primary" disabled={page === 3} onClick={() => setPage((p) => Math.min(3, p + 1))}>
          Next Page ›
        </button>
      </div>
    </section>
  );
}
