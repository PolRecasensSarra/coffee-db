/** "Show emails" in Users (block A7): Google's window, the token in memory and accounts:lookup. */
import { act, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/app.tsx';
import { emailsUntil, forgetEmails, lookupEmails, NOT_ALLOWED, signInForEmails } from '../src/google-emails.ts';
import { fakeAuth, fakeClient } from './fakes.tsx';

const popup = vi.fn<(url: URL) => object | null>();
const fetching = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const asked = () => fetching.mock.calls.map(([, init]) => (JSON.parse(init.body as string) as { localId: string[] }).localId);
const accounts = (users: object[]) => () => Promise.resolve(new Response(JSON.stringify({ users })));

/** What oauth-callback.js sends back. */
function answer(change: Record<string, unknown> = {}, origin = location.origin) {
  const state = popup.mock.lastCall![0].searchParams.get('state');
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { origin, data: { type: 'brewari-oauth', state, accessToken: 'ya29', expiresIn: '3600', ...change } }));
  });
}

async function signedIn() {
  const done = signInForEmails('client-1');
  answer();
  await done;
}

beforeEach(() => {
  popup.mockReset().mockReturnValue({});
  fetching.mockReset().mockImplementation(accounts([]));
  vi.stubGlobal('open', popup);
  vi.stubGlobal('fetch', fetching);
});

afterEach(() => {
  forgetEmails();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('signing in with Google for the emails', () => {
  it('asks only for the identity toolkit and keeps the token until it expires', async () => {
    vi.useFakeTimers({ now: 1000 });
    await signedIn();
    const url = popup.mock.calls[0]![0];
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'client-1',
      redirect_uri: `${location.origin}/oauth-callback.html`,
      response_type: 'token',
      scope: 'https://www.googleapis.com/auth/identitytoolkit',
    });
    expect(emailsUntil()).toBe(3_601_000);
    expect(sessionStorage.length + localStorage.length).toBe(0);
    vi.setSystemTime(3_601_000);
    expect(emailsUntil()).toBeUndefined();
  });

  it('ignores another origin and another state', async () => {
    const done = signInForEmails('client-1');
    answer({}, 'https://evil.example');
    answer({ state: 'other' });
    expect(emailsUntil()).toBeUndefined();
    answer();
    await expect(done).resolves.toBeGreaterThan(Date.now());
  });

  it('fails when Google answers without a token, or the window is blocked', async () => {
    const refused = signInForEmails('client-1');
    answer({ accessToken: null, error: 'access_denied' });
    await expect(refused).rejects.toThrow(NOT_ALLOWED);
    popup.mockReturnValue(null);
    await expect(signInForEmails('client-1')).rejects.toThrow('blocked');
  });
});

describe('lookupEmails', () => {
  it('asks in groups of 100, with the token and the project, and only for new uids', async () => {
    await signedIn();
    fetching.mockImplementation(accounts([{ localId: 'u0', email: 'a@example.test', disabled: true }]));
    const uids = Array.from({ length: 150 }, (_, n) => `u${n}`);
    const found = await lookupEmails('remembrew-dev', uids);
    expect(found.get('u0')).toEqual({ email: 'a@example.test', disabled: true });
    expect(found.get('u1')).toEqual({ email: '', disabled: false });
    expect(asked().map((group) => group.length)).toEqual([100, 50]);
    const [url, init] = fetching.mock.calls[0]!;
    expect(url).toBe('https://identitytoolkit.googleapis.com/v1/projects/remembrew-dev/accounts:lookup');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer ya29', 'X-Goog-User-Project': 'remembrew-dev' });
    await lookupEmails('remembrew-dev', [...uids, 'new']);
    expect(asked()[2]).toEqual(['new']);
  });

  it('forgets the token on a 403', async () => {
    await signedIn();
    fetching.mockResolvedValue(new Response('{}', { status: 403 }));
    await expect(lookupEmails('remembrew-dev', ['u1'])).rejects.toThrow(NOT_ALLOWED);
    expect(emailsUntil()).toBeUndefined();
  });

  it('keeps the token on another failure', async () => {
    await signedIn();
    fetching.mockResolvedValue(new Response('{}', { status: 500 }));
    await expect(lookupEmails('remembrew-dev', ['u1'])).rejects.toThrow('could not be asked');
    expect(emailsUntil()).toBeDefined();
  });
});

describe('emails in Users', () => {
  const listed = { uid: 'u-1', createdAt: 1, lastSentAt: 2, approvedCount: 5, pendingCount: 2, banned: false };

  function open(googleClientId: string) {
    const client = fakeClient();
    client.listUsers.mockResolvedValue({ items: [listed, { ...listed, uid: 'u-2' }], cursor: null, more: false });
    client.getUser.mockResolvedValue({ ...listed, lastSubmitAt: null, dayCount: 1 });
    window.location.hash = '#/users/u-1';
    render(<App auth={fakeAuth()} client={client} projectId="remembrew-dev" googleClientId={googleClientId} />);
  }

  it('shows them in the table and in the card after signing in', async () => {
    fetching.mockImplementation(accounts([{ localId: 'u-1', email: 'ana@example.test' }]));
    open('client-1');
    await userEvent.click(await screen.findByRole('button', { name: 'Show emails' }));
    expect(fetching).not.toHaveBeenCalled();
    answer();
    await waitFor(() => expect(screen.getAllByTitle('ana@example.test').map((span) => span.textContent)).toEqual(['ana@example.test', 'ana@example.test']));
    expect(screen.getByText('no email')).not.toBeNull();
    expect(screen.getByText(/^Emails visible until /)).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Show emails' })).toBeNull();
  });

  it('says why when Google does not allow it', async () => {
    fetching.mockResolvedValue(new Response('{}', { status: 403 }));
    open('client-1');
    await userEvent.click(await screen.findByRole('button', { name: 'Show emails' }));
    answer();
    await screen.findByText(NOT_ALLOWED);
    expect(screen.getByRole('button', { name: 'Show emails' })).not.toBeNull();
  });

  it('has no button and no column without a client id', async () => {
    open('');
    await screen.findByRole('link', { name: 'u-2' });
    expect(screen.queryByRole('button', { name: 'Show emails' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Email' })).toBeNull();
  });
});
