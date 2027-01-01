/** Where a coffee's photo comes from: pending, or published as its own or as the one it took in a merge. */
import { coffeesFileSchema } from '@coffee-db/core-ts';
import type { AdminClient } from '@coffee-db/data';
import { expect, it } from 'vitest';
import { photoOf } from '../src/photo.tsx';
import { apiError, fakeClient } from './fakes.tsx';

const id = (n: number) => `0199aaaa-0000-7000-8000-00000000000${n}`;

function clientWith(published: number[]) {
  const client = fakeClient();
  const coffees = published.map((n) => ({
    id: id(n), slug: `c${n}`, name: `C${n}`, roasterId: id(9), verified: true, limitedEdition: false, discontinued: false,
    composition: 'singleOrigin', bestFor: [], isDecaf: false, isSpecialty: true, roasterNotes: [], certifications: [], origins: [], packages: [], updatedAt: 1,
    photo: { front: `/img/${n}/front.webp`, thumb: `/img/${n}/thumb.webp` },
  }));
  const file = (name: string) => ({ file: name, bytes: 1, sha256: 'a'.repeat(64) });
  const data: Record<string, unknown> = {
    'data/version.json': { version: 1, schemaVersion: 2, publishedAt: 5, full: file('c.json'), roasters: file('r.json'), patches: [] },
    'data/c.json': coffeesFileSchema.parse({ version: 1, coffees }),
  };
  client.getPhoto.mockRejectedValue(apiError('not_found', 404));
  client.publishedFile.mockImplementation((path) => Promise.resolve(new Blob([path in data ? JSON.stringify(data[path]) : path])));
  // Wrapped: the fake client answers to any name, "then" too.
  return { client, api: client as unknown as AdminClient };
}

const read = async (blob: Promise<Blob>) => {
  const reader = new FileReader();
  reader.readAsText(await blob);
  await new Promise((resolve) => (reader.onload = resolve));
  return reader.result;
};

it('shows the photo taken in a merge before it is published, and its own once the other is gone', async () => {
  const before = clientWith([1, 2]);
  expect(await read(photoOf(before.api, id(2), 'front', id(1)))).toBe('img/1/front.webp');
  expect(await read(photoOf(before.api, id(2), 'front'))).toBe('img/2/front.webp');
  const after = clientWith([2]);
  expect(await read(photoOf(after.api, id(2), 'front', id(1)))).toBe('img/2/front.webp');
});

it('a pending photo of the coffee wins', async () => {
  const { client, api } = clientWith([1, 2]);
  client.getPhoto.mockResolvedValue(new Blob(['pending']));
  expect(await read(photoOf(api, id(2), 'front', id(1)))).toBe('pending');
});
