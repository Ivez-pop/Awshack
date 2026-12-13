import type { Db } from '../../database/types';
import { decodeCursor, encodeCursor } from '../../shared/cursor';

/**
 * Keyset page, newest first. `inner` is a SELECT exposing `id` (uuid) and `sk_ts` (timestamptz, the sort key) and using
 * $1..$n of `params`. The cursor carries the last row's (sk_ts, id); an invalid cursor answers 400 (shared/cursor.ts).
 */
export async function keysetPage<R extends { id: string }>(db: Db, inner: string, params: unknown[], cursor: string | undefined, limit: number) {
  const c = decodeCursor(cursor);
  const n = params.length;
  const { rows } = await db.query<R & { sk: string }>(
    `SELECT x.*, x.sk_ts::text AS sk FROM (${inner}) x
      WHERE $${n + 1}::timestamptz IS NULL OR (x.sk_ts, x.id) < ($${n + 1}::timestamptz, $${n + 2}::uuid)
      ORDER BY x.sk_ts DESC, x.id DESC LIMIT $${n + 3}`,
    [...params, c?.[0] ?? null, c?.[1] ?? null, limit + 1]);
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return { items, nextCursor: rows.length > limit && last ? encodeCursor([last.sk, last.id]) : null };
}

/** Sort key that lists pinned rows first (by pin time), then the rest by creation: pinned keys are shifted 1000 years ahead. */
export const pinnedFirst = (alias: string) => `CASE WHEN ${alias}.pinned_at IS NOT NULL THEN ${alias}.pinned_at + interval '1000 years' ELSE ${alias}.created_at END`;
