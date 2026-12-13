import { SendEmailCommand, type SESv2Client } from '@aws-sdk/client-sesv2';
import type { EmailSender } from './ports';

/** Plain-text email through Amazon SES (the same client and verified sender as ticket emails: SES_FROM_ADDRESS). */
export class SesEmailSender implements EmailSender {
  constructor(private readonly ses: SESv2Client, private readonly from: string) {}

  async send(i: { to: string; subject: string; text: string; html?: string }) {
    const r = await this.ses.send(new SendEmailCommand({
      FromEmailAddress: this.from,
      Destination: { ToAddresses: [i.to] },
      Content: {
        Simple: {
          Subject: { Data: i.subject, Charset: 'UTF-8' },
          Body: { Text: { Data: i.text, Charset: 'UTF-8' }, ...(i.html ? { Html: { Data: i.html, Charset: 'UTF-8' } } : {}) },
        },
      },
    }));
    if (!r.MessageId) throw new Error('SES accepted the request but returned no message id.');
    return { providerMessageId: r.MessageId };
  }
}
