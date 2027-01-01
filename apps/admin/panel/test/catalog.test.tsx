/** Block A4: Catalog's table, filters, link and coming back to the same place. */
import type { CoffeeListItem } from '@coffee-db/data';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { csvOf, day } from '../src/csv.ts';
import { apiError, fakeClient, start } from './fakes.tsx';

const A = '0199aaaa-0000-7000-8000-000000000001';
const coffee: CoffeeListItem = { id: A, name: 'Kenya', status: 'approved', updatedAt: 1, createdAt: 1, roasterName: 'Nomad', hasFrontPhoto: false, discontinued: false };

function open(hash = '#/catalog') {
  const client = fakeClient();
  client.searchCoffees.mockResolvedValue({ items: [coffee], cursor: null, more: false, total: 1 });
  client.searchRoasters.mockResolvedValue({ items: [{ id: 'r1', name: 'Nomad', status: 'approved' }] as never });
  client.getCoffee.mockReturnValue(new Promise(() => undefined));
  window.location.hash = hash;
  start({ client });
  return client;
}

const link = () => new URLSearchParams(window.location.hash.split('?')[1]);
const asked = (client: ReturnType<typeof open>) => client.searchCoffees.mock.calls.at(-1)?.[0];

beforeEach(() => sessionStorage.clear());

describe('catalog table', () => {
  it('orders by its titles, and the arrow and the Sort menu follow', async () => {
    const client = open();
    const added = await screen.findByRole('columnheader', { name: /Added/ });
    expect(added.getAttribute('aria-sort')).toBe('descending');
    const name = () => screen.getByRole('columnheader', { name: /Name/ });
    expect(name().getAttribute('aria-sort')).toBeNull();
    await userEvent.click(within(name()).getByRole('button'));
    await waitFor(() => expect(asked(client)).toMatchObject({ sort: 'az' }));
    await waitFor(() => expect(name().textContent).toBe('Name↑'));
    await userEvent.click(within(name()).getByRole('button'));
    await waitFor(() => expect(asked(client)).toMatchObject({ sort: 'za' }));
    expect(link().get('sort')).toBe('za');
    expect((screen.getByLabelText('Sort') as HTMLSelectElement).value).toBe('za');
  });

  it('adds a chip and the link parameter for a filter, and ✕ takes both away', async () => {
    const client = open();
    await screen.findByRole('link', { name: 'Kenya' });
    expect(screen.queryByLabelText('Process')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '+ More filters' }));
    await userEvent.selectOptions(screen.getByLabelText('Origin country'), 'ET');
    await userEvent.selectOptions(screen.getByLabelText('Photo'), '0');
    screen.getByText('Country: Ethiopia');
    screen.getByRole('button', { name: '+ More filters (2)' });
    expect(link().get('country')).toBe('ET');
    expect(link().get('more')).toBe('1');
    await waitFor(() => expect(asked(client)).toMatchObject({ country: 'ET', photo: false }));
    await userEvent.click(screen.getByRole('button', { name: 'Remove filter Country: Ethiopia' }));
    expect(screen.queryByText('Country: Ethiopia')).toBeNull();
    expect(link().get('country')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(link().get('photo')).toBeNull();
    expect(link().get('status')).toBe('approved');
  });

  it('picks a roaster from the suggestions with the keyboard', async () => {
    const client = open();
    await screen.findByRole('link', { name: 'Kenya' });
    await userEvent.type(screen.getByLabelText('Roaster'), 'Nom');
    await screen.findByRole('option', { name: 'Nomad' });
    await userEvent.keyboard('{Enter}');
    screen.getByText('Roaster: Nomad');
    expect(link().get('roaster')).toBe('r1');
    expect(link().get('rn')).toBe('Nomad');
    await waitFor(() => expect(asked(client)).toMatchObject({ roaster: 'r1' }));
  });

  it('asks again for every page it had when coming back', async () => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const client = open();
    const second = { ...coffee, id: A.replace(/1$/, '2'), name: 'Peru' };
    client.searchCoffees.mockImplementation(async ({ cursor }) =>
      cursor === undefined ? { items: [coffee], cursor: 'c1', more: true, total: 2 } : { items: [second], cursor: null, more: false },
    );
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await screen.findByRole('link', { name: 'Peru' });
    window.location.hash = `#/coffee/${A}`;
    await waitFor(() => expect(screen.queryByLabelText('Name contains')).toBeNull());
    client.searchCoffees.mockClear();
    window.location.hash = '#/catalog';
    await waitFor(() => expect(client.searchCoffees).toHaveBeenCalledTimes(2));
    screen.getByRole('link', { name: 'Peru' });
    screen.getByText('2 coffees');
    vi.restoreAllMocks();
  });

  it('starts from the filters of the link', async () => {
    const client = open('#/catalog?status=pending&q=guji&decaf=1&more=1');
    await screen.findByRole('link', { name: 'Kenya' });
    expect(asked(client)).toEqual({ status: 'pending', q: 'guji', sort: 'az', decaf: true });
    expect((screen.getByLabelText('Name contains') as HTMLInputElement).value).toBe('guji');
    screen.getByText('Name: guji');
    screen.getByLabelText('Decaf');
  });

  it('shows what one user sent, from the link of their card, and the CSV too', async () => {
    const client = open('#/catalog?author=abcdefghijklmnop&status=rejected');
    await screen.findByRole('link', { name: 'Kenya' });
    expect(asked(client)).toEqual({ status: 'rejected', q: '', sort: 'added_new', author: 'abcdefghijklmnop' });
    URL.createObjectURL = vi.fn(() => 'blob:csv');
    URL.revokeObjectURL = vi.fn();
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    await screen.findByText('Exported 1 coffee.');
    expect(asked(client)).toMatchObject({ author: 'abcdefghijklmnop', limit: 50 });
    await userEvent.click(screen.getByRole('button', { name: 'Remove filter User abcdefghijkl…' }));
    expect(link().get('author')).toBeNull();
    await waitFor(() => expect(asked(client)).toEqual({ status: 'rejected', q: '', sort: 'added_new' }));
  });

  it('comes back from a coffee to the same filters and scroll, with the list brought up to date', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const client = open('#/catalog?status=approved&photo=0');
    await screen.findByRole('link', { name: 'Kenya' });
    Object.defineProperty(window, 'scrollY', { value: 480, configurable: true });
    fireEvent.scroll(window);
    window.location.hash = `#/coffee/${A}`;
    await waitFor(() => expect(screen.queryByLabelText('Name contains')).toBeNull());
    client.searchCoffees.mockResolvedValue({ items: [{ ...coffee, name: 'Kenya AA' }], cursor: null, more: false, total: 1 });
    // The menu: a link with no filters.
    window.location.hash = '#/catalog';
    await screen.findByRole('link', { name: 'Kenya AA' });
    screen.getByText('Without photo');
    expect(link().get('photo')).toBe('0');
    expect(client.searchCoffees).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith(0, 480));
    Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
    scrollTo.mockRestore();
  });
});

