import { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Events({ user, goTo, onEditEvent, onStartRegister }) {
  const [events, setEvents] = useState(null);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [toastMsg, setToastMsg] = useState('');

  // Fetch role-scoped events list (plus notifications if user is a coordinator)
  const load = () => {
    api.events().then((d) => setEvents(d.events)).catch((e) => setError(e.message));
    if (user.role === 'coordinator') {
      api.notifications()
        .then((d) => {
          setNotifications(d.notifications || []);
          setUnreadCount(d.unreadCount || 0);
        })
        .catch(() => {});
    }
  };

  useEffect(() => { load(); }, [user.role]);

  useEffect(() => {
    if (!toastMsg) return undefined;
    const t = setTimeout(() => setToastMsg(''), 4000);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const handleRegister = async (id) => {
    // Quick-register student for an event and update local count optimistically
    setBusyId(id);
    setError('');
    try {
      const res = await api.registerEvent(id);
      setToastMsg(res.message || 'Successfully registered for event!');
      setEvents((prev) =>
        prev.map((e) => (e.id === id ? { ...e, registered: true, registeredCount: (e.registeredCount || 0) + 1 } : e))
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleUnregister = async (id) => {
    // Cancel student's registration for an event
    setBusyId(id);
    setError('');
    try {
      const res = await api.unregisterEvent(id);
      setToastMsg(res.message || 'Registration cancelled.');
      setEvents((prev) =>
        prev.map((e) => (e.id === id ? { ...e, registered: false, registeredCount: Math.max(0, (e.registeredCount || 1) - 1) } : e))
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (id, name) => {
    // Confirm and mark an event Cancelled (removes it from active timetable)
    if (!window.confirm(`Cancel event "${name}"? It will be removed from the active schedule and marked Cancelled.`)) return;
    setBusyId(id);
    setError('');
    try {
      const res = await api.cancelEvent(id);
      setToastMsg(res.message || `Cancelled "${name}".`);
      load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id, name) => {
    // Confirm and permanently delete an event from the store
    if (!window.confirm(`Are you sure you want to permanently delete event "${name}"?`)) return;
    setBusyId(id);
    setError('');
    try {
      const res = await api.deleteEvent(id);
      setToastMsg(res.message || `Deleted "${name}".`);
      setEvents((prev) => prev.filter((e) => e.id !== id));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const markRead = async (id) => {
    try {
      const res = await api.markNotificationsRead(id);
      setNotifications(res.notifications || []);
      setUnreadCount(res.unreadCount || 0);
    } catch {}
  };

  const formatDuration = (e) => {
    if (e.durationHours != null) return `${e.durationHours} hr${e.durationHours === 1 ? '' : 's'}`;
    if (e.durationMinutes != null) {
      const h = Number((e.durationMinutes / 60).toFixed(1));
      return `${h} hr${h === 1 ? '' : 's'}`;
    }
    return '—';
  };

  const heading = {
    admin: 'All events',
    coordinator: 'Your events',
    student: 'Published events',
    judge: 'Events assigned to you',
  }[user.role] || 'Events';

  if (error && !events) return <p className="alert" role="alert">{error}</p>;
  if (!events) return <p className="muted">Loading events…</p>;

  const canManage = user.role === 'admin' || user.role === 'coordinator';
  const showScheduleDetails = user.role === 'admin' || user.role === 'coordinator';

  return (
    <section className="panel">
      {toastMsg && (
        <div className="toast toast-success" role="status">
          <span>{toastMsg}</span>
          <button type="button" className="toast-x" onClick={() => setToastMsg('')} aria-label="Dismiss notification">×</button>
        </div>
      )}

      {user.role === 'coordinator' && (
        <div className="notif-panel">
          <div className="panel-head" style={{ marginBottom: '.5rem' }}>
            <h3 style={{ margin: 0 }}>
              Notifications &amp; Admin Updates{' '}
              {unreadCount > 0 && <span className="status s-published">{unreadCount} unread</span>}
            </h3>
            {unreadCount > 0 && (
              <button type="button" className="sm" onClick={() => markRead()}>Mark all read</button>
            )}
          </div>
          {notifications.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>No notifications yet. You will be alerted when Admin approves, rejects, or changes event timings.</p>
          ) : (
            <div className="notif-list">
              {notifications.map((n) => {
                const targetEv = events.find((ev) => ev.id === n.eventId);
                return (
                  <div key={n.id} className={`notif-item ${n.read ? '' : 'notif-unread'} ${n.type === 'rejected' ? 'notif-warn' : ''}`}>
                    <div className="notif-main">
                      <div className="notif-title">
                        <strong>{n.title}</strong>
                        <span className="muted" style={{ fontSize: '.8rem' }}>
                          {new Date(n.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p style={{ margin: '.2rem 0 0' }}>{n.message}</p>
                    </div>
                    <div className="actions" style={{ gap: '.35rem' }}>
                      {targetEv && targetEv.status !== 'Cancelled' && (
                        <>
                          {onEditEvent && (
                            <button type="button" className="sm" onClick={() => onEditEvent(targetEv)}>Edit</button>
                          )}
                          <button
                            type="button"
                            className="sm"
                            style={{ background: '#b45309', color: '#fff', borderColor: '#b45309' }}
                            disabled={busyId === targetEv.id}
                            onClick={() => handleCancel(targetEv.id, targetEv.name)}
                          >
                            Cancel Event
                          </button>
                        </>
                      )}
                      {!n.read && (
                        <button type="button" className="sm" onClick={() => markRead(n.id)}>Mark read</button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="panel-head">
        <h2>{heading}</h2>
        {user.role === 'coordinator' && (
          <button className="primary sm" onClick={() => goTo('new')}>+ Propose new event</button>
        )}
      </div>

      {error && <p className="alert" role="alert">{error}</p>}

      {events.length === 0 ? (
        <div className="empty">
          <p>
            {user.role === 'student' && 'No events are published yet. Check back after the admin publishes the timetable.'}
            {user.role === 'judge' && 'No events are assigned to you yet.'}
            {user.role === 'coordinator' && 'You have not submitted any event proposals yet.'}
            {user.role === 'admin' && 'No events found.'}
          </p>
          {user.role === 'coordinator' && <button className="primary" onClick={() => goTo('new')}>Submit an event proposal</button>}
        </div>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Event</th>
              <th>Type</th>
              <th>Duration</th>
              <th>Judges</th>
              <th>Preferred Venue &amp; Timing</th>
              {showScheduleDetails && <th>Scheduled Slot</th>}
              {user.role !== 'student' && <th>Resources required</th>}
              {user.role !== 'student' && <th>Status</th>}
              <th>{user.role === 'student' ? 'Registration' : 'Students registered'}</th>
              {canManage && <th>Action</th>}
            </tr>
          </thead>
          <tbody>
            {events.map((e) => {
              const isOwner = user.role === 'coordinator' && e.ownerId === user.sub;
              const showEdit = isOwner && onEditEvent && e.status !== 'Cancelled';
              const showCancel = (user.role === 'admin' || isOwner) && e.status !== 'Cancelled';
              const showDelete = user.role === 'admin' || isOwner;
              return (
                <tr key={e.id}>
                  <td>
                    <strong>{e.name}</strong>
                    {e.adminModified && user.role !== 'student' && (
                      <div className="muted" style={{ fontSize: '.75rem', color: '#b45309' }}>Modified by Admin</div>
                    )}
                  </td>
                  <td>{e.type}</td>
                  <td>{formatDuration(e)}</td>
                  <td>
                    {e.assignedJudgeNames?.length
                      ? e.assignedJudgeNames.join(', ')
                      : `${e.judgesRequired || 0} required`}
                  </td>
                  <td>
                    {e.preferredVenue || '—'}
                    <div className="muted" style={{ fontSize: '.82rem' }}>
                      {[e.preferredDate, e.preferredStartTime].filter(Boolean).join(' • ') || '—'}
                    </div>
                  </td>
                  {showScheduleDetails && (
                    <td>
                      {e.scheduledDate ? (
                        <>
                          <strong>{e.scheduledDate}</strong> {e.scheduledStart}–{e.scheduledEnd}
                          <div className="muted" style={{ fontSize: '.82rem' }}>{e.scheduledVenue}</div>
                        </>
                      ) : '—'}
                    </td>
                  )}
                  {user.role !== 'student' && (
                    <td style={{ maxWidth: '220px', whiteSpace: 'pre-wrap' }}>{e.resourcesRequired || '—'}</td>
                  )}
                  {user.role !== 'student' && (
                    <td>
                      <span className={`status s-${(e.status || 'submitted').toLowerCase()}`}>{e.status}</span>
                      {e.approvalStatus && e.status !== 'Cancelled' && e.status !== 'Rejected' && (
                        <div className="muted" style={{ fontSize: '.75rem', marginTop: '2px' }}>
                          {e.approvalStatus === 'Approved' ? '✓ Approved' : 'Pending Approval'}
                        </div>
                      )}
                    </td>
                  )}
                  <td>
                    {user.role === 'student' ? (
                      e.registered ? (
                        <button
                          className="registered sm"
                          disabled={busyId === e.id}
                          onClick={() => handleUnregister(e.id)}
                          title="Click to cancel registration"
                        >
                          {busyId === e.id ? 'Updating…' : '✓ Registered'}
                        </button>
                      ) : (
                        <button
                          className="primary sm"
                          disabled={busyId === e.id}
                          onClick={() => (onStartRegister ? onStartRegister(e) : handleRegister(e.id))}
                        >
                          {busyId === e.id ? 'Registering…' : 'Register'}
                        </button>
                      )
                    ) : (
                      <span className="badge-reg">
                        {e.registeredCount || 0} registered
                      </span>
                    )}
                  </td>
                  {canManage && (
                    <td>
                      <div className="actions" style={{ gap: '.3rem' }}>
                        {showEdit && (
                          <button type="button" className="sm" onClick={() => onEditEvent(e)}>
                            Edit
                          </button>
                        )}
                        {showCancel && (
                          <button
                            type="button"
                            className="sm"
                            style={{ background: '#b45309', color: '#fff', borderColor: '#b45309' }}
                            disabled={busyId === e.id}
                            onClick={() => handleCancel(e.id, e.name)}
                          >
                            Cancel
                          </button>
                        )}
                        {showDelete && (
                          <button
                            className="sm"
                            style={{
                              background: '#dc2626',
                              color: '#ffffff',
                              border: 'none',
                              borderRadius: '4px',
                              padding: '4px 10px',
                              cursor: 'pointer',
                              fontWeight: '600',
                            }}
                            disabled={busyId === e.id}
                            onClick={() => handleDelete(e.id, e.name)}
                            title={`Delete event ${e.name}`}
                          >
                            {busyId === e.id ? 'Deleting…' : 'Delete'}
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
