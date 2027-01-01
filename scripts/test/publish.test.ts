import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { coffeesFileSchema, patchFileSchema, roastersFileSchema, versionFileSchema, type PublishedCoffee as Published } from '@coffee-db/core-ts';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { complete } from '../lib/complete.ts';
import { listFiles, sha256 } from '../lib/files.ts';
import { publish, slugOf, type Mode, type PublishOptions } from '../lib/publish.ts';
import { FakeApi, ROASTER, coffee, folder, id, readGz, readVersion, webp } from './fake.ts';

let api: FakeApi;
let assets: string;
let clock: number;

beforeEach(() => {
  api = new FakeApi();
  assets = folder();
  clock = 10_000_000;
});

const run = (mode: Mode = 'publish', more: Partial<PublishOptions> = {}) =>
  publish({ api, assets, mode, now: () => clock, log: () => {}, ...more });

/** A run that was deployed and confirmed. */
async function publishAll(mode: Mode = 'publish', more: Partial<PublishOptions> = {}) {
  const result = await run(mode, more);
  await complete(api, result);
  clock += 60_000;
  return result;
}

const snapshot = () => Object.fromEntries(listFiles(assets).map((file) => [file, sha256(readFileSync(join(assets, file)))]));

describe('publish', () => {
  it('writes the first version from everything there is', async () => {
    api.put(coffee(1), coffee(2, { status: 'pending' }), coffee(3, { status: 'rejected' }));
    const result = await publishAll();
    expect(result).toMatchObject({ version: 1, changed: true, deploy: true, more: false, alerts: [], files: 4 });

    const version = readVersion(assets);
    expect(versionFileSchema.parse(version)).toMatchObject({ version: 1, schemaVersion: 6, patches: [] });
    expect(sha256(readFileSync(join(assets, 'data', version.full.file)))).toBe(version.full.sha256);
    const full = coffeesFileSchema.parse(readGz(assets, version.full.file));
    expect(full.coffees.map((c) => [c.id, c.verified, c.description])).toEqual([
      [id(1), true, 'Nice'],
      [id(2), false, undefined],
    ]);
    expect(full.coffees[0]?.slug).toBe(`nomada-coffee-coffee-1-${id(1).slice(-8)}`);
    expect(JSON.stringify(full)).not.toContain('author');
    expect(roastersFileSchema.parse(readGz(assets, version.roasters.file)).roasters).toHaveLength(1);
    expect(result.slugs.map((s) => s.id)).toEqual([id(1), id(2)]);
  });

  it('re-encodes the photos of a verified coffee, without EXIF, the back kept private', async () => {
    api.put(coffee(1, { has_front_photo: 1, has_back_photo: 1 }), coffee(2, { status: 'pending', has_front_photo: 1 }));
    api.photos = [
      { id: id(1), side: 'front', webp: await webp() },
      { id: id(1), side: 'back', webp: await webp(500, 500) },
      { id: id(2), side: 'front', webp: await webp() },
    ];
    const result = await publishAll();
    expect(result.photos).toEqual([
      { id: id(1), side: 'front' },
      { id: id(1), side: 'back' },
    ]);
    const [first, second] = readGz(assets, readVersion(assets).full.file).coffees as [Published, Published];
    expect(second.photo).toBeUndefined();
    const main = readFileSync(join(assets, first.photo!.front));
    const meta = await sharp(main).metadata();
    expect([meta.width, meta.height, meta.exif]).toEqual([1200, 600, undefined]);
    expect((await sharp(readFileSync(join(assets, first.photo!.thumb))).metadata()).width).toBe(300);
    expect(first.photo!.front).toContain(`${id(1)}-${sha256(main).slice(0, 10)}`);
    expect(listFiles(join(assets, 'private', 'back'))).toHaveLength(1);
    // The pending one keeps its photo in D1 until approved.
    expect(api.photos.map((p) => p.id)).toEqual([id(2)]);

    // The photo stays when the coffee changes later; it goes when it is not published.
    api.put(coffee(1, { name: 'New name', has_front_photo: 1, has_back_photo: 1, updated_at: clock - 100_000 }));
    await publishAll();
    expect(readGz(assets, readVersion(assets).full.file).coffees[0]?.photo).toEqual(first.photo);
    api.put(coffee(1, { status: 'deleted', updated_at: clock - 100_000 }));
    await publishAll();
    expect(listFiles(join(assets, 'img'))).toEqual([]);
  });

  it('drops a roaster deleted for good, its coffees and their photos, and tells the apps', async () => {
    const other = '0199aaaa-0000-7000-8000-000000000002';
    api.roasters.set(other, { id: other, name: 'Other', status: 'approved', updated_at: 500 });
    api.put(coffee(1, { has_front_photo: 1 }), coffee(2), coffee(3, { roaster_id: other }));
    api.photos = [{ id: id(1), side: 'front', webp: await webp() }];
    await publishAll();
    expect(listFiles(join(assets, 'img'))).toHaveLength(2);

    api.roasters.delete(ROASTER);
    api.coffees.delete(id(1));
    api.coffees.delete(id(2));
    api.state.deletedRoasters = [ROASTER];
    await publishAll();
    expect(readGz(assets, readVersion(assets).full.file).coffees.map((c) => c.id)).toEqual([id(3)]);
    expect(listFiles(join(assets, 'img'))).toEqual([]);
    const patch = patchFileSchema.parse(readGz(assets, 'patches/1-2.json.gz'));
    expect([patch.removals, patch.roasters.removals]).toEqual([[id(1), id(2)], [ROASTER]]);

    // Told again (the last run was not confirmed): nothing changes.
    expect((await run()).changed).toBe(false);
  });

  it('leaves out a photo that is not a real WebP', async () => {
    api.put(coffee(1, { has_front_photo: 1, has_back_photo: 1 }));
    const broken = Buffer.from(await webp(), 'base64');
    broken.fill(0, 30);
    api.photos = [
      { id: id(1), side: 'front', webp: Buffer.from('not a picture at all, just words').toString('base64') },
      { id: id(1), side: 'back', webp: broken.toString('base64') },
    ];
    const result = await publishAll();
    expect(result.photos).toEqual([]);
    expect(listFiles(join(assets, 'img'))).toEqual([]);
  });

  it('writes patches with removals and merges', async () => {
    api.put(coffee(1), coffee(2), coffee(3));
    await publishAll();
    api.put(
      coffee(1, { name: 'Renamed', updated_at: clock - 100_000 }),
      coffee(2, { status: 'rejected', updated_at: clock - 90_000 }),
      coffee(3, { status: 'merged', merged_into: id(1), updated_at: clock - 80_000 }),
    );
    api.roasters.set(ROASTER, { id: ROASTER, name: 'Nómada Coffee', status: 'merged', updated_at: clock - 70_000 });
    await publishAll();
    const version = readVersion(assets);
    expect(version.patches).toEqual([{ from: 1, to: 2, file: 'patches/1-2.json.gz' }]);
    const patch = patchFileSchema.parse(readGz(assets, 'patches/1-2.json.gz'));
    expect(patch.upserts.map((c) => c.name)).toEqual(['Renamed']);
    expect(patch.removals).toEqual([id(2)]);
    expect(patch.merges).toEqual([{ id: id(3), into: id(1) }]);
    expect(patch.roasters.removals).toEqual([ROASTER]);
    expect(listFiles(join(assets, 'data')).filter((f) => f.startsWith('coffees-'))).toEqual(['coffees-2.json.gz']);
  });

  it('moves the cursor without a new version when nothing published changes', async () => {
    api.put(coffee(1), coffee(2, { status: 'rejected' }));
    await publishAll();
    api.put(coffee(2, { status: 'rejected', name: 'Edited', updated_at: clock - 100_000 }));
    const before = api.state.publishCursor.coffees;
    const result = await publishAll();
    expect(result).toMatchObject({ version: 1, changed: false, deploy: false });
    expect(api.state.publishCursor.coffees).not.toBe(before);
  });

  it('publishes Popular: only published, verified, current coffees, in order, at most 10', async () => {
    api.put(coffee(1), coffee(2, { status: 'pending' }), coffee(3, { discontinued: 1 }), ...Array.from({ length: 12 }, (_, n) => coffee(10 + n)));
    api.popular = [id(11), id(2), id(99), id(3), id(1), ...Array.from({ length: 11 }, (_, n) => id(12 + n))];
    await publishAll();
    const popular = readVersion(assets).popular;
    expect(popular?.slice(0, 3)).toEqual([id(11), id(1), id(12)]);
    expect(popular).toHaveLength(10);
    expect(popular).not.toContain(id(2));
    expect(popular).not.toContain(id(3));
    expect(popular).not.toContain(id(99));
    expect(versionFileSchema.parse(readVersion(assets)).popular).toEqual(popular);
  });

  it('writes an empty Popular when no coffee is in enough libraries', async () => {
    api.put(coffee(1));
    await publishAll();
    expect(readVersion(assets).popular).toEqual([]);
  });

  it('deploys, without a new version, when only Popular changes; and not when nothing does', async () => {
    api.put(coffee(1), coffee(2));
    await publishAll();
    expect(readVersion(assets)).toMatchObject({ version: 1, popular: [] });
    api.popular = [id(2), id(1)];
    const changed = await publishAll();
    expect(changed).toMatchObject({ version: 1, changed: false, deploy: true });
    expect(readVersion(assets)).toMatchObject({ version: 1, popular: [id(2), id(1)] });
    const same = await publishAll();
    expect(same).toMatchObject({ version: 1, changed: false, deploy: false });
    api.popular = [];
    expect(await publishAll()).toMatchObject({ version: 1, deploy: true });
    expect(readVersion(assets).popular).toEqual([]);
  });

  it('does not read what is newer than a minute before it started', async () => {
    api.put(coffee(1), coffee(2, { updated_at: clock - 30_000 }));
    const result = await publishAll();
    expect(result.until).toBe(result.startedAt - 60_000);
    expect(result.counts.coffees).toBe(1);
    expect((await publishAll()).counts.coffees).toBe(2);
  });

  it('gives the same bytes when the same run is repeated, and deploys until confirmed', async () => {
    api.put(coffee(1, { has_front_photo: 1 }));
    api.photos = [{ id: id(1), side: 'front', webp: await webp() }];
    const first = await run();
    const bytes = snapshot();
    clock += 60_000;
    const again = await run();
    expect(snapshot()).toEqual(bytes);
    expect(again).toMatchObject({ version: first.version, changed: false, deploy: true });
  });

  it('does batches of coffees, each its own version', async () => {
    api.put(coffee(1), coffee(2), coffee(3));
    const first = await publishAll('publish', { batch: 2 });
    // A first publication reads it all, so there is never a half catalog.
    expect(first).toMatchObject({ more: false, version: 1 });
    api.put(coffee(4, { updated_at: clock - 100_000 }), coffee(5, { updated_at: clock - 90_000 }), coffee(6, { updated_at: clock - 80_000 }));
    const part = await publishAll('publish', { batch: 2 });
    expect(part).toMatchObject({ more: true, version: 2, until: api.coffees.get(id(5))?.updated_at });
    expect(await publishAll('publish', { batch: 2 })).toMatchObject({ more: false, version: 3 });
    expect(readGz(assets, readVersion(assets).full.file).coffees).toHaveLength(6);
  });

  it('keeps a repeated code or name out and says so', async () => {
    api.put(coffee(1, { barcodes: ['111'] }), coffee(2, { barcodes: ['111'] }), coffee(3, { dedupe_key: `${ROASTER}|coffee 1` }));
    const result = await publishAll();
    expect(result.alerts).toEqual(['publish_conflict']);
    expect(result.counts).toMatchObject({ coffees: 1, conflicts: 2 });
    // The older one gives the code up: the newer gets in.
    api.put(coffee(1, { barcodes: [], updated_at: clock - 100_000 }));
    await publishAll();
    expect(readGz(assets, readVersion(assets).full.file).coffees.map((c) => c.id)).toEqual([id(1), id(2)]);
  });

  it('drops patches older than 30 days', async () => {
    api.put(coffee(1));
    await publishAll();
    api.put(coffee(2, { updated_at: clock - 100_000 }));
    await publishAll();
    clock += 31 * 24 * 3600 * 1000;
    api.put(coffee(3, { updated_at: clock - 100_000 }));
    await publishAll();
    expect(readVersion(assets).patches.map((p) => p.file)).toEqual(['patches/2-3.json.gz']);
    expect(existsSync(join(assets, 'data', 'patches', '1-2.json.gz'))).toBe(false);
  });
});

