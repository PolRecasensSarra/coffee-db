/** Everyone who sent a coffee, and one of them by uid: their counters, ban and unban. */
import type { UserListItem } from '@coffee-db/data';
import { Badge, Button, ConfirmDialog, Empty, Notice, PageHeader, TextField } from '@coffee-db/ui';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAction } from '../action.ts';
import { LoadMoreWhenSeen } from '../coffee-rows.tsx';
import { date } from '../format.ts';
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
      <form className="flex items-end gap-2 rounded-xl border border-stone-200 bg-white p-4 shadow-xs" onSubmit={open}>
        <div className="max-w-md flex-1">
          <TextField label="User UID" value={text} onChange={(event) => setText(event.target.value)} />
        </div>
        <Button type="submit" variant="primary">
          Open
        </Button>
      </form>
      {uid === undefined ? null : (
        <UserCard key={uid} uid={uid} onBanned={(value) => banned(uid, value)} />
      )}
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
            <th>First seen</th>
            <th>
              <span className="sr-only">Banned</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((user) => (
            <tr key={user.uid} className={user.uid === open ? 'bg-brand-50' : ''} aria-current={user.uid === open ? 'true' : undefined}>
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

function UserCard({ uid, onBanned }: { uid: string; onBanned: (banned: boolean) => void }) {
  const { client, toast } = usePanel();
  const card = useLoad(() => client.getUser(uid), uid);
  const { busy, message, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const user = card.data;
  // Opened from a row far down the table: the card is above, out of sight.
  // Only once it has its full height, or the browser keeps the table in place as it grows.
  const box = useRef<HTMLElement>(null);
  const shown = user !== undefined;
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: 'nearest' });
  }, [shown]);
  if (user === undefined) {
    return card.error === undefined ? <Loading /> : <Notice kind="error">{card.error}</Notice>;
  }
  const setBanned = (banned: boolean) => {
    setConfirming(false);
    run(async () => {
      await (banned ? client.banUser(uid) : client.unbanUser(uid));
      card.set({ ...user, banned });
      onBanned(banned);
      toast(banned ? 'Banned.' : 'Unbanned.');
    });
  };
  return (
    <section ref={box} className="flex max-w-2xl scroll-mt-6 flex-col gap-4 rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
      <h3 className="flex flex-wrap items-center gap-2 font-mono text-sm font-semibold break-all">
        {user.uid} {user.banned ? <Badge tone="red">banned</Badge> : null}
      </h3>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        {(
          [
            ['First submission', date(user.createdAt)],
            ['Last submission', user.lastSubmitAt === null ? '—' : date(user.lastSubmitAt)],
            ['Approved', user.approvedCount],
            ['Pending', user.pendingCount],
          ] as const
        ).map(([name, value]) => (
          <div key={name} className="flex flex-col gap-0.5 rounded-lg bg-stone-50 px-3 py-2">
            <dt className="text-xs font-medium text-stone-500">{name}</dt>
            <dd className="font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      {message === undefined ? null : <Notice>{message}</Notice>}
      {user.banned ? (
        <Button className="self-start" disabled={busy} onClick={() => setBanned(false)}>
          Unban
        </Button>
      ) : (
        <Button className="self-start" variant="danger" disabled={busy} onClick={() => setConfirming(true)}>
          Ban
        </Button>
      )}
      <ConfirmDialog
        open={confirming}
        title="Ban this user?"
        confirmLabel="Ban user"
        danger
        onConfirm={() => setBanned(true)}
        onClose={() => setConfirming(false)}
      />
    </section>
  );
}
