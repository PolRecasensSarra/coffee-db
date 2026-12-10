import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAuth, loadConfig } from '../src/firebase.ts';

const sdk = vi.hoisted(() => ({
  auth: { currentUser: null as unknown },
  listener: undefined as ((user: unknown) => void) | undefined,
  setPersistence: vi.fn(),
  signInWithPopup: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  reauthenticateWithPopup: vi.fn(),
  reauthenticateWithCredential: vi.fn(),
  signOut: vi.fn(),
}));

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  setPersistence: sdk.setPersistence,
  signInWithPopup: sdk.signInWithPopup,
  signInWithEmailAndPassword: sdk.signInWithEmailAndPassword,
  reauthenticateWithPopup: sdk.reauthenticateWithPopup,
  reauthenticateWithCredential: sdk.reauthenticateWithCredential,
  signOut: sdk.signOut,
  browserSessionPersistence: 'session',
  getAuth: () => sdk.auth,
  onAuthStateChanged: (_auth: unknown, listener: (user: unknown) => void) => {
    sdk.listener = listener;
    return () => undefined;
  },
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  },
  EmailAuthProvider: { credential: (email: string, password: string) => ({ email, password }) },
}));

const config = { apiKey: 'k', authDomain: 'd', projectId: 'p', appId: 'a' };
const user = (...providers: string[]) => ({
  uid: 'u1',
  email: 'a@example.test',
  providerData: providers.map((providerId) => ({ providerId })),
  getIdToken: vi.fn((force?: boolean) => Promise.resolve(force === true ? 'fresh' : 'token')),
});

beforeEach(() => {
  vi.clearAllMocks();
  sdk.auth.currentUser = null;
});

describe('createAuth', () => {
  it('keeps the session per tab', async () => {
    await createAuth(config);
    expect(sdk.setPersistence).toHaveBeenCalledWith(sdk.auth, 'session');
  });

  it('tells who is signed in', async () => {
    const auth = await createAuth(config);
    const seen: unknown[] = [];
    auth.onUser((value) => seen.push(value));
    sdk.listener?.(null);
    sdk.listener?.(user('password'));
    sdk.listener?.(user('password', 'google.com'));
    expect(seen).toEqual([
      null,
      { uid: 'u1', email: 'a@example.test', usesPassword: true },
      { uid: 'u1', email: 'a@example.test', usesPassword: false },
    ]);
  });

  it('signs in and out, and gives tokens', async () => {
    const auth = await createAuth(config);
    await auth.signInWithGoogle();
    await auth.signInWithPassword('a@example.test', 'test-password');
    expect(sdk.signInWithPopup).toHaveBeenCalledTimes(1);
    expect(sdk.signInWithEmailAndPassword).toHaveBeenCalledWith(sdk.auth, 'a@example.test', 'test-password');
    await expect(auth.getIdToken()).rejects.toThrow('Not signed in');
    sdk.auth.currentUser = user('google.com');
    expect(await auth.getIdToken()).toBe('token');
    expect(await auth.getIdToken(true)).toBe('fresh');
    await auth.signOut();
    expect(sdk.signOut).toHaveBeenCalled();
  });

  it('re-authenticates a Google account with Google, never with a password', async () => {
    const auth = await createAuth(config);
    const current = user('google.com');
    sdk.auth.currentUser = current;
    await auth.reauthenticate('ignored');
    expect(sdk.reauthenticateWithPopup).toHaveBeenCalled();
    expect(sdk.reauthenticateWithCredential).not.toHaveBeenCalled();
    expect(current.getIdToken).toHaveBeenCalledWith(true);
  });

  it('re-authenticates a password account with its password', async () => {
    const auth = await createAuth(config);
    const current = user('password');
    sdk.auth.currentUser = current;
    await auth.reauthenticate('test-password');
    expect(sdk.reauthenticateWithCredential).toHaveBeenCalledWith(current, { email: 'a@example.test', password: 'test-password' });
    await auth.reauthenticate();
    expect(sdk.reauthenticateWithCredential).toHaveBeenLastCalledWith(current, { email: 'a@example.test', password: '' });
  });
});

describe('loadConfig', () => {
  it('reads /config.json', async () => {
    const fetch = vi.fn(() => Promise.resolve(new Response(JSON.stringify(config))));
    vi.stubGlobal('fetch', fetch);
    expect(await loadConfig()).toEqual(config);
    expect(fetch).toHaveBeenCalledWith('/config.json');
    fetch.mockResolvedValueOnce(new Response('', { status: 500 }));
    await expect(loadConfig()).rejects.toThrow('500');
    vi.unstubAllGlobals();
  });
});
