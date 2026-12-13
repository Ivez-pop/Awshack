import { describe, expect, it } from 'vitest';
import { buildTicketMime } from '../../../src/modules/ticketing/mime';

const base = { from: 'tickets@example.edu', to: 'asha@example.edu', recipientName: 'Asha', eventTitle: 'Demo Day', ticketId: 'T-1', qrPng: Buffer.from('PNGDATA'), boundary: 'B' };

describe('buildTicketMime', () => {
  it('produces multipart/related with the QR as an inline image', () => {
    const m = buildTicketMime(base);
    expect(m).toContain('Content-Type: multipart/related; boundary="B"');
    expect(m).toContain('Content-ID: <qr>');
    expect(m).toContain(Buffer.from('PNGDATA').toString('base64'));
  });
  it('cannot be header-injected through the event title or recipient name', () => {
    const m = buildTicketMime({ ...base, eventTitle: 'Demo\r\nBcc: evil@example.com', recipientName: 'A\r\nBcc: x@example.com' });
    expect(m.split('\r\n').some((l) => l.startsWith('Bcc:'))).toBe(false);
  });
  it('rejects malformed addresses', () => {
    expect(() => buildTicketMime({ ...base, to: 'a@example.com\r\nBcc: b@example.com' })).toThrow();
  });
  it('escapes HTML in user-controlled text and encodes non-ASCII subjects', () => {
    const m = buildTicketMime({ ...base, eventTitle: '<script>x</script> Fête' });
    const html = Buffer.from(m.split('Content-Type: text/html; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n')[1]!.split('\r\n--')[0]!.replace(/\r\n/g, ''), 'base64').toString();
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(m).toMatch(/Subject: =\?UTF-8\?B\?/);
  });
});
