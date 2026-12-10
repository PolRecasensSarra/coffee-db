/** A user by uid (there is no list of users): their counters, ban and unban. */
import { Badge, Button, ConfirmDialog, Notice, TextField } from '@coffee-db/ui';
import { useState, type FormEvent } from 'react';
import { useAction } from '../action.ts';
import { date } from '../format.ts';
import { useLoad, usePanel } from '../panel.ts';
import { go } from '../router.ts';

export function Users({ uid }: { uid: string | undefined }) {
  const [text, setText] = useState(uid ?? '');
  const open = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() !== '') go('users', text.trim());
  };
  return (
    <>
      <h2 className="text-lg font-semibold">Users</h2>
      <p className="text-sm text-stone-600">Emails are not stored here. To close an account, disable it in the Firebase console.</p>
      <form className="flex items-end gap-2" onSubmit={open}>
        <TextField label="User UID" value={text} onChange={(event) => setText(event.target.value)} />
        <Button type="submit">Open</Button>
      </form>
      {uid === undefined ? null : <UserCard key={uid} uid={uid} />}
    </>
  );
}

function UserCard({ uid }: { uid: string }) {
  const { client } = usePanel();
  const card = useLoad(() => client.getUser(uid), uid);
  const { busy, message, run } = useAction();
  const [confirming, setConfirming] = useState(false);
  const user = card.data;
  if (user === undefined) {
    return card.error === undefined ? <p>Loading…</p> : <Notice kind="error">{card.error}</Notice>;
  }
  const setBanned = (banned: boolean) => {
    setConfirming(false);
    run(async () => {
      await (banned ? client.banUser(uid) : client.unbanUser(uid));
      card.set({ ...user, banned });
      return banned ? 'Banned.' : 'Unbanned.';
    });
  };
  return (
    <section className="flex flex-col gap-2">
      <h3 className="break-all font-semibold">
        {user.uid} {user.banned ? <Badge tone="red">banned</Badge> : null}
      </h3>
      <dl className="grid grid-cols-[10rem_1fr] gap-1 text-sm">
        <dt>First submission</dt>
        <dd>{date(user.createdAt)}</dd>
        <dt>Last submission</dt>
        <dd>{user.lastSubmitAt === null ? '—' : date(user.lastSubmitAt)}</dd>
        <dt>Approved</dt>
        <dd>{user.approvedCount}</dd>
        <dt>Pending</dt>
        <dd>{user.pendingCount}</dd>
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
