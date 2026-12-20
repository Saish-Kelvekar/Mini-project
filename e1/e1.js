// ============================================================================
// E1 – Timetable Generation & Scheduling Engine
// ============================================================================
// Takes proposed events and schedules them without venue conflicts, judge clashes,
// or double-bookings.
// Integrates with E2 (ResourceEngine & Mutex) for resource and judge management.

const { ResourceEngine } = require('../e2/e2');

const DEFAULT_VENUES = [
  'Main Auditorium',
  'Seminar Hall',
  'Lab 1',
  'Lab 2',
  'Open Grounds',
];

const DEFAULT_DAYS = [
  '2026-11-20 (Day 1)',
  '2026-11-21 (Day 2)',
  '2026-11-22 (Day 3)',
];

const DEFAULT_JUDGES = [
  { id: 'u4', name: 'Judge 1', email: 'judge@college.test' },
  { id: 'u6', name: 'Judge 2', email: 'judge2@college.test' },
  { id: 'u7', name: 'Judge 3', email: 'judge3@college.test' },
  { id: 'u8', name: 'Judge 4', email: 'judge4@college.test' },
  { id: 'u9', name: 'Judge 5', email: 'judge5@college.test' },
];

class TimetableEngine {
  constructor(options = {}) {
    // Load configured venues, festival days, and judge pool (or fall back to defaults)
    this.venues = options.venues || DEFAULT_VENUES;
    this.days = options.days || DEFAULT_DAYS;
    this.judges = options.judges || DEFAULT_JUDGES;
    // Operating window in minutes from midnight (09:00 to 22:00) plus gap between events
    this.dayStart = options.dayStart ?? (9 * 60);         // 09:00 AM (in minutes)
    this.standardDayEnd = options.dayEnd ?? (22 * 60);    // 10:00 PM (in minutes)
    this.bufferMinutes = options.bufferMinutes ?? 10;     // 10-minute buffer between events
    // E2 ResourceEngine tracks venue and judge bookings to prevent double-booking
    this.resourceEngine = new ResourceEngine();
  }

  static toHHMM(totalMinutes) {
    // Convert minutes since midnight (e.g. 570) into "HH:MM" string ("09:30")
    const m = Math.floor(totalMinutes);
    const hours = Math.floor(m / 60);
    const mins = m % 60;
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
  }

  normalizeDate(prefDate) {
    // Trim whitespace from preferred date strings; return empty string if unset
    if (!prefDate) return '';
    return String(prefDate).trim();
  }

