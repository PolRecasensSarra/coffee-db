import { verifySignedLinkToken } from '@coffee-db/auth/signed-link';
import { ALERT_CODES } from '@coffee-db/db/jobs';
import { createTransport } from 'nodemailer';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Api } from '../lib/api.ts';
import { lookupAuthUsers } from '../lib/auth.ts';
import { classify, createMailer, type Transport } from '../lib/mail.ts';
import { ALERT_HELP, clean, planNotices, renderAdmin, renderAuthor, type NoticeEvent } from '../lib/notices.ts';
import { notify, type NotifyOptions } from '../lib/notify.ts';
import { id } from './fake.ts';

const SECRET = 'unsubscribe-secret-for-tests-0123456789';
const NOW = 1_800_000_000_000;

let sequence = 0;
function event(type: string, change: Partial<NoticeEvent> = {}): NoticeEvent {
  sequence += 1;
  return {
    id: `0199eeee-0000-7000-8000-${String(sequence).padStart(12, '0')}`,
    type,
    coffee_id: id(sequence),
    uid: null,
    created_at: sequence,
    coffeeName: `Coffee ${sequence}`,
    roasterName: 'Roaster',
    status: null,
    mergedIntoStatus: null,
    author: 'author-1',
    notify: true,
    duplicates: false,
    pendingCoffees: null,
    openReports: null,
    openSuggestions: null,
    ...change,
  };
}

const submitted = (change: Partial<NoticeEvent> = {}) => event('coffee_submitted', { status: 'pending', ...change });
const approved = (change: Partial<NoticeEvent> = {}) => event('coffee_approved', { status: 'approved', ...change });
const rejected = (change: Partial<NoticeEvent> = {}) => event('coffee_rejected', { status: 'rejected', ...change });
const alert = (code: string) => event(`alert.${code}`, { coffee_id: null, coffeeName: null, author: null, notify: null });

describe('clean', () => {
  it('keeps one line, so nothing can add a header', () => {
    expect(clean('A\r\nBcc: x\n\n\tb c‮d\u0000')).toBe('A Bcc: x b c d');
  });

  it('cuts at 80 characters without splitting one', () => {
    expect(clean('☕'.repeat(200))).toBe('☕'.repeat(80));
    expect(clean('😀'.repeat(81))).toBe('😀'.repeat(80));
  });

  it('leaves nothing a mail client would link', () => {
    expect(clean('http://evil.com/x www.evil.org me@evil.com')).toBe('http[:]//evil[.]com/x www[.]evil[.]org me(at)evil[.]com');
    expect(clean('No. 5, lot 1.5')).toBe('No. 5, lot 1.5');
    expect(clean(null)).toBe('');
  });
});

