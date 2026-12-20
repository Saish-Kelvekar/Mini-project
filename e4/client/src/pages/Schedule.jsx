import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { EntriesTable } from './Timetable.jsx';
import CalendarView from '../components/CalendarView.jsx';

export default function Schedule({ user }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [mode, setMode] = useState('calendar');
  // Fetch only the published timetable entries assigned to the logged-in judge
  useEffect(() => { api.mySchedule().then(setData).catch((e) => setError(e.message)); }, []);

  if (error) return <p className="alert" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading your schedule…</p>;
  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>My schedule</h2>
          {user && (
            <p className="muted" style={{ margin: 0 }}>
              Signed in as <strong>{user.name}</strong> ({user.email} • Judge ID: <code>{user.id}</code>)
            </p>
          )}
        </div>
        {data.entries.length > 0 && (
          <div className="view-toggle" role="group" aria-label="View mode">
            <button type="button" className={mode === 'calendar' ? 'primary sm' : 'sm'} onClick={() => setMode('calendar')}>
              Calendar
            </button>
            <button type="button" className={mode === 'table' ? 'primary sm' : 'sm'} onClick={() => setMode('table')}>
              Table
            </button>
          </div>
        )}
      </div>
      {data.entries.length ? (
        mode === 'calendar'
          ? <CalendarView entries={data.entries} showResources={true} />
          : <EntriesTable entries={data.entries} showResources={true} />
      ) : (
        <p className="empty">Nothing is assigned yet. Your schedule appears once the timetable is published.</p>
      )}
      <p className="muted note">{data.stub}</p>
    </section>
  );
}
