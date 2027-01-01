/** Everyone who sent a coffee or a proposed change; one of them opens beside the table: counters, ban and unban. */
import type { User, UserListItem } from '@coffee-db/data';
import { Badge, Button, ConfirmDialog, Empty, Notice, PageHeader, StatusBadge } from '@coffee-db/ui';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { useAction } from '../action.ts';
import { LoadMoreWhenSeen } from '../coffee-rows.tsx';
import { date, shortUid, time } from '../format.ts';
import { emailsUntil, lookupEmails, signInForEmails, type UserEmail } from '../google-emails.ts';
import { Icon } from '../icons.tsx';
import { usePages } from '../pages.ts';
import { useLoad, usePanel } from '../panel.ts';
import { go, href } from '../router.ts';
import { Loading, ROW_LINK, SECOND_LINE, STACKED, TABLE, TABLE_BOX } from '../ui.tsx';

// amber, emerald and orange 300 are written out: the theme darkens those names in dark mode.
const AVATARS = [
  'from-[oklch(0.879_0.169_91.6)] to-rose-500',
  'from-[oklch(0.845_0.143_164.98)] to-teal-600',
  'from-sky-300 to-indigo-600',
  'from-lime-300 to-emerald-600',
  'from-[oklch(0.837_0.128_66.29)] to-fuchsia-600',
  'from-violet-300 to-blue-600',
  'from-rose-300 to-orange-500',
  'from-cyan-300 to-sky-600',
];

/** The emails of the users on screen, while the admin's permission from Google lasts. */
function useEmails(uids: string[]) {
  const { google } = usePanel();
  const [until, setUntil] = useState(emailsUntil);
  const [emails, setEmails] = useState(new Map<string, UserEmail>());
  const [error, setError] = useState<string>();
  const failed = (reason: unknown) => {
    setError(reason instanceof Error ? reason.message : String(reason));
    setUntil(emailsUntil());
  };
  const wanted = uids.join();
  useEffect(() => {
    if (google === undefined || until === undefined) return;
    let live = true;
    lookupEmails(google.projectId, uids).then(
      (found) => live && setEmails(found),
      (reason: unknown) => live && failed(reason),
    );
    return () => {
      live = false;
    };
    // `wanted` stands for `uids`.
  }, [google, until, wanted]);
  useEffect(() => {
    if (until === undefined) return;
    const timer = setTimeout(() => setUntil(undefined), until - Date.now());
    return () => clearTimeout(timer);
  }, [until]);
  const signIn = () => {
    if (google === undefined) return;
    setError(undefined);
    signInForEmails(google.clientId).then(setUntil, failed);
  };
  return { available: google !== undefined, until, emails: until === undefined ? undefined : emails, error, signIn };
}

/** An account's email, or why there is none; cut short in the table, whole in the card. */
function Email({ of, wrap = false, badge = '' }: { of: UserEmail; wrap?: boolean; badge?: string }) {
  return (
    <>
      <span className={`min-w-0 ${wrap ? 'wrap-anywhere' : 'truncate'} ${of.email === '' ? 'text-stone-400' : ''}`} title={of.email === '' ? undefined : of.email}>
        {of.email === '' ? (
          'no email'
        ) : wrap ? (
          <>
            {of.email.split('@')[0]}
            <wbr />
            {of.email.slice(of.email.indexOf('@'))}
          </>
        ) : (
          of.email
        )}
      </span>
      {of.disabled ? (
        <span className={`inline-flex shrink-0 ${badge}`}>
          <Badge>disabled</Badge>
        </span>
      ) : null}
    </>
  );
}

/** The same user gets the same colours. */
export function UserAvatar({ uid, size }: { uid: string; size: string }) {
  // The top 3 bits of the mixed hash: its low ones repeat too much for 8 colours.
  const hash = [...uid].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0);
  return <span aria-hidden="true" className={`inline-block shrink-0 rounded-full bg-linear-135 ${AVATARS[Math.imul(hash, 0x9e3779b1) >>> 29]} ${size}`} />;
}

