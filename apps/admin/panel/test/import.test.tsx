/** The Import screen (block 13) with a fake API: what is ticked, what is sent, stopping and repeating. */
import { enumLabel } from '@coffee-db/core-ts';
import type { ImportCheck, ImportItem } from '@coffee-db/data';
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CODE, PIXEL, PRIVATE, backup, backupV5, coffee, coffeeV5 } from './fixtures/backup.ts';
import { apiError, fakeClient, start, type FakeClient } from './fakes.tsx';

let webpSize = 100;

beforeEach(() => {
  webpSize = 100;
  vi.stubGlobal('createImageBitmap', async () => ({ width: 10, height: 10 }));
  URL.createObjectURL = vi.fn(() => 'blob:photo');
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => undefined } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob([new Uint8Array(webpSize)], { type: 'image/webp' })));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const photo = { photo_base64: PIXEL, photo_ext: '.png' };

/** Answers `new` for every row, unless the name says otherwise. */
function checking(client: FakeClient, answers: Record<string, Partial<ImportCheck>> = {}) {
  client.checkImport.mockImplementation(async (items: ImportItem[]) => ({
    items: items.map((item) => ({ key: item.key, state: 'new' as const, ...answers[item.name] })),
  }));
  client.importCoffee.mockImplementation(async (body) => ({ id: body.id, status: 'approved', updatedAt: 5 }));
}

async function open(content: string, answers: Record<string, Partial<ImportCheck>> = {}) {
  window.location.hash = '#/import';
  const client = fakeClient();
  checking(client, answers);
  const view = start({ client });
  const user = userEvent.setup();
  await user.upload(await screen.findByLabelText(/Brewari backup/), new File([content], 'backup.json', { type: 'application/json' }));
  return { ...view, user, client };
}

const box = (name: string) => screen.getByRole<HTMLInputElement>('checkbox', { name });

async function upload(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Upload selected' }));
  await user.click(screen.getByRole('button', { name: 'Upload' }));
}

const library = () =>
  backup([
    coffee({ name: 'With photo', ...photo }),
    coffee({ name: 'Plain' }),
    coffee({ name: 'Scanned', barcode: CODE, ...photo }),
    coffee({ name: 'Homemade', roaster: '' }),
    coffee({ name: 'There already' }),
    coffee({ name: 'Imported before' }),
    coffee({ name: 'Lookalike' }),
    coffee({ name: 'plain', roaster: 'Example Roasters' }),
  ]);

const answers = {
  'There already': { state: 'exists' as const, coffee: { id: 'c1', name: 'Old one', status: 'approved' as const } },
  'Imported before': { state: 'imported' as const, coffee: { id: 'c2', name: 'Imported before', status: 'approved' as const } },
  Lookalike: { state: 'similar' as const, similar: [{ id: 'c3', name: 'Look alike', status: 'approved' as const }] },
};

