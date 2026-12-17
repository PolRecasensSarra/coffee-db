import { AdminApiError } from '@coffee-db/data';

/** What the admin reads, chosen by the code of the error, never by its text. */
const MESSAGES: Record<string, string> = {
  network: 'No answer from the server. Check your connection.',
  unauthorized: 'Your sign-in expired. Sign out and sign in again.',
  forbidden: 'This account is not an admin.',
  not_configured: 'The second factor is not set up in this environment yet.',
  wrong_code: 'Wrong code. Try the next one.',
  too_many_attempts: 'Too many tries. Wait a minute.',
  conflict: 'This changed meanwhile. Reloaded.',
  duplicate: 'It clashes with another one that already exists.',
  wrong_status: 'It is no longer in a state that allows this. Reload.',
  id_taken: 'That id is already used.',
  in_use: 'It is still in use.',
  has_coffees: 'This roaster still has coffees (in any state). Move or merge them first.',
  has_merged: 'Other roasters were merged into this one, so it cannot be deleted.',
  bad_request: 'The server refused some fields.',
  too_large: 'Too large.',
  send_webp: 'The photo must be a WebP file.',
  not_found: 'Not found.',
  try_again: 'The database is busy. Try again.',
};

export function describeError(error: unknown): string {
  if (error instanceof AdminApiError) return MESSAGES[error.code] ?? `Something went wrong (${error.code}).`;
  // Firebase errors carry a code such as auth/popup-closed-by-user.
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? `Sign-in failed (${code}).` : 'Something went wrong.';
}