export function Users({ uid }: { uid: string | undefined }) {
  const { client } = usePanel();
  const list = usePages<UserListItem>((cursor) => client.listUsers(cursor === undefined ? {} : { cursor }));
  const [text, setText] = useState('');
  const shown = (list.items ?? []).map((user) => user.uid);
  if (uid !== undefined && !shown.includes(uid)) shown.push(uid);
  const { available, until, emails, error, signIn } = useEmails(shown);
  const open = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === '') return;
    go('users', text.trim());
    setText('');
  };
  const banned = (of: string, value: boolean) => list.change((user) => (user.uid === of ? { ...user, banned: value } : user));
  return (
    <>
      <PageHeader
        title="Users"
        actions={
          <>
            {!available ? null : until === undefined ? (
              <Button onClick={signIn}>
                <Icon name="user" />
                Show emails
              </Button>
            ) : (
              <span className="text-xs text-stone-500">Emails visible until {time(until)}</span>
            )}
            <form onSubmit={open} className="w-full sm:w-72">
              <label className="relative block">
                <span className="sr-only">User UID</span>
                <Icon name="search" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-stone-400" />
                <input
                  value={text}
                  onChange={(event) => setText(event.target.value)}
                  placeholder="Open by UID"
                  autoComplete="off"
                  spellCheck={false}
                  className="w-full rounded-lg border border-stone-300 bg-white py-2 pr-3 pl-9 text-sm text-stone-900 shadow-xs placeholder:text-stone-400 focus:border-brand-600 focus:outline-2 focus:outline-offset-0 focus:outline-brand-200"
                />
              </label>
            </form>
          </>
        }
      />
      <div className="flex items-start gap-5">
        <div className="flex min-w-0 flex-1 flex-col gap-5">
          {list.error === undefined ? null : <Notice kind="error">{list.error}</Notice>}
          {error === undefined ? null : <Notice kind="error">{error}</Notice>}
          {list.items === undefined ? (
            list.error === undefined ? (
              <Loading />
            ) : null
          ) : list.items.length === 0 ? (
            <Empty>Nobody has sent a coffee yet.</Empty>
          ) : (
            <UserTable items={list.items} open={uid} withEmail={available} emails={emails} />
          )}
          <LoadMoreWhenSeen
            more={list.more}
            busy={list.busy}
            loadMore={list.loadMore}
            button={(load) => (
              <Button className="self-start" disabled={list.busy} onClick={load}>
                Load more
              </Button>
            )}
          />
        </div>
        {uid === undefined ? null : <UserPanel key={uid} uid={uid} email={emails?.get(uid)} onBanned={(value) => banned(uid, value)} />}
      </div>
    </>
  );
}

interface TableProps {
  items: UserListItem[];
  open: string | undefined;
  withEmail: boolean;
  /** Undefined without the permission to read them. */
  emails: Map<string, UserEmail> | undefined;
}

