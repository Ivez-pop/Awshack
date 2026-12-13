import type { ErrorCode } from './validation';

const STATUS: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400, UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409,
  UNPROCESSABLE: 422, CAPACITY_FULL: 409, RATE_LIMITED: 429, INTERNAL: 500, NOT_IMPLEMENTED: 501,
};

/** Every expected failure is an AppError; anything else is treated as a bug and reported as INTERNAL. */
export class AppError extends Error {
  readonly status: number;
  constructor(readonly code: ErrorCode, message: string, readonly details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = STATUS[code];
  }
}

export const notImplemented = (operationId: string) =>
  new AppError('NOT_IMPLEMENTED', `Endpoint ${operationId} is not available on this server: it is not implemented, or the AWS services it needs are not configured.`);
