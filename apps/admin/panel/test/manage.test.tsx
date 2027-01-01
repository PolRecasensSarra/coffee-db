import type { AuditRow, CoffeeDetail, Health, Report, RoasterDetail, User } from '@coffee-db/data';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { photoProblem } from '../src/upload.tsx';
import { apiError, fakeClient, start, type FakeClient } from './fakes.tsx';
import { date } from '../src/format.ts';
import { toWebp } from '../src/import/webp.ts';
import { ALERTS } from '../src/screens/System.tsx';
import { ALERT_CODES } from '@coffee-db/db/jobs';

vi.mock('../src/import/webp.ts', async (original) => ({ ...(await original()), toWebp: vi.fn() }));

const A = '0199aaaa-0000-7000-8000-000000000001';
const B = '0199aaaa-0000-7000-8000-000000000002';

function open(hash: string, client: FakeClient) {
  window.location.hash = hash;
  return start({ client });
}

const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => userEvent.click(button(name));
const confirm = (name: string) => userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }));
const type = (label: string, text: string) => userEvent.type(screen.getByLabelText(label), text);
const page = <T,>(items: T[], cursor: string | null = null) => ({ items, cursor, more: cursor !== null });

const roaster: RoasterDetail = {
  id: A,
  name: 'Nomad',
  countryCode: 'ES',
  website: 'https://nomad.example',
  status: 'pending',
  isNew: true,
  coffeeStates: ['approved', 'pending'],
  mergedInto: null,
  coffeeCount: 3,
  createdAt: 1,
  updatedAt: 40,
  stats: { approved: 3, withPhoto: 2, withSca: 1 },
  photoPermission: null,
  photoPermissionAt: null,
};

describe('catalog', () => {
  it('lists approved coffees on opening, searches by name and state, and pages', async () => {
    const client = fakeClient();
    const coffee = { id: A, name: 'Kenya', status: 'approved' as const, updatedAt: 1, createdAt: 1, roasterName: 'Nomad', hasFrontPhoto: false, discontinued: false };
    client.searchCoffees.mockResolvedValueOnce(page([coffee], 'c1'));
    client.searchCoffees.mockResolvedValueOnce(page([{ ...coffee, id: B, name: 'Kenya 2' }]));
    client.searchCoffees.mockResolvedValue(page([]));
    open('#/catalog', client);
    await screen.findByRole('link', { name: 'Kenya' });
    expect(client.searchCoffees).toHaveBeenCalledTimes(1);
    await click('Load more');
    await screen.findByRole('link', { name: 'Kenya 2' });
    expect(client.searchCoffees).toHaveBeenLastCalledWith({ status: 'approved', q: '', sort: 'added_new', cursor: 'c1' });
    await type('Name contains', 'zz');
    await userEvent.selectOptions(screen.getByLabelText('State'), 'rejected');
    await type('Name contains', '{Enter}');
    await screen.findByText('No coffees found.');
    expect(client.searchCoffees).toHaveBeenLastCalledWith({ status: 'rejected', q: 'zz', sort: 'az' });
    await click('New coffee');
    await screen.findByRole('heading', { name: 'New coffee' });
  });

  it('searches while typing, after a short pause, and keeps the search after opening one', async () => {
    const client = fakeClient();
    const kenya = { id: A, name: 'Kenya', status: 'approved' as const, updatedAt: 1, createdAt: 1, roasterName: 'Nomad', hasFrontPhoto: false, discontinued: false };
    client.searchCoffees.mockImplementation(async ({ q }) => page(q === 'ke' ? [kenya] : []));
    open('#/catalog', client);
    await screen.findByText('No coffees found.');
    expect(client.searchCoffees).toHaveBeenCalledTimes(1);
    await type('Name contains', 'ke');
    await screen.findByRole('link', { name: 'Kenya' });
    expect(client.searchCoffees).toHaveBeenCalledTimes(2);
    expect(client.searchCoffees).toHaveBeenLastCalledWith({ status: 'approved', q: 'ke', sort: 'az' });
    expect(JSON.parse(sessionStorage.getItem('catalog.search') ?? '{}')).toMatchObject({ q: 'ke' });
  });

  it('shows a Discontinued badge only on discontinued coffees', async () => {
    const client = fakeClient();
    const old = { id: A, name: 'Kenya', status: 'approved' as const, updatedAt: 1, createdAt: 1, roasterName: 'Nomad', hasFrontPhoto: false, discontinued: true };
    const current = { id: B, name: 'Peru', status: 'approved' as const, updatedAt: 2, createdAt: 1, roasterName: 'Ciano', hasFrontPhoto: false, discontinued: false };
    client.searchCoffees.mockResolvedValue(page([old, current]));
    open('#/catalog', client);
    await screen.findByRole('link', { name: 'Kenya' });
    expect(screen.getAllByText('Discontinued')).toHaveLength(1);
  });

  it('shows the roaster and the front photo of each coffee, and keeps the search after opening one', async () => {
    const client = fakeClient();
    const withPhoto = { id: A, name: 'Kenya', status: 'pending' as const, updatedAt: 7, createdAt: 1, roasterName: 'Nomad', hasFrontPhoto: true, discontinued: false };
    const without = { id: B, name: 'Peru', status: 'pending' as const, updatedAt: 8, createdAt: 1, roasterName: 'Ciano', hasFrontPhoto: false, discontinued: false };
    client.searchCoffees.mockResolvedValue(page([withPhoto, without]));
    client.publishedFile.mockRejectedValue(apiError('not_found', 404));
    client.getPhoto.mockResolvedValue(new Blob(['webp']));
    const made = URL.createObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:thumb');
    const view = open('#/catalog', client);
    await screen.findByLabelText('Name contains');
    await type('Name contains', 'ken');
    await userEvent.selectOptions(screen.getByLabelText('State'), 'pending');
    await type('Name contains', '{Enter}');
    await screen.findByText('Nomad');
    screen.getByText('Ciano');
    await waitFor(() => expect(view.container.querySelector('img[src="blob:thumb"]')).not.toBeNull());
    expect(client.getPhoto).toHaveBeenCalledTimes(1);
    expect(client.getPhoto).toHaveBeenCalledWith(A, 'front');
    view.unmount();
    open('#/catalog', client);
    await screen.findByText('Nomad');
    expect((screen.getByLabelText('Name contains') as HTMLInputElement).value).toBe('ken');
    expect((screen.getByLabelText('State') as HTMLSelectElement).value).toBe('pending');
    expect(client.searchCoffees).toHaveBeenLastCalledWith({ status: 'pending', q: 'ken', sort: 'az' });
    // Already fetched once this session.
    expect(client.getPhoto).toHaveBeenCalledTimes(1);
    URL.createObjectURL = made;
  });

  it('creates an approved coffee with its own id, and points at a duplicate', async () => {
    const client = fakeClient();
    client.createCoffee.mockRejectedValueOnce(apiError('duplicate', 409, { existing: { id: B, name: 'Twin' } }));
    client.createCoffee.mockResolvedValueOnce({ id: A, status: 'approved', updatedAt: 1 });
    client.getCoffee.mockImplementation(() => Promise.reject(apiError('not_found', 404)));
    open('#/new', client);
    await screen.findByRole('heading', { name: 'New coffee' });
    await type('Name', 'Kenya');
    await type('Roaster', 'Nomad');
    await userEvent.click(screen.getAllByRole('button', { name: 'Create coffee' })[0]!);
    await screen.findByRole('link', { name: 'Twin' });
    await userEvent.click(screen.getAllByRole('button', { name: 'Create coffee' })[0]!);
    await screen.findByText('Not found.');
    const [first, second] = client.createCoffee.mock.calls;
    expect(first?.[0]).toMatchObject({ name: 'Kenya', roaster: { name: 'Nomad' } });
    expect(second?.[0].id).toBe(first?.[0].id);
  });
});

