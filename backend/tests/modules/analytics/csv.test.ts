import { describe, expect, it } from 'vitest';
import { toCsv } from '../../../src/modules/analytics/csv';

describe('toCsv', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(toCsv(['name'], [['Rao, Asha'], ['say "hi"'], ['a\nb']])).toBe('name\r\n"Rao, Asha"\r\n"say ""hi"""\r\n"a\nb"\r\n');
  });
  it('neutralises spreadsheet formulas', () => {
    expect(toCsv(['name'], [['=HYPERLINK("http://x")'], ['+1'], ['@cmd']])).toContain("'=HYPERLINK");
    expect(toCsv(['n'], [['-5']])).toBe("n\r\n'-5\r\n");
  });
  it('renders null as an empty cell', () => {
    expect(toCsv(['a', 'b'], [[null, 1]])).toBe('a,b\r\n,1\r\n');
  });
});