describe('photos of a coffee that leaves the catalog', () => {
  const img = () => listFiles(join(assets, 'img'));
  const kept = () => listFiles(join(assets, 'private', 'kept'));
  const backs = () => listFiles(join(assets, 'private', 'back'));
  const change = (n: number, more: Record<string, unknown>) => api.put({ ...api.coffees.get(id(n))!, updated_at: clock - 100_000, ...more });

  /** Coffee 1, published with both photos. */
  async function published() {
    api.put(coffee(1, { has_front_photo: 1, has_back_photo: 1 }), coffee(2));
    api.photos = [
      { id: id(1), side: 'front', webp: await webp() },
      { id: id(1), side: 'back', webp: await webp(500, 500) },
    ];
    await publishAll();
    return { img: img(), backs: backs() };
  }

  it.each([['publish'], ['rebuild']] as const)('wait in private and come back with it, with a %s in between', async (mode) => {
    const before = await published();
    const bytes = readFileSync(join(assets, 'img', before.img[0]!));
    change(1, { status: 'deleted' });
    await publishAll();
    expect([img(), kept(), backs()]).toEqual([[], before.img, before.backs]);
    await publishAll(mode);
    expect([img(), kept(), backs()]).toEqual([[], before.img, before.backs]);

    change(1, { status: 'approved' });
    await publishAll();
    expect([img(), kept(), backs()]).toEqual([before.img, [], before.backs]);
    expect(readFileSync(join(assets, 'img', before.img[0]!))).toEqual(bytes);
    expect(readGz(assets, readVersion(assets).full.file).coffees[0]?.photo?.front).toBe(`/img/${before.img[0]}`);
  });

  it('stay out when they were removed before deleting the coffee', async () => {
    await published();
    change(1, { status: 'deleted', has_front_photo: 0, has_back_photo: 0 });
    await publishAll();
    expect([img(), kept(), backs()]).toEqual([[], [], []]);
  });

  it('go for good with their roaster, also after the coffee moved to it', async () => {
    const other = '0199aaaa-0000-7000-8000-000000000002';
    api.roasters.set(other, { id: other, name: 'Other', status: 'approved', updated_at: 500 });
    await published();
    change(1, { status: 'deleted' });
    await publishAll();
    change(1, { roaster_id: other });
    await publishAll();
    api.state.deletedRoasters = [ROASTER];
    await publishAll();
    expect(kept()).toHaveLength(2);
    api.coffees.delete(id(1));
    api.state.deletedRoasters = [other];
    await publishAll();
    expect([kept(), backs()]).toEqual([[], []]);
  });

  it('go for good with a coffee deleted forever, also in a rebuild', async () => {
    for (const mode of ['publish', 'rebuild'] as const) {
      api = new FakeApi();
      assets = folder();
      await published();
      change(1, { status: 'deleted' });
      await publishAll();
      expect(kept()).toHaveLength(2);
      api.coffees.delete(id(1));
      api.state.deletedCoffees = [id(1)];
      await publishAll(mode);
      expect([img(), kept(), backs()]).toEqual([[], [], []]);
      expect(readFileSync(join(assets, 'private', 'state.json'), 'utf8')).not.toContain(id(1));
    }
  });

  it('leave with a coffee deleted forever before it was ever taken out', async () => {
    await published();
    api.coffees.delete(id(1));
    api.state.deletedCoffees = [id(1)];
    await publishAll();
    expect(patchFileSchema.parse(readGz(assets, 'patches/1-2.json.gz')).removals).toEqual([id(1)]);
    expect([img(), kept(), backs()]).toEqual([[], [], []]);
  });

  it('work over a state saved before they were kept, and a repeated run changes no file', async () => {
    const before = await published();
    const path = join(assets, 'private', 'state.json');
    const old = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
    delete old.kept;
    writeFileSync(path, JSON.stringify(old));
    change(1, { status: 'deleted' });
    await run();
    expect(kept()).toEqual(before.img);
    const files = snapshot();
    expect((await run()).changed).toBe(false);
    expect(snapshot()).toEqual(files);
  });
});

