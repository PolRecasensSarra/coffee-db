/**
 * Session first (who is signed in, is it an admin, the second factor), then
 * the screens. Opening the panel makes one API call: `whoami`.
 */
import { AdminApiError, type AdminAuth, type AdminClient, type QueuePage, type SignedInUser } from '@coffee-db/data';
import { Button, Notice } from '@coffee-db/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { forgetEmails } from './google-emails.ts';
import { describeError } from './messages.ts';
import { PanelContext, type Panel } from './panel.ts';
import { Icon } from './icons.tsx';
import { JumpDialog } from './jump.tsx';
import { ThemeSwitch } from './theme-switch.tsx';
import { usePublishState, type PublishState } from './publish-state.ts';
import { href, useRoute } from './router.ts';
import { Audit } from './screens/Audit.tsx';
import { Catalog } from './screens/Catalog.tsx';
import { Duplicates } from './screens/Duplicates.tsx';
import { Home } from './screens/Home.tsx';
import { Import } from './screens/Import.tsx';
import { NewCoffee } from './screens/NewCoffee.tsx';
import { Queue } from './screens/Queue.tsx';
import { Reports } from './screens/Reports.tsx';
import { Review } from './screens/Review.tsx';
import { Suggestion } from './screens/Suggestion.tsx';
import { RoasterPage, Roasters } from './screens/Roasters.tsx';
import { System } from './screens/System.tsx';
import { Users } from './screens/Users.tsx';
import { Card, CodeForm, NotAdmin, ReauthDialog, SignIn } from './session.tsx';
import { ToastProvider, useToast } from './toast.tsx';

type State = { is: 'loading' } | { is: 'signedOut' } | { is: 'notAdmin' } | { is: 'code' } | { is: 'ready' } | { is: 'error'; message: string };

const MAC = /Mac|iPhone|iPad/.test(navigator.userAgent);

const GROUPS = [
  [
    'Moderation',
    [
      ['queue', 'Queue', 'inbox'],
      ['reports', 'Reports', 'flag'],
      ['users', 'Users', 'user'],
    ],
  ],
  [
    'Catalog',
    [
      ['catalog', 'Catalog', 'cup'],
      ['roasters', 'Roasters', 'store'],
      ['duplicates', 'Duplicates', 'copy'],
      ['import', 'Import', 'upload'],
    ],
  ],
  [
    'System',
    [
      ['system', 'System', 'pulse'],
      ['audit', 'Audit', 'file'],
    ],
  ],
] as const;

const NAV_LINK =
  'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-stone-700 no-underline hover:bg-stone-100 hover:text-stone-900 aria-[current=page]:bg-brand-100 aria-[current=page]:text-brand-800 dark:aria-[current=page]:text-brand-400';

/** The menu as Ctrl+K lists it. */
const JUMP_PAGES = [['home', 'Home', 'home'] as const, ...GROUPS.flatMap(([, pages]) => [...pages])].map(([page, label, icon]) => ({ page, label, icon }));

/** Screens without their own menu entry light up the one they belong to. */
function current(page: string): string {
  if (page === 'coffee' || page === 'suggestion') return 'queue';
  if (page === 'new') return 'catalog';
  return page;
}

export function environment(projectId: string): 'prod' | 'dev' | 'local' {
  if (projectId.endsWith('-prod')) return 'prod';
  return projectId.endsWith('-dev') ? 'dev' : 'local';
}

/** How many wait in the queue and in reports, beside their links (block 22). Never in the way: a failure shows nothing. */
function useCounts(client: AdminClient, page: string, signedIn: boolean, round: number): Record<string, number | undefined> {
  const [counts, setCounts] = useState<Record<string, number | undefined>>({});
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    client
      .stats()
      .then((stats) => live && setCounts({ queue: (stats.coffees.pending ?? 0) + (stats.suggestionsOpen ?? 0), reports: stats.reportsOpen }))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [client, page, signedIn, round]);
  return counts;
}