describe('opening a coffee by id or barcode', () => {
  it('goes to the coffee of an id or of a barcode, and says why when it cannot', async () => {
    const client = fakeClient();
    client.getCoffee.mockReturnValue(new Promise(() => undefined));
    client.coffeeByBarcode.mockResolvedValueOnce({ barcode: '8412345678905', coffeeId: B }).mockRejectedValueOnce(apiError('not_found', 404)).mockRejectedValueOnce(apiError('internal', 500));
    open('#/catalog', client);
    await userEvent.type(await screen.findByLabelText('Coffee id or barcode'), A.toUpperCase());
    await click('Open');
    await waitFor(() => expect(window.location.hash).toBe(`#/coffee/${A}`));
    window.location.hash = '#/catalog';
    const field = await screen.findByLabelText('Coffee id or barcode');
    await userEvent.type(field, 'nope');
    await click('Open');
    await screen.findByText('Paste a coffee id, or the 8 to 14 digits of a barcode.');
    expect(client.coffeeByBarcode).not.toHaveBeenCalled();
    await userEvent.clear(field);
    await userEvent.type(field, '8412345 678905');
    await click('Open');
    await waitFor(() => expect(window.location.hash).toBe(`#/coffee/${B}`));
    window.location.hash = '#/catalog';
    const again = await screen.findByLabelText('Coffee id or barcode');
    await userEvent.type(again, '12345670');
    await click('Open');
    await screen.findByText('No coffee has this barcode.');
    await click('Open');
    await waitFor(() => expect(screen.queryByText('No coffee has this barcode.')).toBeNull());
    expect(client.coffeeByBarcode).toHaveBeenLastCalledWith('12345670');
  });
});

describe('replacing a photo', () => {
  const card = {
    coffee: { id: A, name: 'Kenya', status: 'approved', updatedAt: 7, createdAt: 1, createdBy: null, hasFrontPhoto: false, hasBackPhoto: false, productUrl: null, mergedInto: null, composition: 'singleOrigin' },
    origins: [],
    packages: [],
    barcodes: [],
    roaster: null,
    similar: [],
    reports: [],
  } as unknown as CoffeeDetail;
  const file = (type: string, size = 10) => new File([new Uint8Array(size)], 'p', { type });

  it('checks type and size before sending', () => {
    expect(photoProblem(file('image/gif'))).toBe('Pick a JPG, PNG or WebP photo.');
    expect(photoProblem(file('image/jpeg', 15 * 1024 * 1024 + 1))).toBe('The photo is too large (15 MB at most).');
    expect(photoProblem(file('image/png', 1_000_000))).toBeUndefined();
    expect(photoProblem(file('image/webp'))).toBeUndefined();
  });

  it('sends a WebP as it is, with If-Match', async () => {
    const client = fakeClient();
    client.getCoffee.mockResolvedValue(card);
    open(`#/coffee/${A}`, client);
    const input = await screen.findByLabelText('Replace front photo');
    fireEvent.change(input, { target: { files: [file('image/gif')] } });
    await screen.findByText('Pick a JPG, PNG or WebP photo.');
    expect(client.putPhoto).not.toHaveBeenCalled();
    const photo = file('image/webp');
    fireEvent.change(input, { target: { files: [photo] } });
    await screen.findByText('Photo replaced.');
    expect(client.putPhoto).toHaveBeenCalledWith(A, 'front', photo, 7);
    expect(toWebp).not.toHaveBeenCalled();
  });

  it('converts a JPG to WebP first, and says when it cannot', async () => {
    const client = fakeClient();
    client.getCoffee.mockResolvedValue(card);
    open(`#/coffee/${A}`, client);
    const input = await screen.findByLabelText('Replace back photo');
    vi.mocked(toWebp).mockResolvedValueOnce(null);
    fireEvent.change(input, { target: { files: [file('image/jpeg')] } });
    await screen.findByText('This photo could not be made small enough. Try another one.');
    expect(client.putPhoto).not.toHaveBeenCalled();
    const converted = new Blob(['webp'], { type: 'image/webp' });
    vi.mocked(toWebp).mockResolvedValueOnce(converted);
    const jpg = file('image/jpeg');
    fireEvent.change(input, { target: { files: [jpg] } });
    await screen.findByText('Photo replaced.');
    expect(toWebp).toHaveBeenLastCalledWith(jpg);
    expect(client.putPhoto).toHaveBeenCalledWith(A, 'back', converted, 7);
  });

  it('removes a photo only after confirming, and offers it only where there is one', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:photo');
    URL.revokeObjectURL = vi.fn();
    const client = fakeClient();
    client.getCoffee.mockResolvedValue({ ...card, coffee: { ...card.coffee, hasFrontPhoto: true } });
    client.getPhoto.mockResolvedValue(new Blob(['webp']));
    open(`#/coffee/${A}`, client);
    await screen.findByRole('button', { name: 'Remove front photo' });
    expect(screen.queryByRole('button', { name: 'Remove back photo' })).toBeNull();
    await click('Remove front photo');
    expect(client.deletePhoto).not.toHaveBeenCalled();
    await confirm('Remove');
    await screen.findByText('Photo removed.');
    expect(client.deletePhoto).toHaveBeenCalledWith(A, 'front', 7);
  });
});

