import { describe, expect, it } from 'vitest';
import { MAX_PARTICIPANT_ROWS, parseCsv, parseParticipants } from '../../src/shared/aws/participants-csv';

describe('parseCsv', () => {
  it('handles quotes, embedded commas/newlines, CRLF and BOM', () => {
    expect(parseCsv('﻿a,b\r\n"x, y","say ""hi"""\r\n"l1\nl2",z\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"'], ['l1\nl2', 'z']]);
  });
  it('skips blank lines', () => {
    expect(parseCsv('a,b\n\n1,2\n')).toEqual([['a', 'b'], ['1', '2']]);
  });
});

describe('parseParticipants', () => {
  it('accepts any column order, normalises email case, reports bad and duplicate rows with line numbers', () => {
    const r = parseParticipants('Name,Email\nAsha Rao,Asha@Example.edu\nBad,not-an-email\n,x@example.edu\nAsha Again,asha@example.edu\n');
    expect(r.valid).toEqual([{ email: 'asha@example.edu', name: 'Asha Rao', row: 2 }]);
    expect(r.errors.map((e) => e.row)).toEqual([3, 4, 5]);
    expect(r.errors[2]!.message).toMatch(/duplicate/);
  });
  it('requires the header and enforces the row cap', () => {
    expect(() => parseParticipants('foo,bar\n1,2')).toThrow(/header/);
    const many = 'email,name\n' + Array.from({ length: MAX_PARTICIPANT_ROWS + 1 }, (_, i) => `u${i}@example.edu,U${i}`).join('\n');
    expect(() => parseParticipants(many)).toThrow(/more than/);
  });
});