function Count({ value }: { value: number | undefined }) {
  if (value === undefined || value <= 0) return null;
  return (
    <span aria-hidden="true" className="ml-auto rounded-full bg-stone-200/80 px-1.5 py-px text-xs font-semibold text-stone-700 tabular-nums">
      {value > 999 ? '999+' : value}
    </span>
  );
}

/** The strip above every screen while users have not got the latest changes. */
function PublishStrip({ state, busy, onPublish }: { state: PublishState; busy: boolean; onPublish: () => void }) {
  if (state === undefined) return null;
  if (state === 'failed') {
    return (
      <div role="alert" className="flex items-center justify-center gap-3 border-b border-red-200 bg-red-50 px-4 py-1.5 text-sm text-red-800 dark:text-red-400">
        <span>The last publication failed: users don't see your latest changes.</span>
        <Button className="px-2.5 py-1 text-xs" disabled={busy} onClick={onPublish}>
          Try again
        </Button>
      </div>
    );
  }
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-3 border-b border-amber-200 bg-amber-50 px-4 py-1.5 text-sm text-amber-900 dark:text-amber-400"
    >
      {state === 'requested' ? (
        <span>Publishing soon: the next run publishes your changes.</span>
      ) : (
        <>
          <span>Unpublished changes: users don't see them yet.</span>
          <Button className="px-2.5 py-1 text-xs" disabled={busy} onClick={onPublish}>
            Publish now
          </Button>
        </>
      )}
    </div>
  );
}

interface Props {
  auth: AdminAuth;
  client: AdminClient;
  projectId: string;
  googleClientId?: string | undefined;
}

export function App(props: Props) {
  return (
    <ToastProvider>
      <Shell {...props} />
    </ToastProvider>
  );
}

