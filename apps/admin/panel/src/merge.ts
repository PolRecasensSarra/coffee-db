/** Comparing two coffees field by field, and what stays after merging them. */
import { coffeeSubmissionSchema } from '@coffee-db/core-ts';
import type { CoffeeDetail, MergeRequest } from '@coffee-db/data';
import { toSubmission, toValues, type CoffeeFormDefaults, type CoffeeValues, type PackageValues } from '@coffee-db/ui';

/** `roasterId` is not a field of its own: it goes with the roaster's name. */
type Field = Exclude<keyof CoffeeValues, 'roasterId'>;

export const FIELDS: Record<Field, string> = {
  name: 'Name',
  roasterName: 'Roaster',
  description: 'Description',
  productUrl: 'Product URL',
  edition: 'Edition',
  limitedEdition: 'Limited edition',
  discontinued: 'Discontinued',
  composition: 'Composition',
  importer: 'Importer',
  roastLevel: 'Roast level',
  bestFor: 'Best for',
  species: 'Species',
  arabicaPercent: 'Arabica %',
  isDecaf: 'Decaf',
  decafMethod: 'Decaf method',
  isSpecialty: 'Specialty',
  scaScore: 'SCA score',
  roasterNotes: 'Roaster notes',
  certifications: 'Certifications',
  origins: 'Origins',
  packages: 'Formats',
};

export const FIELD_KEYS = Object.keys(FIELDS) as Field[];

export function defaultsOf(detail: CoffeeDetail): CoffeeFormDefaults {
  return {
    id: detail.coffee.id,
    roaster: detail.roaster === null ? undefined : { id: detail.roaster.id, name: detail.roaster.name },
    // The API gives the catalog values as plain strings; the schema checks them on submit.
    coffee: detail.coffee as unknown as NonNullable<CoffeeFormDefaults['coffee']>,
    origins: detail.origins as unknown as NonNullable<CoffeeFormDefaults['origins']>,
    packages: detail.packages as unknown as NonNullable<CoffeeFormDefaults['packages']>,
  };
}

const words = (object: object) =>
  Object.values(object)
    .filter((value) => value !== '')
    .join(' · ');

/** A field as text, for the comparison table. */
export function show(values: CoffeeValues, key: keyof CoffeeValues): string {
  if (key === 'origins') return values.origins.map(words).join(' / ');
  if (key === 'packages') return values.packages.map(words).join(' / ');
  const value = values[key];
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

export type Choice = 'this' | 'other' | 'both';

/** The formats of both, the one that stays first; a repeated format or code only once. */
export function bothPackages(stays: PackageValues[], goes: PackageValues[]): PackageValues[] {
  const out = [...stays];
  for (const pack of goes) {
    const known = out.some((p) => (pack.barcode !== '' ? p.barcode === pack.barcode : p.weightG === pack.weightG && p.form === pack.form));
    if (!known) out.push(pack);
  }
  return out;
}

/**
 * What to send to merge `source` into `target`. `coffee` goes only when the
 * target changes. Formats default to both, so no barcode is lost.
 */
export function mergeRequest(
  source: CoffeeDetail,
  target: CoffeeDetail,
  choices: Partial<Record<keyof CoffeeValues, Choice>>,
): MergeRequest | { invalid: string[] } {
  const base = { into: target.coffee.id, intoUpdatedAt: target.coffee.updatedAt };
  const from = toValues(defaultsOf(source));
  const kept = toValues(defaultsOf(target));
  const values: CoffeeValues = { ...kept };
  let defaults = defaultsOf(target);
  for (const key of FIELD_KEYS) {
    const choice = choices[key] ?? (key === 'packages' ? 'both' : 'other');
    if (choice === 'both') values.packages = bothPackages(kept.packages, from.packages);
    if (choice !== 'this') continue;
    Object.assign(values, { [key]: from[key] });
    if (key === 'roasterName') {
      values.roasterId = from.roasterId;
      defaults = { ...defaults, roaster: defaultsOf(source).roaster };
    }
  }
  if (FIELD_KEYS.every((key) => show(values, key) === show(kept, key))) return base;
  const parsed = coffeeSubmissionSchema.safeParse(toSubmission(values, defaults));
  if (!parsed.success) return { invalid: parsed.error.issues.map((issue) => issue.path.join('.')) };
  return { ...base, coffee: parsed.data };
}
