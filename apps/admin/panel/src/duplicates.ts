/** Coffees of the same roaster that look alike, across the whole published catalog. */
import {
  coffeeNameKey,
  coffeesFileSchema,
  componentsKey,
  findSimilar,
  roastersFileSchema,
  versionFileSchema,
  type PublishedCoffee,
  type PublishedRoaster,
  type Similar,
} from '@coffee-db/core-ts';
import type { AdminClient } from '@coffee-db/data';
import { json } from './export.ts';

export interface DuplicatePair {
  roaster: string;
  first: { id: string; name: string };
  second: { id: string; name: string };
  reason: Similar['reason'];
}

export interface ScanResult {
  scanned: number;
  pairs: DuplicatePair[];
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'en');

/** Each pair once, by roaster A to Z and then by name. The keys are the ones the API compares with. */
export function findDuplicatePairs(coffees: readonly PublishedCoffee[], roasters: readonly PublishedRoaster[]): DuplicatePair[] {
  const names = new Map(roasters.map((roaster) => [roaster.id, roaster.name]));
  const groups = new Map<string, PublishedCoffee[]>();
  for (const coffee of coffees) {
    const group = groups.get(coffee.roasterId);
    if (group === undefined) groups.set(coffee.roasterId, [coffee]);
    else group.push(coffee);
  }
  const pairs: DuplicatePair[] = [];
  const ordered = [...groups].map(([id, group]) => ({ name: names.get(id) ?? '', group })).sort(byName);
  for (const { name: roaster, group } of ordered) {
    const keyed = group.sort(byName).map((coffee) => ({
      id: coffee.id,
      name: coffee.name,
      name_key: coffeeNameKey(coffee.name, roaster),
      components: componentsKey(coffee.origins),
    }));
    const byId = new Map(keyed.map((coffee) => [coffee.id, coffee]));
    keyed.forEach((coffee, index) => {
      const after = keyed.slice(index + 1);
      // No cap: many of the same origin must not hide a similar name further on.
      for (const match of findSimilar(coffee.name_key, coffee.components, after, new Set(), after.length)) {
        pairs.push({ roaster, first: coffee, second: byId.get(match.id)!, reason: match.reason });
      }
    });
  }
  return pairs;
}

/** What users see: the verified coffees of the published files, and their roasters. */
export async function readPublished(client: AdminClient): Promise<{ coffees: PublishedCoffee[]; roasters: PublishedRoaster[] }> {
  const file = async (path: string) => json(await client.publishedFile(path));
  const version = versionFileSchema.parse(await file('data/version.json'));
  const { roasters } = roastersFileSchema.parse(await file(`data/${version.roasters.file}`));
  const coffees = coffeesFileSchema.parse(await file(`data/${version.full.file}`)).coffees.filter((coffee) => coffee.verified);
  return { coffees, roasters };
}

/** Reads the published files and compares them here: no API call to D1. */
export async function scanCatalog(client: AdminClient): Promise<ScanResult> {
  const { coffees, roasters } = await readPublished(client);
  return { scanned: coffees.length, pairs: findDuplicatePairs(coffees, roasters) };
}
