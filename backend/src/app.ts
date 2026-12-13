import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import type { Config } from './config';
import type { HandlerMap } from './shared';
import { domainHandlers, platformHandlers } from './modules/handlers';
import { modules } from './modules';
import { noAuthProvider } from './middleware/auth';
import type { AuthProvider, OwnershipResolver, ReadinessCheck } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { registerModules } from './middleware/register-routes';

export interface AppDeps {
  config: Config;
  auth?: AuthProvider;
  ownership?: OwnershipResolver;
  readiness?: ReadinessCheck[];
  /** Extra/overriding handlers; used by tests. */
  handlers?: HandlerMap;
  validateResponses?: boolean;
}

export async function buildApp({ config, auth = noAuthProvider, ownership, readiness = [], handlers = {}, validateResponses = false }: AppDeps) {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    },
    genReqId: () => randomUUID(), // never trust a client-supplied request id
    trustProxy: config.TRUST_PROXY,
    bodyLimit: 1_048_576,
  });

  await app.register(helmet);
  await app.register(cors, { origin: config.CORS_ORIGINS, credentials: false });
  await app.register(rateLimit, { max: config.RATE_LIMIT_MAX, timeWindow: config.RATE_LIMIT_WINDOW_SECONDS * 1000 });
  app.addHook('onSend', async (req, reply) => { reply.header('x-request-id', req.id); });
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);

  registerModules(app, modules, { auth, ownership, handlers: { ...domainHandlers, ...platformHandlers(readiness), ...handlers }, validateResponses });
  return app;
}
