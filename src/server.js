import { loadConfig } from './config/env.js';
import { initDatabase } from './db/database.js';
import { createApp } from './app.js';

const config = loadConfig();
const db = initDatabase(config.dbPath);
const app = createApp({ db, config });

const server = app.listen(config.port, () => {
  console.log(`Vehicle Management System API listening on http://localhost:${config.port}`);
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down...`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
