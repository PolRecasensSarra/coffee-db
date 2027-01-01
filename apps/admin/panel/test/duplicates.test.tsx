/** Block A11: possible duplicates across the published catalog. */
import { coffeesFileSchema, roastersFileSchema, type PublishedCoffee } from '@coffee-db/core-ts';
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { findDuplicatePairs } from '../src/duplicates.ts';
import { apiError, fakeClient, start } from './fakes.tsx';

afterEach(() => {
  location.hash = '';
});

const id = (n: number) => `0199aaaa-0000-7000-8000-00000000000${n}`;
const roasters = roastersFileSchema.parse({
  version: 1,
  roasters: [
    { id: id(8), name: 'Nomad Coffee', verified: true },
    { id: id(9), name: 'Hola Coffee', verified: true },
  ],
}).roasters;

const coffee = (n: number, name: string, roaster: number, country: string): PublishedCoffee =>
  coffeesFileSchema.parse({
    version: 1,
    coffees: [
      {
        id: id(n),
        slug: `c${n}`,
        name,
        roasterId: id(roaster),
        verified: true,
        limitedEdition: false,
        discontinued: false,
        composition: 'singleOrigin',
        bestFor: [],
        isDecaf: false,
        isSpecialty: true,
        roasterNotes: [],
        certifications: [],
        origins: [{ countryCode: country, process: 'washed', varieties: [] }],
        packages: [],
        updatedAt: 1,
      },
    ],
  }).coffees[0]!;

const coffees = [
  coffee(1, 'Guji Hambela', 8, 'ET'),
  coffee(2, 'Guji Hambela 250g', 8, 'ET'),
  coffee(3, 'Sidamo Bensa', 8, 'ET'),
  coffee(4, 'Guji Hambela', 9, 'ET'),
];

describe('findDuplicatePairs', () => {
  it('pairs coffees of one roaster once, and never across roasters', () => {
    const pairs = findDuplicatePairs(coffees, roasters);
    expect(pairs.map((p) => [p.roaster, p.first.id, p.second.id, p.reason])).toEqual([
      ['Nomad Coffee', id(1), id(2), 'name'],
      ['Nomad Coffee', id(1), id(3), 'components'],
      ['Nomad Coffee', id(2), id(3), 'components'],
    ]);
  });

  it('keeps a similar name behind many coffees of the same origin', () => {
    const many = Array.from({ length: 60 }, (_, n) => ({ ...coffee(1, `B${n} ${'xyz'.repeat(n + 1)}`, 8, 'ET'), id: `other-${n}` }));
    const pairs = findDuplicatePairs([coffee(1, 'Alpha Huila', 8, 'ET'), ...many, coffee(2, 'Zalpha Huila', 8, 'ET')], roasters);
    expect(pairs.some((p) => p.reason === 'name' && p.first.id === id(1) && p.second.id === id(2))).toBe(true);
  });
});

const gz = async (value: unknown) =>
  new Blob([await new Response(new Response(JSON.stringify(value)).body!.pipeThrough(new CompressionStream('gzip'))).arrayBuffer()]);
const file = (name: string) => ({ file: name, bytes: 1, sha256: 'a'.repeat(64) });

function open(different: { first: string; second: string }[] = []) {
  location.hash = '#/duplicates';
  const files: Record<string, Blob | Promise<Blob>> = {
    'data/version.json': new Blob([JSON.stringify({ version: 1, schemaVersion: 2, publishedAt: 5, full: file('coffees.json.gz'), roasters: file('roasters.json.gz'), patches: [] })]),
    'data/roasters.json.gz': gz({ version: 1, roasters }),
    'data/coffees.json.gz': gz({ version: 1, coffees }),
  };
  const client = fakeClient();
  client.publishedFile.mockImplementation(async (path: string) => files[path]!);
  client.notDuplicates.mockResolvedValue({ pairs: different, gone: [], goneRoasters: [] });
  start({ client });
  return { client, user: userEvent.setup() };
}