function Shell({ auth, client, projectId, googleClientId }: Props) {
  const [user, setUser] = useState<SignedInUser | null>(null);
  const [state, setState] = useState<State>({ is: 'loading' });
  const [reauth, setReauth] = useState(false);
  const [jumping, setJumping] = useState(false);
  /** Below lg the menu is a drawer: closed by a link, the dimmed page or Esc. */
  const [menu, setMenu] = useState(false);
  const [notice, setNotice] = useState<string>();
  const queue = useRef<QueuePage | null>(null);
  const [page, id] = useRoute();
  const [round, setRound] = useState(0);
  const counts = useCounts(client, page, state.is === 'ready', round);
  const { state: publishState, requested: published, lockdown } = usePublishState(client, page, state.is === 'ready', round);
  const [publishing, setPublishing] = useState(false);
  const toast = useToast();

  const ready = state.is === 'ready';
  // Any link of the menu changes the page: the drawer closes.
  useEffect(() => setMenu(false), [page, id]);
  useEffect(() => {
    if (!menu) return;
    const press = (event: KeyboardEvent) => event.key === 'Escape' && setMenu(false);
    document.addEventListener('keydown', press);
    return () => document.removeEventListener('keydown', press);
  }, [menu]);
  useEffect(() => {
    if (!ready) return;
    const press = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'k') return;
      // Or the browser takes it for its address bar.
      event.preventDefault();
      setJumping(true);
    };
    document.addEventListener('keydown', press);
    return () => document.removeEventListener('keydown', press);
  }, [ready]);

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
          forgetEmails();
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
      uid: user?.uid ?? '',
      env: environment(projectId),
      queue,
      toast,
      google: googleClientId ? { clientId: googleClientId, projectId } : undefined,
      changed: () => setRound((n) => n + 1),
      handle: (error) => {
        if (error instanceof AdminApiError && error.code === 'second_factor_required') setState({ is: 'code' });
        if (error instanceof AdminApiError && error.code === 'recent_login_required') {
          setReauth(true);
          return 'Sign in again, then repeat the action.';
        }
        return describeError(error);
      },
    }),
    [client, user, toast, googleClientId, projectId],
  );

  const publish = () => {
    setPublishing(true);
    setNotice(undefined);
    client
      .publish()
      .then(published, (error: unknown) => setNotice(panel.handle(error)))
      .finally(() => setPublishing(false));
  };

  const signOut = () => {
    // The cookie of the second factor goes first, while there is still a token.
    client
      .endSession()
      .catch(() => undefined)
      .then(() => auth.signOut())
      .catch((error: unknown) => setNotice(describeError(error)));
  };

  if (state.is === 'loading') return <Card><p className="text-sm text-stone-600">Loading…</p></Card>;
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
      <Card title="Could not open the panel">
        <Notice kind="error">{state.message}</Notice>
        <div className="flex gap-2">
          <Button variant="primary" className="flex-1" onClick={() => void check()}>
            Try again
          </Button>
          <Button className="flex-1" onClick={signOut}>
            Sign out
          </Button>
        </div>
      </Card>
    );
  }

  const env = environment(projectId);
  return (
    <PanelContext.Provider value={panel}>
      <div className="flex min-h-screen flex-col lg:flex-row">
        {menu ? <div aria-hidden="true" className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={() => setMenu(false)} /> : null}
        <aside
          className={`flex shrink-0 flex-col gap-4 border-b border-stone-200 bg-white px-3 py-4 lg:sticky lg:top-0 lg:h-screen lg:w-60 lg:border-r lg:border-b-0 lg:py-5 max-lg:fixed max-lg:inset-y-0 max-lg:left-0 max-lg:z-50 max-lg:w-72 max-lg:overflow-y-auto max-lg:border-r max-lg:border-b-0 max-lg:shadow-xl max-lg:transition-[translate,visibility] max-lg:duration-200 ${menu ? '' : 'max-lg:invisible max-lg:-translate-x-full'}`}
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-3 px-2">
            <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-lg bg-brand-700 text-sm font-bold text-on-fill dark:bg-brand-600">
              B
            </span>
            <div className="flex min-w-0 flex-col leading-tight">
              <span className="text-sm font-semibold">Brewari</span>
              <span className="text-xs text-stone-600">Coffee DB admin</span>
            </div>
            <EnvironmentPill env={env} />
            <button type="button" aria-label="Close menu" className="-mr-1 ml-auto flex size-9 cursor-pointer items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 lg:hidden" onClick={() => setMenu(false)}>
              <Icon name="x" className="size-5" />
            </button>
          </div>
          <div className="px-0.5">
            <button
              type="button"
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg border border-stone-200 bg-stone-50 px-2.5 py-1.5 text-sm text-stone-500 shadow-xs hover:border-stone-300 hover:text-stone-700"
              onClick={() => setJumping(true)}
            >
              <Icon name="search" />
              <span className="flex-1 text-left">Search</span>
              <kbd className="hidden lg:inline">{MAC ? '⌘ K' : 'Ctrl K'}</kbd>
            </button>
          </div>
          <nav aria-label="Screens" className="flex flex-col gap-0.5">
            <a href={href('home')} aria-current={page === 'home' ? 'page' : undefined} className={NAV_LINK}>
              <Icon name="home" />
              Home
            </a>
            {GROUPS.map(([group, pages]) => (
              <div key={group} className="flex flex-col gap-0.5">
                <span className="px-2.5 pt-3 pb-1 text-[11px] font-semibold tracking-wider text-stone-500 uppercase">{group}</span>
                {pages.map(([id, label, icon]) => (
                  <a
                    key={id}
                    href={href(id)}
                    aria-current={current(page) === id ? 'page' : undefined}
                    className={NAV_LINK}
                  >
                    <Icon name={icon} />
                    {label}
                    <Count value={counts[id]} />
                  </a>
                ))}
              </div>
            ))}
          </nav>
          <div className="mt-auto flex flex-col gap-2.5 border-t border-stone-200 px-2 pt-4">
            <ThemeSwitch />
            <div className="flex min-w-0 flex-col">
              <span className="text-xs text-stone-500">Signed in as</span>
              <span className="truncate text-sm font-medium" title={user.email ?? user.uid}>
                {user.email ?? user.uid}
              </span>
            </div>
            <div className="flex gap-2">
              <Button className="flex-1 px-2" onClick={() => setReauth(true)}>
                Sign in again
              </Button>
              <Button className="flex-1 px-2" onClick={signOut}>
                Sign out
              </Button>
            </div>
          </div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="sticky top-0 z-30 flex items-center gap-2 border-b border-stone-200 bg-white px-2 py-2 lg:hidden">
            <button type="button" aria-label="Open menu" aria-expanded={menu} className="flex size-10 cursor-pointer items-center justify-center rounded-lg text-stone-700 hover:bg-stone-100" onClick={() => setMenu(true)}>
              <Icon name="menu" className="size-5" />
            </button>
            <span aria-hidden="true" className="flex size-7 items-center justify-center rounded-lg bg-brand-700 text-xs font-bold text-on-fill dark:bg-brand-600">
              B
            </span>
            <span className="text-sm font-semibold">Brewari</span>
            <EnvironmentPill env={env} />
            <button type="button" aria-label="Open search" className="ml-auto flex size-10 cursor-pointer items-center justify-center rounded-lg text-stone-700 hover:bg-stone-100" onClick={() => setJumping(true)}>
              <Icon name="search" className="size-5" />
            </button>
          </div>
          {env === 'prod' ? (
            <header className="flex items-center gap-2 border-b border-red-800 bg-red-700 px-4 py-2 text-sm font-semibold text-on-fill">
              <Icon name="warning" />
              <span>PRODUCTION: real users see every change you make here.</span>
            </header>
          ) : null}
          {lockdown ? (
            <p role="alert" className="flex items-center justify-center gap-2 bg-amber-400 px-4 py-1.5 text-center text-sm font-semibold text-amber-950">
              LOCKDOWN is on: users cannot write.
            </p>
          ) : null}
          <PublishStrip state={publishState} busy={publishing} onPublish={publish} />
        <main className="flex w-full max-w-7xl min-w-0 flex-1 flex-col gap-5 px-4 py-6 sm:px-8 lg:py-8">
          {notice === undefined ? null : <Notice kind="error">{notice}</Notice>}
          <Screen page={page} id={id} />
        </main>
        </div>
      </div>
      <JumpDialog open={jumping} pages={JUMP_PAGES} counts={counts} onClose={() => setJumping(false)} />
      <ReauthDialog
        open={reauth}
        user={user}
        auth={auth}
        onClose={() => setReauth(false)}
        onDone={() => {
          setReauth(false);
          toast('Signed in again.');
        }}
      />
    </PanelContext.Provider>
  );
}

