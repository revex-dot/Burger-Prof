'use strict';

const { loadConfig } = require('./config');
const { openDb } = require('./db');
const { createPush } = require('./push');
const { createApp } = require('./app');

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const db = openDb(config.dbPath);
const push = createPush({
  db,
  vapid: { subject: config.vapidSubject, publicKey: config.vapidPublicKey, privateKey: config.vapidPrivateKey },
});
const { app, orders } = createApp({ config, db, push });

// Takarító: induláskor és óránként. A telefon és a cím a lezárás után 24 órával törlődik.
function runCleanup() {
  try {
    const r = orders.cleanup(Date.now());
    if (r.closedStale || r.scrubbed) console.log(`takarítás: ${r.scrubbed} rendelés törölt adatokkal, ${r.closedStale} lezárva`);
  } catch (err) {
    console.error(`takarítás hiba: ${err.message}`);
  }
}
runCleanup();
setInterval(runCleanup, 60 * 60 * 1000).unref();

const server = app.listen(config.port, '0.0.0.0', () => console.log(`Burgerprof rendelés-átadó fut: :${config.port}`));
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => server.close(() => { db.close(); process.exit(0); }));
}
