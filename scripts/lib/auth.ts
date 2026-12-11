/** Firebase Auth accounts, read with the job's Workload Identity token (read only). */
export interface AuthUser {
  localId: string;
  createdAt?: string | undefined;
  passwordHash?: string | undefined;
  providerUserInfo?: Array<{ providerId: string }>;
  [field: string]: unknown;
}

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export async function listAuthUsers(project: string, token: string, fetcher: Fetcher = fetch): Promise<AuthUser[]> {
  const users: AuthUser[] = [];
  let page = '';
  do {
    const url = `https://identitytoolkit.googleapis.com/v1/projects/${project}/accounts:batchGet?maxResults=1000${
      page === '' ? '' : `&nextPageToken=${encodeURIComponent(page)}`
    }`;
    const response = await fetcher(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`Listing the accounts answered HTTP ${response.status}`);
    const body = (await response.json()) as { users?: AuthUser[]; nextPageToken?: string };
    users.push(...(body.users ?? []));
    page = body.nextPageToken ?? '';
  } while (page !== '');
  return users;
}

/** Without permission to read the hash configuration, Google sends the word REDACTED instead. */
const REDACTED = Buffer.from('REDACTED').toString('base64');

export function hashesMissing(users: readonly AuthUser[]): boolean {
  const withPassword = users.filter((user) => user.providerUserInfo?.some((p) => p.providerId === 'password'));
  return withPassword.length > 0 && withPassword.every((user) => user.passwordHash === undefined || user.passwordHash === REDACTED);
}

const DAY = 24 * 60 * 60 * 1000;

/** Many accounts at once: more than 50 in a day, or over 3 times the average of the week before (from 10). */
export function signupSpike(users: readonly AuthUser[], now: number): boolean {
  const ages = users.map((user) => now - Number(user.createdAt ?? 0));
  const today = ages.filter((age) => age < DAY).length;
  const week = ages.filter((age) => age >= DAY && age < 8 * DAY).length;
  return today > 50 || (today >= 10 && today > (3 * week) / 7);
}

/**
 * The accounts D1 still has and Auth does not. Null = too many to be true
 * (Auth answered nothing, or over 5 % of the users): delete none.
 */
export function goneAccounts(stored: ReadonlySet<string>, users: readonly AuthUser[]): string[] | null {
  const alive = new Set(users.map((user) => user.localId));
  const gone = [...stored].filter((uid) => !alive.has(uid)).sort();
  if (stored.size > 0 && users.length === 0) return null;
  return gone.length > Math.max(5, stored.size * 0.05) ? null : gone;
}

/** What an email to an author needs, and nothing else. Never stored. */
export interface AuthContact {
  email: string;
  emailVerified: boolean;
  disabled: boolean;
}

/** The accounts behind some uids, 100 per call. A uid that is gone is not in the answer. */
export async function lookupAuthUsers(project: string, token: string, uids: readonly string[], fetcher: Fetcher = fetch): Promise<Map<string, AuthContact>> {
  const contacts = new Map<string, AuthContact>();
  for (let i = 0; i < uids.length; i += 100) {
    const response = await fetcher(`https://identitytoolkit.googleapis.com/v1/projects/${project}/accounts:lookup`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ localId: uids.slice(i, i + 100) }),
    });
    if (!response.ok) throw new Error(`Looking up accounts answered HTTP ${response.status}`);
    const body = (await response.json()) as { users?: Array<{ localId: string; email?: string; emailVerified?: boolean; disabled?: boolean }> };
    for (const user of body.users ?? []) {
      contacts.set(user.localId, { email: user.email ?? '', emailVerified: user.emailVerified === true, disabled: user.disabled === true });
    }
  }
  return contacts;
}
