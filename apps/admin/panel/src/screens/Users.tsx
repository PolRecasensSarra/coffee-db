/** A user by uid (there is no list of users): their counters, ban and unban. */
import { Badge, Button, ConfirmDialog, Notice, PageHeader, TextField } from '@coffee-db/ui';
import { useState, type FormEvent } from 'react';
import { useAction } from '../action.ts';
import { date } from '../format.ts';
import { useLoad, usePanel } from '../panel.ts';
import { go } from '../router.ts';
import { Loading } from '../ui.tsx';

export function Users({ uid }: { uid: string | undefined }) {
  const [text, setText] = useState(uid ?? '');
  const open = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() !== '') go('users', text.trim());
  };
  return (
    <>
      <PageHeader title="Users" description="Emails are not stored here. To close an account, disable it in the Firebase console." />
      <form className="flex items-end gap-2 rounded-xl border border-stone-200 bg-white p-4 shadow-xs" onSubmit={open}>
        <div className="max-w-md flex-1">
          <TextField label="User UID" value={text} onChange={(event) => setText(event.target.value)} />
        </div>
        <Button type="submit" variant="primary">
          Open
        </Button>
      </form>
      {uid === undefined ? null : <UserCard key={uid} uid={uid} />}
    </>
  );
}

function UserCard({ uid }: { uid: string }) {
  const { client, toast } = usePanel();
  const card = useLoad(() => client.getUser(uid), uid);
  const { busy, message, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const user = card.data;
  if (user === undefined) {
    return card.error === undefined ? <Loading /> : <Notice kind="error">{card.error}</Notice>;
  }
  const setBanned = (banned: boolean) => {
    setConfirming(false);
    run(async () => {
      await (banned ? client.banUser(uid) : client.unbanUser(uid));
      card.set({ ...user, banned });
      toast(banned ? 'Banned.' : 'Unbanned.');
    });
  };
  return (
    <section className="flex max-w-2xl flex-col gap-4 rounded-xl border border-stone-200 bg-white p-5 shadow-xs">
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
