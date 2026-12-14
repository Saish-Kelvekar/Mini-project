const { Pool } = require('pg');

function createPgPersistence(config = {}) {
  const pool = new Pool({
    host: config.host || process.env.DB_HOST || 'localhost',
    port: Number(config.port || process.env.DB_PORT || 5432),
    database: config.database || process.env.DB_NAME || 'event_timetable',
    user: config.user || process.env.DB_USER || 'postgres',
    password: config.password || process.env.DB_PASSWORD || 'postgres',
    max: 5,
  });

  async function init() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS e4_state (
        key TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT now()
      )
    `);
  }

  async function loadState() {
    const { rows } = await pool.query(`SELECT data FROM e4_state WHERE key = 'main'`);
    return rows.length ? rows[0].data : null;
  }

  let saveQueue = Promise.resolve();
  function saveState(state) {
    const snapshot = JSON.stringify({
      events: state.events,
      nextEventId: state.nextEventId,
      timetable: state.timetable,
      audit: state.audit,
      sessions: state.sessions,
      notifications: state.notifications,
      nextNotificationId: state.nextNotificationId,
    });
    saveQueue = saveQueue
      .then(() =>
        pool.query(
          `INSERT INTO e4_state (key, data, updated_at)
           VALUES ('main', $1::jsonb, now())
           ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
          [snapshot],
        ),
      )
      .catch((err) => console.error('[pgStore] Failed to persist state:', err.message));
    return saveQueue;
  }

  function logAuditRow({ action, endpoint, result }) {
    pool
      .query(
        `INSERT INTO audit_log (action, endpoint, result) VALUES ($1, $2, $3)`,
        [String(action || '').slice(0, 100), String(endpoint || '').slice(0, 200), String(result || '').slice(0, 50)],
      )
      .catch(() => {});
  }

  async function close() {
    await saveQueue;
    await pool.end();
  }

  return { pool, init, loadState, saveState, logAuditRow, close };
}

module.exports = { createPgPersistence };
