// Loads 12 real-world events from the University of Michigan dataset (umich-events.json)
// that contain natural overlapping times, shared venues, and judge-pool contention.
const rawUmich = require('./umich-events.json');

const mapEventType = (rawType = '') => {
  const s = String(rawType).toLowerCase();
  if (s.includes('workshop') || s.includes('lecture') || s.includes('conference') || s.includes('career')) {
    return 'academic';
  }
  if (s.includes('performance') || s.includes('exhibition') || s.includes('film')) {
    return 'cultural';
  }
  if (s.includes('well-being') || s.includes('social') || s.includes('tour') || s.includes('reception')) {
    return 'extracurricular';
  }
  return 'technical';
};

const toMinutes = (t) => {
  if (!t || !/^\d{2}:\d{2}/.test(t)) return null;
  const [hh, mm] = t.split(':').map(Number);
  return hh * 60 + mm;
};

// Select 12 distinct real Michigan events (excluding 15-hour all-day exhibits so all 12 schedule cleanly)
const selected = [];
const seenTitles = new Set();
for (const ev of rawUmich) {
  const title = (ev.event_title || '').trim();
  if (!title || seenTitles.has(title)) continue;
  const sMin = toMinutes(ev.time_start);
  const eMin = toMinutes(ev.time_end);
  const dur = sMin !== null && eMin !== null && eMin > sMin ? eMin - sMin : 60;
  if (dur > 360) continue; // skip 15-hour all-day exhibits
  seenTitles.add(title);
  selected.push({ ev, dur: Math.max(30, dur) });
  if (selected.length === 12) break;
}

const SEED_EVENTS = selected.map(({ ev, dur }, idx) => ({
  ownerId: idx % 2 === 0 ? 'u2' : 'u3',
  name: (ev.event_title || 'University Event').trim().slice(0, 100),
  type: mapEventType(ev.event_type),
  durationHours: Number((dur / 60).toFixed(2)),
  durationMinutes: dur,
  judgesRequired: (idx % 2) + 1,
  preferredVenue: (ev.building_name || ev.location_name || 'Main Auditorium').trim().slice(0, 80),
  preferredDate: ev.date_start || '2026-12-13',
  preferredStartTime: ev.time_start ? ev.time_start.slice(0, 5) : '09:00',
  resourcesRequired: [ev.room, (ev.tags || []).slice(0, 3).join(', ')].filter(Boolean).join(' | ').slice(0, 500) || 'Projector, Audio',
}));

module.exports = { SEED_EVENTS };
