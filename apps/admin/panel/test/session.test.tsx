import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { environment } from '../src/app.tsx';
import { describeError } from '../src/messages.ts';
import { apiError, fakeAuth, fakeClient, item, queuePage, start } from './fakes.tsx';

describe('session', () => {
  it('opens the queue with one whoami and one queue call', async () => {
    const { calls } = start();
    await screen.findByText('Nothing waiting for review.');
    expect(calls()).toEqual(['whoami', 'queue']);
  });

  it('asks to sign in, with Google or with email and password', async () => {
    const auth = fakeAuth(null);
    const { calls } = start({ auth });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Continue with Google' }));
    await user.type(screen.getByLabelText('Email'), 'a@example.test');
    await user.type(screen.getByLabelText('Password'), 'test-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(auth.signInWithGoogle).toHaveBeenCalled();
    expect(auth.signInWithPassword).toHaveBeenCalledWith('a@example.test', 'test-password');
    expect(calls()).toEqual([]);
  });

  it('shows why a sign-in failed', async () => {
    const auth = fakeAuth(null);
    auth.signInWithGoogle.mockRejectedValueOnce({ code: 'auth/popup-closed-by-user' });
    start({ auth });
    await userEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect((await screen.findByRole('alert')).textContent).toContain('auth/popup-closed-by-user');
  });

  it('shows the User UID of an account that is not an admin', async () => {
    const client = fakeClient();
    client.whoami.mockRejectedValue(apiError('forbidden', 403));
    start({ client });
    expect(await screen.findByText('admin')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await screen.findByRole('button', { name: 'Continue with Google' });
    expect(client.endSession).toHaveBeenCalled();
  });

  it('asks for the code, says when it is wrong, and then opens the panel', async () => {
    const client = fakeClient();
    client.whoami.mockRejectedValueOnce(apiError('second_factor_required', 401));
    client.startSession.mockRejectedValueOnce(apiError('wrong_code', 401));
    start({ client });
    const user = userEvent.setup();
    const field = await screen.findByLabelText('6-digit code from your authenticator app');
    await user.type(field, '000000');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Wrong code. Try the next one.');
    await user.type(field, '123456');
    await user.click(screen.getByRole('button', { name: 'Unlock' }));
    await screen.findByText('Nothing waiting for review.');
    expect(client.startSession).toHaveBeenLastCalledWith('123456');
  });

  it('asks for the code again when a screen needs it', async () => {
    const client = fakeClient();
    client.queue.mockRejectedValueOnce(apiError('second_factor_required', 401));
    start({ client });
    expect(await screen.findByLabelText('6-digit code from your authenticator app')).toBeTruthy();
  });

  it('can try again after an unexpected error', async () => {
    const client = fakeClient();
    client.whoami.mockRejectedValueOnce(apiError('internal', 500));
    start({ client });
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await screen.findByText('Nothing waiting for review.');
  });

  it('marks prod clearly, and says which screens exist', async () => {
    start({ projectId: 'remembrew-prod' });
    // The pill is in the sidebar and in the top bar of narrow screens.
    expect(await screen.findAllByText('prod')).toHaveLength(2);
    expect(screen.getByRole('banner').className).toContain('bg-red-700');
    window.location.hash = '#/nothing';
    await screen.findByText('There is no such screen.');
    expect(environment('demo-remembrew')).toBe('local');
  });

  it('opens the menu as a drawer below lg, and closes it with Esc, the X or another page', async () => {
    start();
    const user = userEvent.setup();
    const open = await screen.findByRole('button', { name: 'Open menu' });
    expect(open.getAttribute('aria-expanded')).toBe('false');
    await user.click(open);
    expect(open.getAttribute('aria-expanded')).toBe('true');
    await user.keyboard('{Escape}');
    expect(open.getAttribute('aria-expanded')).toBe('false');
    await user.click(open);
    await user.click(screen.getByRole('button', { name: 'Close menu' }));
    expect(open.getAttribute('aria-expanded')).toBe('false');
    await user.click(open);
    window.location.hash = '#/catalog';
    await waitFor(() => expect(open.getAttribute('aria-expanded')).toBe('false'));
  });

  it('opens the same search dialog from the top bar', async () => {
    start();
    await userEvent.click(await screen.findByRole('button', { name: 'Open search' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('signs in again from the top bar, with a password when the account has one', async () => {
    const auth = fakeAuth({ uid: 'admin', email: 'a@example.test', usesPassword: true });
    start({ auth });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Sign in again' }));
    const dialog = within(screen.getByRole('dialog'));
    await user.type(dialog.getByLabelText('Password'), 'test-password');
    await user.click(dialog.getByRole('button', { name: 'Sign in' }));
    await screen.findByText('Signed in again.');
    expect(auth.reauthenticate).toHaveBeenCalledWith('test-password');
  });

  it('opens that dialog when an action needs a recent sign-in, and does not repeat it', async () => {
    const client = fakeClient();
    client.queue.mockResolvedValue(queuePage([item(1)]));
    client.approveBatch.mockRejectedValue(apiError('recent_login_required', 401));
    const { auth } = start({ client });
    const user = userEvent.setup();
    await user.click(await screen.findByLabelText('Select Coffee 1'));
    await user.click(screen.getByRole('button', { name: 'Approve selected (1)' }));
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Continue with Google' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(auth.reauthenticate).toHaveBeenCalledWith(undefined);
    expect(client.approveBatch).toHaveBeenCalledTimes(1);
  });

  it('describes errors by their code', () => {
    expect(describeError(apiError('http_502', 502))).toBe('Something went wrong (http_502).');
    expect(describeError(new Error('x'))).toBe('Something went wrong.');
  });
});
