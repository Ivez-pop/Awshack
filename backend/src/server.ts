import { loadConfig } from './config';
import { buildApp } from './app';
import { compose } from './compose';
import type { ReadinessCheck } from './middleware/auth';
import { createPgDb } from './database/pg';
import type { Db } from './database/types';

async function main() {
  const config = loadConfig();
  const readiness: ReadinessCheck[] = [];
  let closeDb: (() => Promise<void>) | undefined;
  let database: Db | undefined;

  if (config.DATABASE_URL) {
    const { db, close } = createPgDb(config.DATABASE_URL);
    closeDb = close;
    database = db;
    readiness.push({ name: 'database', run: async () => { await db.query('select 1'); } });
  }

  const composed = compose(config, database);
  const app = await buildApp({ config, readiness, ...composed });
  if (!composed.auth) app.log.warn('AWS settings incomplete: no AuthProvider configured, protected routes will reject all requests.');

  // Module 7 background work: outbox events -> notifications, then due emails. SKIP LOCKED makes several instances safe.
  const worker = composed.notificationWorker;
  let busy = false;
  const timer = worker && setInterval(() => {
    if (busy) return;
    busy = true;
    worker.runOnce().catch((err: unknown) => app.log.error({ err }, 'notification worker run failed')).finally(() => { busy = false; });
  }, config.NOTIFICATION_WORKER_INTERVAL_SECONDS * 1000);

  const stop = async () => { if (timer) clearInterval(timer); await app.close(); await closeDb?.(); process.exit(0); };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);

  await app.listen({ host: config.API_HOST, port: config.API_PORT });
}

// Fail with one readable line (bad config, port in use) instead of an unhandled-rejection stack.
main().catch((err: NodeJS.ErrnoException) => {
  console.error(`Failed to start server: ${err.code ? `${err.code}: ` : ''}${err.message}`);
  process.exit(1);
});
