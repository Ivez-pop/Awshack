import { loadConfig } from '@cep/config';
import { buildApp } from './app';
import { compose } from './compose';
import type { ReadinessCheck } from './platform/auth';
import { createPgDb } from './platform/pg';

const config = loadConfig();
const readiness: ReadinessCheck[] = [];
let closeDb: (() => Promise<void>) | undefined;

if (config.DATABASE_URL) {
  const { db, close } = createPgDb(config.DATABASE_URL);
  closeDb = close;
  readiness.push({ name: 'database', run: async () => { await db.query('select 1'); } });
}

const composed = compose(config);
const app = await buildApp({ config, readiness, ...composed });
if (!composed.auth) app.log.warn('AWS settings incomplete: no AuthProvider configured, protected routes will reject all requests.');

const stop = async () => { await app.close(); await closeDb?.(); process.exit(0); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);

await app.listen({ host: config.API_HOST, port: config.API_PORT });