describe('roasters', () => {
  it('searches only when asked', async () => {
    const client = fakeClient();
    client.searchRoasters.mockResolvedValue({ items: [{ id: A, name: 'Nomad', status: 'pending', countryCode: null, website: null, coffeeCount: 0, photoPermission: null, isNew: true }] });
    open('#/roasters', client);
    await screen.findByRole('heading', { name: 'Roasters' });
    await click('Search');
    expect(client.searchRoasters).not.toHaveBeenCalled();
    await type('Name contains', 'no');
    await click('Search');
    expect((await screen.findByRole('link', { name: 'Nomad' })).getAttribute('href')).toBe(`#/roasters/${A}`);
    expect(screen.getByText('pending')).toBeTruthy();
  });

  it('lists every roaster A to Z on opening, loads more, and comes back after a search', async () => {
    const client = fakeClient();
    client.listRoasters
      .mockResolvedValueOnce({ items: [{ id: A, name: 'Alpha', status: 'approved', countryCode: null, website: null, coffeeCount: 0, photoPermission: null, isNew: false }], cursor: 'next', more: true })
      .mockResolvedValueOnce({ items: [{ id: B, name: 'Beta', status: 'pending', countryCode: null, website: null, coffeeCount: 0, photoPermission: null, isNew: true }], cursor: null, more: false })
      .mockResolvedValueOnce({ items: [], cursor: null, more: false });
    client.searchRoasters.mockResolvedValue({ items: [] });
    open('#/roasters', client);
    expect((await screen.findByRole('link', { name: 'Alpha' })).getAttribute('href')).toBe(`#/roasters/${A}`);
    await click('Load more');
    await screen.findByRole('link', { name: 'Beta' });
    expect(client.listRoasters).toHaveBeenLastCalledWith({ cursor: 'next' });
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    await type('Name contains', 'zz');
    await click('Search');
    await screen.findByText('No roasters found.');
    expect(screen.queryByRole('link', { name: 'Alpha' })).toBeNull();
    await click('Show all A–Z');
    await screen.findByText('There are no roasters yet.');
    expect(client.listRoasters).toHaveBeenCalledTimes(3);
  });

  it('lists the new ones from the link, with how many there are, and back to all', async () => {
    const client = fakeClient();
    const nomad = { id: A, name: 'Nomad', status: 'pending' as const, countryCode: null, website: null, coffeeCount: 1, photoPermission: 'yes' as const, isNew: true };
    client.listRoasters.mockImplementation((query) =>
      Promise.resolve(page(query?.isNew === true ? [nomad] : [nomad, { ...nomad, id: B, name: 'Hola', photoPermission: 'pending', isNew: false }])),
    );
    client.searchRoasters.mockResolvedValue({ items: [nomad] });
    client.stats.mockResolvedValue({ coffees: {}, roastersPending: 1, reportsOpen: 0, submissionsToday: 0, suggestionsOpen: 0 });
    open('#/roasters?show=new', client);
    await screen.findByRole('link', { name: 'Nomad' });
    expect(client.listRoasters).toHaveBeenLastCalledWith({ isNew: true });
    expect((await screen.findByRole('radio', { name: 'New 1' })).getAttribute('aria-checked')).toBe('true');
    await userEvent.click(screen.getByRole('radio', { name: 'All' }));
    const hola = (await screen.findByRole('link', { name: 'Hola' })).closest('tr') as HTMLElement;
    expect(window.location.hash).toBe('#/roasters');
    expect(client.listRoasters).toHaveBeenLastCalledWith({});
    // The camera only with a yes, also in what a search finds.
    expect(within(hola).queryByText('Photos allowed')).toBeNull();
    expect(screen.getAllByText('Photos allowed')).toHaveLength(1);
    await userEvent.click(screen.getByRole('radio', { name: 'New 1' }));
    expect(window.location.hash).toBe('#/roasters?show=new');
    await type('Name contains', 'no');
    await waitFor(() => expect(screen.queryByRole('radio', { name: 'All' })).toBeNull());
    expect(screen.getAllByText('Photos allowed')).toHaveLength(1);
  });

  it('keeps the new ones when more of the whole list arrives late', async () => {
    const client = fakeClient();
    const nomad = { id: A, name: 'Nomad', status: 'pending' as const, countryCode: null, website: null, coffeeCount: 1, photoPermission: null, isNew: true };
    const hola = { ...nomad, id: B, name: 'Hola', isNew: false };
    let late: (next: ReturnType<typeof page<typeof hola>>) => void = () => undefined;
    client.listRoasters.mockImplementation((query) => {
      if (query?.isNew === true) return Promise.resolve(page([nomad]));
      return query?.cursor === undefined ? Promise.resolve(page([hola], 'more')) : new Promise((resolve) => (late = resolve));
    });
    client.stats.mockResolvedValue({ coffees: {}, roastersPending: 1, reportsOpen: 0, submissionsToday: 0, suggestionsOpen: 0 });
    open('#/roasters', client);
    await userEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await userEvent.click(await screen.findByRole('radio', { name: 'New 1' }));
    await screen.findByRole('link', { name: 'Nomad' });
    await act(async () => late(page([{ ...hola, id: 'c', name: 'Zeta' }])));
    expect(screen.getByRole('link', { name: 'Nomad' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Zeta' })).toBeNull();
  });

  it('says when there are no new ones, without a number', async () => {
    const client = fakeClient();
    client.listRoasters.mockResolvedValue(page([]));
    client.stats.mockResolvedValue({ coffees: {}, roastersPending: 0, reportsOpen: 0, submissionsToday: 0, suggestionsOpen: 0 });
    open('#/roasters?show=new', client);
    await screen.findByText('No new roasters.');
    expect(screen.getByRole('radio', { name: 'New' })).toBeTruthy();
  });

  it('shows why the A-to-Z list failed', async () => {
    const client = fakeClient();
    client.listRoasters.mockRejectedValue(apiError('internal', 500));
    open('#/roasters', client);
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('shows the country, the website domain and the coffee count in the table', async () => {
    const client = fakeClient();
    client.listRoasters.mockResolvedValue(page([{ id: A, name: 'Nomad', status: 'approved', countryCode: 'ES', website: 'https://www.nomad.example/shop', coffeeCount: 3, photoPermission: null, isNew: false }]));
    open('#/roasters', client);
    const cells = within((await screen.findByRole('link', { name: 'Nomad' })).closest('tr') as HTMLElement);
    cells.getByText('Spain');
    cells.getByText('3');
    const site = cells.getByRole('link', { name: 'nomad.example' });
    expect(site.getAttribute('href')).toBe('https://www.nomad.example/shop');
    expect(site.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('deletes a roaster without coffees after confirming, and goes back to the list', async () => {
    const client = fakeClient();
    client.getRoaster.mockResolvedValue({ ...roaster, coffeeCount: 0 });
    client.listRoasters.mockResolvedValue(page([]));
    client.deleteRoaster.mockRejectedValueOnce(apiError('try_again', 503));
    client.deleteRoaster.mockResolvedValue({ id: A, deleted: true });
    open(`#/roasters/${A}`, client);
    await screen.findByRole('button', { name: 'Delete roaster' });
    await click('Delete roaster');
    await confirm('Delete');
    await screen.findByText('The database is busy. Try again.');
    await click('Delete roaster');
    await confirm('Delete');
    await screen.findByText('Roaster deleted.');
    expect(window.location.hash).toBe('#/roasters');
    expect(client.deleteRoaster).toHaveBeenLastCalledWith(A, 40);
  });

  it('deletes a roaster with its coffees only after typing its name', async () => {
    const client = fakeClient();
    client.getRoaster.mockResolvedValue({ ...roaster, coffeeCount: 3 });
    client.listRoasters.mockResolvedValue(page([]));
    client.deleteRoaster.mockResolvedValue({ id: A, deleted: true });
    open(`#/roasters/${A}`, client);
    await screen.findByText('Deletes the roaster and its 3 coffees. This cannot be undone.');
    await click('Delete roaster');
    const dialog = within(screen.getByRole('dialog', { name: 'Delete “Nomad” and its 3 coffees?' }));
    expect((dialog.getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(dialog.getByLabelText('Type Nomad to confirm'), 'Nomad');
    await userEvent.click(dialog.getByRole('button', { name: 'Delete' }));
    await screen.findByText('Roaster deleted.');
    expect(client.deleteRoaster).toHaveBeenCalledWith(A, 40);
  });

  it('offers no delete on a merged roaster', async () => {
    const client = fakeClient();
    client.getRoaster.mockResolvedValue({ ...roaster, status: 'merged', mergedInto: B });
    open(`#/roasters/${A}`, client);
    await screen.findByRole('heading', { name: 'Nomad' });
    expect(screen.queryByRole('button', { name: 'Delete roaster' })).toBeNull();
  });

  it('opens on a state with coffees, and shows no badge on a pending roaster with nothing in the queue', async () => {
    const client = fakeClient();
    client.getRoaster.mockResolvedValue({ ...roaster, isNew: false, coffeeStates: ['deleted', 'rejected'] });
    client.searchCoffees.mockResolvedValue(page([]));
    open(`#/roasters/${A}`, client);
    await screen.findByText('No rejected coffees.');
    expect(client.searchCoffees).toHaveBeenCalledWith({ status: 'rejected', roaster: A });
    expect(screen.queryByText('pending', { selector: 'span' })).toBeNull();
  });

  it("lists the roaster's coffees A to Z in a state, without repeating the roaster, and loads more", async () => {
    const client = fakeClient();
    client.getRoaster.mockResolvedValue(roaster);
    const kenya = { id: A, name: 'Kenya', status: 'approved' as const, updatedAt: 1, createdAt: 1, roasterName: 'Nomad', hasFrontPhoto: false, discontinued: false };
    client.searchCoffees
      .mockResolvedValueOnce({ items: [kenya], cursor: 'k1', more: true })
      .mockResolvedValueOnce({ items: [{ ...kenya, id: B, name: 'Peru' }], cursor: null, more: false })
      .mockResolvedValueOnce({ items: [], cursor: null, more: false });
    open(`#/roasters/${A}`, client);
    expect((await screen.findByRole('link', { name: 'Kenya' })).getAttribute('href')).toBe(`#/coffee/${A}`);
    expect(client.searchCoffees).toHaveBeenLastCalledWith({ status: 'approved', roaster: A });
    expect(screen.queryByText('Nomad', { selector: 'span' })).toBeNull();
    await click('Load more');
    await screen.findByRole('link', { name: 'Peru' });
    expect(client.searchCoffees).toHaveBeenLastCalledWith({ status: 'approved', roaster: A, cursor: 'k1' });
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('State'), 'pending');
    await screen.findByText('No pending coffees.');
    expect(client.searchCoffees).toHaveBeenLastCalledWith({ status: 'pending', roaster: A });
  });

  it('shows the strip about unpublished changes after saving', async () => {
    const client = fakeClient();
    const health = (change: string): Health => ({ env: 'dev', now: 5, meta: { last_change_at: { value: change, updatedAt: 1 }, last_publish_at: { value: '5', updatedAt: 1 } }, settings: {} });
    client.health.mockResolvedValue(health('4'));
    client.getRoaster.mockResolvedValue(roaster);
    client.searchCoffees.mockResolvedValue(page([]));
    open(`#/roasters/${A}`, client);
    await screen.findByLabelText('Website (https)');
    expect(screen.queryByText(/Unpublished changes/)).toBeNull();
    client.health.mockResolvedValue(health('6'));
    await click('Save');
    await screen.findByText(/Unpublished changes/);
  });

  it('edits with If-Match and reloads on a conflict', async () => {
    const client = fakeClient();
    client.getRoaster.mockResolvedValue(roaster);
    client.updateRoaster.mockRejectedValueOnce(apiError('conflict', 409));
    open(`#/roasters/${A}`, client);
    await screen.findByText('3 coffees');
    await click('Save');
    await screen.findByText('This changed meanwhile. Reloaded.');
    expect(client.getRoaster).toHaveBeenCalledTimes(2);
    await userEvent.clear(screen.getByLabelText('Website (https)'));
    await click('Save');
    await screen.findByText('Saved.');
    expect(client.updateRoaster).toHaveBeenLastCalledWith(
      A,
      { name: 'Nomad', countryCode: 'ES', website: null, photoPermission: null, photoPermissionAt: null },
      40,
    );
  });

  it('warns under the name when another roaster has it, until another is typed or it is sent again', async () => {
    const client = fakeClient();
    client.getRoaster.mockResolvedValue(roaster);
    client.updateRoaster.mockRejectedValueOnce(apiError('duplicate_name', 409, { existing: { id: B, name: 'Hola Coffee' } }));
    client.updateRoaster.mockRejectedValueOnce(apiError('duplicate_name', 409, { existing: { id: B, name: 'Hola Coffee' } }));
    open(`#/roasters/${A}`, client);
    await userEvent.type(await screen.findByLabelText('Name'), ' 2');
    await click('Save');
    const link = await screen.findByRole('link', { name: 'Hola Coffee' });
    expect(link.getAttribute('href')).toBe(`#/roasters/${B}`);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe('Hola Coffee already exists. Use another name, or merge them below.');
    expect(screen.queryByText(/duplicate_name/)).toBeNull();
    await userEvent.type(screen.getByLabelText('Name'), '3');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(/duplicate_name/)).toBeNull();
    await click('Save');
    await screen.findByRole('link', { name: 'Hola Coffee' });
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Nomad 23');
    await click('Save');
    await screen.findByText('Saved.');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it("shows the roaster's numbers, and saves the photo permission with today's date", async () => {
    const client = fakeClient();
    client.getRoaster.mockResolvedValue({ ...roaster, stats: { approved: 20, withPhoto: 12, withSca: 5 } });
    client.updateRoaster.mockResolvedValue({ id: A, updatedAt: 41 });
    open(`#/roasters/${A}`, client);
    await screen.findByRole('heading', { name: 'Nomad' });
    const numbers = screen.getAllByRole('definition').map((node) => node.textContent?.trim());
    expect(numbers).toEqual(['20', '12 of 20 (60 %)', '5 of 20 (25 %)']);
    expect(screen.queryByLabelText('Asked on')).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'Pending' }));
    const now = new Date();
    const day = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
    expect(screen.getByLabelText<HTMLInputElement>('Asked on').value).toBe(day.toISOString().slice(0, 10));
    await click('Save');
    await screen.findByText('Saved.');
    expect(client.updateRoaster).toHaveBeenLastCalledWith(A, expect.objectContaining({ photoPermission: 'pending', photoPermissionAt: day.getTime() }), 40);
  });

  it('merges into another one after confirming, and explains a repeated coffee', async () => {
    const client = fakeClient();
    client.getRoaster.mockImplementation((id) => Promise.resolve({ ...roaster, id }));
    client.searchRoasters.mockResolvedValue({ items: [{ id: A, name: 'Nomad', status: 'approved', countryCode: null, website: null, coffeeCount: 0, photoPermission: null, isNew: false }, { id: B, name: 'Nomad Coffee', status: 'approved', countryCode: null, website: null, coffeeCount: 0, photoPermission: null, isNew: false }] });
    client.mergeRoaster.mockRejectedValueOnce(apiError('duplicate', 409));
    open(`#/roasters/${A}`, client);
    await screen.findByText('3 coffees');
    await type('Roaster to keep', 'nomad');
    await click('Search');
    await userEvent.click(await screen.findByRole('button', { name: 'Pick' }));
    await confirm('Merge');
    await screen.findByText(/Merge those coffees first/);
    await click('Pick');
    await confirm('Merge');
    await waitFor(() => expect(window.location.hash).toBe(`#/roasters/${B}`));
    expect(client.mergeRoaster).toHaveBeenLastCalledWith(A, B, 40);
  });
});

describe('users', () => {
  const user: User = { uid: 'u-1', createdAt: 1, pendingCount: 2, approvedCount: 5, dayCount: 3, lastSubmitAt: null, lastSentAt: null, banned: false };
  const listed = { uid: 'u-1', createdAt: 1, lastSentAt: 2, approvedCount: 5, pendingCount: 2, banned: false };
  const row = async (uid: string) => (await screen.findByRole('link', { name: uid })).closest('tr') as HTMLElement;
  const card = (uid: string) => screen.queryByRole('complementary', { name: uid });
  const press = async (uid: string) => userEvent.click((await row(uid)).lastElementChild as HTMLElement);
  /** The card's button and the dialog's have the same name. */
  const banFromCard = async () => userEvent.click(await within(card('u-1') as HTMLElement).findByRole('button', { name: 'Ban user' }));

  function setup(items = [listed]) {
    const client = fakeClient();
    client.listUsers.mockResolvedValue(page(items));
    client.getUser.mockImplementation((uid) => Promise.resolve({ ...user, uid }));
    return client;
  }

  it('lists who sent coffees, cutting long uids', async () => {
    open('#/users', setup([listed, { ...listed, uid: 'abcdefghijklmnop', pendingCount: 0 }]));
    expect((await screen.findByText('abcdefghijkl…')).getAttribute('title')).toBe('abcdefghijklmnop');
    expect((await row('u-1')).children[2]?.firstElementChild?.className).toContain('amber');
  });

  it('opens a row beside the table, another changes it, and closes with the button, the row or Escape', async () => {
    const client = setup([listed, { ...listed, uid: 'u-2' }]);
    open('#/users', client);
    await press('u-1');
    await waitFor(() => expect(card('u-1')).not.toBeNull());
    await press('u-2');
    await waitFor(() => expect(card('u-2')).not.toBeNull());
    expect(card('u-1')).toBeNull();
    await click('Close');
    await waitFor(() => expect(card('u-2')).toBeNull());
    await press('u-1');
    await banFromCard();
    await userEvent.keyboard('{Escape}');
    expect(card('u-1')).not.toBeNull();
    await click('Cancel');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(card('u-1')).toBeNull());
    await press('u-1');
    await waitFor(() => expect(card('u-1')).not.toBeNull());
    await press('u-1');
    await waitFor(() => expect(card('u-1')).toBeNull());
  });

  it('opens by uid with Enter, shows the figures, bans after confirming and unbans', async () => {
    const client = setup();
    open('#/users', client);
    await screen.findByLabelText('User UID');
    await type('User UID', 'u-1{Enter}');
    await screen.findByText('Active');
    const shown = (card('u-1') as HTMLElement).textContent;
    // Nothing sent today: their count of three is of an earlier day.
    expect(shown).toContain('Approved5Pending2Sent today0');
    expect(shown).toContain(`First submission${date(1)}`);
    await banFromCard();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Ban user' }));
    await screen.findByText('Banned.');
    expect((await row('u-1')).textContent).toContain('Banned');
    expect((await row('u-1')).getAttribute('aria-current')).toBe('true');
    await click('Unban user');
    await screen.findByText('Unbanned.');
    expect((await row('u-1')).textContent).not.toContain('Banned');
    expect(client.banUser).toHaveBeenCalledWith('u-1');
    expect(client.unbanUser).toHaveBeenCalledWith('u-1');
    expect(client.getUser).toHaveBeenCalledTimes(1);
    expect(client.listUsers).toHaveBeenCalledTimes(1);
  });

  it('shows the last things they sent, with a link to their coffees in the first state they have', async () => {
    const client = setup();
    client.getUser.mockResolvedValue({ ...user, lastSentAt: 5 });
    client.sentBy.mockResolvedValue({
      items: [
        { kind: 'suggestion', id: 's-1', name: 'Guji', status: 'open' },
        { kind: 'coffee', id: 'c-1', name: 'Kiambu', roasterName: 'Nomad', status: 'rejected' },
      ],
      states: ['merged', 'rejected', 'deleted'],
    });
    open('#/users/u-1', client);
    await screen.findByText('Last sent');
    expect((card('u-1') as HTMLElement).textContent).toContain(`Last submission${date(5)}`);
    expect(screen.getByRole('link', { name: 'Guji' }).getAttribute('href')).toBe('#/suggestion/s-1');
    expect(screen.getByText('Proposed changes').closest('li')?.textContent).toBe('GujiProposed changesOpen');
    expect(screen.getByRole('link', { name: 'Kiambu' }).getAttribute('href')).toBe('#/coffee/c-1');
    expect(screen.getByRole('link', { name: 'See in Catalog' }).getAttribute('href')).toBe('#/catalog?author=u-1&status=rejected');
  });

  it('has no link to the Catalog for someone who only proposes changes, and nothing for who sent nothing', async () => {
    const client = setup();
    client.sentBy.mockResolvedValue({ items: [{ kind: 'suggestion', id: 's-1', name: 'Guji', status: 'applied' }], states: [] });
    open('#/users/u-1', client);
    await screen.findByText('Applied');
    expect(screen.queryByRole('link', { name: 'See in Catalog' })).toBeNull();
    client.sentBy.mockResolvedValue({ items: [], states: [] });
    window.location.hash = '#/users/u-2';
    await waitFor(() => expect(card('u-2')).not.toBeNull());
    expect(screen.queryByText('Last sent')).toBeNull();
  });

  it('copies the uid', async () => {
    userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    open('#/users/u-1', setup());
    await userEvent.click(await screen.findByRole('button', { name: 'Copy UID' }), { writeToClipboard: false });
    expect(write).toHaveBeenCalledWith('u-1');
  });

  it('writes dates without seconds', () => {
    expect(date(1_765_300_000_000)).not.toMatch(/\d:\d{2}:\d{2}/);
  });

  it('says when nobody sent a coffee', async () => {
    open('#/users', setup([]));
    await screen.findByText('Nobody has sent a coffee yet.');
  });

  it('says when there is no such user', async () => {
    const client = setup([]);
    client.getUser.mockRejectedValue(apiError('not_found', 404));
    open('#/users/nobody', client);
    expect((await screen.findByRole('alert')).textContent).toBe('Not found.');
  });
});

describe('reports', () => {
  const report: Report = { id: 'r1', coffeeId: A, reason: 'spam', text: '<img src=x onerror=alert(1)>', createdAt: 1, createdBy: null, status: 'open', coffeeName: 'Guji', coffeeStatus: 'approved', roasterName: 'Nomad' };

  it('pages, shows the text as text, and resolves without reading the list again', async () => {
    const client = fakeClient();
    client.reports.mockResolvedValueOnce(page([report], '2'));
    client.reports.mockResolvedValueOnce(page([{ ...report, id: 'r2', text: null }]));
    const { container } = open('#/reports', client);
    await screen.findByText(report.text as string);
    expect(container.querySelector('img')).toBeNull();
    await click('Load more');
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Resolve' })).toHaveLength(2));
    expect(client.reports).toHaveBeenLastCalledWith({ cursor: '2' });
    await userEvent.click(screen.getAllByRole('button', { name: 'Resolve' })[0] as HTMLElement);
    await screen.findByText('Resolved.');
    expect(client.resolveReport).toHaveBeenCalledWith('r1');
    expect(screen.getAllByRole('button', { name: 'Resolve' })).toHaveLength(1);
    expect(client.reports).toHaveBeenCalledTimes(2);
  });

  it('goes to the author of the reported coffee', async () => {
    const client = fakeClient();
    client.reports.mockResolvedValue(page([report]));
    client.getCoffee.mockResolvedValueOnce({ coffee: { createdBy: null } } as unknown as CoffeeDetail);
    client.getCoffee.mockResolvedValueOnce({ coffee: { createdBy: 'u-9' } } as unknown as CoffeeDetail);
    client.getUser.mockRejectedValue(apiError('not_found', 404));
    open('#/reports', client);
    await userEvent.click(await screen.findByRole('button', { name: 'Coffee author' }));
    await screen.findByText('That coffee has no author.');
    await click('Coffee author');
    await waitFor(() => expect(window.location.hash).toBe('#/users/u-9'));
  });
});

describe('system', () => {
  const health = (enabled?: boolean): Health => ({
    env: 'dev',
    now: 5,
    meta: { schema_version: { value: '2', updatedAt: 1 }, last_change_at: { value: '1765300000000', updatedAt: 1 }, cron_at: { value: 'ok', updatedAt: 1 } },
    settings: enabled === undefined ? {} : { lockdown: { value: { enabled }, updatedAt: 1 } },
  });

  function setup() {
    const client = fakeClient();
    client.stats.mockResolvedValue({ coffees: { approved: 12 }, roastersPending: 1, reportsOpen: 0, submissionsToday: 4, suggestionsOpen: 0 });
    client.health.mockResolvedValue(health());
    client.publish.mockResolvedValue({ requestedAt: 1_765_300_000_000 });
    open('#/system', client);
    return client;
  }

  it('reads stats and health once, shows unknown keys and "—" for missing ones', async () => {
    const client = setup();
    await screen.findByText('cron_at');
    expect(screen.getByText('catalog_version').nextSibling?.textContent).toBe('—');
    expect(screen.getByText('Coffees approved').nextSibling?.textContent).toBe('12');
    // Once for the screen and once for the counts beside Queue and Reports in the menu.
    expect(client.stats).toHaveBeenCalledTimes(2);
    // The same for health: the screen and the strip about unpublished changes.
    expect(client.health).toHaveBeenCalledTimes(2);
  });

  it('has words for every alert', () => {
    expect(Object.keys(ALERTS).sort()).toEqual([...ALERT_CODES].sort());
  });

  it('shows the alerts of the last 7 days, newest first, and nothing else of them', async () => {
    const client = fakeClient();
    client.stats.mockResolvedValue({ coffees: {}, roastersPending: 0, reportsOpen: 0, submissionsToday: 0, suggestionsOpen: 0 });
    const today = Date.UTC(2026, 11, 18) / 86_400_000;
    const withAlerts = (value: string): Health => ({ ...health(), now: Date.UTC(2026, 11, 18, 20), meta: { alerts: { value, updatedAt: 1 } } });
    client.health.mockResolvedValue(withAlerts(JSON.stringify({ quota: today - 6, files_80: today - 7, publish_conflict: today, digest: today, new_code: today - 1, odd: 'x' })));
    open('#/system', client);
    const list = (await screen.findByRole('heading', { name: 'Alerts' })).closest('section') as HTMLElement;
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Two coffees share a barcode or a name: the newer one is not published2026-12-18',
      'new_code2026-12-17',
      'Close to a daily limit of the free plan2026-12-12',
    ]);
    expect(screen.queryByText('alerts')).toBeNull();
    for (const odd of ['{', 'null', '[]', '3']) {
      client.health.mockResolvedValue(withAlerts(odd));
      await click('Reload');
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Alerts' })).toBeNull());
    }
  });

  it('shows how many wait beside Queue and Reports in the menu, without changing the links', async () => {
    const client = fakeClient();
    client.stats.mockResolvedValue({ coffees: { pending: 3 }, roastersPending: 0, reportsOpen: 1500, submissionsToday: 0, suggestionsOpen: 0 });
    open('#/catalog', client);
    const queue = await screen.findByRole('link', { name: 'Queue' });
    await waitFor(() => expect(queue.textContent).toContain('3'));
    expect(screen.getByRole('link', { name: 'Reports' }).textContent).toContain('999+');
    expect(screen.getByRole('link', { name: 'Roasters' }).textContent).toBe('Roasters');
  });

  it('puts the cron, the jobs and the quota use in a few words (block 7)', async () => {
    const client = fakeClient();
    client.stats.mockResolvedValue({ coffees: {}, roastersPending: 0, reportsOpen: 0, submissionsToday: 0, suggestionsOpen: 0 });
    const entry = (value: string) => ({ value, updatedAt: 1 });
    client.health.mockResolvedValue({
      ...health(),
      meta: {
        cron: entry('{"lastRunAt":1765300000000}'),
        health: entry('{"percent":{"requests":1.2,"rowsWritten":71}}'),
        'job.publish': entry('{"ok":true,"finishedAt":1765300000000}'),
        'job.daily': entry('{"ok":false,"finishedAt":1765300000000}'),
        'job.rebuild': entry('not json'),
      },
    });
    open('#/system', client);
    const value = async (key: string) => (await screen.findByText(key)).nextSibling?.textContent;
    const when = date(1_765_300_000_000);
    expect(await value('cron')).toBe(`ran ${when}`);
    expect(await value('health')).toBe('requests 1.2% · rowsWritten 71%');
    expect(await value('job.publish')).toBe(`Done · ${when}`);
    expect(await value('job.daily')).toBe(`Failed · ${when}`);
    expect((await screen.findByText('job.daily')).nextElementSibling?.className).toContain('text-red-700');
    expect((await screen.findByText('job.publish')).nextElementSibling?.className).not.toContain('text-red-700');
    expect(await value('job.rebuild')).toBe('not json');
  });

  it('publishes after confirming', async () => {
    const client = setup();
    // The strip above the screen has its own "Publish now": this is the screen's.
    await screen.findByText('cron_at');
    await userEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'Publish now' }));
    await confirm('Publish');
    await screen.findByText('Publication requested.');
    expect(client.publish).toHaveBeenCalledTimes(1);
  });

  it('turns lockdown on and off only after typing LOCKDOWN, and shows it at the top', async () => {
    const client = setup();
    client.setLockdown.mockImplementation((enabled) => {
      client.health.mockResolvedValue(health(enabled));
      return Promise.resolve({ lockdown: enabled });
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Turn lockdown on' }));
    await type('Type LOCKDOWN to confirm', 'LOCKDOWN');
    await confirm('Confirm');
    await screen.findByText('LOCKDOWN is on: users cannot write.');
    expect(client.setLockdown).toHaveBeenLastCalledWith(true);
    await click('Turn lockdown off');
    await type('Type LOCKDOWN to confirm', 'LOCKDOWN');
    await confirm('Confirm');
    await waitFor(() => expect(screen.queryByText('LOCKDOWN is on: users cannot write.')).toBeNull());
    expect(client.setLockdown).toHaveBeenLastCalledWith(false);
  });
});

describe('audit', () => {
  const row = (id: string, change: Partial<AuditRow>): AuditRow => ({
    id,
    adminUid: 'admin',
    action: id,
    coffeeId: null,
    roasterId: null,
    coffeeName: null,
    roasterName: null,
    before: null,
    after: null,
    createdAt: 1,
    ...change,
  });

  it('narrows to one coffee, roaster or admin, and back to everything', async () => {
    const client = fakeClient();
    client.audit.mockResolvedValue(page([row('coffee_approve', { coffeeId: A })]));
    open('#/audit', client);
    await screen.findByRole('table');
    expect(client.audit).toHaveBeenLastCalledWith({});
    expect(screen.queryByLabelText('Coffee id')).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'coffee');
    await type('Coffee id', ` ${A} `);
    await click('Apply');
    await waitFor(() => expect(client.audit).toHaveBeenLastCalledWith({ coffee: A }));
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'admin');
    await click('Apply');
    await waitFor(() => expect(client.audit).toHaveBeenLastCalledWith({ admin: A }));
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'all');
    await click('Apply');
    await waitFor(() => expect(client.audit).toHaveBeenLastCalledWith({}));
  });

  it('opens on the history of one coffee from its link', async () => {
    const client = fakeClient();
    client.audit.mockResolvedValue(page([row('coffee_approve', { coffeeId: A, coffeeName: 'Guji' })]));
    open(`#/audit?coffee=${A}`, client);
    await screen.findByRole('link', { name: 'Guji' });
    expect(client.audit.mock.calls).toEqual([[{ coffee: A }]]);
    expect(screen.getByLabelText<HTMLSelectElement>('Show').value).toBe('coffee');
    expect(screen.getByLabelText<HTMLInputElement>('Coffee id').value).toBe(A);
  });

  it('tells each action in plain words with links to what it is about, and pages', async () => {
    const client = fakeClient();
    client.audit.mockResolvedValueOnce(
      page(
        [
          row('coffee_approve', { coffeeId: A, coffeeName: 'Guji', before: { status: 'pending' } }),
          row('roaster_edit', { roasterId: B, roasterName: 'Nomad' }),
          row('user_ban', { after: { uid: 'u-1' } }),
        ],
        '1_x',
      ),
    );
    client.audit.mockResolvedValueOnce(page([row('publish_request', {})]));
    open('#/audit', client);
    expect((await screen.findByRole('link', { name: 'Guji' })).getAttribute('href')).toBe(`#/coffee/${A}`);
    expect(screen.getByRole('link', { name: 'Nomad' }).getAttribute('href')).toBe(`#/roasters/${B}`);
    expect(screen.getByRole('link', { name: 'u-1' }).getAttribute('href')).toBe('#/users/u-1');
    expect(screen.getByText(/"status":"pending"/)).toBeTruthy();
    await click('Load more');
    await screen.findByText('You asked to publish now');
    expect(client.audit).toHaveBeenLastCalledWith({ cursor: '1_x' });
  });

  it('filters by kind of action and by dates, the last day whole', async () => {
    const client = fakeClient();
    client.audit.mockResolvedValue(page([]));
    open('#/audit', client);
    await screen.findByText('Nothing matches.');
    await userEvent.selectOptions(screen.getByLabelText('Show'), 'action');
    await userEvent.selectOptions(screen.getByLabelText('Action'), 'coffee_edit');
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-12-16' } });
    await waitFor(() =>
      expect(client.audit).toHaveBeenLastCalledWith({ action: 'coffee_edit', from: new Date(2026, 11, 1).getTime(), to: new Date(2026, 11, 17).getTime() }),
    );
  });

  it('copies the loaded rows as text, or says the browser did not let it', async () => {
    const user = userEvent.setup();
    const write = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const client = fakeClient();
    const createdAt = new Date(2026, 11, 16, 18, 2).getTime();
    client.audit.mockResolvedValue(
      page([
        row('coffee_edit', {
          id: 'e1',
          coffeeId: A,
          coffeeName: 'Guji Hambela',
          roasterName: 'Nomad',
          before: { roastLevel: 'light' },
          after: { roastLevel: 'medium' },
          createdAt,
        }),
        row('coffee_approve', { coffeeId: B, coffeeName: 'Sidamo', roasterName: 'Nomad', createdAt }),
      ]),
    );
    open('#/audit', client);
    await screen.findByRole('link', { name: 'Sidamo' });
    await user.click(screen.getByRole('button', { name: 'Copy as text' }));
    await screen.findByText('Copied 2 lines.');
    expect(write).toHaveBeenCalledWith(
      [
        'Brewari admin audit — dev — 2 entries, newest first — filter: none, any date',
        `2026-12-16 18:02 | coffee_edit | Guji Hambela (Nomad) | coffee=${A} | Roast level: Light → Medium`,
        `2026-12-16 18:02 | coffee_approve | Sidamo (Nomad) | coffee=${B} |`,
      ].join('\n'),
    );
    write.mockRejectedValue(new Error('denied'));
    await user.click(screen.getByRole('button', { name: 'Copy as text' }));
    await screen.findByText('Your browser did not let the panel copy.');
  });

  it('says why a list did not load', async () => {
    const client = fakeClient();
    client.audit.mockRejectedValue(apiError('internal', 500));
    open('#/audit', client);
    expect((await screen.findByRole('alert')).textContent).toContain('internal');
    expect(vi.mocked(client.audit)).toHaveBeenCalledTimes(1);
  });
});