describe('catalog batch actions and CSV (block A5)', () => {
  const two = { ...coffee, id: A.replace(/1$/, '2'), name: 'Peru, "La Flor"', discontinued: true };

  function openTwo() {
    const client = open();
    client.searchCoffees.mockResolvedValue({ items: [coffee, two], cursor: null, more: false, total: 2 });
    client.health.mockResolvedValue({ meta: {}, settings: {} } as never);
    return client;
  }

  const tickBoth = async () => {
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select Kenya' }));
    await userEvent.click(screen.getByRole('checkbox', { name: /Select Peru/ }));
    screen.getByText('2 selected');
  };
  const inDialog = (name: string) => within(screen.getByRole('dialog')).getByRole('button', { name });

  it('calls each action with the ticked ids, then clears and reloads', async () => {
    const client = openTwo();
    const ids = [coffee.id, two.id];
    const run = async (button: string, confirm: string) => {
      await tickBoth();
      await userEvent.click(screen.getByRole('button', { name: button }));
      client.searchCoffees.mockClear();
      await userEvent.click(inDialog(confirm));
      await waitFor(() => expect(screen.queryByText('2 selected')).toBeNull());
      expect(client.searchCoffees).toHaveBeenCalled();
    };
    await run('Discontinue', 'Discontinue');
    expect(client.batchEditCoffees).toHaveBeenLastCalledWith(ids, { discontinued: true });
    screen.getByText('2 coffees discontinued.');
    await run('Reactivate', 'Reactivate');
    expect(client.batchEditCoffees).toHaveBeenLastCalledWith(ids, { discontinued: false });
    await run('Delete', 'Delete');
    expect(client.deleteCoffees).toHaveBeenCalledWith(ids);

    await tickBoth();
    await userEvent.click(screen.getByRole('button', { name: 'Change roaster' }));
    expect((inDialog('Move') as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(within(screen.getByRole('dialog')).getByLabelText('Roaster'), 'Nom');
    await userEvent.click(await screen.findByRole('option', { name: 'Nomad' }));
    await userEvent.click(inDialog('Move'));
    await waitFor(() => expect(client.batchEditCoffees).toHaveBeenLastCalledWith(ids, { roaster: 'r1' }));
    await screen.findByText('2 coffees moved to Nomad.');
  });

  it('names the coffee a move would duplicate, and keeps the selection', async () => {
    const client = openTwo();
    client.batchEditCoffees.mockRejectedValue(apiError('duplicate', 409, { existing: { id: A, name: 'Twin coffee' } }));
    await tickBoth();
    await userEvent.click(screen.getByRole('button', { name: 'Change roaster' }));
    await userEvent.type(within(screen.getByRole('dialog')).getByLabelText('Roaster'), 'Nom');
    await userEvent.click(await screen.findByRole('option', { name: 'Nomad' }));
    await userEvent.click(inDialog('Move'));
    await screen.findByRole('link', { name: 'Twin coffee' });
    screen.getByText('2 selected');
  });

  it('writes a CSV with commas and quotes escaped, and no formulas', async () => {
    const items = [two, { ...coffee, name: '=1+1' }];
    const lines = csvOf(items).split('\r\n');
    expect(lines[0]).toBe('\uFEFFid,name,roaster,state,discontinued,added,has_photo');
    expect(lines[1]).toBe(`${two.id},"Peru, ""La Flor""",Nomad,approved,yes,${day(1)},no`);
    expect(lines[2]).toContain(",'=1+1,");

    const client = openTwo();
    const saved = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    URL.createObjectURL = vi.fn(() => 'blob:csv');
    URL.revokeObjectURL = vi.fn();
    await screen.findByRole('link', { name: 'Kenya' });
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
    await screen.findByText('Exported 2 coffees.');
    expect(asked(client)).toMatchObject({ status: 'approved', limit: 50 });
    expect(saved).toHaveBeenCalledOnce();
    saved.mockRestore();
  });
});

describe('bringing back several coffees', () => {
  const two = { ...coffee, id: A.replace(/1$/, '2'), name: 'Peru' };

  async function tick(status: 'approved' | 'deleted' | 'rejected' | 'merged') {
    window.location.hash = `#/catalog?status=${status}`;
    const client = fakeClient();
    client.searchCoffees.mockResolvedValue({ items: [coffee, two].map((item) => ({ ...item, status })), cursor: null, more: false, total: 2 });
    client.health.mockResolvedValue({ meta: {}, settings: {} } as never);
    start({ client });
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select all loaded' }));
    return { client, bar: within(screen.getByRole('toolbar', { name: 'Selected coffees' })) };
  }

  it.each([
    ['deleted', ['Restore']],
    ['rejected', ['Restore']],
    ['approved', ['Discontinue', 'Change roaster', 'Delete']],
    ['merged', ['Discontinue', 'Change roaster', 'Delete']],
  ] as const)('the bar of %s ones', async (status, shown) => {
    const { bar } = await tick(status);
    expect(bar.getAllByRole('button').map((b) => b.getAttribute('aria-label')).filter((name) => name !== 'Clear selection')).toEqual(shown);
  });

  it.each([
    [[] as string[], '2 coffees restored.'],
    [['4006381333931'], '2 coffees restored. Some barcodes now belong to another coffee.'],
  ])('restores them after confirming', async (barcodesTaken, said) => {
    const { client, bar } = await tick('deleted');
    client.restoreCoffees.mockResolvedValue({ ids: [], status: 'approved', updatedAt: 2, barcodesTaken });
    await userEvent.click(bar.getByRole('button', { name: 'Restore' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Restore 2 coffees?' }));
    dialog.getByText('They go back to the catalog as approved.');
    await userEvent.click(dialog.getByRole('button', { name: 'Restore' }));
    await screen.findByText(said);
    expect(client.restoreCoffees).toHaveBeenCalledWith([coffee.id, two.id]);
    expect(screen.queryByRole('toolbar')).toBeNull();
  });
});

describe('catalog selection bar', () => {
  const at = (n: number, discontinued: boolean): CoffeeListItem => ({ ...coffee, id: `${A.slice(0, -3)}${String(100 + n)}`, name: `Lot ${n}`, discontinued });

  async function tickAll(items: CoffeeListItem[]) {
    const client = open();
    client.searchCoffees.mockResolvedValue({ items, cursor: null, more: false, total: items.length });
    client.health.mockResolvedValue({ meta: {}, settings: {} } as never);
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Select all loaded' }));
    return within(screen.getByRole('toolbar', { name: 'Selected coffees' }));
  }

  it.each([
    ['not discontinued', [at(1, false)], ['Discontinue']],
    ['discontinued', [at(1, true)], ['Reactivate']],
    ['mixed', [at(1, false), at(2, true)], ['Discontinue', 'Reactivate']],
  ])('offers what fits the selection: %s', async (_name, items, shown) => {
    const bar = await tickAll(items);
    expect(['Discontinue', 'Reactivate'].filter((name) => bar.queryByRole('button', { name }) !== null)).toEqual(shown);
  });

  it('disables the actions over 50 and says the maximum', async () => {
    const bar = await tickAll(Array.from({ length: 51 }, (_, n) => at(n, false)));
    bar.getByText('· max 50');
    for (const name of ['Discontinue', 'Change roaster', 'Delete']) expect((bar.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
    expect((bar.getByRole('button', { name: 'Clear selection' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('clears with Escape, but not while a dialog is open', async () => {
    const bar = await tickAll([at(1, false)]);
    await userEvent.click(bar.getByRole('button', { name: 'Delete' }));
    await userEvent.keyboard('{Escape}');
    screen.getByRole('toolbar');
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    screen.getByRole('checkbox', { name: 'Select Lot 1' }).focus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('toolbar')).toBeNull();
  });
});
