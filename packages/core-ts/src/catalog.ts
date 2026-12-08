import { catalog } from './generated/catalog.ts';

export { catalog };

export const SCHEMA_VERSION = catalog.schemaVersion;
export const LIMITS = catalog.limits;
export const STATES = catalog.states;

type Enums = typeof catalog.enums;
export type EnumName = keyof Enums;
export type EnumValue<K extends EnumName> = Enums[K][number]['value'];

/** The values of one closed list, in catalog order. */
export function enumValues<K extends EnumName>(name: K): readonly EnumValue<K>[] {
  return catalog.enums[name].map((entry) => entry.value) as readonly EnumValue<K>[];
}

/** The English label of a value, or undefined when the value is unknown. */
export function enumLabel<K extends EnumName>(name: K, value: string): string | undefined {
  const entries: readonly { value: string; label: string }[] = catalog.enums[name];
  return entries.find((entry) => entry.value === value)?.label;
}

export type CountryCode = (typeof catalog.countries)[number]['code'];
export const COUNTRY_CODES = catalog.countries.map((country) => country.code) as readonly CountryCode[];

export type CoffeeStatus = (typeof catalog.states.coffeeStatus)[number];
export type RoasterStatus = (typeof catalog.states.roasterStatus)[number];
export type CreatedVia = (typeof catalog.states.createdVia)[number];
export type PhotoSide = (typeof catalog.states.photoSide)[number];
export type ReportReason = (typeof catalog.states.reportReason)[number];
export type ReportStatus = (typeof catalog.states.reportStatus)[number];

/** Every descriptor of the flavor wheel, lower case, for matching roaster notes. */
export const FLAVOR_DESCRIPTORS: ReadonlySet<string> = new Set(
  catalog.flavorWheel.flatMap((category) => category.descriptors.map((d) => d.toLowerCase())),
);
