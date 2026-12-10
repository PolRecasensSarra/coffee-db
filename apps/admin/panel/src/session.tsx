/** The screens before the panel, and signing in again for destructive actions. */
import type { AdminAuth, SignedInUser } from '@coffee-db/data';
import { Button, Dialog, Notice, TextField } from '@coffee-db/ui';
import { useState, type FormEvent, type ReactNode } from 'react';
import { describeError } from './messages.ts';

export function Card({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto mt-16 flex max-w-sm flex-col gap-3 px-4">
      <h1 className="text-xl font-semibold">Remembrew Coffee DB admin</h1>
      {children}
    </main>
  );
}

/** Runs one thing at a time and keeps its error. */
function useAction() {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const run = (action: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    action()
      .catch((cause: unknown) => setError(describeError(cause)))
      .finally(() => setBusy(false));
  };
  return { error, busy, run };
}

export function SignIn({ auth }: { auth: AdminAuth }) {
  const { error, busy, run } = useAction();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    run(() => auth.signInWithPassword(email, password));
  };
  return (
    <Card>
      <Button variant="primary" disabled={busy} onClick={() => run(() => auth.signInWithGoogle())}>
        Continue with Google
      </Button>
      <form className="flex flex-col gap-2" onSubmit={submit}>
        <TextField label="Email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Button type="submit" disabled={busy}>
          Sign in
        </Button>
      </form>
      {error === undefined ? null : <Notice kind="error">{error}</Notice>}
    </Card>
  );
}

export function NotAdmin({ user, onSignOut }: { user: SignedInUser; onSignOut: () => void }) {
  return (
    <Card>
      <Notice kind="error">This account is not an admin. Copy the User UID to set ADMIN_UIDS.</Notice>
      <p className="text-sm">{user.email}</p>
      <code className="break-all rounded bg-stone-200 px-2 py-1 text-sm">{user.uid}</code>
      <Button onClick={onSignOut}>Sign out</Button>
    </Card>
  );
}

export function CodeForm({ onCode, onSignOut }: { onCode: (code: string) => Promise<void>; onSignOut: () => void }) {
  const { error, busy, run } = useAction();
  const [code, setCode] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    run(async () => {
      setCode('');
      await onCode(code.trim());
    });
  };
  return (
    <Card>
      <form className="flex flex-col gap-2" onSubmit={submit}>
        <TextField
          label="6-digit code from your authenticator app"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          required
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <Button type="submit" variant="primary" disabled={busy}>
          Unlock
        </Button>
      </form>
      {error === undefined ? null : <Notice kind="error">{error}</Notice>}
      <Button onClick={onSignOut}>Sign out</Button>
    </Card>
  );
}

export function ReauthDialog({ open, user, auth, onDone, onClose }: { open: boolean; user: SignedInUser; auth: AdminAuth; onDone: () => void; onClose: () => void }) {
  return (
    <Dialog open={open} title="Sign in again" onClose={onClose}>
      <ReauthBody user={user} auth={auth} onDone={onDone} onClose={onClose} />
    </Dialog>
  );
}

function ReauthBody({ user, auth, onDone, onClose }: { user: SignedInUser; auth: AdminAuth; onDone: () => void; onClose: () => void }) {
  const { error, busy, run } = useAction();
  const [password, setPassword] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    run(async () => {
      await auth.reauthenticate(user.usesPassword ? password : undefined);
      onDone();
    });
  };
  return (
    <form className="flex flex-col gap-3" onSubmit={submit}>
      <p className="text-sm">Deleting, merging and banning need a sign-in younger than 12 hours.</p>
      {user.usesPassword ? (
        <TextField label="Password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
      ) : null}
      {error === undefined ? null : <Notice kind="error">{error}</Notice>}
      <div className="flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy}>
          {user.usesPassword ? 'Sign in' : 'Continue with Google'}
        </Button>
      </div>
    </form>
  );
}