describe('photos after a merge', () => {
  const entry = (n: number) => readGz(assets, readVersion(assets).full.file).coffees.find((c) => c.id === id(n));
  const change = (n: number, more: Record<string, unknown>, at = clock - 100_000) => api.put({ ...api.coffees.get(id(n))!, updated_at: at, ...more });
  const photo = async (n: number, side: 'front' | 'back', width = 400) => api.photos.push({ id: id(n), side, webp: await webp(width, 400) });

  /** Coffee 1 published with both photos, coffees 2 and 3 without. */
  async function published() {
    api.put(coffee(1, { has_front_photo: 1, has_back_photo: 1 }), coffee(2), coffee(3));
    await photo(1, 'front');
    await photo(1, 'back');
    await publishAll();
    return entry(1)!.photo!;
  }
  const taken = { has_front_photo: 1, front_photo_of: id(1), has_back_photo: 1, back_photo_of: id(1) };
  const backs = () => listFiles(join(assets, 'private', 'back'));

  it.each([['together', undefined], ['one publication each', 1]] as const)('the coffee that stays shows them: %s', async (_name, batch) => {
    for (const goesFirst of [true, false]) {
      api = new FakeApi();
      assets = folder();
      const before = await published();
      const back = backs();
      change(1, { status: 'merged', merged_into: id(2) }, clock - (goesFirst ? 100_000 : 90_000));
      change(2, taken, clock - (goesFirst ? 90_000 : 100_000));
      const more = batch === undefined ? {} : { batch };
      await publishAll('publish', more);
      await publishAll('publish', more);
      expect(entry(1)).toBeUndefined();
      expect(entry(2)?.photo).toEqual(before);
      expect(existsSync(join(assets, before.front))).toBe(true);
      expect(backs()).toEqual(back);
      await publishAll('rebuild');
      expect(entry(2)?.photo).toEqual(before);
      expect(existsSync(join(assets, before.front))).toBe(true);
    }
  });

  it('are its own from then on: the other one may come back with a new photo', async () => {
    const before = await published();
    change(1, { status: 'merged', merged_into: id(2) });
    change(2, taken);
    await publishAll();
    change(1, { status: 'approved', merged_into: null });
    await photo(1, 'front', 300);
    change(2, { name: 'Edited' });
    await publishAll();
    expect(entry(1)?.photo?.front).not.toBe(before.front);
    expect(entry(2)).toMatchObject({ name: 'Edited', photo: before });
    // Deleted and restored, it still has it.
    change(2, { status: 'deleted' });
    await publishAll();
    change(2, { status: 'approved' });
    await publishAll();
    expect(entry(2)?.photo).toEqual(before);
  });

  it('pass on to a third one, also when the roaster of the first is gone', async () => {
    const other = '0199aaaa-0000-7000-8000-000000000002';
    api.roasters.set(other, { id: other, name: 'Other', status: 'approved', updated_at: 500 });
    const before = await published();
    change(1, { status: 'merged', merged_into: id(2), roaster_id: other });
    change(2, taken);
    await publishAll();
    api.coffees.delete(id(1));
    api.roasters.delete(other);
    api.state.deletedRoasters = [other];
    await publishAll();
    change(2, { status: 'merged', merged_into: id(3) });
    change(3, taken);
    await publishAll();
    expect(entry(3)?.photo).toEqual(before);
  });

  it.each([['before', true], ['in the same publication as', false]])('stay when the first one is deleted forever, %s the one that took them', async (_name, apart) => {
    const before = await published();
    change(1, { status: 'merged', merged_into: id(2) });
    change(2, taken);
    if (apart) await publishAll();
    api.coffees.delete(id(1));
    api.state.deletedCoffees = [id(1)];
    await publishAll();
    expect(entry(1)).toBeUndefined();
    expect(entry(2)?.photo).toEqual(before);
    expect(existsSync(join(assets, before.front))).toBe(true);
    expect(backs()).toHaveLength(1);
  });

  it('a new photo of the coffee that stays replaces the one it took', async () => {
    const before = await published();
    change(1, { status: 'merged', merged_into: id(2) });
    change(2, taken);
    await publishAll();
    change(2, { front_photo_of: null });
    await photo(2, 'front', 300);
    await publishAll();
    expect(entry(2)?.photo?.front).toContain(id(2));
    expect(existsSync(join(assets, before.front))).toBe(false);
  });
});