  static parseTimeToMinutes(value) {
    // Reject non-24h or out-of-range strings (e.g. "25:00" or "9:00") so invalid times never skew slot math
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(trimmed)) return null;
    const [hh, mm] = trimmed.split(':');
    return Number(hh) * 60 + Number(mm);
  }

  generate(events = [], overrideOptions = {}) {
    // Fail fast on empty input so callers don't mistake an empty run for a valid timetable
    if (!Array.isArray(events) || events.length === 0) {
      throw new Error('No events provided for timetable generation.');
    }

    // Fresh ResourceEngine per generate() call so stale bookings from previous runs don't leak
    this.resourceEngine = new ResourceEngine();

    // Case-insensitive match prevents "lab 1" and "Lab 1" from being treated as two separate rooms
    const canonicalVenue = (venue) => {
      if (!venue) return '';
      const trimmed = String(venue).trim();
      const match = this.venues.find((v) => v.toLowerCase() === trimmed.toLowerCase());
      return match || trimmed;
    };

    // Lowercase key normalization ensures venue/date lookups are case-insensitive in E2
    const getResourceKey = (date, venue) =>
      `venue:::${String(date).trim().toLowerCase()}:::${String(venue).trim().toLowerCase()}`;

    const getBookings = (date, venue) => {
      // Lazily register the venue-date resource in E2 if not seen yet, then return its booking list
      const key = getResourceKey(date, venue);
      if (!this.resourceEngine.resources.has(key)) {
        this.resourceEngine.addResource(key);
      }
      return this.resourceEngine.resources.get(key).bookings;
    };

    const getJudgeResourceKey = (date, judgeId) =>
      `judge:::${String(date).trim().toLowerCase()}:::${String(judgeId).trim().toLowerCase()}`;

    const getJudgeBookings = (date, judgeId) => {
      // Lazily register the judge-date resource in E2 and return their booking list
      const key = getJudgeResourceKey(date, judgeId);
      if (!this.resourceEngine.resources.has(key)) {
        this.resourceEngine.addResource(key);
      }
      return this.resourceEngine.resources.get(key).bookings;
    };

    // Accumulators for scheduled entries, unplaced events, and conflict resolution logs
    const entries = [];
    const unscheduled = [];
    const conflictsResolved = [];
    const venuesInUse = new Set();
    const datesInUse = new Set();
    const eventNameById = new Map(events.map((e) => [e.id, e.name]));

    // Schedule events with explicit start times first, and longer events before shorter ones
    // so tight/large blocks get placed before smaller flexible events fragment the day
    const sortedEvents = [...events].sort((a, b) => {
      const startA = TimetableEngine.parseTimeToMinutes(a.preferredStartTime);
      const startB = TimetableEngine.parseTimeToMinutes(b.preferredStartTime);
      if (startA !== null && startB !== null && startA !== startB) {
        return startA - startB;
      }
      const durA = Number(a.durationMinutes) || ((a.durationHours || 1) * 60);
      const durB = Number(b.durationMinutes) || ((b.durationHours || 1) * 60);
      return durB - durA;
    });

    for (const ev of sortedEvents) {
      // Normalize duration to minutes (supporting either durationMinutes or durationHours)
      const duration = Number(ev.durationMinutes) ||
        (ev.durationHours ? Math.round(Number(ev.durationHours) * 60) : 60);

      // Extract event preferences for date, venue, and start time
      const rawDate = ev.preferredDate ? String(ev.preferredDate).trim() : '';
      const preferredDate = this.normalizeDate(rawDate);
      const rawVenue = ev.preferredVenue ? String(ev.preferredVenue).trim() : '';
      const preferredVenue = canonicalVenue(rawVenue);
      const preferredStartMinutes = TimetableEngine.parseTimeToMinutes(ev.preferredStartTime);

      // Keep the requested date fixed if specified, but allow fallback to other venues on that date
      // so a same-venue clash resolves on the same day instead of silently moving dates
      const targetDates = preferredDate ? [preferredDate] : this.days;
      const targetVenues = preferredVenue
        ? [preferredVenue, ...this.venues.filter((v) => v.toLowerCase() !== preferredVenue.toLowerCase())]
        : this.venues;

      // Build ordered (date, venue) candidate pairs to try in priority order
      const candidates = [];
      for (const d of targetDates) {
        for (const v of targetVenues) {
          candidates.push({ date: d, venue: v });
        }
      }

      let placed = false;
      const rawNeededJudges = Number(ev.judgesRequired) || 0;
      // Cap required judges at total pool size so an event isn't impossible if pool is smaller
      const neededJudges = Math.min(rawNeededJudges, this.judges.length);

      for (const { date, venue } of candidates) {
        const bookings = getBookings(date, venue);
        const sortedBookings = [...bookings].sort((a, b) => a.start - b.start);

        // Start searching from preferred start time, or default opening time (09:00)
        let cursor = preferredStartMinutes !== null ? preferredStartMinutes : this.dayStart;
        let slotStart = null;
        let slotEnd = null;
        let assignedJudges = [];

        while (true) {
          // Re-scan sorted bookings whenever cursor jumps, because advancing past one booking
          // might push [cursor, cursor + duration] into the next booking on the same day
          let movedForVenue = true;
          while (movedForVenue) {
            movedForVenue = false;
            for (const b of sortedBookings) {
              if (cursor < b.end && b.start < cursor + duration) {
                // Jump past the conflicting booking plus the inter-event buffer (setup/cleanup gap)
                cursor = Math.max(cursor, b.end + this.bufferMinutes);
                movedForVenue = true;
              }
            }
          }

          // Standard day ends at 22:00 (10 PM). Long events starting at dayStart may expand if needed.
          const effectiveDayEnd = cursor === this.dayStart
            ? Math.max(this.standardDayEnd, cursor + duration)
            : this.standardDayEnd;

          // If the event would run past closing time, abandon this venue/date candidate
          if (cursor + duration > effectiveDayEnd) {
            break;
          }

          // Check judge availability during [cursor, cursor + duration]
          const availableJudges = [];
          const busyJudgeEnds = [];
          for (const j of this.judges) {
            const jBookings = getJudgeBookings(date, j.id);
            const clash = this.resourceEngine.overlaps(jBookings, cursor, cursor + duration);
            if (!clash) {
              availableJudges.push(j);
            } else {
              busyJudgeEnds.push(clash.end);
            }
          }

          // If enough judges are free, we found a valid conflict-free slot
          if (availableJudges.length >= neededJudges) {
            slotStart = cursor;
            slotEnd = cursor + duration;
            assignedJudges = availableJudges.slice(0, neededJudges);
            break;
          }

          // Jump to the earliest busy judge's end time (+ buffer) instead of stepping minute-by-minute
          // because no new judge can become available before then
          if (busyJudgeEnds.length === 0) {
            break;
          }
          cursor = Math.min(...busyJudgeEnds) + this.bufferMinutes;
        }

        if (slotStart !== null) {
          const chosenVenue = canonicalVenue(venue);
          const origDate = preferredDate || this.days[0];
          const origVenue = preferredVenue || this.venues[0];
          const origStart = preferredStartMinutes !== null ? preferredStartMinutes : this.dayStart;

          // Detect if we had to move the event away from its requested venue, time, or date
          const venueChanged = Boolean(preferredVenue && chosenVenue.toLowerCase() !== preferredVenue.toLowerCase());
          const timeChanged = Boolean(preferredStartMinutes !== null && slotStart !== preferredStartMinutes);
          const dateChanged = Boolean(preferredDate && date !== preferredDate);

          if (venueChanged || timeChanged || dateChanged) {
            // Identify which existing events caused the venue clash at the originally requested slot
            const origVenueBookings = getBookings(origDate, origVenue).filter(
              (b) => b.eventId !== ev.id && b.start < origStart + duration && origStart < b.end,
            );
            const venueClashNames = [...new Set(origVenueBookings.map((b) => eventNameById.get(b.eventId)).filter(Boolean))];

            // Check if judge unavailability at the requested slot forced the shift
            let busyJudgesAtOrig = 0;
            const judgeClashSet = new Set();
            for (const j of this.judges) {
              const jClash = this.resourceEngine.overlaps(
                getJudgeBookings(origDate, j.id).filter((b) => b.eventId !== ev.id),
                origStart,
                origStart + duration,
              );
              if (jClash) {
                busyJudgesAtOrig += 1;
                const cName = eventNameById.get(jClash.eventId);
                if (cName) judgeClashSet.add(cName);
              }
            }
            const judgeClashNames = [...judgeClashSet];

            // Classify the conflict type and record the human-readable resolution summary
            let conflictType = 'Schedule Conflict';
            let conflictingWith = [];
            if (venueClashNames.length > 0) {
              conflictType = venueChanged ? 'Venue Conflict' : 'Venue & Timing Conflict';
              conflictingWith = venueClashNames;
            } else if (neededJudges > 0 && (this.judges.length - busyJudgesAtOrig) < neededJudges) {
              conflictType = 'Judge Pool Conflict';
              conflictingWith = judgeClashNames;
            } else if (venueChanged) {
              conflictType = 'Venue Conflict';
            }

            let resolution;
            if (venueChanged && timeChanged) {
              resolution = `Relocated from ${preferredVenue} to ${chosenVenue} and shifted to ${TimetableEngine.toHHMM(slotStart)}–${TimetableEngine.toHHMM(slotEnd)} on ${date}.`;
            } else if (venueChanged) {
              resolution = `Relocated from ${preferredVenue} to ${chosenVenue} (${TimetableEngine.toHHMM(slotStart)}–${TimetableEngine.toHHMM(slotEnd)} on ${date}).`;
            } else {
              resolution = `Shifted time slot from ${TimetableEngine.toHHMM(origStart)} to ${TimetableEngine.toHHMM(slotStart)}–${TimetableEngine.toHHMM(slotEnd)} in ${chosenVenue} on ${date}.`;
            }

            conflictsResolved.push({
              eventId: ev.id,
              eventName: ev.name,
              conflictType,
              requested: {
                date: origDate,
                venue: preferredVenue || '(any)',
                startTime: TimetableEngine.toHHMM(origStart),
              },
              resolved: {
                date,
                venue: chosenVenue,
                startTime: TimetableEngine.toHHMM(slotStart),
                endTime: TimetableEngine.toHHMM(slotEnd),
              },
              conflictingWith,
              resolution,
            });
          }

          // Reserve venue in E2
          bookings.push({
            eventId: ev.id,
            start: slotStart,
            end: slotEnd,
            state: 'RESERVED',
          });

          // Reserve judges in E2 to ensure no judge is double-booked
          for (const j of assignedJudges) {
            const jBookings = getJudgeBookings(date, j.id);
            jBookings.push({
              eventId: ev.id,
              start: slotStart,
              end: slotEnd,
              state: 'RESERVED',
            });
          }

          venuesInUse.add(chosenVenue);
          datesInUse.add(date);

          const assignedJudgeIds = assignedJudges.map((j) => j.id);
          const assignedJudgeNames = assignedJudges.map((j) => j.name);

          // Store assigned judges back on the event object and append final timetable entry
          ev.assignedJudges = assignedJudgeIds;
          ev.assignedJudgeNames = assignedJudgeNames;

          entries.push({
            eventId: ev.id,
            name: ev.name,
            type: ev.type,
            venue: chosenVenue,
            date,
            startTime: TimetableEngine.toHHMM(slotStart),
            endTime: TimetableEngine.toHHMM(slotEnd),
            start: TimetableEngine.toHHMM(slotStart),
            end: TimetableEngine.toHHMM(slotEnd),
            startMinutes: slotStart,
            endMinutes: slotEnd,
            durationMinutes: duration,
            durationHours: Number((duration / 60).toFixed(1)),
            judges: rawNeededJudges,
            assignedJudges: assignedJudgeIds,
            assignedJudgeNames: assignedJudgeNames,
            resources: ev.resourcesRequired || '',
          });

          placed = true;
          break;
        }
      }

      // Record unplaced events so the caller knows why they couldn't be scheduled
      if (!placed) {
        unscheduled.push({
          eventId: ev.id,
          name: ev.name,
          reason: 'No available venue or required judges free within designated hours.',
        });
      }
    }

    // Sort final timetable chronologically by date, then by start time
    entries.sort((a, b) => (a.date === b.date ? a.startMinutes - b.startMinutes : a.date.localeCompare(b.date)));

    return {
      version: 0,
      published: false,
      entries,
      unscheduled,
      conflictsResolved,
      stats: {
        totalEvents: events.length,
        scheduledCount: entries.length,
        unscheduledCount: unscheduled.length,
        conflictsResolvedCount: conflictsResolved.length,
        venuesUsed: Array.from(venuesInUse),
        datesUsed: Array.from(datesInUse),
      },
      engine: 'E1 Timetable Generation Engine (powered by E2 ResourceEngine)',
      summary: `E1 Engine scheduled ${entries.length} of ${events.length} event(s) across ${venuesInUse.size} venue(s) with 0 double-bookings (${conflictsResolved.length} conflict(s) automatically resolved).`,
      generatedAt: new Date().toISOString(),
    };
  }
}

// Convenience wrapper that instantiates TimetableEngine and runs generate() in one call
function generateTimetable(events, options) {
  const engine = new TimetableEngine(options);
  return engine.generate(events);
}

module.exports = {
  TimetableEngine,
  generateTimetable,
  DEFAULT_VENUES,
  DEFAULT_DAYS,
  DEFAULT_JUDGES,
};
