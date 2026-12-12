/** The screens before the panel, and signing in again for destructive actions. */
import type { AdminAuth, SignedInUser } from '@coffee-db/data';
import { Button, Dialog, Notice, TextField } from '@coffee-db/ui';
import { useState, type FormEvent, type ReactNode } from 'react';
import { describeError } from './messages.ts';

/** The screens before the panel: one centred card, with the step when there is one. */
export function Card({ step, title, intro, children }: { step?: string; title?: string; intro?: string; children: ReactNode }) {
  return (
    <main className="flex min-h-screen items-start justify-center px-4 py-16 sm:items-center">
      <div className="flex w-full max-w-sm flex-col gap-5 rounded-2xl border border-stone-200 bg-white p-7 shadow-lg shadow-black/5">
        <div className="flex items-center gap-2.5">
          <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-lg bg-brand-700 text-sm font-bold text-on-fill dark:bg-brand-600">
            R
          </span>
          <h1 className="text-base font-semibold">Remembrew Coffee DB admin</h1>
        </div>
        {title === undefined ? null : (
          <div className="flex flex-col gap-1">
            {step === undefined ? null : <span className="text-xs font-semibold tracking-wider text-stone-500 uppercase">{step}</span>}
            <h2 className="text-xl font-bold tracking-tight">{title}</h2>
            {intro === undefined ? null : <p className="text-sm text-stone-600">{intro}</p>}
          </div>
        )}
        {children}
      </div>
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
    <Card step="Step 1 of 2" title="Sign in" intro="Use the admin account of this environment.">
      <Button variant="primary" className="py-2.5" disabled={busy} onClick={() => run(() => auth.signInWithGoogle())}>
        Continue with Google
      </Button>
      <div aria-hidden="true" className="flex items-center gap-3 text-xs text-stone-500">
        <span className="h-px flex-1 bg-stone-200" />
        or with email
        <span className="h-px flex-1 bg-stone-200" />
      </div>
      <form className="flex flex-col gap-3" onSubmit={submit}>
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
    <Card title="Not an admin">
      <Notice kind="error">This account is not an admin. Copy the User UID to set ADMIN_UIDS.</Notice>
      <p className="text-sm">{user.email}</p>
      <code className="rounded-lg bg-stone-100 px-2.5 py-1.5 font-mono text-sm break-all ring-1 ring-stone-200">{user.uid}</code>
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
    <Card step="Step 2 of 2" title="Enter your code" intro="Open your authenticator app and type the 6-digit code for Remembrew.">
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <TextField
          label="6-digit code from your authenticator app"
          className="w-full rounded-xl border-2 border-stone-300 bg-white px-3 py-3 text-center font-mono text-2xl tracking-[0.4em] focus:border-brand-700 focus:outline-2 focus:outline-offset-0 focus:outline-brand-200"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          required
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <Button type="submit" variant="primary" className="py-2.5" disabled={busy}>
          Unlock
        </Button>
      </form>
      {error === undefined ? null : <Notice kind="error">{error}</Notice>}
      <Button variant="ghost" className="self-center" onClick={onSignOut}>
        Sign out
      </Button>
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
      <p className="text-sm text-stone-600">Deleting, merging and banning need a sign-in younger than 12 hours.</p>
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
