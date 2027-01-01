/**
 * One publication (block 7): load the state, apply what changed, save it and
 * write the app's files again from it. Nothing is told to the API here: that
 * happens after the deploy (publish-complete.ts), so a run that fails halfway
 * is simply done again.
 */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  normalizeText,
  toPublishedCoffee,
  toPublishedRoaster,
  type CoffeeRow,
  type VersionFile,
} from '@coffee-db/core-ts';
import type { Api, ApiState, Cursor, Page, PendingPhoto } from './api.ts';
import { listFiles, prune, readJson, sha256, stableJson, writeFile, writeJsonGz } from './files.ts';
import { encodePhoto } from './photos.ts';
import { catalogOf, difference, emptyState, isEmpty, type CoffeeEntry, type KeptPhotos, type PhotoOwners, type State } from './state.ts';

/** Coffees of one version; the rest go in the next turn of the same run. */
export const BATCH_COFFEES = 1500;
const PAGE = 200;
const PHOTO_IDS = 10;
/** Popular ids kept in version.json. */
const POPULAR_KEPT = 10;
const PATCH_KEPT = 30 * 24 * 60 * 60 * 1000;
/** Writes stamped a little before `until` may still be on their way. */
const SAFETY_WINDOW = 60_000;
/** Static assets of one Worker on the free plan: 20,000. */
export const FILES_WARNING = 16_000;
export const CATALOG_BYTES_WARNING = 15 * 1024 * 1024;

export type Mode = 'publish' | 'rebuild';
export type PublishAlert = 'publish_conflict' | 'files_80' | 'catalog_size';

export interface PublishResult {
  mode: Mode;
  startedAt: number;
  /** "Published until": every change before it is in. */
  until: number;
  version: number;
  cursor: Cursor;
  /** Where the publication was before this run. */
  previous: { cursor: Cursor; until: number };
  slugs: Array<{ id: string; slug: string }>;
  photos: Array<{ id: string; side: 'front' | 'back' }>;
  /** Files that get deployed, and the size of the full catalog. */
  files: number;
  fullBytes: number;
  alerts: PublishAlert[];
  /** A new version was written. */
  changed: boolean;
  /** The files differ from what was last confirmed as deployed. */
  deploy: boolean;
  /** Changes are left for another turn. */
  more: boolean;
  counts: Record<string, number>;
}

export interface PublishOptions {
  api: Api;
  /** Checkout of coffee-db-assets, on the environment's branch. */
  assets: string;
  mode: Mode;
  now?: () => number;
  log?: (line: string) => void;
  batch?: number;
  encode?: typeof encodePhoto;
}

const statePath = (assets: string) => join(assets, 'private', 'state.json');

async function readChanges(api: Api, kind: 'coffees' | 'roasters', from: string, until: number, max: number) {
  const items: Array<Record<string, unknown>> = [];
  let cursor = from;
  let more = true;
  while (more && items.length < max) {
    const limit = Math.min(PAGE, max - items.length);
    const page = await api.get<Page>(`/v1/internal/changes?kind=${kind}&cursor=${cursor}&until=${until}&limit=${limit}`);
    items.push(...page.items);
    cursor = page.cursor;
    more = page.more;
  }
  return { items, cursor, more };
}

/** Copies a photo folder unless it is already there, so a run that is repeated does nothing. */
function copyPhoto(from: string, to: string): void {
  if (existsSync(join(to, 'front.webp')) || !existsSync(join(from, 'front.webp'))) return;
  mkdirSync(to, { recursive: true });
  for (const name of ['thumb.webp', 'front.webp']) copyFileSync(join(from, name), join(to, name));
}

const photoFiles = (folder: string | undefined) => (folder === undefined ? [] : [`${folder}/front.webp`, `${folder}/thumb.webp`]);

type Side = 'front' | 'back';
type Photos = PhotoOwners & { photo?: string; back?: string };
/** The photo of one side, and whose it was if it came with a merge. */
interface SidePhoto {
  file: string;
  of: string | undefined;
}

function sideOf(photos: Photos | undefined, side: Side): SidePhoto | undefined {
  const [file, of] = side === 'front' ? [photos?.photo, photos?.photoOf] : [photos?.back, photos?.backOf];
  return file === undefined ? undefined : { file, of };
}

