/**
 * The notices step of publish.yml (block 8): reads the unsent events, sends
 * the emails and marks each one right after its email, so a run that repeats
 * sends nothing twice. Authors' addresses are read from Auth, used and
 * dropped. Logs are public: counts only.
 */
import { UNSUBSCRIBE_LINK_MAX_AGE, createSignedLinkToken } from '@coffee-db/auth/signed-link';
import type { Api } from './api.ts';
import { lookupAuthUsers, type AuthContact } from './auth.ts';
import { createMailer, type Transport } from './mail.ts';
import { planNotices, renderAdmin, renderAuthor, type NoticeEvent } from './notices.ts';

/** Gmail takes about 500 a day: the rest waits for the next run. */
const EMAILS_PER_RUN = 50;
const EVENTS_PER_RUN = 500;

export interface NotifyOptions {
  env: 'dev' | 'prod';
  /** Built only when notices are configured: it needs the job's token. */
  api: () => Api;
  variables: Record<string, string | undefined>;
  transport?: Transport;
  fetcher?: (input: string, init?: RequestInit) => Promise<Response>;
  now?: () => number;
  log?: (line: string) => void;
}

export interface NotifyResult {
  configured: boolean;
  admin: number;
  authors: number;
  skipped: number;
}

export async function notify(options: NotifyOptions): Promise<NotifyResult> {
  const log = options.log ?? console.log;
  const now = options.now ?? Date.now;
  const result: NotifyResult = { configured: false, admin: 0, authors: 0, skipped: 0 };
  const {
    SMTP_USER: user,
    SMTP_APP_PASSWORD: pass,
    ADMIN_EMAIL: adminEmail,
    ADMIN_URL: adminUrl,
    API_URL: apiUrl,
    UNSUBSCRIBE_SECRET: secret,
    ACCESS_TOKEN: token,
    FIREBASE_PROJECT_ID: project,
  } = options.variables;
  if (!user || !pass || !adminEmail || !adminUrl || !apiUrl || !secret || secret.length < 32) {
    log('notices: not configured');
    return result;
  }
  result.configured = true;

  const api = options.api();
  const { items } = await api.get<{ items: NoticeEvent[] }>(`/v1/internal/events?limit=${EVENTS_PER_RUN}`);
  const plan = planNotices(items);
  const ack = async (ids: string[]) => {
    for (let i = 0; i < ids.length; i += EVENTS_PER_RUN) await api.post('/v1/internal/events/ack', { ids: ids.slice(i, i + EVENTS_PER_RUN) });
  };
  const skipped = async (ids: string[]) => {
    result.skipped += ids.length;
    await ack(ids);
  };
  await skipped(plan.skip);

  const mailer = createMailer({ user, pass, ...(options.transport === undefined ? {} : { transport: options.transport }) });
  let attempts = 0;
  let failed = 0;
  let down = false;

  if (plan.admin !== null) {
    attempts += 1;
    const sent = await mailer.send(adminEmail, renderAdmin(plan.admin, adminUrl));
    if (sent === 'sent') {
      result.admin += 1;
      await ack(plan.admin.eventIds);
    } else if (sent === 'permanent') await skipped(plan.admin.eventIds);
    else failed += 1;
    down = sent === 'down';
  }

  let contacts: Map<string, AuthContact> | null = null;
  if (!down && plan.authors.length > 0) {
    if (!token || !project) log('::warning::notices: no access to Auth, the emails to authors wait');
    else {
      try {
        contacts = await lookupAuthUsers(
          project,
          token,
          plan.authors.map((author) => author.uid),
          options.fetcher,
        );
      } catch {
        log('::warning::notices: reading the accounts failed, the emails to authors wait');
      }
    }
  }

  for (const author of contacts === null ? [] : plan.authors) {
    const contact = contacts?.get(author.uid);
    if (contact === undefined || contact.disabled || !contact.emailVerified || contact.email === '') {
      await skipped(author.eventIds);
      continue;
    }
    if (down || attempts >= EMAILS_PER_RUN) continue;
    attempts += 1;
    const expiry = Math.floor(now() / 1000) + UNSUBSCRIBE_LINK_MAX_AGE;
    const link = await createSignedLinkToken(secret, 'unsubscribe', author.uid, options.env, expiry);
    const email = renderAuthor(author, `${apiUrl.replace(/\/$/, '')}/v1/unsubscribe?token=${link}`);
    const sent = await mailer.send(contact.email, email);
    if (sent === 'sent') {
      result.authors += 1;
      await ack(author.eventIds);
    } else if (sent === 'permanent') await skipped(author.eventIds);
    else failed += 1;
    down = sent === 'down';
  }

  if (failed > 0) log(`::warning::notices: ${failed} ${failed === 1 ? 'email' : 'emails'} failed and will be tried again`);
  log(`notices: ${result.admin} admin, ${result.authors} authors, ${result.skipped} skipped`);
  return result;
}
