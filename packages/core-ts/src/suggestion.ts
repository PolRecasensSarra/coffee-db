/**
 * A change a user proposes to a coffee of the catalog: only the fields they
 * touched, a whole unit at a time (the app's catalog_merge.dart keeps the same
 * units). Shared by the API, which receives it, and the panel, which applies it.
 */
import { coffeeSubmissionSchema, type CoffeeSubmission } from './coffee.ts';

/** Keys that are taken or left together. The roaster is never proposed. */
export const SUGGESTION_UNITS = [
  ['name'],
  ['edition'],
  ['limitedEdition'],
  ['discontinued'],
  ['isSpecialty'],
  ['scaScore'],
  ['roastLevel'],
  ['bestFor'],
  ['description'],
  ['productUrl'],
  ['importer'],
  ['certifications'],
  ['composition', 'origins'],
  ['roasterNotes'],
  ['packages'],
  ['species', 'arabicaPercent'],
  ['isDecaf', 'decafMethod'],
] as const satisfies readonly (readonly (keyof CoffeeSubmission)[])[];

export type SuggestionKey = (typeof SUGGESTION_UNITS)[number][number];
export const SUGGESTION_KEYS: readonly SuggestionKey[] = SUGGESTION_UNITS.flat();

/** Optional keys a unit drops when the change does not bring them. */
const OPTIONAL_PAIRS: readonly string[] = ['species', 'arabicaPercent', 'decafMethod'];
/** Lists whose order says nothing. */
const UNORDERED: readonly string[] = ['bestFor', 'roasterNotes', 'certifications', 'varieties'];

/** The units these changes touch. */
export function suggestionUnits(changes: object): SuggestionKey[][] {
  return SUGGESTION_UNITS.filter((unit) => unit.some((key) => key in changes)).map((unit) => [...unit]);
}

function canonical(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) {
    const items = value.map((item) => canonical(item));
    return UNORDERED.includes(key) ? items.sort() : items;
  }
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, v]) => v !== undefined && v !== null)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => [k, canonical(v, k)]),
  );
}

/** Equal for two values that say the same. */
export function sameValue(a: unknown, b: unknown, key = ''): boolean {
  return JSON.stringify(canonical(a, key) ?? null) === JSON.stringify(canonical(b, key) ?? null);
}

/** Equal for two sets of changes that say the same. */
export function changesKey(changes: object): string {
  return JSON.stringify(canonical(changes));
}

/** `current` with these changes over it, before validation. */
export function mergeChanges(current: CoffeeSubmission, changes: Record<string, unknown>): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...current };
  for (const unit of suggestionUnits(changes)) {
    for (const key of unit) {
      if (key in changes) merged[key] = changes[key];
      else if (OPTIONAL_PAIRS.includes(key)) delete merged[key];
    }
  }
  return merged;
}

/** `current` with these changes, validated as any coffee. */
export function applyChanges(current: CoffeeSubmission, changes: Record<string, unknown>) {
  return coffeeSubmissionSchema.safeParse(mergeChanges(current, changes));
}

/** The units of `next` that differ from `current`, with the keys `next` has. */
export function changedFields(current: CoffeeSubmission, next: CoffeeSubmission): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const unit of SUGGESTION_UNITS) {
    if (unit.every((key) => sameValue(current[key], next[key], key))) continue;
    for (const key of unit) if (next[key] !== undefined) out[key] = next[key];
  }
  return out;
}

/** The rows of a coffee as `view()` gives them: camelCase, booleans and lists. */
export interface StoredCoffee {
  coffee: object;
  origins: readonly object[];
  packages: readonly object[];
}

const fields = (row: object, omit: readonly string[]) =>
  Object.fromEntries(Object.entries(row).filter(([key, value]) => value !== null && !omit.includes(key)));

/**
 * A stored coffee as a submission. Not validated: an old row the schema no
 * longer takes must still be readable.
 */
export function submissionOfStored({ coffee, origins, packages }: StoredCoffee): CoffeeSubmission {
  const row = coffee as Record<string, unknown>;
  const out: Record<string, unknown> = {
    id: row.id,
    roaster: { id: row.roasterId },
    packages: packages.map((p) => fields(p, ['position', 'coffeeId'])),
    origins: origins.map((o) => fields(o, ['position', 'coffeeId'])),
    dismissedDuplicates: [],
  };
  for (const key of SUGGESTION_KEYS) {
    if (key === 'origins' || key === 'packages') continue;
    const value = row[key];
    if (value !== null && value !== undefined) out[key] = value;
  }
  return out as CoffeeSubmission;
}
