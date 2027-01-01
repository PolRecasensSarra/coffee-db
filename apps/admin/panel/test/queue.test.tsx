import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, fakeClient, item, queuePage, start } from './fakes.tsx';

function withQueue() {
  const client = fakeClient();
  client.queue.mockResolvedValueOnce(
    queuePage([item(1, { possibleDuplicates: [{ id: 'x' }], roasterStatus: 'pending' }), item(2, { possibleDuplicates: [{ id: 'y', dismissed: true }] })], {
      cursor: '5_id-2',
      more: true,
      counts: { pending: 3, roastersPending: 1, reportsOpen: 2, suggestionsOpen: 0 },
    }),
  );
  client.queue.mockResolvedValueOnce(queuePage([item(3)]));
  return client;
}

describe('queue', () => {
  it('shows the counters of the API, the new roaster and the possible duplicates', async () => {
    start({ client: withQueue() });
    expect(await screen.findByText('3 pending')).toBeTruthy();
    expect(screen.getByText('1 new roasters')).toBeTruthy();
    expect(screen.getByText('2 open reports')).toBeTruthy();
    expect(screen.getByText('new roaster')).toBeTruthy();
    expect(screen.getAllByTitle('Possible duplicates')).toHaveLength(1);
    expect(screen.getByRole('link', { name: 'Coffee 1' }).getAttribute('href')).toBe('#/coffee/id-1');
  });

  it('marks what the automatic filter found, and the row cannot be ticked', async () => {
    const client = fakeClient();
    client.queue.mockResolvedValue(queuePage([item(1), item(2, { offensiveWords: ['mierda'] }), item(3)]));
    start({ client });
    expect(await screen.findAllByText('⚠ Offensive words')).toHaveLength(1);
    expect((screen.getByLabelText('Select Coffee 2') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('Select Coffee 1') as HTMLInputElement).disabled).toBe(false);
    expect((screen.getByLabelText('Select Coffee 3') as HTMLInputElement).disabled).toBe(false);
  });

  it('loads more with the cursor', async () => {
    const client = withQueue();
    start({ client });
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await screen.findByRole('link', { name: 'Coffee 3' });
    expect(screen.getByRole('link', { name: 'Coffee 1' })).toBeTruthy();
    expect(client.queue).toHaveBeenLastCalledWith({ cursor: '5_id-2' });
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
  });

  it('approves the selected ones after confirming, then reads the queue once', async () => {
    const client = withQueue();
    client.approveBatch.mockResolvedValue({ ids: ['id-1', 'id-2'], status: 'approved', updatedAt: 1 });
    start({ client });
    const user = userEvent.setup();
    await user.click(await screen.findByLabelText('Select Coffee 1'));
    await user.click(screen.getByLabelText('Select Coffee 2'));
    await user.click(screen.getByRole('button', { name: 'Approve selected (2)' }));
    expect(client.approveBatch).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Approve' }));
    await screen.findByText('Approved 2.');
    expect(client.approveBatch).toHaveBeenCalledWith(['id-1', 'id-2']);
    await screen.findByRole('link', { name: 'Coffee 3' });
    expect(client.queue).toHaveBeenCalledTimes(2);
  });

  it('unselects, cancels, and refuses more than 50', async () => {
    const client = fakeClient();
    client.queue.mockResolvedValue(queuePage(Array.from({ length: 51 }, (_, n) => item(n))));
    start({ client });
    const user = userEvent.setup();
    await user.click(await screen.findByLabelText('Select Coffee 0'));
    await user.click(screen.getByLabelText('Select Coffee 0'));
    expect((screen.getByRole('button', { name: 'Approve selected (0)' }) as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByLabelText('Select Coffee 1'));
    await user.click(screen.getByRole('button', { name: 'Approve selected (1)' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    for (const box of screen.getAllByRole('checkbox')) if (!(box as HTMLInputElement).checked) box.click();
    await screen.findByText('Select at most 50 at a time.');
    expect(client.approveBatch).not.toHaveBeenCalled();
  });

  it('selects all from the title row, except what the filter found, and clears it', async () => {
    const client = fakeClient();
    client.queue.mockResolvedValue(queuePage([item(1), item(2, { offensiveWords: ['mierda'] }), item(3)]));
    start({ client });
    const user = userEvent.setup();
    const all = (await screen.findByRole('checkbox', { name: 'Select all loaded' })) as HTMLInputElement;
    await user.click(screen.getByLabelText('Select Coffee 1'));
    expect([all.checked, all.indeterminate]).toEqual([false, true]);
    await user.click(all);
    expect([all.checked, all.indeterminate]).toEqual([true, false]);
    expect((screen.getByLabelText('Select Coffee 2') as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('button', { name: 'Approve selected (2)' })).toBeTruthy();
    await user.click(all);
    expect(all.checked).toBe(false);
    expect(screen.getByRole('button', { name: 'Approve selected (0)' })).toBeTruthy();
  });

  it('shows errors and reloads when asked', async () => {
    const client = fakeClient();
    client.queue.mockRejectedValueOnce(apiError('try_again', 503));
    start({ client });
    expect((await screen.findByRole('alert')).textContent).toContain('busy');
    await userEvent.click(screen.getByRole('button', { name: 'Reload' }));
    await screen.findByText('Nothing waiting for review.');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('keeps what it has when loading more fails', async () => {
    const client = withQueue();
    client.queue.mockReset();
    client.queue.mockResolvedValueOnce(queuePage([item(1)], { cursor: 'c', more: true }));
    client.queue.mockRejectedValueOnce(apiError('network', 0));
    start({ client });
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await screen.findByText(/No answer from the server/);
    expect(screen.getByRole('link', { name: 'Coffee 1' })).toBeTruthy();
  });
});
