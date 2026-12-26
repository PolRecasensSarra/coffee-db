/**
 * Reads a Brewari backup (the app's JSON export) in the browser and builds,
 * for each coffee, only what the catalog may receive (block 13). The file is
 * user data: it is never uploaded or stored, and everything personal in it
 * (rating, tasting, notes, purchases, recipes, equipment, wishlist, dates)
 * is simply never copied.
 */
import {
  coffeeNameKey,
  coffeeSubmissionSchema,
  isCatalogBarcode,
  roasterNameKey,
  type CoffeeSubmission,
  type CoffeeSubmissionInput,
} from '@coffee-db/core-ts';
import { CATALOG_FORMAT } from '../export.ts';

/** Limits of a backup of the app, and of an export of the catalog (with all its photos). */
export const MAX_COFFEES = 500;
export const MAX_BACKUP_BYTES = 50 * 1024 * 1024;
export const MAX_EXPORTED_COFFEES = 5000;
export const MAX_FILE_BYTES = 200 * 1024 * 1024;
// The names the app had before; still accepted.
const FORMATS = ['brewari-backup', 'remembrew-backup', 'coffee-beans-log-backup'];
const CATALOG_FORMATS = [CATALOG_FORMAT, 'remembrew-catalog'];
const MAX_VERSION = 5;

export interface BackupPhoto {
  base64: string;
  type: 'image/jpeg' | 'image/png' | 'image/webp';
}

export interface BackupRow {
  key: string;
  localId: string;
  /** What the table shows; the roaster is empty for a homemade coffee. */
  name: string;
  roaster: string;
  barcode: string;
  /** Only when the row can be uploaded. */
  submission?: CoffeeSubmission;
  /** Why it cannot be uploaded. */
  errors: string[];
  photo?: BackupPhoto;
  /** A barcode means the data or the photo may come from Open Food Facts. */
  mayBeOff: boolean;
  /** The line of an earlier row of this file that is the same coffee. */
  repeats?: string;
}

export interface Backup {
  rows: BackupRow[];
  /** The file had more than MAX_COFFEES coffees; the rest were left out. */
  truncated: boolean;
}

/** A problem with the whole file; the message is for the admin. */
export class BackupError extends Error {}

type Raw = Record<string, unknown>;
const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);

const text = (value: unknown): string | undefined => {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  return trimmed === '' ? undefined : trimmed;
};
const number = (value: unknown): number | undefined => (typeof value === 'number' ? value : undefined);
const flag = (value: unknown): boolean => value === 1 || value === true;

/** The app stores its lists as JSON in a string. */
function jsonList(value: unknown): string[] {
  if (typeof value !== 'string' || value === '') return [];
  try {
    const list: unknown = JSON.parse(value);
    return Array.isArray(list) ? unique(list.map((item) => String(item).trim()).filter((item) => item !== '')) : [];
  } catch {
    return [];
  }
}

const unique = (list: string[]) => [...new Set(list)];
const split = (value: unknown, by: RegExp): string[] =>
  typeof value === 'string' ? unique(value.split(by).map((part) => part.trim()).filter((part) => part !== '')) : [];

/** Only fields with a value, so the strict schema sees no `undefined`. */
function defined<T extends Raw>(fields: T): T {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;
}

/** Details the app may keep on the coffee instead of on its origin. */
const DETAILS = ['process', 'producer', 'harvest', 'varieties', 'altitude_min', 'altitude_max'] as const;

const byPosition = (rows: Raw[]): Raw[] => [...rows].sort((a, b) => (number(a.position) ?? 0) - (number(b.position) ?? 0));

function originsOf(coffee: Raw, rows: Raw[]): Raw[] {
  const sorted = byPosition(rows);
  return sorted.map((origin) => {
    const merged: Raw = { ...origin };
    // With one origin they can only belong to it; with more, nobody knows.
    if (sorted.length === 1) {
      for (const field of DETAILS) {
        if (field === 'altitude_min' || field === 'altitude_max') {
          if (origin.altitude_min == null && origin.altitude_max == null) merged[field] = coffee[field];
        } else if (text(origin[field]) === undefined) merged[field] = coffee[field];
      }
    }
    return defined({
      countryCode: text(merged.country_code),
      region: text(merged.region),
      producer: text(merged.producer),
      altitudeMin: number(merged.altitude_min),
      altitudeMax: number(merged.altitude_max),
      varieties: split(merged.varieties, /[,;/·]/),
      harvest: text(merged.harvest),
      process: text(merged.process),
      percent: number(merged.percent),
    });
  });
}

/** `https` only, and never a link to Open Food Facts. */
function productUrl(value: unknown): string | undefined {
  const raw = text(value);
  if (raw === undefined) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  const off = url.hostname === 'openfoodfacts.org' || url.hostname.endsWith('.openfoodfacts.org');
  return url.protocol === 'https:' && !off ? raw : undefined;
}