function photosOf(front: SidePhoto | undefined, back: SidePhoto | undefined): Photos {
  return {
    ...(front === undefined ? {} : { photo: front.file }),
    ...(front?.of === undefined ? {} : { photoOf: front.of }),
    ...(back === undefined ? {} : { back: back.file }),
    ...(back?.of === undefined ? {} : { backOf: back.of }),
  };
}

/** `roaster-coffee-1a2b3c4d`: words for people, the end of the id so it is unique. */
export function slugOf(roasterName: string, name: string, id: string): string {
  const words = normalizeText(`${roasterName} ${name}`)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 180)
    .replace(/-+$/, '');
  const end = id.slice(-8);
  return words === '' ? end : `${words}-${end}`;
}

export async function publish(options: PublishOptions): Promise<PublishResult> {
  const { api, assets } = options;
  const now = options.now ?? Date.now;
  const log = options.log ?? console.log;
  const encode = options.encode ?? encodePhoto;
  const startedAt = now();
  const until = startedAt - SAFETY_WINDOW;

  const remote = await api.get<ApiState>('/v1/internal/state');
  const stored = readJson<State>(statePath(assets));
  // A state saved before photos were kept has no `kept`.
  const old: State = { ...emptyState(), ...stored };
  // Without the state (a new branch, or one rolled back) the cursor of the API
  // would skip everything: start again from the whole database.
  const lost = stored === null || stored.version < remote.catalogVersion;
  const mode: Mode = lost ? 'rebuild' : options.mode;

  const from: Cursor = mode === 'rebuild' ? { coffees: '', roasters: '' } : remote.publishCursor;
  const roasterRows = await readChanges(api, 'roasters', from.roasters, until, Number.MAX_SAFE_INTEGER);
  // A rebuild reads everything at once: a part of it would drop the rest.
  const coffeeRows = await readChanges(
    api,
    'coffees',
    from.coffees,
    until,
    mode === 'rebuild' ? Number.MAX_SAFE_INTEGER : (options.batch ?? BATCH_COFFEES),
  );
  log(`publish: ${mode}, ${coffeeRows.items.length} coffees and ${roasterRows.items.length} roasters changed`);

  const state: State =
    mode === 'rebuild'
      ? { ...emptyState(), version: old.version, publishedAt: old.publishedAt, patches: old.patches, kept: structuredClone(old.kept) }
      : structuredClone(old);

  /** Roaster names for the slugs, merged ones too. */
  const names = new Map<string, string>(Object.values(state.roasters).map((roaster) => [roaster.id, roaster.name]));
  for (const row of roasterRows.items) {
    const id = String(row.id);
    names.set(id, String(row.name));
    if (row.status === 'merged') delete state.roasters[id];
    else state.roasters[id] = toPublishedRoaster(row);
  }

  // Their rows are gone, so no change says it.
  for (const id of remote.deletedRoasters) {
    delete state.roasters[id];
    for (const [coffee, { data }] of Object.entries(state.coffees)) if (data.roasterId === id) delete state.coffees[coffee];
  }
  for (const id of remote.deletedCoffees) delete state.coffees[id];

  const live = coffeeRows.items.filter((row) => row.status === 'approved' || row.status === 'pending');
  const merged = new Map<string, string>();
  for (const row of coffeeRows.items) {
    if (live.includes(row)) continue;
    const id = String(row.id);
    if (row.status === 'merged') merged.set(id, String(row.merged_into));
    if (row.status === 'merged' || row.status === 'deleted') {
      const gone = state.coffees[id] ?? old.coffees[id];
      // No longer published: what was kept when it left stays as it is.
      const photos: Omit<KeptPhotos, 'roasterId'> | undefined =
        gone === undefined
          ? state.kept[id]
          : photosOf(row.has_front_photo === 1 ? sideOf(gone, 'front') : undefined, row.has_back_photo === 1 ? sideOf(gone, 'back') : undefined);
      if (photos?.photo !== undefined || photos?.back !== undefined) state.kept[id] = { ...photos, roasterId: String(row.roaster_id) };
    }
    delete state.coffees[id];
  }

  // Photos still waiting in D1; only a verified coffee publishes them.
  const wanted = live.filter((row) => row.status === 'approved' && (row.has_front_photo === 1 || row.has_back_photo === 1)).map((row) => String(row.id));
  const pending = new Map<string, Partial<Record<'front' | 'back', string>>>();
  for (let i = 0; i < wanted.length; i += PHOTO_IDS) {
    const { items } = await api.get<{ items: PendingPhoto[] }>(`/v1/internal/photos?ids=${wanted.slice(i, i + PHOTO_IDS).join(',')}`);
    for (const photo of items) pending.set(photo.id, { ...pending.get(photo.id), [photo.side]: photo.webp });
  }

  /** The published photo of a coffee merged into another: its own, or in one that had already taken it (its roaster may be gone). */
  const photoFrom = (owner: string, side: Side): string | undefined => {
    const own = sideOf(state.coffees[owner], side) ?? sideOf(old.coffees[owner], side) ?? sideOf(state.kept[owner], side);
    if (own !== undefined) return own.file;
    const heirs = [...Object.values(old.coffees), ...Object.values(state.kept)].map((entry) => sideOf(entry, side));
    return heirs.find((heir) => heir?.of === owner)?.file;
  };

  const slugs: PublishResult['slugs'] = [];
  const photos: PublishResult['photos'] = [];
  let refused = 0;
  for (const row of live) {
    const id = String(row.id);
    // A rebuild starts clean, but the photos already published only live here.
    const before: CoffeeEntry | undefined = state.coffees[id] ?? old.coffees[id];
    // Back in the catalog: its photos waited for it.
    const kept = state.kept[id];
    delete state.kept[id];
    const known = (side: Side): SidePhoto | undefined => {
      if (row[`has_${side}_photo`] !== 1) return undefined;
      const own = sideOf(before, side) ?? sideOf(kept, side);
      const owner = row[`${side}_photo_of`];
      // Only the first time: from then on the photo is this coffee's, whatever happens to the other one.
      if (typeof owner !== 'string' || owner === own?.of) return own;
      const file = photoFrom(owner, side) ?? own?.file;
      return file === undefined ? undefined : { file, of: owner };
    };
    let front = known('front');
    let back = known('back');
    for (const side of ['front', 'back'] as const) {
      const base64 = pending.get(id)?.[side];
      if (base64 === undefined) continue;
      const encoded = await encode(Buffer.from(base64, 'base64'));
      if (encoded === null) {
        refused += 1;
        continue;
      }
      const hash = sha256(encoded.main).slice(0, 10);
      if (side === 'front') {
        const photo = `${id}-${hash}`;
        front = { file: photo, of: undefined };
        writeFile(join(assets, 'img', photo, 'front.webp'), encoded.main);
        writeFile(join(assets, 'img', photo, 'thumb.webp'), encoded.thumb);
      } else {
        const file = `${id}-${hash}.webp`;
        back = { file, of: undefined };
        writeFile(join(assets, 'private', 'back', file), encoded.main);
      }
      photos.push({ id, side });
    }
    const slug = typeof row.slug === 'string' ? row.slug : (before?.data.slug ?? slugOf(names.get(String(row.roaster_id)) ?? '', String(row.name), id));
    if (typeof row.slug !== 'string') slugs.push({ id, slug });
    const paths = front === undefined ? undefined : { front: `/img/${front.file}/front.webp`, thumb: `/img/${front.file}/thumb.webp` };
    state.coffees[id] = {
      data: toPublishedCoffee(row as CoffeeRow, slug, paths),
      dedupeKey: String(row.dedupe_key),
      barcodes: (row.barcodes as string[] | undefined) ?? [],
      ...photosOf(front, back),
    };
  }
  // After the coffees: one may have taken the photo of a deleted one, or moved to another roaster before its own was deleted.
  for (const id of remote.deletedCoffees) delete state.kept[id];
  for (const [id, { roasterId }] of Object.entries(state.kept)) if (remote.deletedRoasters.includes(roasterId)) delete state.kept[id];
  if (refused > 0) log(`publish: ${refused} photos are not valid WebP and were left out`);

  const catalog = catalogOf(state);
  const diff = difference(catalogOf(old), catalog, merged);
  const changed = lost || !isEmpty(diff);
  const version = changed ? Math.max(old.version, remote.catalogVersion) + 1 : old.version;
  if (changed) {
    // After a lost state there is nothing to patch from: apps download it all.
    if (lost) state.patches = [];
    else state.patches.push({ from: old.version, to: version, at: startedAt });
    state.version = version;
    state.publishedAt = startedAt;
  }
  state.patches = state.patches.filter((patch) => patch.at >= startedAt - PATCH_KEPT);

  const data = join(assets, 'data');
  const patchName = (patch: { from: number; to: number }) => `patches/${patch.from}-${patch.to}.json.gz`;
  if (changed && !lost) {
    writeJsonGz(join(data, patchName({ from: old.version, to: version })), { from: old.version, to: version, ...diff });
  }
  const full = { file: `coffees-${version}.json.gz`, ...writeJsonGz(join(data, `coffees-${version}.json.gz`), { version, coffees: catalog.coffees }) };
  const roasters = {
    file: `roasters-${version}.json.gz`,
    ...writeJsonGz(join(data, `roasters-${version}.json.gz`), { version, roasters: catalog.roasters }),
  };
  // Discover's Popular row: the ids come from the libraries (only ids, no counts); only coffees
  // that are published, verified and not discontinued stay, at most POPULAR_KEPT.
  const { ids: popularIds } = await api.get<{ ids: string[] }>('/v1/internal/popular');
  const popular = popularIds
    .filter((popularId) => {
      const data = state.coffees[popularId]?.data;
      return data !== undefined && data.verified === true && data.discontinued !== true;
    })
    .slice(0, POPULAR_KEPT);
  const before = readJson<{ popular?: string[] }>(join(assets, 'data', 'version.json'));
  const popularChanged = JSON.stringify(before?.popular ?? []) !== JSON.stringify(popular);

  const versionFile: VersionFile = {
    version,
    schemaVersion: remote.schemaVersion ?? 1,
    publishedAt: state.publishedAt,
    full,
    roasters,
    patches: state.patches.map((patch) => ({ from: patch.from, to: patch.to, file: patchName(patch) })),
    popular,
  };
  writeFile(join(data, 'version.json'), stableJson(versionFile));
  prune(data, new Set(['version.json', full.file, roasters.file, ...state.patches.map(patchName)]));

  const published = Object.values(state.coffees);
  const kept = Object.values(state.kept);
  const img = join(assets, 'img');
  const keptDir = join(assets, 'private', 'kept');
  for (const { photo } of kept) if (photo !== undefined) copyPhoto(join(img, photo), join(keptDir, photo));
  for (const { photo } of published) if (photo !== undefined) copyPhoto(join(keptDir, photo), join(img, photo));
  prune(img, new Set(published.flatMap((entry) => photoFiles(entry.photo))));
  prune(keptDir, new Set(kept.flatMap((entry) => photoFiles(entry.photo))));
  prune(join(assets, 'private', 'back'), new Set([...published, ...kept].flatMap((entry) => (entry.back === undefined ? [] : [entry.back]))));
  writeFile(statePath(assets), stableJson(state));

  // `ping.json` is deployed too.
  const files = listFiles(data).length + listFiles(join(assets, 'img')).length + 1;
  const alerts: PublishAlert[] = [];
  if (catalog.conflicts.length > 0) alerts.push('publish_conflict');
  if (files > FILES_WARNING) alerts.push('files_80');
  if (full.bytes > CATALOG_BYTES_WARNING) alerts.push('catalog_size');

  const last = coffeeRows.items.at(-1);
  return {
    mode,
    startedAt,
    // With changes left, "published until" the last one applied, so they still count as work.
    until: coffeeRows.more && last !== undefined ? Number(last.updated_at) : until,
    version,
    cursor: { coffees: coffeeRows.cursor, roasters: roasterRows.cursor },
    previous: { cursor: remote.publishCursor, until: remote.lastPublishAt ?? 0 },
    slugs,
    photos,
    files,
    fullBytes: full.bytes,
    alerts,
    changed,
    // Also after a run that saved the files but never got to confirm them.
    // Or only Popular changed: version.json differs, the version does not move.
    deploy: changed || version !== remote.catalogVersion || popularChanged,
    more: coffeeRows.more,
    counts: { coffees: catalog.coffees.length, roasters: catalog.roasters.length, photos: photos.length, conflicts: catalog.conflicts.length },
  };
}
