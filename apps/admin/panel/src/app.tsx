/**
 * Session first (who is signed in, is it an admin, the second factor), then
 * the screens. Opening the panel makes one API call: `whoami`.
 */
import { AdminApiError, type AdminAuth, type AdminClient, type QueuePage, type SignedInUser } from '@coffee-db/data';
import { Badge, Button, Notice } from '@coffee-db/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { describeError } from './messages.ts';
import { PanelContext, type Panel } from './panel.ts';
import { href, useRoute } from './router.ts';
import { Audit } from './screens/Audit.tsx';
import { Catalog } from './screens/Catalog.tsx';
import { Import } from './screens/Import.tsx';
import { NewCoffee } from './screens/NewCoffee.tsx';
import { Queue } from './screens/Queue.tsx';
import { Reports } from './screens/Reports.tsx';
import { Review } from './screens/Review.tsx';
import { RoasterPage, Roasters } from './screens/Roasters.tsx';
import { System } from './screens/System.tsx';
import { Users } from './screens/Users.tsx';
import { Card, CodeForm, NotAdmin, ReauthDialog, SignIn } from './session.tsx';

type State = { is: 'loading' } | { is: 'signedOut' } | { is: 'notAdmin' } | { is: 'code' } | { is: 'ready' } | { is: 'error'; message: string };

const PAGES = [
  ['queue', 'Queue'],
  ['catalog', 'Catalog'],
  ['import', 'Import'],
  ['roasters', 'Roasters'],
  ['users', 'Users'],
  ['reports', 'Reports'],
  ['system', 'System'],
  ['audit', 'Audit'],
] as const;

export function environment(projectId: string): 'prod' | 'dev' | 'local' {
  if (projectId.endsWith('-prod')) return 'prod';
  return projectId.endsWith('-dev') ? 'dev' : 'local';
}

export function App({ auth, client, projectId }: { auth: AdminAuth; client: AdminClient; projectId: string }) {
  const [user, setUser] = useState<SignedInUser | null>(null);
  const [state, setState] = useState<State>({ is: 'loading' });
  const [reauth, setReauth] = useState(false);
  const [notice, setNotice] = useState<string>();
  // Known once the System screen was opened: opening the panel asks for nothing else.
  const [lockdown, setLockdown] = useState(false);
  const queue = useRef<QueuePage | null>(null);
  const [page, id] = useRoute();

  const failed = useCallback((error: unknown): State => {
    const code = error instanceof AdminApiError ? error.code : undefined;
    if (code === 'second_factor_required') return { is: 'code' };
    if (code === 'forbidden') return { is: 'notAdmin' };
    return { is: 'error', message: describeError(error) };
  }, []);

  const check = useCallback(
    () =>
      client.whoami().then(
        () => setState({ is: 'ready' }),
        (error: unknown) => setState(failed(error)),
      ),
    [client, failed],
  );

  useEffect(
    () =>
      auth.onUser((next) => {
        setUser(next);
        queue.current = null;
        if (next === null) {
          setState({ is: 'signedOut' });
          return;
        }
        setState({ is: 'loading' });
        void check();
      }),
    [auth, check],
  );

  const panel = useMemo<Panel>(
    () => ({
      client,
      queue,
      handle: (error) => {
        if (error instanceof AdminApiError && error.code === 'second_factor_required') setState({ is: 'code' });
        if (error instanceof AdminApiError && error.code === 'recent_login_required') {
          setReauth(true);
          return 'Sign in again, then repeat the action.';
        }
        return describeError(error);
      },
    }),
    [client],
  );

  const signOut = () => {
    // The cookie of the second factor goes first, while there is still a token.
    client
      .endSession()
      .catch(() => undefined)
      .then(() => auth.signOut())
      .catch((error: unknown) => setNotice(describeError(error)));
  };

  if (state.is === 'loading') return <Card>Loading…</Card>;
  if (state.is === 'signedOut' || user === null) return <SignIn auth={auth} />;
  if (state.is === 'notAdmin') return <NotAdmin user={user} onSignOut={signOut} />;
  if (state.is === 'code') {
    return (
      <CodeForm
        onSignOut={signOut}
        onCode={async (code) => {
          await client.startSession(code);
          await check();
        }}
      />
    );
  }
  if (state.is === 'error') {
    return (
      <Card>
        <Notice kind="error">{state.message}</Notice>
        <Button onClick={() => void check()}>Try again</Button>
        <Button onClick={signOut}>Sign out</Button>
      </Card>
    );
  }

  const env = environment(projectId);
  return (
    <PanelContext.Provider value={panel}>
      <header
        className={`flex flex-wrap items-center gap-3 border-b px-4 py-2 ${env === 'prod' ? 'border-red-700 bg-red-700 text-white' : 'border-stone-300 bg-white'}`}
      >
        <Badge tone={env === 'prod' ? 'red' : 'neutral'}>{env}</Badge>
        <nav className="flex flex-wrap gap-3 text-sm">
          {PAGES.map(([id, label]) => (
            <a key={id} href={href(id)} aria-current={page === id ? 'page' : undefined} className="aria-[current=page]:font-semibold aria-[current=page]:underline">
              {label}
            </a>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 text-stone-900">
          <Button onClick={() => setReauth(true)}>Sign in again</Button>
          <Button onClick={signOut}>Sign out</Button>
        </div>
      </header>
      {lockdown ? (
        <p role="alert" className="bg-amber-400 px-4 py-1 text-center text-sm font-semibold">
          LOCKDOWN is on: users cannot write.
        </p>
      ) : null}
      <main className="mx-auto flex max-w-6xl flex-col gap-3 p-4">
        {notice === undefined ? null : <Notice>{notice}</Notice>}
        <Screen page={page} id={id} onLockdown={setLockdown} />
      </main>
      <ReauthDialog
        open={reauth}
        user={user}
        auth={auth}
        onClose={() => setReauth(false)}
        onDone={() => {
          setReauth(false);
          setNotice('Signed in again.');
        }}
      />
    </PanelContext.Provider>
  );
}

function Screen({ page, id, onLockdown }: { page: string; id: string | undefined; onLockdown: (enabled: boolean) => void }) {
  // A new coffee or roaster is a new screen: nothing of the one before stays.
  switch (page) {
    case 'queue':
      return <Queue />;
    case 'coffee':
      return id === undefined ? <Queue /> : <Review key={id} id={id} />;
    case 'catalog':
      return <Catalog />;
    case 'import':
      return <Import />;
    case 'new':
      return <NewCoffee />;
    case 'roasters':
      return id === undefined ? <Roasters /> : <RoasterPage key={id} id={id} />;
    case 'users':
      return <Users key={id} uid={id} />;
    case 'reports':
      return <Reports />;
    case 'system':
      return <System onLockdown={onLockdown} />;
    case 'audit':
      return <Audit />;
    default:
      return <Notice>There is no such screen.</Notice>;
  }
}
