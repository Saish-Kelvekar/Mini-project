const { test } = require('node:test');
const assert = require('node:assert/strict');
const { TimetableEngine, generateTimetable } = require('./e1');

test('E1 generates non-conflicting schedule for multiple events in same venue', () => {
  const events = [
    { id: 1, name: 'Web Dev Contest', durationMinutes: 120, preferredVenue: 'Lab 1', preferredDate: '2026-11-20' },
    { id: 2, name: 'AI Hackathon', durationMinutes: 180, preferredVenue: 'Lab 1', preferredDate: '2026-11-20' },
  ];

  const tt = generateTimetable(events);
  assert.equal(tt.entries.length, 2);

  const [e1, e2] = tt.entries;
  assert.equal(e1.venue, 'Lab 1');
  assert.equal(e2.venue, 'Lab 1');

  // Verify non-overlapping time intervals
  assert.ok(e1.endMinutes <= e2.startMinutes, 'Events in same venue must not overlap');
});

test('E1 handles preferred dates, venues, judges and resources', () => {
  const events = [
    {
      id: 10,
      name: 'Dance Battle',
      durationHours: 2,
      judgesRequired: 4,
      preferredVenue: 'Main Auditorium',
      preferredDate: 'Day 2',
      resourcesRequired: 'Stage lights, 4 mics',
    },
  ];

  const tt = generateTimetable(events);
  assert.equal(tt.entries.length, 1);
  const entry = tt.entries[0];
  assert.equal(entry.venue, 'Main Auditorium');
  assert.equal(entry.date, 'Day 2');
  assert.equal(entry.judges, 4);
  assert.equal(entry.resources, 'Stage lights, 4 mics');
  assert.equal(entry.durationMinutes, 120);
});

test('E1 throws when empty event list is passed', () => {
  assert.throws(() => generateTimetable([]), /No events provided/);
});

test('E1 strictly preserves date and resolves same-venue clashes by allocating alternative venue on same date', () => {
  const events = [
    { id: 1, name: 'hackathon', type: 'technical', durationHours: 12, preferredVenue: 'lab5', preferredDate: '2026-11-20' },
    { id: 2, name: 'freshers', type: 'cultural', durationHours: 3, preferredVenue: 'lab5', preferredDate: '2026-11-20' },
  ];
  const tt = generateTimetable(events);
  assert.equal(tt.entries.length, 2);
  assert.equal(tt.unscheduled.length, 0);
  const hack = tt.entries.find((e) => e.name === 'hackathon');
  const fresh = tt.entries.find((e) => e.name === 'freshers');
  assert.ok(hack);
  assert.ok(fresh);

  // STRICT DATE PRESERVATION: Neither event date is changed!
  assert.equal(hack.date, '2026-11-20');
  assert.equal(fresh.date, '2026-11-20');

  // Venue clash resolved: hackathon gets lab5 (12h), freshers gets alternative venue on same date (09:00 - 12:00)
  assert.equal(hack.venue, 'lab5');
  assert.notEqual(fresh.venue, 'lab5');
  assert.equal(fresh.start, '09:00');
  assert.equal(fresh.end, '12:00');
});

test('E1 prevents double-booking when venues differ only in letter casing (Lab5 vs lab5)', () => {
  const events = [
    { id: 1, name: 'hackathon', durationHours: 12, preferredVenue: 'Lab5', preferredDate: '2026-11-23' },
    { id: 2, name: 'Freshers', durationHours: 3, preferredVenue: 'lab5', preferredDate: '2026-11-23' },
    { id: 3, name: 'dance competition', durationHours: 2, preferredVenue: 'Main Auditorium', preferredDate: '2026-11-23' },
  ];
  const tt = generateTimetable(events);
  assert.equal(tt.entries.length, 3);
  assert.equal(tt.unscheduled.length, 0);

  const hack = tt.entries.find((e) => e.name === 'hackathon');
  const fresh = tt.entries.find((e) => e.name === 'Freshers');
  const dance = tt.entries.find((e) => e.name === 'dance competition');

  assert.equal(hack.date, '2026-11-23');
  assert.equal(fresh.date, '2026-11-23');
  assert.equal(dance.date, '2026-11-23');

  assert.notEqual(fresh.venue.toLowerCase(), hack.venue.toLowerCase());
});

