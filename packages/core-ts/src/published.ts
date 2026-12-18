/**
 * The published catalog (block 7, docs/DATA.md): what the app downloads. The
 * app copies these shapes in Dart (block 16), so they only change by adding.
 * Camel case, dates in milliseconds, and a value that is not there is a
 * missing key, never null or empty.
 */
import { z } from 'zod';

const int = z.int();
const text = z.string().min(1);

export const publishedOriginSchema = z.strictObject({
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  region: text.optional(),
  producer: text.optional(),
  washingStation: text.optional(),
  altitudeMin: int.optional(),
  altitudeMax: int.optional(),
  varieties: z.array(text),
  harvest: text.optional(),
  process: text.optional(),
  processDetail: text.optional(),
  percent: int.optional(),
});

export const publishedPackageSchema = z.strictObject({
  weightG: int.optional(),
  form: text,
  barcode: text.optional(),
});

export const publishedCoffeeSchema = z.strictObject({
  id: text,
  slug: text,
  name: text,
  roasterId: text,
  verified: z.boolean(),
  edition: text.optional(),
  limitedEdition: z.boolean(),
  discontinued: z.boolean(),
  composition: text,
  importer: text.optional(),
  roastLevel: text.optional(),
  bestFor: z.array(text),
  species: text.optional(),
  arabicaPercent: int.optional(),
  isDecaf: z.boolean(),
  decafMethod: text.optional(),
  isSpecialty: z.boolean(),
  scaScore: z.number().optional(),
  roasterNotes: z.array(text),
  certifications: z.array(text),
  origins: z.array(publishedOriginSchema),
  packages: z.array(publishedPackageSchema),
  updatedAt: int,
  /** The next three only when `verified`. */
  description: text.optional(),
  productUrl: text.optional(),
  photo: z.strictObject({ front: text, thumb: text }).optional(),
});

export const publishedRoasterSchema = z.strictObject({
  id: text,
  name: text,
  countryCode: text.optional(),
  /** Only when `verified`. */
  website: text.optional(),
  verified: z.boolean(),
});

const dataFile = z.strictObject({ file: text, bytes: int, sha256: z.string().regex(/^[0-9a-f]{64}$/) });

/** `data/version.json`: the only file whose name never changes. */
export const versionFileSchema = z.strictObject({
  version: int,
  schemaVersion: int,
  publishedAt: int,
  full: dataFile,
  roasters: dataFile,
  patches: z.array(z.strictObject({ from: int, to: int, file: text })),
  /** Discover's Popular row: catalog ids, most popular first. Older files lack it. */
  popular: z.array(text).max(20).optional(),
});

export const coffeesFileSchema = z.strictObject({ version: int, coffees: z.array(publishedCoffeeSchema) });
export const roastersFileSchema = z.strictObject({ version: int, roasters: z.array(publishedRoasterSchema) });

export const patchFileSchema = z.strictObject({
  from: int,
  to: int,
  upserts: z.array(publishedCoffeeSchema),
  removals: z.array(text),
  merges: z.array(z.strictObject({ id: text, into: text })),
  roasters: z.strictObject({ upserts: z.array(publishedRoasterSchema), removals: z.array(text) }),
});

export type PublishedOrigin = z.infer<typeof publishedOriginSchema>;
export type PublishedPackage = z.infer<typeof publishedPackageSchema>;
export type PublishedCoffee = z.infer<typeof publishedCoffeeSchema>;
export type PublishedRoaster = z.infer<typeof publishedRoasterSchema>;
export type VersionFile = z.infer<typeof versionFileSchema>;
export type PatchFile = z.infer<typeof patchFileSchema>;

/** A coffee row with its parts, as `/v1/internal/changes` sends it (database names). */
export type CoffeeRow = Record<string, unknown> & {
  origins?: ReadonlyArray<Record<string, unknown>> | undefined;
  packages?: ReadonlyArray<Record<string, unknown>> | undefined;
};
export type RoasterRow = Record<string, unknown>;

/** Leaves out the keys without a value. */
function compact<T>(values: Record<string, unknown>): T {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null && value !== undefined && value !== '')) as T;
}

/** A JSON list stored as text. */
function list(value: unknown): string[] {
  if (typeof value !== 'string') return [];
  const parsed = JSON.parse(value) as unknown;
  return Array.isArray(parsed) ? parsed.map(String) : [];
}

const yes = (value: unknown) => value === 1 || value === true;

/**
 * What the world sees of a coffee. Verified = approved by the admin; until
 * then its free text, link and photo stay out. Nothing about who sent it or
 * the review is ever copied: only the fields named here.
 */
export function toPublishedCoffee(row: CoffeeRow, slug: string, photo?: { front: string; thumb: string }): PublishedCoffee {
  const verified = row.status === 'approved';
  return compact<PublishedCoffee>({
    id: row.id,
    slug,
    name: row.name,
    roasterId: row.roaster_id,
    verified,
    edition: row.edition,
    limitedEdition: yes(row.limited_edition),
    discontinued: yes(row.discontinued),
    composition: row.composition,
    importer: row.importer,
    roastLevel: row.roast_level,
    bestFor: list(row.best_for),
    species: row.species,
    arabicaPercent: row.arabica_percent,
    isDecaf: yes(row.is_decaf),
    decafMethod: row.decaf_method,
    isSpecialty: yes(row.is_specialty),
    scaScore: row.sca_score,
    roasterNotes: list(row.roaster_notes),
    certifications: list(row.certifications),
    origins: (row.origins ?? []).map((origin) =>
      compact<PublishedOrigin>({
        countryCode: origin.country_code,
        region: origin.region,
        producer: origin.producer,
        washingStation: origin.washing_station,
        altitudeMin: origin.altitude_min,
        altitudeMax: origin.altitude_max,
        varieties: list(origin.varieties),
        harvest: origin.harvest,
        process: origin.process,
        processDetail: origin.process_detail,
        percent: origin.percent,
      }),
    ),
    packages: (row.packages ?? []).map((pack) => compact<PublishedPackage>({ weightG: pack.weight_g, form: pack.form, barcode: pack.barcode })),
    updatedAt: row.updated_at,
    ...(verified ? { description: row.description, productUrl: row.product_url, photo } : {}),
  });
}

export function toPublishedRoaster(row: RoasterRow): PublishedRoaster {
  const verified = row.status === 'approved';
  return compact<PublishedRoaster>({
    id: row.id,
    name: row.name,
    countryCode: row.country_code,
    website: verified ? row.website : undefined,
    verified,
  });
}
