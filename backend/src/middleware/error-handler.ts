import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../shared';
import type { ErrorCode } from '../shared/validation';

const body = (req: FastifyRequest, code: ErrorCode, message: string, details?: unknown) => ({
  error: { code, message, ...(details === undefined ? {} : { details }), requestId: req.id },
});

/** One error shape for every failure. Internal errors are logged in full and returned without detail. */
export function errorHandler(err: FastifyError | AppError, req: FastifyRequest, reply: FastifyReply) {
  if (err instanceof AppError) {
    return reply.status(err.status).send(body(req, err.code, err.message, err.details));
  }
  const status = (err as FastifyError).statusCode;
  if (status === 429) return reply.status(429).send(body(req, 'RATE_LIMITED', 'Too many requests.'));
  if (status && status >= 400 && status < 500) {
    // malformed JSON, payload too large, unsupported media type ...
    return reply.status(status).send(body(req, 'VALIDATION_FAILED', 'The request could not be processed.'));
  }
  req.log.error({ err }, 'unhandled error');
  return reply.status(500).send(body(req, 'INTERNAL', 'Internal server error.'));
}

export const notFoundHandler = (req: FastifyRequest, reply: FastifyReply) =>
  reply.status(404).send(body(req, 'NOT_FOUND', `Route ${req.method} ${req.url.split('?')[0]} does not exist.`));
