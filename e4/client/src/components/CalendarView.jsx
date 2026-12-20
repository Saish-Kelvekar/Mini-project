import { useEffect, useMemo, useState } from 'react';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function extractIsoDate(raw) {
  // Pull the YYYY-MM-DD prefix out of strings like "2026-11-20 (Day 1)"
  if (!raw) return '';
  const m = String(raw).match(/\d{4}-\d{2}-\d{2}/);
  return m ? m[0] : '';
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export default function CalendarView({ entries = [], showResources = true }) {
  // Group timetable entries by ISO date and sort each day's events chronologically
  const byDate = useMemo(() => {
    const map = {};
    for (const en of entries) {
      const iso = extractIsoDate(en.date);
      if (!iso) continue;
      if (!map[iso]) map[iso] = [];
      map[iso].push(en);
    }
    for (const iso of Object.keys(map)) {
      map[iso].sort((a, b) => (a.startMinutes ?? 0) - (b.startMinutes ?? 0));
    }
    return map;
  }, [entries]);

  const sortedDates = useMemo(() => Object.keys(byDate).sort(), [byDate]);
  const initialIso = sortedDates[0] || new Date().toISOString().slice(0, 10);

  const [cursor, setCursor] = useState(() => {
    const [y, m] = initialIso.split('-').map(Number);
    return { year: y, month: m - 1 };
  });
  const [selectedDate, setSelectedDate] = useState(initialIso);

  // Snap calendar view to the first scheduled fest date if current selection has no events
  useEffect(() => {
    if (sortedDates.length && !sortedDates.includes(selectedDate)) {
      const first = sortedDates[0];
      const [y, m] = first.split('-').map(Number);
      setCursor({ year: y, month: m - 1 });
      setSelectedDate(first);
    }
  }, [sortedDates, selectedDate]);

  // Build 7-column calendar cells (leading blanks + days of month + trailing blanks)
  const { year, month } = cursor;
  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const cells = [];
  for (let i = 0; i < firstWeekday; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1) {
    const iso = `${year}-${pad2(month + 1)}-${pad2(d)}`;
    cells.push({ day: d, iso, events: byDate[iso] || [] });
  }
  while (cells.length % 7 !== 0) cells.push(null);

  const shiftMonth = (delta) => {
    const next = new Date(year, month + delta, 1);
    setCursor({ year: next.getFullYear(), month: next.getMonth() });
  };

  const jumpToFirstEvent = () => {
    if (!sortedDates.length) return;
    const first = sortedDates[0];
    const [y, m] = first.split('-').map(Number);
    setCursor({ year: y, month: m - 1 });
    setSelectedDate(first);
  };

  const selectedEvents = byDate[selectedDate] || [];

  return (
    <div className="cal-wrap">
      <div className="cal-head">
        <div className="cal-nav">
          <button type="button" className="sm" onClick={() => shiftMonth(-1)} aria-label="Previous month">‹ Prev</button>
          <h3>{MONTHS[month]} {year}</h3>
          <button type="button" className="sm" onClick={() => shiftMonth(1)} aria-label="Next month">Next ›</button>
        </div>
        {sortedDates.length > 0 && (
          <div className="cal-legend">
            <button type="button" className="sm" onClick={jumpToFirstEvent}>
              Jump to Fest ({sortedDates[0]})
            </button>
          </div>
        )}
      </div>

      <div className="cal-grid" role="grid" aria-label="Fest Event Calendar">
        {WEEKDAYS.map((w) => (
          <div key={w} className="cal-weekday">{w}</div>
        ))}
        {cells.map((cell, idx) => {
          if (!cell) return <div key={`empty-${idx}`} className="cal-cell cal-empty" />;
          const isSelected = cell.iso === selectedDate;
          const hasEvents = cell.events.length > 0;
          return (
            <button
              type="button"
              key={cell.iso}
              onClick={() => setSelectedDate(cell.iso)}
              className={`cal-cell ${hasEvents ? 'cal-has' : ''} ${isSelected ? 'cal-selected' : ''}`}
            >
              <span className="cal-daynum">{cell.day}</span>
              <div className="cal-pills">
                {cell.events.map((ev) => (
                  <span key={ev.eventId} className={`cal-pill t-${ev.type || 'technical'}`} title={`${ev.start}–${ev.end} ${ev.name} (${ev.venue})`}>
                    {ev.start} {ev.name}
                  </span>
                ))}
              </div>
            </button>
          );
        })}
      </div>

      <div className="cal-agenda">
        <h4>Schedule for {selectedDate} ({selectedEvents.length} event{selectedEvents.length === 1 ? '' : 's'})</h4>
        {selectedEvents.length === 0 ? (
          <p className="muted">No events scheduled on this date. Select a highlighted date on the calendar.</p>
        ) : (
          <div className="cal-cards">
            {selectedEvents.map((en) => (
              <div key={en.eventId} className="cal-card">
                <div className="cal-card-time">{en.start} – {en.end}</div>
                <div className="cal-card-body">
                  <div className="cal-card-title">
                    <strong>{en.name}</strong>
                    {en.type && <span className={`cal-tag t-${en.type}`}>{en.type}</span>}
                  </div>
                  <div className="cal-card-meta">
                    <span><strong>Venue:</strong> {en.venue}</span>
                    <span>
                      <strong>Judges:</strong>{' '}
                      {en.assignedJudgeNames?.length ? en.assignedJudgeNames.join(', ') : `${en.judges || 0} required`}
                    </span>
                    {showResources && (
                      <span><strong>Resources:</strong> {en.resources || '—'}</span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
