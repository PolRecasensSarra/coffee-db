/** A fake API client and a fake Firebase: no network, every call counted. */
import { AdminApiError, type AdminAuth, type AdminClient, type QueueCoffee, type QueueItem, type QueuePage, type SignedInUser } from '@coffee-db/data';
import { render } from '@testing-library/react';
import { vi, type Mock } from 'vitest';
import { App } from '../src/app.tsx';

export type FakeClient = { [K in keyof AdminClient]: Mock<AdminClient[K]> };

export const apiError = (code: string, status = 400, extra: Record<string, unknown> = {}) => new AdminApiError(status, code, extra);

export const item = (n: number, change: Partial<QueueCoffee> = {}): QueueCoffee => ({
  kind: 'coffee',
  id: `id-${n}`,
  name: `Coffee ${n}`,
  createdBy: 'u1',
  createdAt: 1_765_300_000_000 + n,
  updatedAt: 1_765_300_000_000 + n,
  possibleDuplicates: [],
  offensiveWords: null,
  roasterName: 'Roaster',
  roasterStatus: 'approved',
  ...change,
});

export const queuePage = (items: QueueItem[], change: Partial<QueuePage> = {}): QueuePage => ({
  items,
  cursor: null,
  more: false,
  counts: { pending: items.length, roastersPending: 0, reportsOpen: 0, suggestionsOpen: 0 },
  now: 1_765_300_000_000,
  ...change,
});

/** Every method resolves to nothing useful until a test says otherwise. */
export function fakeClient(): FakeClient {
  const methods = new Map<string, Mock>();
  const client = new Proxy({} as FakeClient, {
    get: (_target, name: string) => {
      let mock = methods.get(name);
      if (mock === undefined) {
        mock = vi.fn(() => Promise.resolve({}));
        methods.set(name, mock);
      }
      return mock;
    },
  });
  client.whoami.mockResolvedValue({ uid: 'admin', admin: true, recentLogin: true });
  client.queue.mockResolvedValue(queuePage([]));
  client.sentBy.mockResolvedValue({ items: [], states: [] });
  return client;
}

export const ADMIN_USER: SignedInUser = { uid: 'admin', email: 'admin@example.test', usesPassword: false };

export function fakeAuth(user: SignedInUser | null = ADMIN_USER) {
  let listener: (user: SignedInUser | null) => void = () => undefined;
  const auth = {
    onUser: vi.fn((next: (user: SignedInUser | null) => void) => {
      listener = next;
      next(user);
      return () => undefined;
    }),
    signInWithGoogle: vi.fn(() => Promise.resolve()),
    signInWithPassword: vi.fn<AdminAuth['signInWithPassword']>(() => Promise.resolve()),
    reauthenticate: vi.fn<AdminAuth['reauthenticate']>(() => Promise.resolve()),
    signOut: vi.fn(() => {
      listener(null);
      return Promise.resolve();
    }),
    getIdToken: vi.fn(() => Promise.resolve('token')),
  } satisfies AdminAuth;
  return auth;
}

export function start({ client = fakeClient(), auth = fakeAuth(), projectId = 'remembrew-dev', atHome = false } = {}) {
  // An empty address opens Home (block A14); the screens' tests start at the queue.
  if (!atHome && window.location.hash === '') window.location.hash = '#/queue';
  const view = render(<App auth={auth} client={client as unknown as AdminClient} projectId={projectId} />);
  /** Names of the API calls made so far. */
  const calls = () =>
    (['whoami', 'startSession', 'endSession', 'queue', 'approveBatch', 'getCoffee', 'getPhoto'] as const).flatMap((name) =>
      client[name].mock.calls.map(() => name),
    );
  return { ...view, client, auth, calls };
}
