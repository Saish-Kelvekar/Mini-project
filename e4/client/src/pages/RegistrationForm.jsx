import { useState } from 'react';
import { api } from '../api.js';

export default function RegistrationForm({ user, event, goTo, onRegistered }) {
  const [v, setV] = useState({
    name: user?.name || '',
    email: user?.email || '',
    phoneNum: '',
    usn: '',
    department: '',
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!event) {
    return (
      <section className="panel form-panel">
        <h2>Event Registration</h2>
        <p className="muted">No event selected. Choose an event from the Events page first.</p>
        <button type="button" className="primary" onClick={() => goTo('events')}>Back to Events</button>
      </section>
    );
  }

  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });

  const check = () => {
    // Validate student contact & university details before submitting registration
    const e = {};
    if (v.name.trim().length < 2) e.name = 'Enter your full name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.email.trim())) e.email = 'Enter a valid email address.';
    if (!/^\d{10}$/.test(v.phoneNum.trim())) e.phoneNum = 'Enter a 10-digit phone number.';
    if (v.usn.trim().length < 3) e.usn = 'Enter your USN (e.g. 1RV23CS001).';
    if (v.department.trim().length < 2) e.department = 'Enter your department (e.g. CSE, ECE).';
    return e;
  };

  const submit = async (e) => {
    e.preventDefault();
    setFormError('');
    // Abort submit if client-side validation finds errors
    const local = check();
    setErrors(local);
    if (Object.keys(local).length) return;
    setBusy(true);
    try {
      // Post trimmed student registration details to backend and return to Events page
      await api.registerEvent(event.id, {
        name: v.name.trim(),
        email: v.email.trim(),
        phoneNum: v.phoneNum.trim(),
        usn: v.usn.trim(),
        department: v.department.trim(),
      });
      if (onRegistered) onRegistered(`Registered for "${event.name}"!`);
      goTo('events');
    } catch (err) {
      setErrors(err.fields || {});
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const field = (k, label, input) => (
    <label className={errors[k] ? 'has-error' : ''}>
      {label}
      {input}
      {errors[k] && <span className="field-error" role="alert">{errors[k]}</span>}
    </label>
  );

  return (
    <section className="panel form-panel">
      <h2>Register for: {event.name}</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        {[event.preferredDate, event.preferredStartTime, event.preferredVenue].filter(Boolean).join(' • ') || 'Published Event'}
      </p>
      {formError && <p className="alert" role="alert">{formError}</p>}
      <form onSubmit={submit} noValidate>
        {field('name', 'Full Name', <input value={v.name} onChange={set('name')} placeholder="Enter your full name" />)}
        {field('email', 'Email', <input type="email" value={v.email} onChange={set('email')} placeholder="you@college.edu" />)}
        <div className="row">
          {field('phoneNum', 'Phone Number', <input inputMode="numeric" maxLength={10} value={v.phoneNum} onChange={set('phoneNum')} placeholder="10-digit mobile number" />)}
          {field('usn', 'USN', <input value={v.usn} onChange={set('usn')} placeholder="e.g. 1RV23CS001" />)}
        </div>
        {field('department', 'Department', <input value={v.department} onChange={set('department')} placeholder="e.g. CSE, ISE, ECE, ME" />)}
        <div className="actions">
          <button type="submit" className="primary" disabled={busy}>
            {busy ? 'Submitting…' : 'Complete Registration'}
          </button>
          <button type="button" onClick={() => goTo('events')}>Cancel</button>
        </div>
      </form>
    </section>
  );
}