function UserTable({ items, open, withEmail, emails }: TableProps) {
  // With the card open beside it there is no room for what the card already shows.
  const inCard = open === undefined ? '' : 'lg:hidden';
  // The emails take the room of one more column.
  const last = withEmail ? inCard : '';
  return (
    <div className={TABLE_BOX}>
      <table className={`${TABLE} ${STACKED} max-sm:[&_tbody_tr]:grid-cols-[minmax(0,1fr)_auto_auto]`}>
        <thead>
          <tr>
            <th>User</th>
            {withEmail ? <th>Email</th> : null}
            <th className="text-right">Approved</th>
            <th className="text-right">Pending</th>
            <th className={last}>Last submission</th>
            <th className={inCard}>First submission</th>
            {/* relative: the hidden text is absolute and would widen the page on narrow screens. */}
            <th className="relative">
              <span className="sr-only">Status</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((user) => {
            const opened = user.uid === open;
            const faded = user.banned ? 'text-stone-400' : '';
            return (
              <tr
                key={user.uid}
                data-uid={user.uid}
                className={`cursor-pointer hover:bg-stone-50 ${opened ? 'bg-brand-50' : ''}`}
                aria-current={opened ? 'true' : undefined}
                onClick={(event) => {
                  // The link moves by itself.
                  if ((event.target as HTMLElement).closest('a') === null) go('users', opened ? undefined : user.uid);
                }}
              >
                <td className={`max-sm:col-start-1 max-sm:row-start-1 ${opened ? 'shadow-[inset_2px_0_0_var(--color-brand-600)] max-sm:shadow-none' : ''}`}>
                  <span className="flex items-center gap-2.5">
                    <UserAvatar uid={user.uid} size="size-6" />
                    <a className={`${ROW_LINK} font-mono text-[13px] ${user.banned ? '!text-stone-400' : ''}`} href={href('users', user.uid)} title={user.uid}>
                      {shortUid(user.uid)}
                    </a>
                  </span>
                </td>
                {withEmail ? (
                  <td className={faded}>
                    {emails?.has(user.uid) ? (
                      <span className={'flex max-w-56 items-center gap-2'}>
                        <Email of={emails.get(user.uid)!} badge={inCard} />
                      </span>
                    ) : (
                      <span className="text-stone-400">—</span>
                    )}
                  </td>
                ) : null}
                <td className={`text-right tabular-nums max-sm:col-start-1 max-sm:row-start-2 max-sm:pl-8.5! max-sm:text-left ${SECOND_LINE} ${faded}`}>
                  {user.approvedCount}
                  <span className="sm:hidden"> approved</span>
                </td>
                <td className="text-right tabular-nums max-sm:col-start-3 max-sm:row-start-1">
                  {user.pendingCount > 0 ? (
                    <Badge tone="amber">
                      {user.pendingCount}
                      <span className="sm:hidden"> pending</span>
                    </Badge>
                  ) : (
                    <span className="text-stone-400 max-sm:hidden">0</span>
                  )}
                </td>
                <td className={`whitespace-nowrap max-sm:col-span-2 max-sm:col-start-2 max-sm:row-start-2 max-sm:text-right ${SECOND_LINE} ${faded} ${last}`}>{date(user.lastSentAt)}</td>
                <td className={`whitespace-nowrap max-sm:hidden! ${user.banned ? 'text-stone-400' : 'text-stone-500'} ${inCard}`}>{date(user.createdAt)}</td>
                <td className="max-sm:col-start-2 max-sm:row-start-1 max-sm:text-right">{user.banned ? <Badge tone="red">Banned</Badge> : null}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Closes the card; the focus goes back to its row, if that one is on screen. */
function close(uid: string) {
  const row = [...document.querySelectorAll<HTMLElement>('tr[data-uid]')].find((tr) => tr.dataset.uid === uid);
  const box = row?.getBoundingClientRect();
  if (box !== undefined && box.bottom > 0 && box.top < window.innerHeight) row?.querySelector('a')?.focus({ preventScroll: true });
  go('users');
}

/** How many they sent today (UTC, as the daily limit counts): dayCount is of the last day they sent. */
function sentToday(user: User): number {
  const day = (ms: number) => Math.floor(ms / 86_400_000);
  return user.lastSubmitAt !== null && day(user.lastSubmitAt) === day(Date.now()) ? user.dayCount : 0;
}

function CopyUid({ uid }: { uid: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Button
      variant="ghost"
      className="-my-1.5 p-1.5"
      aria-label="Copy UID"
      onClick={() => {
        // Without permission the icon just does not change.
        navigator.clipboard.writeText(uid).then(
          () => setCopied(true),
          () => undefined,
        );
      }}
    >
      <Icon name={copied ? 'check' : 'copy'} />
    </Button>
  );
}

/** The state their coffees open in from the card: the first one they have. */
const FIRST_STATE = ['pending', 'approved', 'rejected', 'deleted', 'merged'] as const;

const CHANGE = {
  open: { tone: 'amber', text: 'Open' },
  applied: { tone: 'green', text: 'Applied' },
  rejected: { tone: 'neutral', text: 'Rejected' },
} as const;

/** The last things they sent: coffees, and changes proposed to others. */
function Sent({ uid }: { uid: string }) {
  const { client } = usePanel();
  const list = useLoad(() => client.sentBy(uid), uid);
  if (list.data === undefined || list.data.items.length === 0) return null;
  const { items, states } = list.data;
  const state = FIRST_STATE.find((status) => states.includes(status));
  return (
    <section className="border-t border-stone-200 px-5 pt-4 pb-5">
      <div className="mb-1.5 flex items-center justify-between gap-4 text-sm">
        <h3 className="font-semibold">Last sent</h3>
        {state === undefined ? null : (
          <a className="text-stone-600 hover:underline" href={`${href('catalog')}?author=${encodeURIComponent(uid)}&status=${state}`}>
            See in Catalog
          </a>
        )}
      </div>
      <ul className="flex flex-col divide-y divide-stone-100 text-sm">
        {items.map((item) => (
          <li key={`${item.kind} ${item.id}`} className="flex items-center justify-between gap-3 py-2 last:pb-0">
            <span className="flex min-w-0 flex-col">
              <a className={`truncate ${ROW_LINK}`} href={href(item.kind, item.id)}>
                {item.name}
              </a>
              <span className="truncate text-xs text-stone-500">{item.kind === 'suggestion' ? 'Proposed changes' : item.roasterName}</span>
            </span>
            {item.kind === 'coffee' ? <StatusBadge status={item.status} /> : <Badge tone={CHANGE[item.status].tone}>{CHANGE[item.status].text}</Badge>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One user beside the table; over the whole screen when it is narrow. */
function UserPanel({ uid, email, onBanned }: { uid: string; email: UserEmail | undefined; onBanned: (banned: boolean) => void }) {
  const { client, toast } = usePanel();
  const card = useLoad(() => client.getUser(uid), uid);
  const { busy, message, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const heading = useId();
  const user = card.data;
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      // With a dialog open, Escape is the dialog's.
      if (event.key === 'Escape' && !event.defaultPrevented && document.querySelector('dialog[open]') === null) close(uid);
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [uid]);
  const setBanned = (banned: boolean) => {
    setConfirming(false);
    run(async () => {
      await (banned ? client.banUser(uid) : client.unbanUser(uid));
      if (user !== undefined) card.set({ ...user, banned });
      onBanned(banned);
      toast(banned ? 'Banned.' : 'Unbanned.');
    });
  };
  return (
    <aside
      aria-labelledby={heading}
      className="rounded-xl border border-stone-200 bg-white shadow-sm max-lg:fixed max-lg:inset-0 max-lg:z-30 max-lg:overflow-y-auto max-lg:rounded-none max-lg:border-0 lg:sticky lg:top-8 lg:w-[380px] lg:shrink-0"
    >
      <div className="flex items-start gap-3.5 border-b border-stone-200 p-5">
        <Button variant="ghost" className="-m-1.5 p-1.5 lg:hidden" aria-label="Back" onClick={() => close(uid)}>
          <Icon name="left" />
        </Button>
        <UserAvatar uid={uid} size="size-11" />
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
          <div className="flex max-w-full items-center gap-2">
            <h2 id={heading} className="min-w-0 font-mono text-[13px] font-semibold break-all">
              {uid}
            </h2>
            <CopyUid uid={uid} />
          </div>
          {email === undefined ? null : (
            <p className="flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 text-sm text-stone-600">
              <Email of={email} wrap />
            </p>
          )}
          {user === undefined ? null : (
            <Badge tone={user.banned ? 'red' : 'green'}>
              <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
              {user.banned ? 'Banned' : 'Active'}
            </Badge>
          )}
        </div>
        <Button variant="ghost" className="-m-1.5 p-1.5 max-lg:hidden" aria-label="Close" onClick={() => close(uid)}>
          <Icon name="x" />
        </Button>
      </div>
      {user === undefined ? (
        <div className="p-5">{card.error === undefined ? <Loading /> : <Notice kind="error">{card.error}</Notice>}</div>
      ) : (
        <>
          <dl className="grid grid-cols-3 divide-x divide-stone-200 border-b border-stone-200">
            {(
              [
                ['Approved', user.approvedCount, ''],
                ['Pending', user.pendingCount, user.pendingCount > 0 ? 'text-amber-700 dark:text-amber-400' : ''],
                ['Sent today', sentToday(user), ''],
              ] as const
            ).map(([name, value, colour]) => (
              <div key={name} className="px-5 py-4">
                <dt className="text-xs text-stone-500">{name}</dt>
                <dd className={`mt-1 text-2xl font-semibold tracking-tight tabular-nums ${colour}`}>{value}</dd>
              </div>
            ))}
          </dl>
          <dl className="divide-y divide-stone-100 px-5 py-1.5 text-sm">
            {(
              [
                ['Last submission', user.lastSentAt === null ? '—' : date(user.lastSentAt)],
                ['First submission', date(user.createdAt)],
              ] as const
            ).map(([name, value]) => (
              <div key={name} className="flex justify-between gap-4 py-2.5">
                <dt className="text-stone-500">{name}</dt>
                <dd className="font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <Sent uid={uid} />
          <div className="flex flex-col gap-3 border-t border-stone-200 p-5">
            {message === undefined ? null : <Notice>{message}</Notice>}
            {user.banned ? (
              <Button className="w-full" disabled={busy} onClick={() => setBanned(false)}>
                Unban user
              </Button>
            ) : (
              <Button variant="dangerOutline" className="w-full" disabled={busy} onClick={() => setConfirming(true)}>
                <Icon name="ban" />
                Ban user
              </Button>
            )}
          </div>
        </>
      )}
      <ConfirmDialog
        open={confirming}
        title="Ban this user?"
        confirmLabel="Ban user"
        danger
        onConfirm={() => setBanned(true)}
        onClose={() => setConfirming(false)}
      />
    </aside>
  );
}
