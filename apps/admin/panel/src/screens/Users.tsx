/** Everyone who sent a coffee; one of them opens in a side panel: their counters, ban and unban. */
import type { UserListItem } from '@coffee-db/data';
import { Badge, Button, ConfirmDialog, Empty, Notice, PageHeader, TextField } from '@coffee-db/ui';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { useAction } from '../action.ts';
import { LoadMoreWhenSeen } from '../coffee-rows.tsx';
import { date } from '../format.ts';
import { Icon } from '../icons.tsx';
import { usePages } from '../pages.ts';
import { useLoad, usePanel } from '../panel.ts';
import { go, href } from '../router.ts';
import { Loading, ROW_LINK, TABLE, TABLE_BOX } from '../ui.tsx';

export function Users({ uid }: { uid: string | undefined }) {
  const { client } = usePanel();
  const list = usePages<UserListItem>((cursor) => client.listUsers(cursor === undefined ? {} : { cursor }));
  const [text, setText] = useState(uid ?? '');
  useEffect(() => setText(uid ?? ''), [uid]);
  const open = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() !== '') go('users', text.trim());
  };
  const banned = (of: string, value: boolean) => list.change((user) => (user.uid === of ? { ...user, banned: value } : user));
  return (
    <>
      <PageHeader title="Users" description="Everyone who sent a coffee, most recent first. To close an account, disable it in the Firebase console." />
      <form className="flex items-end gap-2" onSubmit={open}>
        <div className="max-w-sm flex-1">
          <TextField label="User UID" value={text} onChange={(event) => setText(event.target.value)} />
        </div>
        <Button type="submit" variant="primary">
          Open
        </Button>
      </form>
      {list.error === undefined ? null : <Notice kind="error">{list.error}</Notice>}
      {list.items === undefined ? (
        list.error === undefined ? (
          <Loading />
        ) : null
      ) : list.items.length === 0 ? (
        <Empty>Nobody has sent a coffee yet.</Empty>
      ) : (
        <UserTable items={list.items} open={uid} />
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
      {uid === undefined ? null : <UserPanel key={uid} uid={uid} onBanned={(value) => banned(uid, value)} />}
    </>
  );
}

function UserTable({ items, open }: { items: UserListItem[]; open: string | undefined }) {
  return (
    <div className={TABLE_BOX}>
      <table className={TABLE}>
        <thead>
          <tr>
            <th>User</th>
            <th className="text-right">Approved</th>
            <th className="text-right">Pending</th>
            <th>Last submission</th>
            <th>First submission</th>
            {/* relative: the hidden text is absolute and would widen the page on narrow screens. */}
            <th className="relative">
              <span className="sr-only">Banned</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((user) => (
            <tr
              key={user.uid}
              data-uid={user.uid}
              className={`cursor-pointer hover:bg-stone-50 ${user.uid === open ? 'bg-brand-50' : ''}`}
              aria-current={user.uid === open ? 'true' : undefined}
              onClick={(event) => {
                // The link moves by itself.
                if ((event.target as HTMLElement).closest('a') === null) go('users', user.uid === open ? undefined : user.uid);
              }}
            >
              <td>
                <a className={`${ROW_LINK} font-mono text-xs`} href={href('users', user.uid)} title={user.uid}>
                  {user.uid.length > 12 ? `${user.uid.slice(0, 12)}…` : user.uid}
                </a>
              </td>
              <td className="text-right tabular-nums">{user.approvedCount}</td>
              <td className="text-right tabular-nums">{user.pendingCount}</td>
              <td className="whitespace-nowrap">{date(user.lastSubmitAt)}</td>
              <td className="whitespace-nowrap">{date(user.createdAt)}</td>
              <td>{user.banned ? <Badge tone="red">banned</Badge> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Closes the panel; the focus goes back to its row, if that one is on screen. */
function close(uid: string) {
  const row = [...document.querySelectorAll<HTMLElement>('tr[data-uid]')].find((tr) => tr.dataset.uid === uid);
  const box = row?.getBoundingClientRect();
  if (box !== undefined && box.bottom > 0 && box.top < window.innerHeight) row?.querySelector('a')?.focus({ preventScroll: true });
  go('users');
}

/** One user, over the right side: the list behind stays where it was and can still be used. */
function UserPanel({ uid, onBanned }: { uid: string; onBanned: (banned: boolean) => void }) {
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
    <aside aria-labelledby={heading} className="fixed inset-y-0 right-0 z-30 flex w-full flex-col border-l border-stone-200 bg-white shadow-xl sm:w-[400px]">
      <div className="flex items-start gap-3 border-b border-stone-200 px-5 py-4">
        <h2 id={heading} className="min-w-0 flex-1 font-mono text-sm font-semibold break-all">
          {uid}
        </h2>
        {user?.banned ? <Badge tone="red">banned</Badge> : null}
        <Button variant="ghost" className="-m-1.5 p-1.5" aria-label="Close" onClick={() => close(uid)}>
          <Icon name="x" />
        </Button>
      </div>
      <div className="flex-1 overflow-y-auto px-5 py-2">
        {user === undefined ? (
          card.error === undefined ? (
            <Loading />
          ) : (
            <Notice kind="error">{card.error}</Notice>
          )
        ) : (
          <dl className="divide-y divide-stone-100 text-sm">
            {(
              [
                ['Approved', user.approvedCount],
                ['Pending', user.pendingCount],
                ['Last submission', user.lastSubmitAt === null ? '—' : date(user.lastSubmitAt)],
                ['First submission', date(user.createdAt)],
              ] as const
            ).map(([name, value]) => (
              <div key={name} className="flex items-baseline justify-between gap-4 py-2.5">
                <dt className="text-stone-500">{name}</dt>
                <dd className="font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        {message === undefined ? null : <Notice>{message}</Notice>}
      </div>
      {user === undefined ? null : (
        <div className="flex border-t border-stone-200 px-5 py-4">
          {user.banned ? (
            <Button disabled={busy} onClick={() => setBanned(false)}>
              Unban
            </Button>
          ) : (
            <Button variant="danger" disabled={busy} onClick={() => setConfirming(true)}>
              Ban
            </Button>
          )}
        </div>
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
