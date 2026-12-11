/**
 * Gmail over SMTP (block 8). A failed send is `permanent` (that address will
 * never take it), `temporary` (try again another run) or `down` (the server or
 * the login failed: nothing else would go either). Error messages carry
 * addresses, so only these words ever leave this file.
 */
import { createTransport } from 'nodemailer';
import type { Email } from './notices.ts';

export type SendResult = 'sent' | 'permanent' | 'temporary' | 'down';

export interface Transport {
  sendMail(message: Record<string, unknown>): Promise<unknown>;
}

export interface Mailer {
  send(to: string, email: Email): Promise<SendResult>;
}

export function classify(error: unknown): Exclude<SendResult, 'sent'> {
  const { code, command, responseCode, response } = (error ?? {}) as Record<string, unknown>;
  // Gmail's daily limit answers 5xx too (5.4.5): the address is fine.
  const limit = typeof response === 'string' && response.includes('5.4.5');
  if (code === 'EENVELOPE' && command === 'RCPT TO' && typeof responseCode === 'number' && responseCode >= 500 && !limit) {
    return 'permanent';
  }
  return code === 'EENVELOPE' || code === 'EMESSAGE' ? 'temporary' : 'down';
}

export function createMailer(options: { user: string; pass: string; transport?: Transport }): Mailer {
  const transport: Transport =
    options.transport ??
    createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: { user: options.user, pass: options.pass },
      connectionTimeout: 20_000,
      socketTimeout: 30_000,
    });
  return {
    async send(to, email) {
      const headers = Object.fromEntries(
        // `prepared`: the long unsubscribe URL must not be folded or encoded.
        Object.entries(email.headers).map(([name, value]) => [name, { prepared: true, value }]),
      );
      try {
        await transport.sendMail({
          from: { name: 'Remembrew Coffee DB', address: options.user },
          // An object, so an address is never read as a list of recipients.
          to: { name: '', address: to },
          subject: email.subject,
          text: email.text,
          headers,
        });
        return 'sent';
      } catch (error) {
        return classify(error);
      }
    },
  };
}