describe('planNotices', () => {
  it('tells the admin about coffees still pending', () => {
    const still = submitted({ duplicates: true });
    const gone = submitted({ status: 'approved' });
    const odd = submitted({ coffee_id: 'not-an-id' });
    const plan = planNotices([still, gone, odd]);
    expect(plan.admin).toMatchObject({ pending: [{ id: still.coffee_id, duplicates: true }], eventIds: [still.id] });
    expect(plan.skip).toEqual([gone.id, odd.id]);
  });

  it('tells authors the final state only', () => {
    const coffee = id(900);
    const first = approved({ coffee_id: coffee, status: 'rejected' });
    const last = rejected({ coffee_id: coffee });
    const merged = event('coffee_merged', { status: 'merged', mergedIntoStatus: 'approved' });
    const plan = planNotices([first, last, merged]);
    expect(plan.authors).toEqual([{ uid: 'author-1', verified: [merged.coffeeName], rejected: [last.coffeeName], eventIds: [last.id, merged.id] }]);
    expect(plan.skip).toEqual([first.id]);
    expect(plan.admin).toBeNull();
  });

  it.each([
    ['coffee_approved', { status: 'deleted' }],
    ['coffee_rejected', { status: 'approved' }],
    ['coffee_merged', { status: 'merged', mergedIntoStatus: 'pending' }],
    ['coffee_merged', { status: 'approved', mergedIntoStatus: null }],
    ['coffee_approved', { status: 'approved', author: null }],
    ['coffee_approved', { status: 'approved', notify: false }],
    ['coffee_approved', { status: 'approved', notify: null }],
    ['coffee_created', { status: 'approved' }],
    ['coffee_edited', {}],
    ['coffee_deleted', {}],
    ['coffee_restored', {}],
    ['something_new', {}],
  ])('says nothing for %s %j', (type, change) => {
    const one = event(type, change);
    expect(planNotices([one])).toEqual({ admin: null, authors: [], skip: [one.id] });
  });

  it('puts alerts and the summary in the admin email, each code once', () => {
    const digest = event('digest.daily', { pendingCoffees: 2, openReports: null });
    const empty = event('digest.daily', { pendingCoffees: 0, openReports: 0, openSuggestions: 0 });
    const plan = planNotices([alert('quota'), alert('quota'), digest, empty]);
    expect(plan.admin).toMatchObject({ alerts: ['quota'], digest: { pending: 2, reports: 0, suggestions: 0 } });
    expect(plan.admin?.eventIds).toHaveLength(3);
    expect(plan.skip).toEqual([empty.id]);
  });

  it('sends the summary for proposed changes alone', () => {
    const plan = planNotices([event('digest.daily', { pendingCoffees: 0, openReports: 0, openSuggestions: 2 })]);
    expect(renderAdmin(plan.admin!, 'https://admin.test').text).toContain('Pending coffees: 0\nOpen reports: 0\nProposed changes: 2\n');
  });
});

