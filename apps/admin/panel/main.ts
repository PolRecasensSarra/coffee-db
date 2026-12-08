/**
 * Block 3 sign-in page of the admin panel (the full panel is block 12).
 * - First sign-in with Google creates the Remembrew account and shows its
 *   User UID (block 3.2: no app or web with accounts exists yet).
 * - Then the 6-digit code unlocks the admin API for 12 h.
 * - "Sign in again" refreshes `auth_time` for destructive actions; a Google
 *   account re-authenticates with Google, never with a password.
 * Text only (`textContent`): nothing is ever inserted as HTML.
 */
import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  browserSessionPersistence,
  getAuth,
  onAuthStateChanged,
  reauthenticateWithPopup,
  setPersistence,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (node === null) throw new Error(`Missing #${id}`);
  return node as T;
}

function say(text: string): void {
  el('message').textContent = text;
}

async function api(user: User, method: string, path: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { Authorization: `Bearer ${await user.getIdToken()}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  return fetch(path, {
    method,
    headers,
    credentials: 'same-origin',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function errorOf(response: Response): Promise<string> {
  try {
    const data = (await response.json()) as { error?: unknown };
    return typeof data.error === 'string' ? data.error : `http_${response.status}`;
  } catch {
    return `http_${response.status}`;
  }
}

async function render(user: User | null): Promise<void> {
  el('signed-out').hidden = user !== null;
  el('signed-in').hidden = user === null;
  el('code-form').hidden = true;
  el('admin').hidden = true;
  if (user === null) {
    say('');
    return;
  }
  el('email').textContent = user.email ?? '';
  el('uid').textContent = user.uid;

  const response = await api(user, 'GET', '/v1/admin/whoami');
  if (response.ok) {
    const data = (await response.json()) as { recentLogin?: boolean };
    el('admin').hidden = false;
    el('admin-status').textContent = data.recentLogin
      ? 'You are the admin. Destructive actions are allowed (signed in less than 12 h ago).'
      : 'You are the admin. Sign in again with Google before destructive actions.';
    say('');
    return;
  }
  const error = await errorOf(response);
  if (error === 'second_factor_required') {
    el('code-form').hidden = false;
    say('Enter the code from your authenticator app.');
  } else if (error === 'forbidden') {
    say('This account is not an admin. Copy the User UID above to set ADMIN_UIDS.');
  } else if (error === 'not_configured') {
    say('The second factor is not set up in this environment yet.');
  } else {
    say(`Something went wrong (${error}).`);
  }
}

async function main(): Promise<void> {
  const config = (await (await fetch('/config.json')).json()) as Record<string, string>;
  const auth = getAuth(initializeApp(config));
  // Per tab: closing the tab signs out of the panel.
  await setPersistence(auth, browserSessionPersistence);
  el('env').textContent = `Project: ${config.projectId ?? '?'}`;
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  const guard = (action: () => Promise<void>) => () => {
    action().catch((error: unknown) => say(error instanceof Error ? error.message : 'Something went wrong.'));
  };

  el('sign-in').addEventListener('click', guard(async () => {
    await signInWithPopup(auth, provider);
  }));

  el('reauth').addEventListener('click', guard(async () => {
    if (auth.currentUser === null) return;
    await reauthenticateWithPopup(auth.currentUser, provider);
    await auth.currentUser.getIdToken(true);
    await render(auth.currentUser);
  }));

  el('sign-out').addEventListener('click', guard(async () => {
    if (auth.currentUser !== null) await api(auth.currentUser, 'DELETE', '/v1/admin/session');
    await signOut(auth);
  }));

  el<HTMLFormElement>('code-form').addEventListener('submit', (event) => {
    event.preventDefault();
    guard(async () => {
      if (auth.currentUser === null) return;
      const input = el<HTMLInputElement>('code');
      const response = await api(auth.currentUser, 'POST', '/v1/admin/session', { code: input.value.trim() });
      input.value = '';
      if (!response.ok) {
        const error = await errorOf(response);
        say(error === 'wrong_code' ? 'Wrong code. Try the next one.' : error === 'too_many_attempts' ? 'Too many tries. Wait a minute.' : `Could not unlock (${error}).`);
        return;
      }
      await render(auth.currentUser);
    })();
  });

  onAuthStateChanged(auth, (user) => {
    render(user).catch(() => say('Could not reach the admin API.'));
  });
}

main().catch(() => say('Could not load the panel.'));
