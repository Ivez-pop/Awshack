import { describe, expect, it } from 'vitest';
import { createRepeatFilter } from '../src/lib/repeat-filter';

describe('createRepeatFilter', () => {
  const make = () => { let t = 0; const f = createRepeatFilter(3000, () => t); return { f, at: (ms: number) => { t = ms; } }; };

  it('processes the first read and ignores repeats while the code stays in view, however long', () => {
    const { f, at } = make();
    expect(f('A')).toBe(true);
    for (let ms = 125; ms <= 10_000; ms += 125) { at(ms); expect(f('A')).toBe(false); }
  });
  it('processes a different payload immediately, even while another is in view', () => {
    const { f, at } = make();
    expect(f('A')).toBe(true);
    at(100); expect(f('B')).toBe(true);
    at(200); expect(f('A')).toBe(false);
    at(300); expect(f('B')).toBe(false);
  });
  it('processes the same payload again only after 3 s out of view', () => {
    const { f, at } = make();
    expect(f('A')).toBe(true);
    at(2999); expect(f('A')).toBe(false); // 2.999 s since last read: still ignored (and extends the quiet period)
    at(2999 + 2999); expect(f('A')).toBe(false);
    at(2999 + 2999 + 3000); expect(f('A')).toBe(true);
  });
});
