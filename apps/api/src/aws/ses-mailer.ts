import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import QRCode from 'qrcode';
import type { TicketMailer } from '@cep/ticketing';
import { buildTicketMime } from './mime';

/** Sends the ticket (QR as inline PNG) through SES. The sender address must be a verified SES identity. */
export class SesTicketMailer implements TicketMailer {
  constructor(private readonly ses: SESv2Client, private readonly from: string) {}
  async sendTicket(i: { to: string; ticketId: string; eventTitle: string; qrToken: string; recipientName?: string }) {
    const qrPng = await QRCode.toBuffer(i.qrToken, { errorCorrectionLevel: 'M', type: 'png', margin: 2, width: 360 });
    const raw = buildTicketMime({ from: this.from, to: i.to, recipientName: i.recipientName ?? '', eventTitle: i.eventTitle, ticketId: i.ticketId, qrPng });
    await this.ses.send(new SendEmailCommand({ Content: { Raw: { Data: Buffer.from(raw) } } }));
  }
}