describe('the Import screen', () => {
  it('ticks by default only what is new, own and valid', async () => {
    const { user } = await open(library(), answers);
    await screen.findByText('To upload: 3 new coffees, 1 photo');
    expect(box('Upload With photo').checked).toBe(true);
    expect(box('Photo of With photo').checked).toBe(true);
    expect(box('Upload Lookalike').checked).toBe(true);
    for (const name of ['Scanned', 'There already', 'Imported before', 'plain', 'Homemade']) expect(box(`Upload ${name}`).checked).toBe(false);
    expect(box('Upload Homemade').disabled).toBe(true);
    expect(box('Photo of Plain').disabled).toBe(true);
    expect(screen.getByText(/May come from Open Food Facts/)).toBeTruthy();
    expect(screen.getByText('already imported')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Old one' }).getAttribute('href')).toBe('#/coffee/c1');
    expect(screen.getByRole('link', { name: 'Look alike' })).toBeTruthy();
    expect(screen.getByText('repeated in this file (Plain)')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Select none' }));
    expect(screen.getByText('To upload: 0 new coffees, 0 photos')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Upload selected' }).disabled).toBe(true);
    await user.click(box('Upload Scanned'));
    await user.click(box('Photo of Scanned'));
    expect(screen.getByText('To upload: 1 new coffee, 1 photo')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByText('To upload: 4 new coffees, 2 photos')).toBeTruthy();
    expect(box('Upload Scanned').checked).toBe(true);
    // Those already in the catalog are ticked too: only their photo would be sent.
    for (const name of ['There already', 'Imported before']) expect(box(`Upload ${name}`).checked).toBe(true);
    for (const name of ['plain', 'Homemade']) expect(box(`Upload ${name}`).checked).toBe(false);
    await user.click(screen.getByRole('button', { name: 'Upload selected' }));
    expect(screen.getByText(/1 of them may come from Open Food Facts/)).toBeTruthy();
  });

  it('sends the ticked rows one by one, nothing personal, with their photos, and publishes', async () => {
    const { user, client } = await open(library(), answers);
    await screen.findByText('To upload: 3 new coffees, 1 photo');
    client.publish.mockResolvedValue({ requestedAt: 1 });
    await upload(user);
    await screen.findByRole('button', { name: 'Publish now' });
    expect(client.importCoffee.mock.calls.map(([body]) => body.name)).toEqual(['With photo', 'Plain', 'Lookalike']);
    expect(client.putPhoto).toHaveBeenCalledTimes(1);
    expect(client.putPhoto.mock.calls[0]?.slice(1)).toEqual(['front', expect.any(Blob), 5]);
    const sent = JSON.stringify([client.checkImport.mock.calls, client.importCoffee.mock.calls]);
    for (const secret of [...PRIVATE, PIXEL]) expect(sent).not.toContain(secret);
    expect(screen.getAllByText('✔ created')).toHaveLength(3);
    // Everything ticked is in: there is nothing left to send.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Upload selected' }).disabled).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Publish now' }));
    await screen.findByText(/Publication requested/);
  });

  it('adds only the photo of coffees already in the catalog, and only if they have none', async () => {
    const { user, client } = await open(
      backup([coffee({ name: 'There already', ...photo }), coffee({ name: 'Imported before', ...photo }), coffee({ name: 'Has one', ...photo }), coffee({ name: 'Fresh', ...photo }), coffee({ name: 'No picture' })]),
      {
        ...answers,
        'Has one': { state: 'imported' as const, coffee: { id: 'c4', name: 'Has one', status: 'approved' as const } },
        'No picture': { state: 'imported' as const, coffee: { id: 'c5', name: 'No picture', status: 'approved' as const } },
      },
    );
    await screen.findByText('To upload: 1 new coffee, 1 photo');
    await user.click(screen.getByRole('button', { name: 'Select none' }));
    // The column's own box ticks every photo; a new coffee's photo ticks the coffee too.
    await user.click(box('Photo: all'));
    expect(screen.getByText('To upload: 1 new coffee, 4 photos')).toBeTruthy();
    expect(box('Upload Fresh').checked).toBe(true);
    expect(box('Upload There already').checked).toBe(false);
    expect(box('Photo of No picture').disabled).toBe(true);
    await user.click(box('Upload Fresh'));
    expect(box('Photo of Fresh').checked).toBe(false);
    expect(screen.getByText('To upload: 0 new coffees, 3 photos')).toBeTruthy();

    client.getCoffee.mockImplementation(async (id: string) => ({ coffee: { id, updatedAt: 7, hasFrontPhoto: id === 'c4' } }) as never);
    await user.click(screen.getByRole('button', { name: 'Upload selected' }));
    expect(screen.getByText(/3 of the photos are for coffees already in the catalog/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Upload' }));
    await screen.findByText('✔ already has a photo, kept');
    // Their data is never sent again.
    expect(client.importCoffee).not.toHaveBeenCalled();
    expect(client.putPhoto.mock.calls.map(([id, side, , updatedAt]) => [id, side, updatedAt])).toEqual([
      ['c1', 'front', 7],
      ['c2', 'front', 7],
    ]);
    expect(screen.getAllByText('✔ photo added')).toHaveLength(2);
  });

  it('shows in "Details" what would be uploaded, with the photo large once opened', async () => {
    const full = coffee({
      name: 'Full',
      form: 'ground',
      barcode: CODE,
      roast_level: 'light',
      best_for: 'filter',
      arabica_percent: 100,
      is_decaf: 1,
      is_specialty: 1,
      sca_score: 86,
      roaster_notes: '["Cherry"]',
      ...photo,
    });
    const origin = { coffee_id: full.id, country_code: 'KE', region: 'Nyeri', altitude_min: 1500, altitude_max: 1700, process: 'washed', percent: 100 };
    const { user } = await open(backup([full], { coffee_origins: [origin] }));
    await screen.findByText('To upload: 0 new coffees, 0 photos');
    expect(screen.queryByRole('img', { name: 'Photo of Full, large' })).toBeNull();
    const button = screen.getByRole('button', { name: 'Details', expanded: false });
    await user.click(button);
    expect(await screen.findByRole('img', { name: 'Photo of Full, large' })).toBeTruthy();
    for (const text of ['Origin · 100%', 'Kenya', 'Nyeri', '1500–1700 masl', 'Washed', `Ground · ${CODE}`, 'Light', 'Filter', 'Cherry', '86']) {
      expect(within(screen.getByRole('main')).getByText(text)).toBeTruthy();
    }
    await user.click(button);
    expect(screen.queryByText('Kenya')).toBeNull();
  });

  it('shows in "Details" the fields of a version 5 backup too', async () => {
    const full = coffeeV5({
      name: 'Full',
      edition: 'Lot 12',
      limited_edition: 1,
      discontinued: 1,
      is_decaf: 1,
      decaf_method: 'swissWater',
      importer: 'Example Importer',
      certifications: '["organic"]',
      description: 'From the roaster.',
    });
    const origin = { coffee_id: full.id, country_code: 'KE', washing_station: 'Gatomboya', process: 'washed', process_detail: '72 h', varieties: '["SL28"]' };
    const second = { coffee_id: full.id, country_code: 'BR', position: 1, varieties: '[]' };
    const packs = [
      { coffee_id: full.id, form: 'wholeBean', weight_g: 250, barcode: CODE },
      { coffee_id: full.id, form: 'ground', weight_g: 1000, barcode: null, position: 1 },
    ];
    const { user } = await open(backupV5([full], { coffee_origins: [origin, second], coffee_packages: packs }));
    await screen.findByText('To upload: 0 new coffees, 0 photos');
    await user.click(screen.getByRole('button', { name: 'Details' }));
    for (const title of ['Origin 1', 'Origin 2', 'Packages']) expect(screen.getByRole('heading', { name: title })).toBeTruthy();
    const label = (name: Parameters<typeof enumLabel>[0], value: string) => enumLabel(name, value as never);
    for (const [name, value] of [
      ['250 g', `${label('form', 'wholeBean')} · ${CODE}`],
      ['1000 g', label('form', 'ground')],
      ['Edition', 'Lot 12'],
      ['Limited edition', 'Yes'],
      ['Discontinued', 'Yes'],
      ['Washing station', 'Gatomboya'],
      ['Varieties', 'SL28'],
      ['Process', 'Washed · 72 h'],
      ['Importer', 'Example Importer'],
      ['Decaf method', label('decafMethod', 'swissWater')],
      ['Certifications', label('certification', 'organic')],
      ['Description', 'From the roaster.'],
    ] as const) {
      expect(screen.getByText(name, { selector: 'dt' }).nextElementSibling?.textContent).toBe(value);
    }
  });

  it('checks 20 rows per request', async () => {
    const { client } = await open(backup(Array.from({ length: 45 }, () => coffee())));
    await screen.findByText('To upload: 45 new coffees, 0 photos');
    expect(client.checkImport.mock.calls.map(([items]) => items.length)).toEqual([20, 20, 5]);
  });

  it('stops half way and goes on later without sending the done ones again', async () => {
    const { user, client } = await open(backup([coffee({ name: 'First' }), coffee({ name: 'Second' })]));
    await screen.findByText('To upload: 2 new coffees, 0 photos');
    let answer: () => void = () => undefined;
    client.importCoffee.mockImplementationOnce(
      (body) => new Promise((resolve) => (answer = () => resolve({ id: body.id, status: 'approved', updatedAt: 1 }))),
    );
    await upload(user);
    await user.click(await screen.findByRole('button', { name: 'Stop' }));
    answer();
    await waitFor(() => expect(screen.queryByRole('progressbar')).toBeNull());
    expect(client.importCoffee).toHaveBeenCalledTimes(1);

    client.importCoffee.mockImplementation(async (body) => ({ id: body.id, status: 'approved', updatedAt: 1, already: true }));
    await upload(user);
    await screen.findByText('✔ already imported');
    expect(client.importCoffee.mock.calls.map(([body]) => body.name)).toEqual(['First', 'Second']);
  });

  it('shows the error of each row and keeps going', async () => {
    const { user, client } = await open(backup([coffee({ name: 'Clash' }), coffee({ name: 'Fine', ...photo }), coffee({ name: 'Photo fails', ...photo })]));
    await screen.findByText('To upload: 3 new coffees, 2 photos');
    client.importCoffee.mockRejectedValueOnce(apiError('duplicate', 409));
    client.putPhoto.mockResolvedValueOnce({ id: 'x', side: 'front', updatedAt: 2 }).mockRejectedValueOnce(apiError('conflict', 409));
    await upload(user);
    await screen.findByText('✖ It clashes with another one that already exists.');
    await screen.findByText('✔ created, ✖ photo: This changed meanwhile. Reloaded.');
    expect(screen.getByText('✔ created')).toBeTruthy();
  });

  it('stops when the server cannot be reached', async () => {
    const { user, client } = await open(backup([coffee({ name: 'One' }), coffee({ name: 'Two' })]));
    await screen.findByText('To upload: 2 new coffees, 0 photos');
    client.importCoffee.mockRejectedValue(apiError('network', 0));
    await upload(user);
    await screen.findByRole('alert');
    expect(client.importCoffee).toHaveBeenCalledTimes(1);
  });

  it('says when a photo cannot be made small enough or read', async () => {
    webpSize = 200_000;
    const { user, client } = await open(backup([coffee({ name: 'Big', ...photo }), coffee({ name: 'Broken', photo_base64: '%%%', photo_ext: '.jpg' })]));
    await screen.findByText('To upload: 2 new coffees, 2 photos');
    await upload(user);
    await screen.findByText('✔ created, photo too large, skipped');
    await screen.findByText('✔ created, photo could not be read, skipped');
    expect(client.putPhoto).not.toHaveBeenCalled();
  });

  it('refuses a file that is not a backup, or too large', async () => {
    const { user } = await open('{}');
    await screen.findByText('This is not a Brewari backup.');
    const huge = new File(['x'], 'big.json');
    Object.defineProperty(huge, 'size', { value: 201 * 1024 * 1024 });
    await user.upload(screen.getByLabelText(/Brewari backup/), huge);
    await screen.findByText('The file is larger than 200 MB.');
  });

  it('says when the file has more than 500 coffees', async () => {
    await open(backup(Array.from({ length: 501 }, () => coffee())));
    await screen.findByText(/more than 500 coffees/, undefined, { timeout: 15_000 });
  }, 30_000);
});
