import { AppError } from './errors';

export const encodeCursor = (parts: readonly string[]) => Buffer.from(JSON.stringify(parts)).toString('base64url');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PG_TIMESTAMP = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)$/;
/** Keyset cursor: [timestamp text, uuid]. Anything else is a client error, never passed to the database. */
export const decodeCursor = (c: string | undefined): [string, string] | null => {
  if (c === undefined || c === '') return null;
  let v: unknown = null;
  try { v = JSON.parse(Buffer.from(c, 'base64url').toString('utf8')); } catch { /* rejected below */ }
  if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== 'string' || typeof v[1] !== 'string' || !PG_TIMESTAMP.test(v[0]) || !UUID.test(v[1])) {
    throw new AppError('VALIDATION_FAILED', 'Invalid cursor.');
  }
  return [v[0], v[1]];
};