describe('emails', () => {
  const adminUrl = 'https://admin.test/';

  it('has a line for every alert', () => {
    expect(Object.keys(ALERT_HELP).sort()).toEqual([...ALERT_CODES].sort());
  });

  it('links each pending coffee to its page in the panel', () => {
    const one = submitted({ duplicates: true, coffeeName: 'See\r\nhttps://evil.com' });
    const email = renderAdmin(planNotices([one]).admin!, adminUrl);
    expect(email.subject).toBe('[Brewari] 1 new coffee to review');
    expect(email.text).toContain(`https://admin.test/#/coffee/${one.coffee_id}\n`);
    expect(email.text).toContain('(possible duplicate)');
    expect(email.text).toContain('See https[:]//evil[.]com');
    expect(email.text.match(/https:\/\//g)).toHaveLength(1);
    expect(email.headers).toEqual({});
  });

  it('names the subject after what matters most', () => {
    const digest = event('digest.daily', { pendingCoffees: 1, openReports: 1 });
    const subject = (events: NoticeEvent[]) => renderAdmin(planNotices(events).admin!, adminUrl).subject;
    expect(subject([submitted(), submitted(), alert('quota'), digest])).toBe('[Brewari] 2 new coffees to review');
    expect(subject([alert('quota'), digest])).toBe('[Brewari] Alert: quota');
    expect(subject([alert('quota'), alert('files_80')])).toBe('[Brewari] Alert: quota (+1)');
    expect(subject([digest])).toBe('[Brewari] Daily summary');
    expect(renderAdmin(planNotices([digest]).admin!, adminUrl).text).toContain('Open reports: 1\nProposed changes: 0\nReview queue: https://admin.test/#/queue');
    expect(renderAdmin(planNotices([alert('unheard_of')]).admin!, adminUrl).text).toContain('unheard_of: See docs/RUNBOOK.md.');
  });

  it('cuts a very long list', () => {
    const many = Array.from({ length: 103 }, () => submitted());
    expect(renderAdmin(planNotices(many).admin!, adminUrl).text).toContain('…and 3 more.');
  });

  it('tells an author, with the way out', () => {
    const url = 'https://api.test/v1/unsubscribe?token=t';
    const good = renderAuthor({ verified: ['A'], rejected: [] }, url);
    expect(good.subject).toBe('Your coffee is now verified on Brewari');
    expect(good.text).toContain(`Stop these emails: ${url}`);
    expect(good.headers).toEqual({ 'List-Unsubscribe': `<${url}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
    const both = renderAuthor({ verified: ['A'], rejected: ['B'] }, url);
    expect(both.subject).toBe('About the coffees you added to Brewari');
    expect(both.text).toContain('Not added to the Coffee DB:\n- B');
    expect(renderAuthor({ verified: [], rejected: ['B'] }, url).subject).toBe('About the coffees you added to Brewari');
  });
});

describe('why a coffee was rejected', () => {
  const textOf = (change: Partial<NoticeEvent>) => renderAuthor(planNotices([rejected({ coffeeName: 'Guji', ...change })]).authors[0]!, 'https://api.test/u').text;

  it('follows the name, with the note cleaned but not cut short', () => {
    expect(textOf({ rejectReason: 'duplicate' })).toContain('- Guji — This coffee is already in the catalog.\n');
    expect(textOf({ rejectReason: 'wrong_data', rejectNote: 'No roast date' })).toContain('- Guji — Some of its data is wrong or missing. Note: «No roast date»');
    expect(textOf({ rejectReason: 'other', rejectNote: `see\nevil.com ${'x'.repeat(100)}` })).toContain(`- Guji — Note: «see evil[.]com ${'x'.repeat(100)}»`);
  });

  it('is just the name without a reason', () => {
    expect(textOf({})).toContain('- Guji\n');
  });
});

describe('mail', () => {
  it('writes the unsubscribe headers unbroken and one recipient', async () => {
    const stream = createTransport({ streamTransport: true, buffer: true });
    let raw = '';
    let to: string[] = [];
    const mailer = createMailer({
      user: 'sender@example.com',
      pass: 'x',
      transport: {
        sendMail: async (message) => {
          const info = await stream.sendMail(message);
          raw = String(info.message);
          to = info.envelope.to;
          return info;
        },
      },
    });
    const url = `https://api.test/v1/unsubscribe?token=${'a'.repeat(120)}`;
    expect(await mailer.send('a@example.com, b@example.com', renderAuthor({ verified: ['Café'], rejected: [] }, url))).toBe('sent');
    expect(raw).toContain(`List-Unsubscribe: <${url}>`);
    expect(raw).toContain('List-Unsubscribe-Post: List-Unsubscribe=One-Click');
    expect(raw).toContain('Content-Type: text/plain');
    expect(raw).not.toContain('text/html');
    expect(to).toHaveLength(1);
  });

  it.each([
    [{ code: 'EENVELOPE', command: 'RCPT TO', responseCode: 550 }, 'permanent'],
    [{ code: 'EENVELOPE', command: 'RCPT TO', responseCode: 550, response: '550 5.4.5 Daily limit' }, 'temporary'],
    [{ code: 'EENVELOPE', command: 'RCPT TO', responseCode: 450 }, 'temporary'],
    [{ code: 'EENVELOPE', command: 'MAIL FROM', responseCode: 550 }, 'temporary'],
    [{ code: 'EMESSAGE', command: 'DATA', responseCode: 552 }, 'temporary'],
    [{ code: 'EAUTH', responseCode: 535 }, 'down'],
    [{ code: 'ECONNECTION' }, 'down'],
    [null, 'down'],
  ])('classifies %j as %s', (error, expected) => {
    expect(classify(error)).toBe(expected);
  });

  it('builds the Gmail transport by itself', () => {
    expect(createMailer({ user: 'u', pass: 'p' }).send).toBeTypeOf('function');
  });
});

describe('lookupAuthUsers', () => {
  it('asks 100 at a time with the token', async () => {
    const calls: Array<{ url: string; ids: string[]; token: string }> = [];
    const contacts = await lookupAuthUsers(
      'p',
      'tok',
      Array.from({ length: 150 }, (_, i) => `u${i}`),
      async (url, init) => {
        const { localId } = JSON.parse(String(init?.body)) as { localId: string[] };
        calls.push({ url, ids: localId, token: new Headers(init?.headers).get('Authorization') ?? '' });
        return Response.json(localId.includes('u0') ? { users: [{ localId: 'u0', email: 'u0@example.com', emailVerified: true }, { localId: 'u1' }] } : {});
      },
    );
    expect(calls.map((c) => c.ids.length)).toEqual([100, 50]);
    expect(calls[0]).toMatchObject({ url: 'https://identitytoolkit.googleapis.com/v1/projects/p/accounts:lookup', token: 'Bearer tok' });
    expect(contacts.get('u0')).toEqual({ email: 'u0@example.com', emailVerified: true, disabled: false });
    expect(contacts.get('u1')).toEqual({ email: '', emailVerified: false, disabled: false });
    expect(contacts.size).toBe(2);
  });

  it('throws on a refusal', async () => {
    await expect(lookupAuthUsers('p', 't', ['u'], async () => new Response(null, { status: 403 }))).rejects.toThrow('HTTP 403');
  });
});

describe('notify', () => {
  interface Sent {
    to: string;
    subject: string;
    text: string;
  }
  let waiting: NoticeEvent[];
  let acked: string[];
  let sent: Sent[];
  let logs: string[];
  let accounts: Record<string, Record<string, unknown>>;
  let failure: (to: string) => object | undefined;

  const api: Api = {
    get: async <T>() => ({ items: waiting.filter((e) => !acked.includes(e.id)).slice(0, 500) }) as T,
    post: async <T>(_path: string, body: unknown) => {
      acked.push(...(body as { ids: string[] }).ids);
      return {} as T;
    },
  };
  const transport: Transport = {
    sendMail: async (message) => {
      const to = (message.to as { address: string }).address;
      const error = failure(to);
      if (error !== undefined) throw Object.assign(new Error(`refused ${to}`), error);
      sent.push({ to, subject: String(message.subject), text: String(message.text) });
    },
  };
  const variables = {
    SMTP_USER: 'sender@example.com',
    SMTP_APP_PASSWORD: 'x',
    ADMIN_EMAIL: 'admin@example.com',
    ADMIN_URL: 'https://admin.test',
    API_URL: 'https://api.test/',
    UNSUBSCRIBE_SECRET: SECRET,
    ACCESS_TOKEN: 'token',
    FIREBASE_PROJECT_ID: 'p',
  };
  const run = (change: Partial<NotifyOptions> = {}) =>
    notify({
      env: 'dev',
      api: () => api,
      variables,
      transport,
      now: () => NOW,
      log: (line) => logs.push(line),
      fetcher: async (_url, init) => {
        const { localId } = JSON.parse(String(init?.body)) as { localId: string[] };
        return Response.json({ users: localId.filter((uid) => uid in accounts).map((uid) => ({ localId: uid, ...accounts[uid] })) });
      },
      ...change,
    });
  const account = (uid: string, change: Record<string, unknown> = {}) => {
    accounts[uid] = { email: `${uid}@example.com`, emailVerified: true, ...change };
  };

  beforeEach(() => {
    waiting = [];
    acked = [];
    sent = [];
    logs = [];
    accounts = {};
    failure = () => undefined;
    account('author-1');
  });

  it('sends one email each, and nothing the second time', async () => {
    waiting = [submitted(), submitted(), approved(), rejected(), event('coffee_edited')];
    expect(await run()).toEqual({ configured: true, admin: 1, authors: 1, skipped: 1 });
    expect(sent.map((e) => e.to)).toEqual(['admin@example.com', 'author-1@example.com']);
    expect([...acked].sort()).toEqual(waiting.map((e) => e.id).sort());
    expect(await run()).toEqual({ configured: true, admin: 0, authors: 0, skipped: 0 });
    expect(sent).toHaveLength(2);
  });

  it('signs an unsubscribe link that the API accepts', async () => {
    waiting = [approved()];
    await run();
    const token = /token=(\S+)/.exec(sent[0]?.text ?? '')?.[1];
    expect(sent[0]?.text).toContain('https://api.test/v1/unsubscribe?token=');
    expect(await verifySignedLinkToken(SECRET, 'unsubscribe', token, 'dev', NOW / 1000)).toBe('author-1');
  });

  it('logs counts only', async () => {
    waiting = [submitted(), approved()];
    failure = (to) => (to.startsWith('author') ? { code: 'EENVELOPE', command: 'RCPT TO', responseCode: 450 } : undefined);
    await run();
    expect(logs).toEqual(['::warning::notices: 1 email failed and will be tried again', 'notices: 1 admin, 0 authors, 0 skipped']);
  });

  it('keeps a temporary failure for the next run', async () => {
    waiting = [approved()];
    failure = () => ({ code: 'EENVELOPE', command: 'RCPT TO', responseCode: 450 });
    await run();
    expect(acked).toEqual([]);
    failure = () => undefined;
    await run();
    expect(sent).toHaveLength(1);
  });

  it('stops at the first sign that Gmail is down', async () => {
    account('author-2');
    waiting = [submitted(), approved(), approved({ author: 'author-2' })];
    let attempts = 0;
    failure = () => {
      attempts += 1;
      return { code: 'EAUTH', responseCode: 535 };
    };
    expect(await run()).toMatchObject({ admin: 0, authors: 0 });
    expect(attempts).toBe(1);
    expect(acked).toEqual([]);
  });

  it('stops among the authors too', async () => {
    account('author-2');
    waiting = [approved(), approved({ author: 'author-2' })];
    let attempts = 0;
    failure = () => {
      attempts += 1;
      return { code: 'ECONNECTION' };
    };
    await run();
    expect(attempts).toBe(1);
    expect(logs.at(-2)).toContain('1 email failed');
  });

  it('marks an address that is refused for good', async () => {
    waiting = [submitted(), approved()];
    failure = () => ({ code: 'EENVELOPE', command: 'RCPT TO', responseCode: 550 });
    expect(await run()).toEqual({ configured: true, admin: 0, authors: 0, skipped: 2 });
    expect(acked).toHaveLength(2);
  });

  it.each([
    ['disabled', { disabled: true }],
    ['unverified', { emailVerified: false }],
    ['without email', { email: undefined }],
  ])('writes to nobody whose account is %s', async (_name, change) => {
    account('author-1', change);
    waiting = [approved()];
    expect(await run()).toMatchObject({ authors: 0, skipped: 1 });
    expect(sent).toEqual([]);
    expect(acked).toHaveLength(1);
  });

  it('skips a deleted account and one that unsubscribed', async () => {
    waiting = [approved({ author: 'gone' }), approved({ notify: false })];
    expect(await run()).toMatchObject({ authors: 0, skipped: 2 });
    expect(sent).toEqual([]);
  });

  it('sends 50 emails a run and the rest later', async () => {
    waiting = [submitted()];
    for (let i = 0; i < 60; i++) {
      account(`many-${i}`);
      waiting.push(approved({ author: `many-${i}` }));
    }
    expect(await run()).toMatchObject({ admin: 1, authors: 49 });
    expect(await run()).toMatchObject({ admin: 0, authors: 11 });
    expect(sent).toHaveLength(61);
  });

  it('without access to Auth, only writes to the admin', async () => {
    waiting = [submitted(), approved()];
    expect(await run({ variables: { ...variables, ACCESS_TOKEN: '' } })).toMatchObject({ admin: 1, authors: 0 });
    expect(acked).toHaveLength(1);
    expect(await run({ fetcher: async () => new Response(null, { status: 500 }) })).toMatchObject({ authors: 0 });
    expect(acked).toHaveLength(1);
    expect(await run()).toMatchObject({ authors: 1 });
  });

  it.each(['SMTP_USER', 'SMTP_APP_PASSWORD', 'ADMIN_EMAIL', 'ADMIN_URL', 'API_URL', 'UNSUBSCRIBE_SECRET'])('without %s does nothing', async (name) => {
    waiting = [submitted()];
    const none: Api = { get: () => Promise.reject(new Error('called')), post: () => Promise.reject(new Error('called')) };
    expect(await run({ api: () => none, variables: { ...variables, [name]: '' } })).toMatchObject({ configured: false });
    expect(logs).toEqual(['notices: not configured']);
    expect(sent).toEqual([]);
  });
});
