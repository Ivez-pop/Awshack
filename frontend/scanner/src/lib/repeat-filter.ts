/**
 * The camera decodes the same QR many times a second. A payload is processed only if it has not been read for `quietMs`:
 * every read, processed or ignored, extends the quiet period, so a code held in front of the lens stays ignored until it has
 * been out of view for `quietMs`. A different payload is always processed at once. Returns true when the read should be processed.
 */
export function createRepeatFilter(quietMs = 3000, now: () => number = Date.now) {
  const lastRead = new Map<string, number>();
  return (payload: string): boolean => {
    const t = now();
    for (const [p, at] of lastRead) if (t - at >= quietMs) lastRead.delete(p);
    const seen = lastRead.has(payload);
    lastRead.set(payload, t);
    return !seen;
  };
}
