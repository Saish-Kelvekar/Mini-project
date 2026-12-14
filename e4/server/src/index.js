const { createApp } = require('./app');
const { createPgPersistence } = require('./pgStore');

const PORT = process.env.PORT || 4000;

async function start() {
  const pg = createPgPersistence();
  let initialState = null;
  let usePg = false;

  try {
    await pg.init();
    initialState = await pg.loadState();
    usePg = true;
    console.log(
      `Connected to PostgreSQL (${process.env.DB_NAME || 'event_timetable'}) — ${
        initialState ? `loaded ${initialState.events?.length || 0} persisted event(s)` : 'seeding initial dataset'
      }.`,
    );
  } catch (err) {
    console.warn(`[pgStore] PostgreSQL unavailable (${err.message}); falling back to in-memory store.`);
  }

  const app = createApp({
    seed: !initialState,
    initialState: initialState || undefined,
    pg: usePg ? pg : null,
  });

  app.listen(PORT, () => console.log(`E4 API listening on http://localhost:${PORT}`));
}

start();