function EnvironmentPill({ env }: { env: 'prod' | 'dev' | 'local' }) {
  const colour = env === 'prod' ? 'bg-red-600 text-on-fill ring-red-600' : 'bg-emerald-50 text-emerald-800 ring-emerald-200 dark:text-emerald-400';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full lg:basis-full lg:justify-center px-2 py-0.5 text-xs font-bold uppercase ring-1 ring-inset ${colour}`}>
      <span aria-hidden="true" className={`size-1.5 rounded-full ${env === 'prod' ? 'bg-on-fill' : 'bg-emerald-600'}`} />
      <span>{env}</span>
    </span>
  );
}

function Screen({ page, id }: { page: string; id: string | undefined }) {
  // A new coffee or roaster is a new screen: nothing of the one before stays.
  switch (page) {
    case 'home':
      return <Home />;
    case 'queue':
      return <Queue />;
    case 'coffee':
      return id === undefined ? <Queue /> : <Review key={id} id={id} />;
    case 'suggestion':
      return id === undefined ? <Queue /> : <Suggestion key={id} id={id} />;
    case 'catalog':
      return <Catalog />;
    case 'import':
      return <Import />;
    case 'new':
      return <NewCoffee />;
    case 'roasters':
      return id === undefined ? <Roasters /> : <RoasterPage key={id} id={id} />;
    case 'duplicates':
      return <Duplicates />;
    case 'users':
      // No key: the list stays as it is when another user is opened.
      return <Users uid={id} />;
    case 'reports':
      return <Reports />;
    case 'system':
      return <System />;
    case 'audit':
      return <Audit />;
    default:
      return <Notice>There is no such screen.</Notice>;
  }
}
