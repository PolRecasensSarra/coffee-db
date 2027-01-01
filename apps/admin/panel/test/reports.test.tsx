/** Block A2: what each report says about its coffee, and the Resolved tab. */
import type { Report } from '@coffee-db/data';
import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeClient, start } from './fakes.tsx';

afterEach(() => {
  location.hash = '';
});

const report = (status: Report['status'], change: Partial<Report> = {}): Report => ({
  id: status,
  coffeeId: '0199aaaa-0000-7000-8000-000000000001',
  reason: 'wrongData',
  text: null,
  createdAt: 1,
  createdBy: 'reporterabcdefgh',
  status,
  coffeeName: 'Guji Hambela',
  coffeeStatus: 'approved',
  roasterName: 'Nomad Coffee',
  ...change,
});

function open() {
  location.hash = '#/reports';
  const client = fakeClient();
  client.reports.mockImplementation((query?: { status?: Report['status'] }) =>
    Promise.resolve({ items: [report(query?.status ?? 'open')], cursor: null, more: false }),
  );
  client.stats.mockResolvedValue({ coffees: { pending: 0 }, roastersPending: 0, reportsOpen: 3, submissionsToday: 0, suggestionsOpen: 0 });
  start({ client });
  return client;
}

describe('reports', () => {
  it('names the coffee and its roaster', async () => {
    open();
    expect(await screen.findByRole('link', { name: 'Guji Hambela' })).toBeTruthy();
    expect(screen.getByText('· Nomad Coffee')).toBeTruthy();
    expect(await screen.findByRole('radio', { name: 'Open 3' })).toBeTruthy();
  });

  it('says who sent it, also when the account is gone', async () => {
    location.hash = '#/reports';
    const client = fakeClient();
    client.reports.mockResolvedValue({ items: [report('open'), report('open', { id: 'r2', createdBy: null })], cursor: null, more: false });
    start({ client });
    const sender = await screen.findByRole('link', { name: 'reporterabcd…' });
    expect(sender.getAttribute('href')).toBe('#/users/reporterabcdefgh');
    expect(sender.parentElement?.textContent).toMatch(/ · sent by reporterabcd…$/);
    expect(screen.getByText(/ · sent by deleted account$/)).toBeTruthy();
  });

  it('asks for the resolved ones, which cannot be resolved again', async () => {
    const client = open();
    await userEvent.click(await screen.findByRole('radio', { name: 'Resolved' }));
    expect(await screen.findByText('resolved')).toBeTruthy();
    expect(client.reports).toHaveBeenLastCalledWith({ status: 'resolved' });
    expect(screen.queryByRole('button', { name: 'Resolve' })).toBeNull();
  });

  it('takes the resolved one off the number in the menu', async () => {
    const client = open();
    const stats = (reportsOpen: number) => ({ coffees: {}, roastersPending: 0, reportsOpen, submissionsToday: 0, suggestionsOpen: 0 });
    client.stats.mockResolvedValue(stats(1));
    const link = await screen.findByRole('link', { name: 'Reports' });
    await waitFor(() => expect(link.textContent).toBe('Reports1'));
    client.stats.mockResolvedValue(stats(0));
    await userEvent.click(await screen.findByRole('button', { name: 'Resolve' }));
    await waitFor(() => expect(link.textContent).toBe('Reports'));
  });

  it('says when the coffee is gone', async () => {
    location.hash = '#/reports';
    const client = fakeClient();
    client.reports.mockResolvedValue({ items: [report('open', { coffeeName: null, coffeeStatus: null, roasterName: null })], cursor: null, more: false });
    start({ client });
    expect(await screen.findByText('Coffee no longer exists')).toBeTruthy();
  });
});
