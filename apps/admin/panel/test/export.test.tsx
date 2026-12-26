/** Exporting the catalog (block 13) and reading the file back in Import. */
import { coffeesFileSchema, roastersFileSchema } from '@coffee-db/core-ts';
import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseBackup } from '../src/import/parse.ts';
import { photoOf } from '../src/photo.tsx';
import { apiError, fakeClient, start } from './fakes.tsx';

const ID = '0199aaaa-0000-7000-8000-000000000001';
const ROASTER = '0199aaaa-0000-7000-8000-00000000000a';

const published = {
  id: ID,
  slug: 'example-kenya',
  name: 'Kenya',
  roasterId: ROASTER,
  verified: true,
  limitedEdition: false,
  discontinued: false,
  composition: 'singleOrigin',
  bestFor: ['filter'],
  isDecaf: false,
  isSpecialty: true,
  roasterNotes: ['Cherry'],
  certifications: ['organic'],
  origins: [{ countryCode: 'KE', varieties: ['SL28'], washingStation: 'Station' }],
  packages: [{ weightG: 250, form: 'wholeBean', barcode: '4006381333931' }],
  updatedAt: 1,
  description: 'Own words',
  photo: { front: `/img/${ID}-0123456789/front.webp`, thumb: `/img/${ID}-0123456789/thumb.webp` },
};

const gz = async (value: unknown) =>
  new Blob([await new Response(new Response(JSON.stringify(value)).body!.pipeThrough(new CompressionStream('gzip'))).arrayBuffer()]);
const file = (name: string) => ({ file: name, bytes: 1, sha256: 'a'.repeat(64) });

const files: Record<string, Blob | Promise<Blob>> = {
  'data/version.json': new Blob([JSON.stringify({ version: 2, schemaVersion: 2, publishedAt: 5, full: file('coffees-2.json.gz'), roasters: file('roasters-2.json.gz'), patches: [] })]),
  'data/roasters-2.json.gz': gz(roastersFileSchema.parse({ version: 2, roasters: [{ id: ROASTER, name: 'Example Roasters', verified: true }] })),
  'data/coffees-2.json.gz': gz(coffeesFileSchema.parse({ version: 2, coffees: [published, { ...published, id: ROASTER, verified: false, photo: undefined, description: undefined }] })),
  [`img/${ID}-0123456789/front.webp`]: new Blob([new Uint8Array([82, 73, 70, 70])]),
};

afterEach(() => {
  vi.restoreAllMocks();
});

async function openCatalog() {
  window.location.hash = '#/catalog';
  const client = fakeClient();
  client.searchCoffees.mockResolvedValue({ items: [], cursor: null, more: false });
  client.publishedFile.mockImplementation(async (path: string) => files[path]!);
  start({ client });
  return { client, user: userEvent.setup() };
}

describe('Export catalog', () => {
  it('downloads every approved coffee with its photo, as a file Import reads without losing anything', async () => {
    let saved: Blob | undefined;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      saved = blob as Blob;
      return 'blob:file';
    });
    URL.revokeObjectURL = vi.fn();
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    const { user } = await openCatalog();
    await user.click(await screen.findByRole('button', { name: 'Export catalog' }));
    await screen.findByText('Exported 1 coffees.');
    expect(names).toEqual([expect.stringMatching(/^brewari-catalog-\d{4}-\d{2}-\d{2}\.json$/)]);

    const content = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(saved!);
    });
    const { rows } = await parseBackup(content);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'Kenya', roaster: 'Example Roasters', barcode: '4006381333931', mayBeOff: false, errors: [] });
    expect(rows[0]!.photo).toEqual({ base64: 'UklGRg==', type: 'image/webp' });
    const left = ['slug', 'roasterId', 'verified', 'updatedAt', 'photo'];
    const kept = Object.fromEntries(Object.entries(published).filter(([key]) => !left.includes(key)));
    expect(rows[0]!.submission).toEqual({ ...kept, roaster: { name: 'Example Roasters' }, dismissedDuplicates: [] });
  });

  it('saves nothing if a file cannot be read', async () => {
    const { client, user } = await openCatalog();
    client.publishedFile.mockRejectedValue(apiError('not_found', 404));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
    await user.click(await screen.findByRole('button', { name: 'Export catalog' }));
    await screen.findByText('Not found.');
    expect(click).not.toHaveBeenCalled();
  });

  it('takes an export made under the old name', async () => {
    const { rows } = await parseBackup(JSON.stringify({ format: 'remembrew-catalog', version: 1, coffees: [{ coffee: { name: 'Bad' } }] }));
    expect(rows).toHaveLength(1);
  });

  it('refuses a newer export and marks a broken row', async () => {
    await expect(parseBackup(JSON.stringify({ format: 'brewari-catalog', version: 2, coffees: [] }))).rejects.toThrow(/newer panel/);
    const { rows } = await parseBackup(JSON.stringify({ format: 'brewari-catalog', version: 1, coffees: [{ coffee: { name: 'Bad' } }] }));
    expect(rows[0]!.submission).toBeUndefined();
    expect(rows[0]!.errors.length).toBeGreaterThan(0);
  });
});

describe('A published photo in the panel', () => {
  it('is shown once it is no longer pending; other errors and the back side are not looked for', async () => {
    const client = fakeClient();
    client.publishedFile.mockImplementation(async (path: string) => files[path]!);
    client.getPhoto.mockRejectedValue(apiError('not_found', 404));
    expect(await photoOf(client, ID, 'front')).toBe(files[`img/${ID}-0123456789/front.webp`]);
    // Without a published photo, still not found.
    await expect(photoOf(client, ROASTER, 'front')).rejects.toMatchObject({ status: 404 });
    await expect(photoOf(client, ID, 'back')).rejects.toMatchObject({ status: 404 });
    client.getPhoto.mockRejectedValue(apiError('try_again', 503));
    await expect(photoOf(client, ID, 'front')).rejects.toMatchObject({ status: 503 });
    // The catalog is read once, not for every photo.
    expect(client.publishedFile.mock.calls.filter(([path]) => path === 'data/version.json')).toHaveLength(1);
  });
});