describe('the new coffee page', () => {
  it('sends the chosen photos after creating, and only Catalog coffees can be discontinued', async () => {
    const client = fakeClient();
    client.createCoffee.mockResolvedValue({ id: A, status: 'approved', updatedAt: 1 });
    client.putPhoto.mockResolvedValueOnce({ id: A, side: 'front', updatedAt: 2 }).mockRejectedValueOnce(apiError('internal', 500));
    client.getCoffee.mockReturnValue(new Promise(() => undefined));
    const made = URL.createObjectURL;
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => undefined;
    open('#/new', client);
    await screen.findByRole('heading', { name: 'New coffee' });
    expect(screen.queryByRole('switch', { name: 'Discontinued' })).toBeNull();
    const webp = new File(['x'], 'bag.webp', { type: 'image/webp' });
    await userEvent.upload(screen.getByLabelText('Front photo'), webp);
    await userEvent.upload(screen.getByLabelText('Back photo'), webp);
    await userEvent.click(screen.getByRole('button', { name: 'Remove back photo' }));
    await userEvent.upload(screen.getByLabelText('Back photo'), webp);
    await type('Name', 'Kenya');
    await type('Roaster', 'Nomad');
    await userEvent.click(screen.getAllByRole('button', { name: 'Create coffee' })[0]!);
    await waitFor(() => expect(client.putPhoto).toHaveBeenCalledTimes(2));
    expect(client.putPhoto.mock.calls.map((call) => [call[1], call[3]])).toEqual([['front', 1], ['back', 2]]);
    await waitFor(() => expect(location.hash).toBe(`#/coffee/${A}`));
    URL.createObjectURL = made;
  });

  it('does not ask once it is created, nor brings back an admin who left while the photo goes', async () => {
    const client = fakeClient();
    client.createCoffee.mockResolvedValue({ id: A, status: 'approved', updatedAt: 1 });
    let sent: (next: { id: string; side: 'front'; updatedAt: number }) => void = () => undefined;
    client.putPhoto.mockReturnValue(new Promise((resolve) => (sent = resolve)));
    client.audit.mockResolvedValue(page([]));
    const made = URL.createObjectURL;
    URL.createObjectURL = () => 'blob:test';
    URL.revokeObjectURL = () => undefined;
    open('#/new', client);
    await userEvent.upload(await screen.findByLabelText('Front photo'), new File(['x'], 'bag.webp', { type: 'image/webp' }));
    await type('Name', 'Kenya');
    await type('Roaster', 'Nomad');
    await userEvent.click(screen.getAllByRole('button', { name: 'Create coffee' })[0]!);
    await waitFor(() => expect(client.putPhoto).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByRole('link', { name: 'Audit' }));
    await screen.findByRole('heading', { name: 'Audit' });
    expect(screen.queryByRole('dialog')).toBeNull();
    await act(async () => {
      sent({ id: A, side: 'front', updatedAt: 2 });
      await new Promise((done) => setTimeout(done, 20));
    });
    expect(location.hash).toBe('#/audit');
    URL.createObjectURL = made;
  });
});