describe('rebuild', () => {
  it('changes nothing over a good state', async () => {
    api.put(coffee(1), coffee(2, { status: 'rejected' }));
    await publishAll();
    expect(await publishAll('rebuild')).toMatchObject({ version: 1, changed: false });
  });

  it('corrects a state that drifted, keeping the photos', async () => {
    api.put(coffee(1, { has_front_photo: 1 }), coffee(2));
    api.photos = [{ id: id(1), side: 'front', webp: await webp() }];
    await publishAll();
    // Changed in D1 without moving updated_at: only a rebuild sees it.
    api.put(coffee(2, { name: 'Fixed by hand' }));
    api.coffees.delete(id(2));
    expect(await publishAll()).toMatchObject({ changed: false });
    expect(await publishAll('rebuild')).toMatchObject({ version: 2, changed: true });
    expect(patchFileSchema.parse(readGz(assets, 'patches/1-2.json.gz')).removals).toEqual([id(2)]);
    expect(readGz(assets, readVersion(assets).full.file).coffees[0]?.photo).toBeDefined();
  });

  it('starts again when the state is lost, with a higher version and no patches', async () => {
    api.put(coffee(1));
    await publishAll();
    rmSync(join(assets, 'private', 'state.json'));
    const result = await publishAll();
    expect(result).toMatchObject({ mode: 'rebuild', version: 2, deploy: true });
    expect(readVersion(assets).patches).toEqual([]);
    expect(readGz(assets, 'coffees-2.json.gz').coffees).toHaveLength(1);
  });
});

