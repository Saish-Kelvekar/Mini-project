// E4 API tests: 401 / 403 / 400 / 201 behaviour and role scoping.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");
const { createApp } = require("../src/app");
const { DEV_PASSWORDS } = require("../src/users");

let server, base;
before(async () => {
  server = createApp().listen(0);
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(base + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
};
const login = async (email) =>
  (
    await call("POST", "/auth/login", {
      body: { email, password: DEV_PASSWORDS[email] },
    })
  ).data.token;
const goodEvent = {
  name: "Hackathon Finals",
  type: "technical",
  durationMinutes: 120,
  judgesRequired: 3,
  preferredVenue: "Lab 2",
  preferredDate: "2026-11-20",
};

test("login succeeds with correct credentials and fails with the same message otherwise", async () => {
  const ok = await call("POST", "/auth/login", {
    body: {
      email: "admin@college.test",
      password: DEV_PASSWORDS["admin@college.test"],
    },
  });
  assert.equal(ok.status, 200);
  assert.ok(ok.data.token);
  assert.equal(ok.data.user.passwordHash, undefined);
  const badPw = await call("POST", "/auth/login", {
    body: { email: "admin@college.test", password: "nope" },
  });
  const noUser = await call("POST", "/auth/login", {
    body: { email: "x@y.z", password: "nope" },
  });
  assert.equal(badPw.status, 401);
  assert.equal(noUser.status, 401);
  assert.equal(badPw.data.error, noUser.data.error);
});

test("no token, garbage token, expired token and wrong-secret token all return 401", async () => {
  assert.equal((await call("GET", "/events")).status, 401);
  assert.equal(
    (await call("GET", "/events", { token: "garbage" })).status,
    401,
  );
  const expired = jwt.sign(
    { sub: "u1", role: "admin", name: "x" },
    "dev-only-secret-change-me",
    { expiresIn: -10 },
  );
  assert.equal((await call("GET", "/events", { token: expired })).status, 401);
  const forged = jwt.sign(
    { sub: "u1", role: "admin", name: "x" },
    "wrong-secret",
  );
  assert.equal((await call("GET", "/events", { token: forged })).status, 401);
});

test("wrong role returns 403 (student and admin cannot create events, student cannot publish)", async () => {
  const student = await login("student@college.test");
  const admin = await login("admin@college.test");
  assert.equal(
    (await call("POST", "/events", { token: student, body: goodEvent })).status,
    403,
  );
  assert.equal(
    (await call("POST", "/events", { token: admin, body: goodEvent })).status,
    403,
  );
  assert.equal(
    (await call("POST", "/timetable/publish", { token: student })).status,
    403,
  );
});

test("invalid event returns 400 with field errors; valid event returns 201", async () => {
  const coord = await login("coord1@college.test");
  const bad = await call("POST", "/events", {
    token: coord,
    body: { name: "A", type: "x", durationMinutes: 5, judgesRequired: -1 },
  });
  assert.equal(bad.status, 400);
  for (const f of ["name", "type", "durationMinutes", "judgesRequired"])
    assert.ok(bad.data.errors[f], `missing error for ${f}`);
  const good = await call("POST", "/events", { token: coord, body: goodEvent });
  assert.equal(good.status, 201);
  assert.equal(good.data.event.status, "Submitted");
});

test("FC-04: coordinator cannot edit another coordinator's event; attempt is logged", async () => {
  const c1 = await login("coord1@college.test");
  const c2 = await login("coord2@college.test");
  const admin = await login("admin@college.test");
  const { data } = await call("POST", "/events", {
    token: c1,
    body: goodEvent,
  });
  const attempt = await call("PUT", `/events/${data.event.id}`, {
    token: c2,
    body: goodEvent,
  });
  assert.equal(attempt.status, 403);
  const own = await call("PUT", `/events/${data.event.id}`, {
    token: c1,
    body: { ...goodEvent, name: "Hackathon Round 2" },
  });
  assert.equal(own.status, 200);
  const audit = (await call("GET", "/audit", { token: admin })).data.audit;
  assert.ok(
    audit.some(
      (a) => a.role === "coordinator" && a.result === "DENIED (not owner)",
    ),
  );
});

test("coordinators only see their own events; students only see published ones; judge only sees assigned ones", async () => {
  const c2 = await login("coord2@college.test");
  const student = await login("student@college.test");
  const judge = await login("judge@college.test");
  const mine = (await call("GET", "/events", { token: c2 })).data.events;
  assert.ok(mine.every((e) => e.ownerId === "u3"));
  assert.equal(
    (await call("GET", "/events", { token: student })).data.events.length,
    0,
  );
  assert.equal(
    (await call("GET", "/events", { token: judge })).data.events.length,
    0,
  );
});

test("admin generate -> publish flow; judges only see their allocated events", async () => {
  const admin = await login("admin@college.test");
  const student = await login("student@college.test");
  const judge = await login("judge@college.test");
  const judge2 = await login("judge2@college.test");

  assert.equal(
    (await call("POST", "/timetable/generate", { token: admin })).status,
    200,
  );
  assert.equal(
    (await call("GET", "/timetable", { token: student })).data.timetable,
    null,
  ); // not published yet
  assert.equal(
    (await call("POST", "/timetable/publish", { token: admin })).status,
    200,
  );
  assert.ok(
    (await call("GET", "/timetable", { token: student })).data.timetable
      .published,
  );
  assert.ok(
    (await call("GET", "/events", { token: student })).data.events.length > 0,
  );

  // Judge receives their filtered schedule
  const j1Schedule = await call("GET", "/schedule/me", { token: judge });
  assert.equal(j1Schedule.status, 200);
  assert.ok(Array.isArray(j1Schedule.data.entries));
  // Every entry returned must be assigned to Judge 1 (u4)
  j1Schedule.data.entries.forEach((en) => {
    assert.ok(
      (en.assignedJudges || []).includes("u4") ||
      (en.assignedJudgeNames || []).includes("Judge 1"),
    );
  });
});

test("admin can delete any event; coordinator can only delete own event", async () => {
  const admin = await login("admin@college.test");
  const c1 = await login("coord1@college.test");
  const c2 = await login("coord2@college.test");
  const student = await login("student@college.test");

  // Coordinator 1 creates an event
  const created = await call("POST", "/events", {
    token: c1,
    body: { ...goodEvent, name: "Event To Delete" },
  });
  assert.equal(created.status, 201);
  const eventId = created.data.event.id;

  // Student cannot delete (403)
  assert.equal((await call("DELETE", `/events/${eventId}`, { token: student })).status, 403);

  // Coordinator 2 cannot delete Coordinator 1's event (403)
  assert.equal((await call("DELETE", `/events/${eventId}`, { token: c2 })).status, 403);

  // Coordinator 1 can delete their own event (200)
  const delOwn = await call("DELETE", `/events/${eventId}`, { token: c1 });
  assert.equal(delOwn.status, 200);
  assert.equal(delOwn.data.ok, true);

  // Re-create an event to test Admin delete
  const created2 = await call("POST", "/events", {
    token: c1,
    body: { ...goodEvent, name: "Event for Admin Delete" },
  });
  const eventId2 = created2.data.event.id;

  // Admin deletes the event (200)
  const delAdmin = await call("DELETE", `/events/${eventId2}`, { token: admin });
  assert.equal(delAdmin.status, 200);
  assert.equal(delAdmin.data.ok, true);

  // Deleting again returns 404 (already deleted)
  assert.equal((await call("DELETE", `/events/${eventId2}`, { token: admin })).status, 404);
});

test("users can change their own password; old password stops working", async () => {
  const ORIGINAL = DEV_PASSWORDS["coord2@college.test"];
  const token = await login("coord2@college.test");
  const change = (cur, next) =>
    call("POST", "/auth/change-password", {
      token,
      body: { currentPassword: cur, newPassword: next },
    });
  assert.equal((await change("wrong-one", "NewPass123")).status, 400); // wrong current password
  assert.equal((await change(ORIGINAL, "short")).status, 400); // too weak
  assert.equal((await change(ORIGINAL, "NewPass123")).status, 200);
  const oldLogin = await call("POST", "/auth/login", {
    body: { email: "coord2@college.test", password: ORIGINAL },
  });
  const newLogin = await call("POST", "/auth/login", {
    body: { email: "coord2@college.test", password: "NewPass123" },
  });
  assert.equal(oldLogin.status, 401);
  assert.equal(newLogin.status, 200);
  assert.equal(
    (await call("POST", "/auth/change-password", { body: {} })).status,
    401,
  ); // needs sign-in
  await change("NewPass123", ORIGINAL); // restore for the other tests
});

test("student can register and unregister for events; other roles cannot register", async () => {
  const coord = await login("coord1@college.test");
  const student = await login("student@college.test");
  const admin = await login("admin@college.test");

  const created = await call("POST", "/events", {
    token: coord,
    body: { ...goodEvent, durationHours: 2, resourcesRequired: "Projector, 2 Mics" },
  });
  assert.equal(created.status, 201);
  const eventId = created.data.event.id;
  assert.equal(created.data.event.resourcesRequired, "Projector, 2 Mics");
  assert.equal(created.data.event.durationHours, 2);

  // Non-student gets 403
  assert.equal((await call("POST", `/events/${eventId}/register`, { token: coord })).status, 403);
  assert.equal((await call("POST", `/events/${eventId}/register`, { token: admin })).status, 403);

  // Student registers
  const reg = await call("POST", `/events/${eventId}/register`, { token: student });
  assert.equal(reg.status, 201);
  assert.equal(reg.data.ok, true);

  // Duplicate registration returns 409
  const dup = await call("POST", `/events/${eventId}/register`, { token: student });
  assert.equal(dup.status, 409);

  // Student unregisters
  const unreg = await call("DELETE", `/events/${eventId}/register`, { token: student });
  assert.equal(unreg.status, 200);
  assert.equal(unreg.data.ok, true);
});

test("preferredStartTime is validated and stored; seeded app contains 12 events with resolved conflicts", async () => {
  const coord = await login("coord1@college.test");
  const badTime = await call("POST", "/events", {
    token: coord,
    body: { ...goodEvent, preferredStartTime: "25:99" },
  });
  assert.equal(badTime.status, 400);
  assert.ok(badTime.data.errors.preferredStartTime);

  const okTime = await call("POST", "/events", {
    token: coord,
    body: { ...goodEvent, name: "Timed Workshop", preferredStartTime: "10:30" },
  });
  assert.equal(okTime.status, 201);
  assert.equal(okTime.data.event.preferredStartTime, "10:30");

  // Verify seeded server mode loads 12 events with intentional conflicts resolved
  const seededServer = createApp({ seed: true }).listen(0);
  const seededBase = `http://localhost:${seededServer.address().port}`;
  try {
    const adminLogin = await fetch(`${seededBase}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "admin@college.test", password: DEV_PASSWORDS["admin@college.test"] }),
    });
    const adminToken = (await adminLogin.json()).token;

    const eventsRes = await fetch(`${seededBase}/events`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const eventsData = await eventsRes.json();
    assert.equal(eventsData.events.length, 12);

    const ttRes = await fetch(`${seededBase}/timetable`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const ttData = await ttRes.json();
    assert.equal(ttData.timetable.entries.length, 12);
    assert.equal(ttData.timetable.unscheduled.length, 0);
    assert.ok(ttData.timetable.conflictsResolved.length >= 3);

    // Publish and verify students do not receive resourcesRequired, status, or resources
    await fetch(`${seededBase}/timetable/publish`, {
      method: "POST",
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const studToken = (await (await fetch(`${seededBase}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "student@college.test", password: DEV_PASSWORDS["student@college.test"] }),
    })).json()).token;
    const studEvents = (await (await fetch(`${seededBase}/events`, {
      headers: { Authorization: `Bearer ${studToken}` },
    })).json()).events;
    assert.equal(studEvents[0].resourcesRequired, undefined);
    assert.equal(studEvents[0].status, undefined);

    // Before registering, student's calendar/timetable shows 0 entries and no conflictsResolved
    const studTtBefore = (await (await fetch(`${seededBase}/timetable`, {
      headers: { Authorization: `Bearer ${studToken}` },
    })).json()).timetable;
    assert.equal(studTtBefore.entries.length, 0);
    assert.equal(studTtBefore.conflictsResolved, undefined);

    // Invalid registration form data is rejected with 400
    const badReg = await fetch(`${seededBase}/events/${studEvents[0].id}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${studToken}` },
      body: JSON.stringify({ name: "A", email: "bad", phoneNum: "123", usn: "", department: "" }),
    });
    assert.equal(badReg.status, 400);

    // Valid registration form data succeeds and appears on student's calendar
    const goodReg = await fetch(`${seededBase}/events/${studEvents[0].id}/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${studToken}` },
      body: JSON.stringify({
        name: "Asha Student",
        email: "asha@college.edu",
        phoneNum: "9876543210",
        usn: "1RV23CS001",
        department: "CSE",
      }),
    });
    assert.equal(goodReg.status, 201);

    const studTt = (await (await fetch(`${seededBase}/timetable`, {
      headers: { Authorization: `Bearer ${studToken}` },
    })).json()).timetable;
    assert.equal(studTt.entries.length, 1);
    assert.equal(studTt.entries[0].eventId, studEvents[0].id);
    assert.equal(studTt.entries[0].resources, undefined);
    assert.equal(studTt.conflictsResolved, undefined);

    // Verify Judge 2 login and logout tracking in Admin audit
    const j2Token = (await (await fetch(`${seededBase}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "judge2@college.test", password: DEV_PASSWORDS["judge2@college.test"] }),
    })).json()).token;
    const auditIn = await (await fetch(`${seededBase}/audit`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })).json();
    const j2Online = auditIn.judges.find((j) => j.email === "judge2@college.test");
    assert.equal(j2Online.status, "Logged in");
    assert.equal(j2Online.active, true);

    await fetch(`${seededBase}/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${j2Token}` },
    });
    const auditOut = await (await fetch(`${seededBase}/audit`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })).json();
    const j2Offline = auditOut.judges.find((j) => j.email === "judge2@college.test");
    assert.equal(j2Offline.status, "Signed out");
    assert.equal(j2Offline.active, false);
  } finally {
    seededServer.close();
  }
});

test("admin overview, approval, timing change notifications, and coordinator cancel flow", async () => {
  const admin = await login("admin@college.test");
  const c1 = await login("coord1@college.test");
  const c2 = await login("coord2@college.test");

  // Non-admin cannot view /admin/overview
  assert.equal((await call("GET", "/admin/overview", { token: c1 })).status, 403);

  // Admin overview returns judges (with timetables), venues, resources, and events
  const ov = await call("GET", "/admin/overview", { token: admin });
  assert.equal(ov.status, 200);
  assert.equal(ov.data.judges.length, 5);
  assert.ok(ov.data.venues.length >= 5);
  assert.ok(ov.data.resources.length >= 5);
  assert.ok(ov.data.events.length > 0);

  // Coordinator 1 submits a new event
  const created = await call("POST", "/events", {
    token: c1,
    body: { ...goodEvent, name: "Coord Notification Event", preferredStartTime: "10:00" },
  });
  assert.equal(created.status, 201);
  const evId = created.data.event.id;

  // Admin approves the event -> coordinator receives approval notification
  const approve = await call("PATCH", `/events/${evId}/status`, {
    token: admin,
    body: { status: "Approved", remarks: "Looks good" },
  });
  assert.equal(approve.status, 200);
  assert.equal(approve.data.event.approvalStatus, "Approved");

  // Admin updates timing -> coordinator receives time_change notification
  const timingRes = await call("PATCH", `/events/${evId}/timing`, {
    token: admin,
    body: { preferredDate: "2026-11-22", preferredStartTime: "15:00", preferredVenue: "Seminar Hall" },
  });
  assert.equal(timingRes.status, 200);
  assert.equal(timingRes.data.event.adminModified, true);

  // Coordinator logs in / fetches notifications and sees both approval and time change
  const notifs = await call("GET", "/notifications", { token: c1 });
  assert.equal(notifs.status, 200);
  assert.ok(notifs.data.notifications.some((n) => n.eventId === evId && n.type === "approved"));
  assert.ok(notifs.data.notifications.some((n) => n.eventId === evId && n.type === "time_change"));
  assert.ok(notifs.data.unreadCount >= 2);

  // Mark all read
  const readRes = await call("POST", "/notifications/read", { token: c1, body: {} });
  assert.equal(readRes.status, 200);
  assert.equal(readRes.data.unreadCount, 0);

  // Coordinator 2 cannot cancel Coordinator 1's event
  assert.equal((await call("POST", `/events/${evId}/cancel`, { token: c2 })).status, 403);

  // Coordinator 1 cancels the event after seeing Admin's timing change
  const cancelRes = await call("POST", `/events/${evId}/cancel`, { token: c1 });
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.data.event.status, "Cancelled");
});

test("unknown routes return 404 and the matrix covers all guarded endpoints", async () => {
  const { MATRIX } = require("../src/permissions");
  assert.equal(Object.keys(MATRIX).length, 20);
  assert.equal((await call("GET", "/not-a-route")).status, 404);
});
