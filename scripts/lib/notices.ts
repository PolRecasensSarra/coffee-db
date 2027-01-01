/**
 * What to tell whom (block 8): the unsent events become at most one email for
 * the admin and one per author. No network here. Emails are plain text, and
 * anything a user typed goes through `clean()`.
 */
import { REJECT_NOTE_MAX, rejectReason } from '@coffee-db/core-ts';
import type { AlertCode } from '@coffee-db/db/jobs';

/** One item of `GET /v1/internal/events`. */
export interface NoticeEvent {
  id: string;
  type: string;
  coffee_id: string | null;
  uid: string | null;
  created_at: number;
  coffeeName: string | null;
  roasterName: string | null;
  status: string | null;
  mergedIntoStatus: string | null;
  author: string | null;
  notify: boolean | null;
  duplicates: boolean;
  pendingCoffees: number | null;
  openReports: number | null;
  openSuggestions: number | null;
  rejectReason?: string | null;
  rejectNote?: string | null;
}

export interface PendingCoffee {
  id: string;
  name: string;
  roaster: string;
  duplicates: boolean;
}

export interface AdminPlan {
  pending: PendingCoffee[];
  /** Alert codes, each once. */
  alerts: string[];
  digest: { pending: number; reports: number; suggestions: number } | null;
  /** The events this email answers. */
  eventIds: string[];
}

export interface AuthorPlan {
  uid: string;
  verified: string[];
  rejected: string[];
  eventIds: string[];
}

export interface Plan {
  admin: AdminPlan | null;
  authors: AuthorPlan[];
  /** Events with nothing to say: marked as notified without an email. */
  skip: string[];
}

export interface Email {
  subject: string;
  text: string;
  headers: Record<string, string>;
}

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ALERT = /^alert\.([a-z0-9_]{1,36})$/;

/**
 * Text a user typed, safe to put in an email: one line, no control or
 * direction characters, at most `max` characters (80 for names), and nothing a
 * mail client would turn into a link.
 */
