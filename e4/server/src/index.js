const { createApp } = require('./app');
const PORT = process.env.PORT || 4000;
createApp({ seed: true }).listen(PORT, () => console.log(`E4 API listening on http://localhost:${PORT}`));
