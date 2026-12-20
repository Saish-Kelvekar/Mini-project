// Server-side validation for the event proposal form (FR-01). Returns field-level errors.
const EVENT_TYPES = ['technical', 'cultural', 'academic', 'extracurricular'];

function validateEvent(body = {}) {
  const errors = {};
  // Validate event title (3–100 chars) and category type
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 3 || name.length > 100) errors.name = 'Enter a name between 3 and 100 characters.';

  if (!EVENT_TYPES.includes(body.type)) errors.type = `Choose one of: ${EVENT_TYPES.join(', ')}.`;

  // Synchronize durationMinutes and durationHours so either field from the client works seamlessly
  // without rounding drift between E4 forms (hours) and E1 scheduler (minutes).
  let durationMinutes = Number(body.durationMinutes);
  let durationHours = Number(body.durationHours);
  if (isNaN(durationHours) && !isNaN(durationMinutes)) {
    durationHours = Number((durationMinutes / 60).toFixed(2));
  } else if (!isNaN(durationHours) && isNaN(durationMinutes)) {
    durationMinutes = Math.round(durationHours * 60);
  }

  // Enforce duration bounds (15 minutes to 24 hours)
  if (isNaN(durationMinutes) || durationMinutes < 15 || durationMinutes > 1440) {
    errors.durationMinutes = 'Enter a whole number of minutes between 15 and 1440.';
    errors.durationHours = 'Enter duration in hours between 0.5 and 24.';
  }

  // Validate judge count (0–10 integer)
  const judges = Number(body.judgesRequired);
  if (!Number.isInteger(judges) || judges < 0 || judges > 10)
    errors.judgesRequired = 'Enter a whole number of judges between 0 and 10.';

  // Validate optional preferred venue, date (YYYY-MM-DD), start time (HH:MM), and resources
  const venue = typeof body.preferredVenue === 'string' ? body.preferredVenue.trim() : '';
  if (venue.length > 80) errors.preferredVenue = 'Venue must be 80 characters or fewer.';

  const date = typeof body.preferredDate === 'string' ? body.preferredDate.trim() : '';
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) errors.preferredDate = 'Use the format YYYY-MM-DD.';
  // Optional start time for the event (HH:MM 24h)
  const startTime = typeof body.preferredStartTime === 'string' ? body.preferredStartTime.trim() : '';
  if (startTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(startTime)) errors.preferredStartTime = 'Use 24‑hour format HH:MM.';

  const resources = typeof body.resourcesRequired === 'string' ? body.resourcesRequired.trim() : '';
  if (resources.length > 500) errors.resourcesRequired = 'Resources description must be 500 characters or fewer.';

  // Return sanitized event fields alongside validation status
  const value = { name, type: body.type, durationMinutes, durationHours, judgesRequired: judges,
                  preferredVenue: venue, preferredDate: date, preferredStartTime: startTime,
                  resourcesRequired: resources };
  return { errors, value, ok: Object.keys(errors).length === 0 };
}

module.exports = { validateEvent, EVENT_TYPES };
