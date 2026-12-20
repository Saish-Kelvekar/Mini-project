import { useEffect, useState } from 'react';
import { api } from '../api.js';

export default function Audit() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  // Fetch judge session statuses and recent access/security audit entries on mount
  const load = () => {
    api.audit().then(setData).catch((e) => setError(e.message));
  };
  useEffect(() => { load(); }, []);

  if (error) return <p className="alert" role="alert">{error}</p>;
  if (!data) return <p className="muted">Loading access and judge login log…</p>;

  const rows = data.audit || [];
  const judges = data.judges || [];

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Judge Login Status</h2>
        <button type="button" className="sm" onClick={load}>Refresh</button>
      </div>
      <table>
        <thead>
          <tr>
            <th>Judge</th>
            <th>Email</th>
            <th>Login Status</th>
            <th>Last Login</th>
            <th>Assigned Events</th>
          </tr>
        </thead>
        <tbody>
          {judges.map((j) => (
            <tr key={j.id}>
              <td><strong>{j.name}</strong> <span className="muted">({j.id})</span></td>
              <td><code>{j.email}</code></td>
              <td>
                <span className={`status ${j.active ? 's-published' : j.status === 'Signed out' ? 's-submitted' : 's-scheduled'}`}>
                  {j.status}
                </span>
              </td>
              <td>{j.lastLoginAt ? new Date(j.lastLoginAt).toLocaleString() : '—'}</td>
              <td>{j.assignedEvents?.length ? j.assignedEvents.join(', ') : 'None assigned yet'}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2 style={{ marginTop: '1.75rem' }}>Access &amp; Activity Log</h2>
      {rows.length === 0 ? <p className="empty">No login or access events recorded yet.</p> : (
        <table>
          <thead><tr><th>Time</th><th>User</th><th>Role</th><th>Action</th><th>Result</th></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i}>
              <td>{new Date(r.at).toLocaleTimeString()}</td>
              <td>{r.user}</td>
              <td>{r.role}</td>
              <td>{r.action}</td>
              <td>
                <span className={`status ${r.result === 'LOGGED IN' ? 's-published' : r.result.startsWith('DENIED') ? 's-denied' : 's-submitted'}`}>
                  {r.result}
                </span>
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </section>
  );
}