describe('complete', () => {
  it('splits big lists and only the last call moves the cursor, then reports', async () => {
    const result = await run();
    result.slugs = Array.from({ length: 1200 }, (_, n) => ({ id: id(n), slug: 's' }));
    await complete(api, result);
    const calls = api.posts.filter((p) => p.path.endsWith('/publish/complete'));
    expect(calls.map((c) => c.body.slugs.length)).toEqual([500, 500, 200]);
    expect(calls.map((c) => c.body.startedAt)).toEqual([0, 0, result.startedAt]);
    expect(calls[0]?.body.cursor).toEqual(result.previous.cursor);
    expect(calls[2]?.body.cursor).toEqual(result.cursor);
    expect(api.posts.at(-1)).toMatchObject({ path: '/v1/internal/jobs/report', body: { job: 'rebuild', ok: true } });
  });
});

describe('slugOf', () => {
  it('is words plus the end of the id', () => {
    expect(slugOf('Café Ñ', 'Gesha #1!', id(7))).toBe(`cafe-n-gesha-1-${id(7).slice(-8)}`);
    expect(slugOf('', '☕', id(7))).toBe(id(7).slice(-8));
    expect(slugOf('a'.repeat(300), 'b', id(7)).length).toBeLessThanOrEqual(200);
  });
});
