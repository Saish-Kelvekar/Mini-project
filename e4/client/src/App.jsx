import { useEffect, useState } from 'react';
import { api, setToken, setUnauthorizedHandler } from './api.js';
import Login from './pages/Login.jsx';
import AdminOverview from './pages/AdminOverview.jsx';
import Events from './pages/Events.jsx';
import EventForm from './pages/EventForm.jsx';
import RegistrationForm from './pages/RegistrationForm.jsx';
import Timetable from './pages/Timetable.jsx';
import Schedule from './pages/Schedule.jsx';
import Audit from './pages/Audit.jsx';

// Role-scoped navigation: each role only gets the screens its API permissions allow.
const VIEWS = {
  overview:  { label: 'Overview',              component: AdminOverview },
  events:    { label: 'Events',                component: Events },
  new:       { label: 'New event',             component: EventForm },
  timetable: { label: 'Calendar & Timetable',  component: Timetable },
  schedule:  { label: 'My schedule',           component: Schedule },
  audit:     { label: 'Access & Judge Log',    component: Audit },
};
const NAV = {
  admin:       ['overview', 'events', 'timetable', 'audit'],
  coordinator: ['events', 'new', 'timetable'],
  judge:       ['schedule', 'events'],
  student:     ['events', 'timetable'],
};

export default function App() {
  // Restore existing session from sessionStorage on page reload
  const [session, setSession] = useState(() => {
    try {
      const s = JSON.parse(sessionStorage.getItem('session'));
      if (s?.token) setToken(s.token);
      return s;
    } catch {
      return null;
    }
  });
  const [view, setView] = useState(null);
  const [editingEvent, setEditingEvent] = useState(null);
  const [registeringEvent, setRegisteringEvent] = useState(null);
  const [notice, setNotice] = useState('');
  const [successToast, setSuccessToast] = useState('');

  const signOut = (message = '') => {
    // Notify backend on explicit sign-out, then clear local token and session state
    if (!message && session?.token) {
      api.logout().catch(() => {});
    }
    setToken(null);
    sessionStorage.removeItem('session');
    setSession(null);
    setView(null);
    setEditingEvent(null);
    setNotice(message);
    setSuccessToast('');
  };

  useEffect(() => {
    // Auto-logout whenever any API call returns 401 Unauthorized
    setUnauthorizedHandler(() => signOut('Please sign in to continue.'));
  }, []);

  useEffect(() => {
    // Auto-dismiss success toast notifications after 4 seconds
    if (!successToast) return undefined;
    const t = setTimeout(() => setSuccessToast(''), 4000);
    return () => clearTimeout(t);
  }, [successToast]);

  const signIn = (s) => {
    // Persist JWT + user info and land on the default tab for the user's role
    setToken(s.token);
    sessionStorage.setItem('session', JSON.stringify(s));
    setSession(s);
    setNotice('');
    setView(NAV[s.user.role][0]);
    setSuccessToast(`Signed in successfully as ${s.user.name} (${s.user.role})!`);
  };

  // Show login screen when unauthenticated
  if (!session) return <Login onSignIn={signIn} notice={notice} />;

  const { user } = session;
  const nav = NAV[user.role];
  const current = nav.includes(view) ? view : nav[0];
  const View = VIEWS[current].component;

  const handleNav = (nextView) => {
    if (nextView === 'new') setEditingEvent(null);
    setView(nextView);
  };

  const startEditEvent = (ev) => {
    setEditingEvent(ev);
    setView('new');
  };

  const startRegister = (ev) => {
    setRegisteringEvent(ev);
    setView('register');
  };

  const isRegisterView = user.role === 'student' && view === 'register' && registeringEvent;

  return (
    <div className="shell">
      {successToast && (
        <div className="toast toast-success" role="status">
          <span>{successToast}</span>
          <button type="button" className="toast-x" onClick={() => setSuccessToast('')} aria-label="Dismiss notification">×</button>
        </div>
      )}
      <header className="topbar">
        <div className="brand"><span className="mark" aria-hidden="true" />Event Scheduler</div>
        <nav aria-label="Main">
          {nav.map((key) => (
            <button key={key} className={key === current ? 'tab active' : 'tab'} onClick={() => handleNav(key)}>
              {key === 'new' && editingEvent ? 'Edit event' : VIEWS[key].label}
            </button>
          ))}
        </nav>
        <div className="who">
          <span>{user.name} <small style={{ opacity: 0.8 }}>({user.email})</small></span>
          <span className={`role role-${user.role}`}>{user.role}</span>
          <button className="link" onClick={() => signOut()}>Sign out</button>
        </div>
      </header>
      <main>
        {isRegisterView ? (
          <RegistrationForm
            user={user}
            event={registeringEvent}
            goTo={(next) => { setRegisteringEvent(null); handleNav(next); }}
            onRegistered={(msg) => setSuccessToast(msg)}
          />
        ) : (
          <View
            user={user}
            goTo={handleNav}
            editEvent={current === 'new' ? editingEvent : null}
            onEditEvent={startEditEvent}
            onClearEdit={() => setEditingEvent(null)}
            onStartRegister={startRegister}
          />
        )}
      </main>
    </div>
  );
}