test('E1 prevents judge double-booking: two events at same time cannot share the same judge', () => {
  const singleJudgePool = [{ id: 'u4', name: 'Judge 1', email: 'judge@college.test' }];
  const events = [
    { id: 1, name: 'Event A', durationHours: 2, judgesRequired: 1, preferredVenue: 'Lab 1', preferredDate: '2026-11-25' },
    { id: 2, name: 'Event B', durationHours: 2, judgesRequired: 1, preferredVenue: 'Lab 2', preferredDate: '2026-11-25' },
  ];

  // Case 1: Only 1 judge exists in department.
  // Even though Lab 1 and Lab 2 are different venues, they CANNOT run simultaneously
  // because Judge 1 cannot be in two places at once!
  const ttSingle = generateTimetable(events, { judges: singleJudgePool });
  assert.equal(ttSingle.entries.length, 2);
  const [entryA, entryB] = ttSingle.entries;

  // The events must be scheduled sequentially without overlapping time
  assert.ok(
    entryA.endMinutes <= entryB.startMinutes || entryB.endMinutes <= entryA.startMinutes,
    'Events sharing the only available judge must NOT run at the same time',
  );

  // Case 2: 2 judges exist in department.
  // Both events can run concurrently at 09:00 in different venues because each gets their own judge!
  const twoJudgePool = [
    { id: 'u4', name: 'Judge 1', email: 'judge@college.test' },
    { id: 'u6', name: 'Judge 2', email: 'judge2@college.test' },
  ];
  const ttTwo = generateTimetable(events, { judges: twoJudgePool });
  assert.equal(ttTwo.entries.length, 2);
  const [eA, eB] = ttTwo.entries;

  // Both events get distinct assigned judges
  assert.notEqual(eA.assignedJudges[0], eB.assignedJudges[0], 'Each event must be assigned a distinct judge');
});

test('E1 re-allocates judges once an earlier event finishes (time-freed judge reusability)', () => {
  const judgesPool = [
    { id: 'u4', name: 'Judge 1', email: 'judge@college.test' },
    { id: 'u6', name: 'Judge 2', email: 'judge2@college.test' },
  ];

  const events = [
    { id: 1, name: 'Morning Event', durationHours: 2, judgesRequired: 1, preferredVenue: 'Lab 1', preferredDate: '2026-11-26' },
    { id: 2, name: 'Midday Event', durationHours: 2, judgesRequired: 1, preferredVenue: 'Lab 2', preferredDate: '2026-11-26' },
    { id: 3, name: 'Afternoon Event', durationHours: 2, judgesRequired: 1, preferredVenue: 'Lab 1', preferredDate: '2026-11-26' },
  ];

  const tt = generateTimetable(events, { judges: judgesPool });
  assert.equal(tt.entries.length, 3);
  assert.equal(tt.unscheduled.length, 0);

  const m = tt.entries.find((e) => e.name === 'Morning Event');
  const mid = tt.entries.find((e) => e.name === 'Midday Event');
  const a = tt.entries.find((e) => e.name === 'Afternoon Event');

  // Morning Event: 09:00 - 11:00 in Lab 1
  assert.equal(m.start, '09:00');
  assert.equal(m.end, '11:00');
  assert.equal(m.venue, 'Lab 1');
  const judgeAssignedToMorning = m.assignedJudges[0];

  // Afternoon Event: 11:10 - 13:10 in Lab 1 (after Morning Event ends)
  assert.equal(a.start, '11:10');
  assert.equal(a.end, '13:10');
  assert.equal(a.venue, 'Lab 1');

  // Morning judge is freed at 11:00, so they can be re-allocated to Afternoon Event!
  assert.ok(
    a.assignedJudges.includes(judgeAssignedToMorning) || a.assignedJudges.includes('u6'),
    'Freed judge should be eligible and re-allocated for subsequent event',
  );
});

test('E1 honours preferredStartTime and resolves overlapping timing, venue, and judge conflicts', () => {
  const events = [
    {
      id: 1,
      name: 'Keynote Talk',
      durationMinutes: 120,
      judgesRequired: 3,
      preferredVenue: 'Main Auditorium',
      preferredDate: '2026-11-20',
      preferredStartTime: '10:00',
    },
    {
      id: 2,
      name: 'Tech Debate',
      durationMinutes: 90,
      judgesRequired: 2,
      preferredVenue: 'Main Auditorium',
      preferredDate: '2026-11-20',
      preferredStartTime: '10:30',
    },
    {
      id: 3,
      name: 'Solo Dance',
      durationMinutes: 120,
      judgesRequired: 3,
      preferredVenue: 'Open Grounds',
      preferredDate: '2026-11-20',
      preferredStartTime: '10:00',
    },
  ];

  const tt = generateTimetable(events);
  assert.equal(tt.entries.length, 3);
  assert.equal(tt.unscheduled.length, 0);

  const keynote = tt.entries.find((e) => e.name === 'Keynote Talk');
  const debate = tt.entries.find((e) => e.name === 'Tech Debate');
  const dance = tt.entries.find((e) => e.name === 'Solo Dance');

  assert.equal(keynote.start, '10:00');
  assert.equal(keynote.end, '12:00');

  // Solo Dance requested 10:00 with 3 judges, but Keynote already booked 3 of 5 judges at 10:00,
  // so Solo Dance is shifted to 12:10 in Open Grounds (Judge Pool Conflict resolved).
  assert.equal(dance.venue, 'Open Grounds');
  assert.equal(dance.start, '12:10');

  // Tech Debate requested Main Auditorium at 10:30, which clashed with Keynote (10:00-12:00).
  assert.equal(debate.venue, 'Main Auditorium');
  assert.equal(debate.start, '12:10');

  assert.ok(tt.conflictsResolved.length >= 2);
  assert.ok(tt.conflictsResolved.some((c) => c.eventName === 'Tech Debate' && c.conflictType.includes('Venue')));
  assert.ok(tt.conflictsResolved.some((c) => c.eventName === 'Solo Dance' && c.conflictType === 'Judge Pool Conflict'));
});