/** The whitelist up to version 4: nothing outside this object ever leaves the browser. */
function oldSubmissionOf(id: string, coffee: Raw, origins: Raw[]): CoffeeSubmissionInput {
  const form = text(coffee.form);
  const barcode = text(coffee.barcode);
  const share = number(coffee.arabica_percent);
  return defined({
    id,
    name: text(coffee.name) ?? '',
    roaster: { name: text(coffee.roaster) ?? '' },
    packages: form === undefined && barcode === undefined ? [] : [defined({ form: form ?? 'wholeBean', barcode })],
    composition: text(coffee.composition) ?? 'singleOrigin',
    origins: originsOf(coffee, origins),
    roastLevel: text(coffee.roast_level),
    bestFor: split(coffee.best_for, /,/),
    species: text(coffee.species),
    arabicaPercent: share === 0 ? undefined : share,
    isDecaf: flag(coffee.is_decaf),
    isSpecialty: flag(coffee.is_specialty),
    scaScore: number(coffee.sca_score),
    roasterNotes: jsonList(coffee.roaster_notes),
    productUrl: productUrl(coffee.source_url),
  }) as CoffeeSubmissionInput;
}

/**
 * The whitelist of version 5, which has the shape of the catalog: the packages
 * are a table and the details are on each origin. Like the app, it leaves out
 * the origins without a country: the catalog does not take them.
 */
function submissionOf(id: string, coffee: Raw, origins: Raw[], packages: Raw[]): CoffeeSubmissionInput {
  const isDecaf = flag(coffee.is_decaf);
  return defined({
    id,
    name: text(coffee.name) ?? '',
    roaster: { name: text(coffee.roaster) ?? '' },
    packages: byPosition(packages).map((pack) =>
      defined({ weightG: number(pack.weight_g), form: text(pack.form) ?? 'wholeBean', barcode: text(pack.barcode) }),
    ),
    description: text(coffee.description),
    productUrl: productUrl(coffee.product_url),
    edition: text(coffee.edition),
    limitedEdition: flag(coffee.limited_edition),
    discontinued: flag(coffee.discontinued),
    composition: text(coffee.composition) ?? 'singleOrigin',
    origins: byPosition(origins)
      .filter((origin) => text(origin.country_code) !== undefined)
      .map((origin) =>
        defined({
          countryCode: text(origin.country_code),
          region: text(origin.region),
          producer: text(origin.producer),
          washingStation: text(origin.washing_station),
          altitudeMin: number(origin.altitude_min),
          altitudeMax: number(origin.altitude_max),
          varieties: jsonList(origin.varieties),
          harvest: text(origin.harvest),
          process: text(origin.process),
          processDetail: text(origin.process_detail),
          percent: number(origin.percent),
        }),
      ),
    importer: text(coffee.importer),
    roastLevel: text(coffee.roast_level),
    bestFor: split(coffee.best_for, /,/),
    species: text(coffee.species),
    arabicaPercent: number(coffee.arabica_percent) || undefined,
    isDecaf,
    decafMethod: isDecaf ? text(coffee.decaf_method) : undefined,
    isSpecialty: flag(coffee.is_specialty),
    scaScore: number(coffee.sca_score),
    roasterNotes: jsonList(coffee.roaster_notes),
    certifications: jsonList(coffee.certifications),
  }) as CoffeeSubmissionInput;
}

/**
 * A UUID v7 that is always the same for the same coffee of the library, so
 * importing twice (or resuming) creates nothing twice. Time part: when it was
 * added to the app; random part: a hash of that, its local id and its name.
 */
