/**
 * What the form holds (text, as typed) and how it becomes what the schema
 * checks: empty fields disappear, numbers become numbers, lists are split.
 */
import type { CoffeeSubmissionInput } from '@coffee-db/core-ts';

export interface OriginValues {
  countryCode: string;
  region: string;
  producer: string;
  washingStation: string;
  altitudeMin: string;
  altitudeMax: string;
  /** Comma separated. */
  varieties: string;
  harvest: string;
  process: string;
  processDetail: string;
  percent: string;
}

export interface PackageValues {
  weightG: string;
  form: string;
  barcode: string;
}

export interface CoffeeValues {
  name: string;
  roasterName: string;
  /** The picked or stored roaster; empty when the name was typed. */
  roasterId: string;
  description: string;
  productUrl: string;
  edition: string;
  limitedEdition: boolean;
  discontinued: boolean;
  composition: string;
  importer: string;
  roastLevel: string;
  bestFor: string[];
  species: string;
  arabicaPercent: string;
  isDecaf: boolean;
  decafMethod: string;
  isSpecialty: boolean;
  scaScore: string;
  /** Comma separated. */
  roasterNotes: string;
  certifications: string[];
  origins: OriginValues[];
  packages: PackageValues[];
}

type Nullable<T> = { [K in keyof T]?: T[K] | null | undefined };

/** A coffee as the API gives it (nulls) or as a client would send it. */
export interface CoffeeFormDefaults {
  id: string;
  roaster?: { id?: string; name: string } | undefined;
  coffee?: Nullable<Omit<CoffeeSubmissionInput, 'id' | 'roaster' | 'origins' | 'packages' | 'dismissedDuplicates'>>;
  origins?: readonly Nullable<NonNullable<CoffeeSubmissionInput['origins']>[number]>[];
  packages?: readonly Nullable<NonNullable<CoffeeSubmissionInput['packages']>[number]>[];
}

const str = (value: string | number | null | undefined) => (value === null || value === undefined ? '' : String(value));
const list = (value: readonly string[] | null | undefined) => (value ?? []).join(', ');

export const emptyOrigin = (): OriginValues => ({
  countryCode: '',
  region: '',
  producer: '',
  washingStation: '',
  altitudeMin: '',
  altitudeMax: '',
  varieties: '',
  harvest: '',
  process: '',
  processDetail: '',
  percent: '',
});

export const emptyPackage = (): PackageValues => ({ weightG: '', form: 'wholeBean', barcode: '' });

export function toValues(defaults: CoffeeFormDefaults): CoffeeValues {
  const c = defaults.coffee ?? {};
  return {
    name: str(c.name),
    roasterName: str(defaults.roaster?.name),
    roasterId: str(defaults.roaster?.id),
    description: str(c.description),
    productUrl: str(c.productUrl),
    edition: str(c.edition),
    limitedEdition: c.limitedEdition ?? false,
    discontinued: c.discontinued ?? false,
    composition: c.composition ?? 'singleOrigin',
    importer: str(c.importer),
    roastLevel: str(c.roastLevel),
    bestFor: [...(c.bestFor ?? [])],
    species: str(c.species),
    arabicaPercent: str(c.arabicaPercent),
    isDecaf: c.isDecaf ?? false,
    decafMethod: str(c.decafMethod),
    isSpecialty: c.isSpecialty ?? false,
    scaScore: str(c.scaScore),
    roasterNotes: list(c.roasterNotes),
    certifications: [...(c.certifications ?? [])],
    // A new coffee opens with one of each; a stored one shows what it has.
    origins: defaults.origins?.map((o) => ({
      countryCode: str(o.countryCode),
      region: str(o.region),
      producer: str(o.producer),
      washingStation: str(o.washingStation),
      altitudeMin: str(o.altitudeMin),
      altitudeMax: str(o.altitudeMax),
      varieties: list(o.varieties),
      harvest: str(o.harvest),
      process: str(o.process),
      processDetail: str(o.processDetail),
      percent: str(o.percent),
    })) ?? [emptyOrigin()],
    packages: defaults.packages?.map((p) => ({ weightG: str(p.weightG), form: str(p.form), barcode: str(p.barcode) })) ?? [{ ...emptyPackage(), weightG: '250' }],
  };
}

const blank = (origin: OriginValues) => Object.values(origin).every((value) => value.trim() === '');
/** Origin boxes left untouched at the end are not origins. */
const filled = (origins: OriginValues[]) => origins.slice(0, origins.findLastIndex((origin) => !blank(origin)) + 1);

const optional = (value: string) => (value.trim() === '' ? undefined : value.trim());
/** Not a number stays as text, so the schema reports the field instead of dropping it. */
const number = (value: string) => {
  const text = value.trim();
  if (text === '') return undefined;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : text;
};
const split = (value: string) =>
  value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item !== '');
const checked = (value: unknown): string[] => (Array.isArray(value) ? (value as string[]) : []);

function drop<T extends Record<string, unknown>>(object: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined));
}

/** The object `coffeeSubmissionSchema` checks. Control fields are never part of it. */
export function toSubmission(values: CoffeeValues, defaults: CoffeeFormDefaults): Record<string, unknown> {
  const roasterName = values.roasterName.trim();
  const known = defaults.roaster;
  return drop({
    id: defaults.id,
    name: values.name.trim(),
    // A picked or untouched roaster is sent by id; a typed one by name.
    roaster: values.roasterId !== '' ? { id: values.roasterId } : known?.id !== undefined && known.name === roasterName ? { id: known.id } : { name: roasterName },
    packages: values.packages.map((p) => drop({ weightG: number(p.weightG), form: p.form, barcode: optional(p.barcode) })),
    description: optional(values.description),
    productUrl: optional(values.productUrl),
    edition: optional(values.edition),
    limitedEdition: values.limitedEdition,
    discontinued: values.discontinued,
    composition: values.composition,
    origins: filled(values.origins).map((o) =>
      drop({
        countryCode: o.countryCode,
        region: optional(o.region),
        producer: optional(o.producer),
        washingStation: optional(o.washingStation),
        altitudeMin: number(o.altitudeMin),
        altitudeMax: number(o.altitudeMax),
        varieties: split(o.varieties),
        harvest: optional(o.harvest),
        process: optional(o.process),
        processDetail: optional(o.processDetail),
        percent: number(o.percent),
      }),
    ),
    importer: optional(values.importer),
    roastLevel: optional(values.roastLevel),
    bestFor: checked(values.bestFor),
    species: optional(values.species),
    arabicaPercent: number(values.arabicaPercent),
    isDecaf: values.isDecaf,
    decafMethod: values.isDecaf ? optional(values.decafMethod) : undefined,
    isSpecialty: values.isSpecialty,
    scaScore: number(values.scaScore),
    roasterNotes: split(values.roasterNotes),
    certifications: checked(values.certifications),
  });
}
