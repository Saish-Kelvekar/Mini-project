import { useEffect, useState } from 'react';
import { api } from '../api.js';
import CalendarView from '../components/CalendarView.jsx';

export function EntriesTable({ entries, showResources = true }) {
  return (
    <table>
      <thead>
        <tr>
          <th>Date</th>
          <th>Time</th>
          <th>Event</th>
          <th>Venue</th>
          <th>Judges</th>
          {showResources && <th>Resources</th>}
        </tr>
      </thead>
      <tbody>
        {entries.map((en) => (
          <tr key={en.eventId}>
            <td>{en.date}</td>
            <td>{en.start}–{en.end}</td>
            <td><strong>{en.name}</strong></td>
            <td>{en.venue}</td>
            <td>
              {en.assignedJudgeNames?.length
                ? en.assignedJudgeNames.join(', ')
                : `${en.judges || 0}`}
            </td>
            {showResources && <td>{en.resources || '—'}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function Timetable({ user }) {
  const [tt, setTt] = useState(undefined);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState('calendar');
  const isAdmin = user.role === 'admin';
  const showResources = user.role !== 'student';

  // Fetch role-filtered timetable (students see registered events; judges see assigned; admin sees draft+published)
  const load = () => api.timetable().then((d) => setTt(d.timetable)).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  // Helper for admin actions (generate / publish) that return an updated timetable
  const act = async (fn) => {
    setError(''); setBusy(true);
    try { setTt((await fn()).timetable); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  if (tt === undefined && !error) return <p className="muted">Loading timetable…</p>;

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Timetable {tt?.published && <span className="status s-published">Published v{tt.version}</span>}
          {tt && !tt.published && <span className="status s-scheduled">Draft</span>}</h2>
        <div className="actions">
          {tt && (
            <div className="view-toggle" role="group" aria-label="View mode">
              <button
                type="button"
                className={mode === 'calendar' ? 'primary sm' : 'sm'}
                onClick={() => setMode('calendar')}
              >
                Calendar
              </button>
              <button
                type="button"
                className={mode === 'table' ? 'primary sm' : 'sm'}
                onClick={() => setMode('table')}
              >
                Table
              </button>
            </div>
          )}
          {isAdmin && (
            <>
              <button onClick={() => act(api.generate)} disabled={busy}>Generate timetable</button>
              <button className="primary" onClick={() => act(api.publish)} disabled={busy || !tt}>Publish timetable</button>
            </>
          )}
        </div>
      </div>
      {error && <p className="alert" role="alert">{error}</p>}
      {tt ? (
        <>
          {user.role === 'student' && tt.entries.length === 0 ? (
            <p className="empty">
              You have not registered for any events yet. Register from the Events page to see your personalized calendar.
            </p>
          ) : mode === 'calendar' ? (
            <CalendarView entries={tt.entries} showResources={showResources} />
          ) : (
            <EntriesTable entries={tt.entries} showResources={showResources} />
          )}
          {isAdmin && Array.isArray(tt.conflictsResolved) && tt.conflictsResolved.length > 0 && (
            <div style={{ marginTop: '1.5rem' }}>
              <h3>Conflicts Detected &amp; Automatically Resolved ({tt.conflictsResolved.length})</h3>
              <table>
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Conflict Type</th>
                    <th>Requested</th>
                    <th>Conflicted With</th>
                    <th>Resolution Applied</th>
                  </tr>
                </thead>
                <tbody>
                  {tt.conflictsResolved.map((c, idx) => (
                    <tr key={`${c.eventId}-${idx}`}>
                      <td><strong>{c.eventName}</strong></td>
                      <td><span className="status s-submitted">{c.conflictType}</span></td>
                      <td>{[c.requested?.date, c.requested?.startTime, c.requested?.venue].filter(Boolean).join(' • ')}</td>
                      <td>{c.conflictingWith?.length ? c.conflictingWith.join(', ') : '—'}</td>
                      <td>{c.resolution}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {Array.isArray(tt.unscheduled) && tt.unscheduled.length > 0 && (
            <div className="alert" style={{ marginTop: '1rem' }}>
              <strong>Unscheduled ({tt.unscheduled.length}):</strong>{' '}
              {tt.unscheduled.map((u) => `${u.name} (${u.reason})`).join('; ')}
            </div>
          )}
        </>
      ) : (
        <p className="empty">{isAdmin ? 'No timetable yet. Generate one from the submitted events.' : 'No timetable has been published yet.'}</p>
      )}
      {(tt?.summary || tt?.stub) && <p className="muted note">{tt?.summary || tt?.stub}</p>}
    </section>
  );
}