export async function importId(createdAt: number, localId: string, name: string): Promise<string> {
  const seed = new TextEncoder().encode(`remembrew-import:${createdAt}:${localId}:${name}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', seed));
  const bytes = new Uint8Array(16);
  const time = Math.max(0, Math.trunc(createdAt)).toString(16).padStart(12, '0').slice(-12);
  for (let i = 0; i < 6; i++) bytes[i] = parseInt(time.slice(i * 2, i * 2 + 2), 16);
  bytes.set(digest.subarray(0, 10), 6);
  bytes[6] = 0x70 | (bytes[6]! & 0x0f);
  bytes[8] = 0x80 | (bytes[8]! & 0x3f);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const PHOTO_TYPES: Record<string, BackupPhoto['type']> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

/** Raster formats only (never SVG). Without an extension the app means JPEG. */
function photoOf(coffee: Raw): BackupPhoto | undefined {
  const base64 = text(coffee.photo_base64);
  const type = PHOTO_TYPES[(text(coffee.photo_ext) ?? '.jpg').toLowerCase()];
  return base64 === undefined || type === undefined ? undefined : { base64, type };
}

/** `packages` is only there from version 5 on. */
async function rowOf(coffee: Raw, index: number, origins: Raw[], packages?: Raw[]): Promise<BackupRow> {
  const name = text(coffee.name) ?? '';
  const roaster = text(coffee.roaster) ?? '';
  const barcodes = (packages === undefined ? [coffee] : byPosition(packages)).flatMap((from) => text(from.barcode) ?? []);
  const localId = String(coffee.id ?? index);
  const photo = photoOf(coffee);
  // The name as stored, not trimmed: the id must not depend on how this reads it.
  const id = await importId(number(coffee.created_at) ?? 0, localId, String(coffee.name ?? ''));
  const parsed = coffeeSubmissionSchema.safeParse(
    packages === undefined ? oldSubmissionOf(id, coffee, origins) : submissionOf(id, coffee, origins, packages),
  );
  const errors =
    roaster === ''
      ? ['No roaster: the catalog only takes coffees of a roaster.']
      : parsed.success
        ? []
        : parsed.error.issues.slice(0, 3).map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  return {
    key: `row-${index}`,
    localId,
    name,
    roaster,
    barcode: barcodes[0] ?? '',
    errors,
    mayBeOff: barcodes.length > 0,
    ...(errors.length === 0 && parsed.success ? { submission: parsed.data } : {}),
    ...(photo === undefined ? {} : { photo }),
  };
}

/** A row of a catalog export: already reviewed in a catalog, so nothing is dropped or doubted. */
function exportedRow(entry: Raw, index: number): BackupRow {
  const coffee = isObject(entry.coffee) ? entry.coffee : {};
  const parsed = coffeeSubmissionSchema.safeParse(coffee);
  const roaster = isObject(coffee.roaster) ? (text(coffee.roaster.name) ?? '') : '';
  const base64 = text(entry.photo_base64);
  const errors =
    parsed.success && roaster !== ''
      ? []
      : parsed.success
        ? ['No roaster: the catalog only takes coffees of a roaster.']
        : parsed.error.issues.slice(0, 3).map((issue) => `${issue.path.join('.')}: ${issue.message}`);
  return {
    key: `row-${index}`,
    localId: String(coffee.id ?? index),
    name: text(coffee.name) ?? '',
    roaster,
    barcode: parsed.success ? (parsed.data.packages.find((p) => p.barcode !== undefined)?.barcode ?? '') : '',
    errors,
    mayBeOff: false,
    ...(errors.length === 0 && parsed.success ? { submission: parsed.data } : {}),
    ...(base64 === undefined ? {} : { photo: { base64, type: 'image/webp' as const } }),
  };
}

/** Marks every later row that is the same coffee (name key or barcode) as an earlier one. */
function markRepeats(rows: BackupRow[]): void {
  const seen = new Map<string, string>();
  for (const row of rows) {
    if (row.submission === undefined) continue;
    const keys = [`name:${roasterNameKey(row.roaster)}|${coffeeNameKey(row.name, row.roaster)}`];
    for (const { barcode } of row.submission.packages) {
      if (barcode !== undefined && isCatalogBarcode(barcode)) keys.push(`code:${barcode}`);
    }
    const first = keys.map((key) => seen.get(key)).find((found) => found !== undefined);
    if (first === undefined) for (const key of keys) seen.set(key, row.name);
    else row.repeats = first;
  }
}

/** The rows of a table of the backup, by the coffee they belong to. */
function byCoffee(table: unknown): Map<unknown, Raw[]> {
  const found = new Map<unknown, Raw[]>();
  for (const row of Array.isArray(table) ? table : []) {
    if (!isObject(row)) continue;
    const list = found.get(row.coffee_id);
    if (list === undefined) found.set(row.coffee_id, [row]);
    else list.push(row);
  }
  return found;
}

export async function parseBackup(content: string): Promise<Backup> {
  let data: unknown;
  try {
    data = JSON.parse(content);
  } catch {
    throw new BackupError('The file is not valid JSON.');
  }
  if (isObject(data) && CATALOG_FORMATS.includes(String(data.format)) && Array.isArray(data.coffees)) {
    if (data.version !== 1) throw new BackupError('This catalog export is from a newer panel than this one.');
    const entries = data.coffees.filter(isObject);
    const rows = entries.slice(0, MAX_EXPORTED_COFFEES).map(exportedRow);
    markRepeats(rows);
    return { rows, truncated: entries.length > MAX_EXPORTED_COFFEES };
  }
  if (!isObject(data) || !FORMATS.includes(String(data.format)) || !Array.isArray(data.coffees)) {
    throw new BackupError('This is not a Brewari backup.');
  }
  if (content.length > MAX_BACKUP_BYTES) throw new BackupError('The file is larger than 50 MB.');
  if (typeof data.version === 'number' && data.version > MAX_VERSION) {
    throw new BackupError('This backup is from a newer version of Brewari than this screen can read.');
  }
  const origins = byCoffee(data.coffee_origins);
  const packages = typeof data.version === 'number' && data.version >= 5 ? byCoffee(data.coffee_packages) : undefined;
  const coffees = data.coffees.filter(isObject);
  const rows = await Promise.all(
    coffees
      .slice(0, MAX_COFFEES)
      .map((coffee, i) => rowOf(coffee, i, origins.get(coffee.id) ?? [], packages && (packages.get(coffee.id) ?? []))),
  );
  markRepeats(rows);
  return { rows, truncated: coffees.length > MAX_COFFEES };
}
