/**
 * The users' emails, read from Firebase Auth with the admin's own Google
 * permission (block A7). The token and the emails live only in this module's
 * memory: nothing is stored, and the admin API takes no part.
 */

/** The narrowest scope that accounts:lookup accepts. */
const SCOPE = 'https://www.googleapis.com/auth/identitytoolkit';
/** As many uids as one accounts:lookup takes. */
const BATCH = 100;
export const NOT_ALLOWED = 'Google did not allow it. Sign in with the account that owns the Firebase project.';

export interface UserEmail {
  /** Empty when the account has none, or no longer exists. */
  email: string;
  disabled: boolean;
}

interface Session {
  token: string;
  expiresAt: number;
  emails: Map<string, UserEmail>;
}

let session: Session | undefined;
let stopWaiting = () => {};

export function forgetEmails(): void {
  stopWaiting();
  session = undefined;
}

function live(): Session | undefined {
  if (session !== undefined && session.expiresAt <= Date.now()) session = undefined;
  return session;
}

/** When the permission ends; undefined without one. */
export const emailsUntil = () => live()?.expiresAt;

/**
 * Opens Google's window and waits for oauth-callback.html to send the token back.
 * A second call replaces the first, whose window the admin may have just closed.
 */
export function signInForEmails(clientId: string): Promise<number> {
  stopWaiting();
  const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `${location.origin}/oauth-callback.html`,
    response_type: 'token',
    scope: SCOPE,
    prompt: 'select_account',
    state,
  }).toString();
  return new Promise((resolve, reject) => {
    const receive = (event: MessageEvent) => {
      if (event.origin !== location.origin) return;
      const data = event.data as { type?: unknown; state?: unknown; accessToken?: unknown; expiresIn?: unknown } | null;
      if (data?.type !== 'remembrew-oauth' || data.state !== state) return;
      stopWaiting();
      const seconds = Number(data.expiresIn);
      if (typeof data.accessToken !== 'string' || data.accessToken === '' || !(seconds > 0)) return reject(new Error(NOT_ALLOWED));
      session = { token: data.accessToken, expiresAt: Date.now() + seconds * 1000, emails: new Map() };
      resolve(session.expiresAt);
    };
    stopWaiting = () => window.removeEventListener('message', receive);
    window.addEventListener('message', receive);
    if (window.open(url, 'remembrew-oauth', 'popup,width=500,height=600') === null) {
      stopWaiting();
      reject(new Error('The browser blocked the Google window. Allow pop-ups for this site and try again.'));
    }
  });
}

interface Account {
  localId: string;
  email?: string;
  disabled?: boolean;
}

/** The emails of these users, asking only for the ones not read yet. */
export async function lookupEmails(projectId: string, uids: readonly string[]): Promise<Map<string, UserEmail>> {
  const current = live();
  if (current === undefined) return new Map();
  const missing = uids.filter((uid) => !current.emails.has(uid));
  for (let from = 0; from < missing.length; from += BATCH) {
    const localId = missing.slice(from, from + BATCH);
    const response = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts:lookup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${current.token}`, 'Content-Type': 'application/json', 'X-Goog-User-Project': projectId },
      body: JSON.stringify({ localId }),
    });
    if (response.status === 401 || response.status === 403) {
      forgetEmails();
      throw new Error(NOT_ALLOWED);
    }
    if (!response.ok) throw new Error('Google could not be asked for the emails. Reload the page to try again.');
    const { users = [] } = (await response.json()) as { users?: Account[] };
    const found = new Map(users.map((user) => [user.localId, user]));
    for (const uid of localId) {
      const user = found.get(uid);
      current.emails.set(uid, { email: user?.email ?? '', disabled: user?.disabled === true });
    }
  }
  return new Map(current.emails);
}
