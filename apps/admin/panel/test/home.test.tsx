/** Block A14: the Home screen and Ctrl+K. */
import { coffeesFileSchema, roastersFileSchema } from '@coffee-db/core-ts';
import { screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { ago } from '../src/format.ts';
import { actionIcon, catalogCharts } from '../src/screens/Home.tsx';
import { fakeClient, start, type FakeClient } from './fakes.tsx';

const id = (n: number) => `0199aaaa-0000-7000-8000-00000000000${n}`;

function catalog(client: FakeClient) {
  const coffee = (n: number, countries: string[]) => ({
    id: id(n),
    slug: `c${n}`,
    name: `C${n}`,
    roasterId: id(9),
    verified: true,
    limitedEdition: false,
    discontinued: false,
    composition: 'singleOrigin',
    bestFor: [],
    isDecaf: false,
    isSpecialty: true,
    roasterNotes: [],
    certifications: [],
    origins: countries.map((countryCode) => ({ countryCode, varieties: [] })),
    packages: [],
    updatedAt: 1,
  });
  const roasters = roastersFileSchema.parse({ version: 1, roasters: [{ id: id(9), name: 'Nomad Coffee', verified: true }] });
  const coffees = coffeesFileSchema.parse({ version: 1, coffees: [coffee(1, ['ET', 'ET']), coffee(2, ['ET', 'CO']), coffee(3, ['CO']), coffee(4, ['ET'])] });
  const file = (name: string) => ({ file: name, bytes: 1, sha256: 'a'.repeat(64) });
  const version = { version: 1, schemaVersion: 2, publishedAt: 1, full: file('c.json'), roasters: file('r.json'), patches: [] };
  client.publishedFile.mockImplementation((path) =>
    Promise.resolve(new Blob([JSON.stringify(path === 'data/version.json' ? version : path === 'data/r.json' ? roasters : coffees)])),
  );
}

function home() {
  const client = fakeClient();
  catalog(client);
  client.stats.mockResolvedValue({ coffees: { approved: 215, pending: 7 }, roastersPending: 1, reportsOpen: 2, submissionsToday: 4, suggestionsOpen: 0 });
  client.audit.mockResolvedValue({ items: [], cursor: null, more: false });
  client.addedPerWeek.mockResolvedValue({ weeks: [{ start: Date.UTC(2026, 11, 14), count: 3 }] });
  client.searchCoffees.mockImplementation((query) =>
    Promise.resolve({
      items:
        query.status === 'pending'
          ? []
          : [{ id: id(1), name: 'Guji Hambela', status: 'approved' as const, updatedAt: 1, createdAt: 1, roasterName: 'Nomad Coffee', hasFrontPhoto: false, discontinued: false }],
      cursor: null,
      more: false,
    }),
  );
  client.searchRoasters.mockResolvedValue({ items: [{ id: id(9), name: 'Nomad Coffee', countryCode: null, website: null, status: 'approved', coffeeCount: 4, photoPermission: null, isNew: false }] });
  // The page Enter leads to is not what is tested here.
  client.getRoaster.mockReturnValue(new Promise(() => undefined));
  return client;
}

describe('Home', () => {
  it('is what an empty address shows, with counters that link to their screens', async () => {
    start({ client: home(), atHome: true });
    expect(await screen.findByRole('heading', { name: 'Home' })).toBeTruthy();
    expect((await screen.findByRole('link', { name: /Pending coffees\s*7/ })).getAttribute('href')).toBe('#/queue');
    expect(await screen.findByText('215')).toBeTruthy();
    expect(await screen.findByText('+3 this week')).toBeTruthy();
    expect(screen.getByTitle('Dec 14: 3')).toBeTruthy();
  });

  it('greys a counter at zero', async () => {
    const client = home();
    client.stats.mockResolvedValue({ coffees: { approved: 1 }, roastersPending: 0, reportsOpen: 2, submissionsToday: 0, suggestionsOpen: 3 });
    start({ client, atHome: true });
    const zero = await screen.findByRole('link', { name: /New roasters\s*0/ });
    expect(zero.getAttribute('href')).toBe('#/roasters?show=new');
    expect(within(zero).getByText('0').className).toContain('text-stone-300');
    expect(within(screen.getByRole('link', { name: /Proposed changes\s*3/ })).getByText('3').className).toContain('text-stone-900');
  });

  it('says how long ago, and picks an icon by action', () => {
    const now = new Date(2026, 11, 17, 12).getTime();
    const back = [30_000, 12 * 60_000, 5 * 3_600_000, 26 * 3_600_000, 8 * 86_400_000];
    expect(back.map((ms) => ago(now - ms, now))).toEqual(['now', '12 min', '5 h', 'Yesterday', 'Dec 9']);
    expect(['coffee_approve', 'user_ban', 'lockdown_on', 'roaster_merge', 'coffee_edit'].map((action) => actionIcon(action)[0])).toEqual(['check', 'ban', 'warning', 'merge', 'edit']);
  });

  it('counts a coffee once for each of its countries', async () => {
    const client = fakeClient();
    catalog(client);
    const charts = await catalogCharts(client as never);
    expect(charts.countries).toEqual([
      { label: 'Ethiopia', count: 3 },
      { label: 'Colombia', count: 2 },
    ]);
    expect(charts.roasters).toEqual([{ label: 'Nomad Coffee', count: 4 }]);
    expect(charts.roasterCount).toBe(1);
  });

  it('keeps the other parts when one fails', async () => {
    const client = home();
    client.addedPerWeek.mockRejectedValue(new Error('no'));
    start({ client, atHome: true });
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(await screen.findByRole('link', { name: /Open reports\s*2/ })).toBeTruthy();
  });
});

describe('Ctrl+K', () => {
  it('searches, moves with the arrows, opens with Enter', async () => {
    const user = userEvent.setup();
    start({ client: home(), atHome: true });
    await screen.findByRole('heading', { name: 'Home' });
    await user.keyboard('{Control>}k{/Control}');
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByRole('combobox'), 'nom');
    await within(dialog).findByRole('option', { name: /Guji Hambela/ });
    expect(dialog.querySelector('mark')?.textContent?.toLowerCase()).toBe('nom');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(window.location.hash).toBe(`#/roasters/${id(9)}`);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('lists the screens while empty, and Enter opens one', async () => {
    const user = userEvent.setup();
    start({ client: home(), atHome: true });
    await user.click(await screen.findByRole('button', { name: /^Search/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('group', { name: 'Go to' })).toBeTruthy();
    expect(within(dialog).getAllByRole('option')).toHaveLength(10);
    // jsdom's showModal stand-in moves no focus.
    await user.click(within(dialog).getByRole('combobox'));
    await user.keyboard('{ArrowDown}{Enter}');
    expect(window.location.hash).toBe('#/queue');
  });

  it('offers a user and closes with Escape', async () => {
    const user = userEvent.setup();
    const client = home();
    client.searchCoffees.mockResolvedValue({ items: [], cursor: null, more: false });
    client.searchRoasters.mockResolvedValue({ items: [] });
    start({ client, atHome: true });
    await user.click(await screen.findByRole('button', { name: /^Search/ }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByRole('combobox'), 'zz');
    expect(await within(dialog).findByText('Nothing found.')).toBeTruthy();
    await user.type(within(dialog).getByRole('combobox'), 'abcdefghij0123456789');
    expect(within(dialog).getByRole('option', { name: /^Open user zzabcdefghij0123456789/ })).toBeTruthy();
    // jsdom does not turn Escape into the dialog's cancel.
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    await screen.findByRole('heading', { name: 'Home' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
