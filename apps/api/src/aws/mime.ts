// Builds the ticket email as raw MIME (multipart/related: HTML + inline QR PNG). Raw is needed for an inline image with SES.
const CTRL = /[\r\n\u0000-\u001f\u007f]/g;
const clean = (s: string) => s.replace(CTRL, ' ').trim();
const hdr = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const wrap = (b64: string) => b64.replace(/(.{76})/g, '$1\r\n');

export function buildTicketMime(i: { from: string; to: string; recipientName: string; eventTitle: string; ticketId: string; qrPng: Buffer; boundary?: string }): string {
  for (const a of [i.from, i.to]) if (!/^[^\s<>"',;\\]+@[^\s<>"',;\\]+$/.test(a)) throw new Error('invalid email address');
  const b = i.boundary ?? `b_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  const title = clean(i.eventTitle);
  const name = clean(i.recipientName);
  const html = `<p>Hello ${esc(name)},</p><p>Your ticket for <strong>${esc(title)}</strong>. Show this QR code at the gate.</p>` +
    `<p><img src="cid:qr" alt="Ticket QR code" width="360" height="360"></p><p>Ticket ID: ${esc(i.ticketId)}</p>`;
  const text = `Hello ${name},\r\nYour ticket for ${title} is attached as a QR code image. Ticket ID: ${i.ticketId}\r\n`;
  return [
    `From: ${i.from}`, `To: ${i.to}`, `Subject: ${hdr(`Your ticket: ${title}`)}`, 'MIME-Version: 1.0',
    `Content-Type: multipart/related; boundary="${b}"`, '',
    `--${b}`, 'Content-Type: multipart/alternative; boundary="alt_' + b + '"', '',
    `--alt_${b}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap(Buffer.from(text).toString('base64')),
    `--alt_${b}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap(Buffer.from(html).toString('base64')),
    `--alt_${b}--`,
    `--${b}`, 'Content-Type: image/png', 'Content-Transfer-Encoding: base64', 'Content-ID: <qr>', 'Content-Disposition: inline; filename="ticket.png"', '', wrap(i.qrPng.toString('base64')),
    `--${b}--`, '',
  ].join('\r\n');
}
