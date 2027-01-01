/**
 * What the publisher remembers (`private/state.json` in coffee-db-assets):
 * everything published, plus what is needed and never published. The published
 * files are a function of this state, and a patch is the difference between
 * what two states publish, so running again gives the same result.
 */
import type { PublishedCoffee, PublishedRoaster } from '@coffee-db/core-ts';
import { stableJson } from './files.ts';

/** Whose photos these were: the coffee merged into this one that they came from. Missing = its own. */
export interface PhotoOwners {
  photoOf?: string;
  backOf?: string;
}

export interface CoffeeEntry extends PhotoOwners {
  data: PublishedCoffee;
  dedupeKey: string;
  /** Codes of the catalog (valid GTINs), not every code printed on a bag. */
  barcodes: string[];
  /** Folder of the published photo, under `img/`. */
  photo?: string;
  /** File of the back photo, under `private/back/`: admins only, never deployed. */
  back?: string;
}

/** The photos of a coffee that left the catalog, under `private/`. */
export interface KeptPhotos extends PhotoOwners {
  roasterId: string;
  /** Folder under `private/kept/`, named as it was under `img/`. */
  photo?: string;
  /** File under `private/back/`. */
  back?: string;
}

export interface PatchEntry {
  from: number;
  to: number;
  at: number;
}

export interface State {
  version: number;
  publishedAt: number;
  coffees: Record<string, CoffeeEntry>;
  roasters: Record<string, PublishedRoaster>;
  patches: PatchEntry[];
  /** Coffees out of the catalog (deleted or merged) whose photos wait, in private, in case they come back. */
  kept: Record<string, KeptPhotos>;
}

export const emptyState = (): State => ({ version: 0, publishedAt: 0, coffees: {}, roasters: {}, patches: [], kept: {} });

export interface Catalog {
  coffees: PublishedCoffee[];
  roasters: PublishedRoaster[];
  /** Coffees kept out: a code or a name already taken by an older one. */
  conflicts: string[];
}

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * What a state publishes. The safety net: never the same code or the same
 * roaster and name twice; the newest (ids are time-ordered) waits, and gets
 * in as soon as the other is fixed.
 */
export function catalogOf(state: State): Catalog {
  const codes = new Set<string>();
  const keys = new Set<string>();
  const coffees: PublishedCoffee[] = [];
  const conflicts: string[] = [];
  for (const id of Object.keys(state.coffees).sort(byId)) {
    const entry = state.coffees[id] as CoffeeEntry;
    if (keys.has(entry.dedupeKey) || entry.barcodes.some((code) => codes.has(code))) {
      conflicts.push(id);
      continue;
    }
    keys.add(entry.dedupeKey);
    for (const code of entry.barcodes) codes.add(code);
    coffees.push(entry.data);
  }
  const roasters = Object.keys(state.roasters)
    .sort(byId)
    .map((id) => state.roasters[id] as PublishedRoaster);
  return { coffees, roasters, conflicts };
}

export interface Difference {
  upserts: PublishedCoffee[];
  removals: string[];
  merges: Array<{ id: string; into: string }>;
  roasters: { upserts: PublishedRoaster[]; removals: string[] };
}

function changes<T extends { id: string }>(before: readonly T[], after: readonly T[]) {
  const old = new Map(before.map((item) => [item.id, stableJson(item)]));
  const kept = new Set(after.map((item) => item.id));
  return {
    upserts: after.filter((item) => old.get(item.id) !== stableJson(item)),
    removals: before.filter((item) => !kept.has(item.id)).map((item) => item.id),
  };
}

export function difference(before: Catalog, after: Catalog, merged: ReadonlyMap<string, string>): Difference {
  const coffees = changes(before.coffees, after.coffees);
  return {
    upserts: coffees.upserts,
    removals: coffees.removals.filter((id) => !merged.has(id)),
    merges: coffees.removals.filter((id) => merged.has(id)).map((id) => ({ id, into: merged.get(id) as string })),
    roasters: changes(before.roasters, after.roasters),
  };
}

export const isEmpty = (diff: Difference) =>
  diff.upserts.length + diff.removals.length + diff.merges.length + diff.roasters.upserts.length + diff.roasters.removals.length === 0;
