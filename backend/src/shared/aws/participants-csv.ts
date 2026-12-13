import { z } from 'zod';

export const MAX_PARTICIPANT_ROWS = 200; // one Lambda invocation signs and emails every row (see SAM Timeout)

/** RFC 4180-style parser: quoted fields, escaped quotes, CRLF/LF. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false;
  const t = text.replace(/^﻿/, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!;
    if (quoted) {
      if (c === '"' && t[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && t[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field || row.length) { row.push(field); if (row.some((x) => x.trim())) rows.push(row); }
  return rows;
}

const RowSchema = z.object({ email: z.email().max(254), name: z.string().trim().min(1).max(100) });

export function parseParticipants(csv: string) {
  const rows = parseCsv(csv);
  const header = rows[0]?.map((h) => h.trim().toLowerCase()) ?? [];
  const ei = header.indexOf('email'), ni = header.indexOf('name');
  if (ei < 0 || ni < 0) throw new Error('CSV header must contain "email" and "name"');
  if (rows.length - 1 > MAX_PARTICIPANT_ROWS) throw new Error(`CSV has more than ${MAX_PARTICIPANT_ROWS} rows`);
  const valid: { email: string; name: string; row: number }[] = [];
  const errors: { row: number; message: string }[] = [];
  const seen = new Set<string>();
  rows.slice(1).forEach((r, idx) => {
    const row = idx + 2; // 1-based including header
    const p = RowSchema.safeParse({ email: r[ei]?.trim().toLowerCase(), name: r[ni] });
    if (!p.success) return void errors.push({ row, message: p.error.issues[0]?.message ?? 'invalid row' });
    if (seen.has(p.data.email)) return void errors.push({ row, message: 'duplicate email in file' });
    seen.add(p.data.email);
    valid.push({ ...p.data, row });
  });
  return { valid, errors };
}