export function clean(text: string | null | undefined, max = 80): string {
  const flat = (text ?? '')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(flat)
    .slice(0, max)
    .join('')
    .replace(/:\/\//g, '[:]//')
    .replace(/@/g, '(at)')
    .replace(/(?<=[\p{L}\p{N}_-])\.(?=\p{L}{2})/gu, '[.]');
}

/** A rejected coffee's line: its name, then why, if the admin said. */
function rejectedLine(event: NoticeEvent): string {
  const note = clean(event.rejectNote, REJECT_NOTE_MAX);
  const why = [rejectReason(event.rejectReason)?.sentence ?? '', note === '' ? '' : `Note: «${note}»`].filter((part) => part !== '').join(' ');
  return why === '' ? clean(event.coffeeName) : `${clean(event.coffeeName)} — ${why}`;
}

export function planNotices(events: readonly NoticeEvent[]): Plan {
  const pending = new Map<string, PendingCoffee>();
  const alerts = new Set<string>();
  let digest: AdminPlan['digest'] = null;
  const adminIds: string[] = [];
  const authors = new Map<string, { verified: Map<string, string>; rejected: Map<string, string>; eventIds: string[] }>();
  const skip: string[] = [];

  const toAuthor = (event: NoticeEvent, list: 'verified' | 'rejected') => {
    if (event.author === null || event.notify !== true || event.coffee_id === null) {
      skip.push(event.id);
      return;
    }
    let author = authors.get(event.author);
    if (author === undefined) {
      author = { verified: new Map(), rejected: new Map(), eventIds: [] };
      authors.set(event.author, author);
    }
    author[list].set(event.coffee_id, list === 'rejected' ? rejectedLine(event) : clean(event.coffeeName));
    author.eventIds.push(event.id);
  };

  for (const event of events) {
    const alert = ALERT.exec(event.type);
    if (alert !== null) {
      alerts.add(alert[1] as string);
      adminIds.push(event.id);
    } else if (event.type === 'digest.daily') {
      // The counters are the current ones, the same on every summary waiting.
      const counts = { pending: event.pendingCoffees ?? 0, reports: event.openReports ?? 0, suggestions: event.openSuggestions ?? 0 };
      if (counts.pending > 0 || counts.reports > 0 || counts.suggestions > 0) {
        digest = counts;
        adminIds.push(event.id);
      } else skip.push(event.id);
    } else if (event.type === 'coffee_submitted' && event.status === 'pending' && event.coffee_id !== null && UUID_V7.test(event.coffee_id)) {
      pending.set(event.coffee_id, {
        id: event.coffee_id,
        name: clean(event.coffeeName),
        roaster: clean(event.roasterName),
        duplicates: event.duplicates,
      });
      adminIds.push(event.id);
    } else if (event.type === 'coffee_approved' && event.status === 'approved') {
      toAuthor(event, 'verified');
    } else if (event.type === 'coffee_merged' && event.status === 'merged' && event.mergedIntoStatus === 'approved') {
      toAuthor(event, 'verified');
    } else if (event.type === 'coffee_rejected' && event.status === 'rejected') {
      toAuthor(event, 'rejected');
    } else skip.push(event.id);
  }

  return {
    admin: adminIds.length === 0 ? null : { pending: [...pending.values()], alerts: [...alerts], digest, eventIds: adminIds },
    authors: [...authors].map(([uid, author]) => ({
      uid,
      verified: [...author.verified.values()],
      rejected: [...author.rejected.values()],
      eventIds: author.eventIds,
    })),
    skip,
  };
}

/** One line of what to do, from the "Alerts" table of docs/RUNBOOK.md. */
export const ALERT_HELP: Record<AlertCode, string> = {
  quota: "A daily limit of the free plan passed 70 %. Look at Cloudflare's analytics; if it is abuse, run lockdown.yml.",
  publish_stuck: 'A job was started and never reported success. Open its last run in GitHub Actions.',
  dispatch_failed: 'The cron could not start a workflow. Check the GitHub App and its private key secret.',
  publish_conflict: 'Two coffees share a barcode or a name. Merge or fix them in the panel.',
  files_80: 'The content Worker has 16,000 of 20,000 static files. See "Limits" in the runbook.',
  catalog_size: 'The compressed catalog is over 15 MB. Plan to split the full file.',
  backup_failed: 'A backup run failed. Open the last daily.yml run.',
  backup_history: 'A backup of the last 30 days is no longer stored. If you did not delete it, replace the key of the GitHub App "Brewari backups".',
  reconcile_blocked: 'Auth answered too few accounts and none was deleted. Check the accounts in the Firebase console.',
  auth_hashes_missing: 'The backup has no password hashes. Give the service account firebaseauth.configs.getHashConfig.',
  signup_spike: 'Many accounts were created in a day. Check them; if it is abuse, run lockdown.yml.',
  notify_failed: 'A notice stayed unsent for 3 days. Check the Gmail app password and the last publish.yml runs.',
};

/** Longer lists end with "and N more": the panel has the rest. */
const LISTED = 100;

function listed<T>(items: readonly T[], line: (item: T) => string): string[] {
  const lines = items.slice(0, LISTED).map(line);
  if (items.length > LISTED) lines.push(`…and ${items.length - LISTED} more.`);
  return lines;
}

export function renderAdmin(plan: AdminPlan, adminUrl: string): Email {
  const base = adminUrl.replace(/\/$/, '');
  const queue = `Review queue: ${base}/#/queue`;
  const sections: string[] = [];
  const count = plan.pending.length;
  const coffees = `${count} new ${count === 1 ? 'coffee' : 'coffees'} to review`;
  if (count > 0) {
    const lines = listed(plan.pending, (coffee) => {
      const warning = coffee.duplicates ? ' (possible duplicate)' : '';
      return `- ${coffee.name} (roaster: ${coffee.roaster})${warning}\n  ${base}/#/coffee/${coffee.id}`;
    });
    sections.push(`${coffees}\n\n${lines.join('\n')}`);
  }
  if (plan.alerts.length > 0) {
    const help = (code: string) => (ALERT_HELP as Record<string, string>)[code] ?? 'See docs/RUNBOOK.md.';
    sections.push(`Alerts\n\n${plan.alerts.map((code) => `- ${code}: ${help(code)}`).join('\n')}`);
  }
  if (plan.digest !== null) {
    sections.push(`Daily summary\n\nPending coffees: ${plan.digest.pending}\nOpen reports: ${plan.digest.reports}\nProposed changes: ${plan.digest.suggestions}\n${queue}`);
  }
  const [first] = plan.alerts;
  const subject =
    count > 0
      ? `[Brewari] ${coffees}`
      : first !== undefined
        ? `[Brewari] Alert: ${first}${plan.alerts.length > 1 ? ` (+${plan.alerts.length - 1})` : ''}`
        : '[Brewari] Daily summary';
  return { subject, text: `${sections.join('\n\n')}\n`, headers: {} };
}

export function renderAuthor(plan: Pick<AuthorPlan, 'verified' | 'rejected'>, unsubscribeUrl: string): Email {
  const sections = ['Hello,'];
  const names = (list: readonly string[]) => listed(list, (name) => `- ${name}`).join('\n');
  if (plan.verified.length > 0) sections.push(`Now verified on Brewari:\n${names(plan.verified)}`);
  if (plan.rejected.length > 0) sections.push(`Not added to the Coffee DB:\n${names(plan.rejected)}`);
  sections.push('Thank you for helping to build the Coffee DB.');
  sections.push(`--\nStop these emails: ${unsubscribeUrl}`);
  return {
    subject: plan.rejected.length === 0 ? 'Your coffee is now verified on Brewari' : 'About the coffees you added to Brewari',
    text: `${sections.join('\n\n')}\n`,
    headers: { 'List-Unsubscribe': `<${unsubscribeUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}
