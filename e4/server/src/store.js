// In-memory store behind a small interface.
function createStore() {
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
      return state.notifications.filter((n) => n.recipientId === recipientId);
    },
    markNotificationRead(id, recipientId) {
      const note = state.notifications.find((n) => n.id === id && n.recipientId === recipientId);
      if (note) note.read = true;
      return note || null;
    },
    markAllNotificationsRead(recipientId) {
      state.notifications.forEach((n) => {
        if (n.recipientId === recipientId) n.read = true;
      });
    },
    recordLogin(user) {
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
      if (state.sessions[userId]) {
        state.sessions[userId].active = false;
        state.sessions[userId].lastLogoutAt = new Date().toISOString();
      }
    },
    addEvent(fields, ownerId) {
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
      const idx = state.events.findIndex((e) => e.id === id);
      if (idx === -1) return null;
      const [removed] = state.events.splice(idx, 1);
      if (state.timetable && Array.isArray(state.timetable.entries)) {
        state.timetable.entries = state.timetable.entries.filter((en) => en.eventId !== id);
      }
      return removed;
    },
    logAudit(entry) {
      state.audit.unshift({ at: new Date().toISOString(), ...entry });
      if (state.audit.length > 200) state.audit.pop();
    },
  };
}

module.exports = { createStore };