describe('Duplicates screen', () => {
  it('reads nothing until asked, then adds the same origin and process on request', async () => {
    const { client, user } = open();
    const scan = await screen.findByRole('button', { name: 'Scan catalog' });
    expect(client.publishedFile).not.toHaveBeenCalled();
    await user.click(scan);
    expect(await screen.findByText('Scanned 4 coffees: 1 possible duplicate.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Guji Hambela 250g' }).getAttribute('href')).toBe(`#/coffee/${id(2)}`);
    expect(screen.queryByRole('link', { name: 'Sidamo Bensa' })).toBeNull();
    await user.click(screen.getByRole('checkbox', { name: 'Also same origin and process' }));
    expect(screen.getByText('Scanned 4 coffees: 3 possible duplicates.')).toBeTruthy();
    expect(screen.getAllByText('same origin and process')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Scan again' })).toBeTruthy();
  });

  it('says when the catalog cannot be read', async () => {
    const { client, user } = open();
    client.publishedFile.mockRejectedValue(apiError('not_found', 404));
    await user.click(await screen.findByRole('button', { name: 'Scan catalog' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
  });

  it('leaves out the pairs already marked as different', async () => {
    const { user } = open([{ first: id(1), second: id(2) }]);
    await user.click(await screen.findByRole('button', { name: 'Scan catalog' }));
    expect(await screen.findByText('Scanned 4 coffees: 0 possible duplicates.')).toBeTruthy();
  });

  it.each([
    ['a coffee', { gone: [id(2)], goneRoasters: [] }, 'Scanned 3 coffees: 0 possible duplicates.'],
    ['a whole roaster', { gone: [], goneRoasters: [id(8)] }, 'Scanned 1 coffee: 0 possible duplicates.'],
  ])('leaves out %s that is gone but still published', async (_name, left, text) => {
    const { client, user } = open();
    client.notDuplicates.mockResolvedValue({ pairs: [], ...left });
    await user.click(await screen.findByRole('button', { name: 'Scan catalog' }));
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('looks again on coming back at what is gone, without reading the files again', async () => {
    const { client, user } = open();
    await user.click(await screen.findByRole('button', { name: 'Scan catalog' }));
    await screen.findByText('Scanned 4 coffees: 1 possible duplicate.');
    const read = client.publishedFile.mock.calls.length;
    const away = async () => {
      await user.click(screen.getByRole('link', { name: 'Audit' }));
      await screen.findByRole('heading', { name: 'Audit' });
      await user.click(screen.getByRole('link', { name: 'Duplicates' }));
    };
    // If it cannot be asked, what was there stays.
    client.notDuplicates.mockRejectedValueOnce(apiError('internal', 500));
    await away();
    await screen.findByText('Scanned 4 coffees: 1 possible duplicate.');
    expect(screen.queryByRole('alert')).toBeNull();
    client.notDuplicates.mockResolvedValue({ pairs: [], gone: [id(2)], goneRoasters: [] });
    await away();
    expect(await screen.findByText('Scanned 3 coffees: 0 possible duplicates.')).toBeTruthy();
    expect(client.publishedFile).toHaveBeenCalledTimes(read);
  });

  it('keeps both links and the Not a duplicate button in a row', async () => {
    const { user } = open();
    await user.click(await screen.findByRole('button', { name: 'Scan catalog' }));
    const row = (await screen.findByRole('button', { name: 'Not a duplicate' })).closest('tr')!;
    expect(within(row).getAllByRole('link')).toHaveLength(2);
    expect(within(row).getByText('Looks like', { exact: false })).toBeTruthy();
  });

  it('takes a pair away for good with Not a duplicate', async () => {
    const { client, user } = open();
    client.addNotDuplicate.mockResolvedValue({ first: id(1), second: id(2) });
    await user.click(await screen.findByRole('button', { name: 'Scan catalog' }));
    await user.click(await screen.findByRole('button', { name: 'Not a duplicate' }));
    expect(client.addNotDuplicate).toHaveBeenCalledWith(id(1), id(2));
    expect(await screen.findByText('Scanned 4 coffees: 0 possible duplicates.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Guji Hambela 250g' })).toBeNull();
    // Coming back, an answer without the pair yet does not bring it back.
    await user.click(screen.getByRole('link', { name: 'Audit' }));
    await screen.findByRole('heading', { name: 'Audit' });
    await user.click(screen.getByRole('link', { name: 'Duplicates' }));
    await waitFor(() => expect(client.notDuplicates).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Scanned 4 coffees: 0 possible duplicates.')).toBeTruthy();
  });

  it('brings pairs back to where they were with Undo', async () => {
    const { client, user } = open();
    await user.click(await screen.findByRole('button', { name: 'Scan catalog' }));
    await user.click(await screen.findByRole('checkbox', { name: 'Also same origin and process' }));
    const second = () => screen.getAllByRole('row').slice(1).map((tr) => within(tr).getAllByRole('link').map((a) => a.textContent).join('/'));
    const before = second();
    expect(before).toHaveLength(3);
    await user.click(screen.getAllByRole('button', { name: 'Not a duplicate' })[0]!);
    await waitFor(() => expect(second()).toEqual(before.slice(1)));
    await user.click(screen.getAllByRole('button', { name: 'Not a duplicate' })[0]!);
    await waitFor(() => expect(second()).toEqual(before.slice(2)));
    // The first one marked comes back first.
    await user.click(screen.getAllByRole('button', { name: 'Undo' })[0]!);
    expect(client.removeNotDuplicate).toHaveBeenCalledWith(id(1), id(2));
    await waitFor(() => expect(second()).toEqual([before[0], before[2]]));
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(second()).toEqual(before));
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('brings the pair back after leaving the screen and coming back', async () => {
    const { client, user } = open();
    await user.click(await screen.findByRole('button', { name: 'Scan catalog' }));
    await user.click(await screen.findByRole('button', { name: 'Not a duplicate' }));
    await screen.findByText('Scanned 4 coffees: 0 possible duplicates.');
    client.notDuplicates.mockResolvedValue({ pairs: [{ first: id(1), second: id(2) }], gone: [], goneRoasters: [] });
    await user.click(screen.getByRole('link', { name: 'Audit' }));
    await screen.findByRole('heading', { name: 'Audit' });
    await user.click(screen.getByRole('link', { name: 'Duplicates' }));
    await waitFor(() => expect(client.notDuplicates).toHaveBeenCalledTimes(2));
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText('Scanned 4 coffees: 1 possible duplicate.')).toBeTruthy();
  });

  it('says so when it cannot be undone', async () => {
    const { client, user } = open();
    client.removeNotDuplicate.mockRejectedValue(apiError('internal', 500));
    await user.click(await screen.findByRole('button', { name: 'Scan catalog' }));
    await user.click(await screen.findByRole('button', { name: 'Not a duplicate' }));
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('Scanned 4 coffees: 0 possible duplicates.')).toBeTruthy();
  });

  it('says so when it cannot be undone and the screen was left', async () => {
    const { client, user } = open();
    client.removeNotDuplicate.mockRejectedValue(apiError('internal', 500));
    await user.click(await screen.findByRole('button', { name: 'Scan catalog' }));
    await user.click(await screen.findByRole('button', { name: 'Not a duplicate' }));
    await user.click(screen.getByRole('link', { name: 'Audit' }));
    await screen.findByRole('heading', { name: 'Audit' });
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(await screen.findByText(/internal/)).toBeTruthy();
  });

  it('keeps the pair undone when an older answer that still had it comes later', async () => {
    const { client, user } = open();
    await user.click(await screen.findByRole('button', { name: 'Scan catalog' }));
    await user.click(await screen.findByRole('button', { name: 'Not a duplicate' }));
    await user.click(screen.getByRole('link', { name: 'Audit' }));
    await screen.findByRole('heading', { name: 'Audit' });
    const old = { pairs: [{ first: id(1), second: id(2) }], gone: [], goneRoasters: [] };
    let answer: (next: typeof old) => void = () => undefined;
    client.notDuplicates.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const asked = client.notDuplicates.mock.calls.length;
    await user.click(screen.getByRole('link', { name: 'Duplicates' }));
    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await screen.findByText('Scanned 4 coffees: 1 possible duplicate.');
    answer(old);
    await waitFor(() => expect(client.notDuplicates).toHaveBeenCalledTimes(asked + 2));
    await new Promise((done) => setTimeout(done, 20));
    expect(screen.getByText('Scanned 4 coffees: 1 possible duplicate.')).toBeTruthy();
  });

  it('keeps the row and says so when it cannot be saved', async () => {
    const { client, user } = open();
    client.addNotDuplicate.mockRejectedValue(apiError('not_found', 404));
    await user.click(await screen.findByRole('button', { name: 'Scan catalog' }));
    await user.click(await screen.findByRole('button', { name: 'Not a duplicate' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByText('Scanned 4 coffees: 1 possible duplicate.')).toBeTruthy();
  });
});
