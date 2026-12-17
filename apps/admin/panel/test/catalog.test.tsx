/** Block A4: Catalog's table, filters, link and coming back to the same place. */
import type { CoffeeListItem } from '@coffee-db/data';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeClient, start } from './fakes.tsx';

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
