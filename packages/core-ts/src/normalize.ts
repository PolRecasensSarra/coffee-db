/**
 * Duplicate keys (plan block 6.1). The API always recomputes them (clients
 * may only use them to warn early); the app runs the same vectors in Dart
 * (schema/test-vectors/normalization.json).
 *
 * - `normalizeText`: Unicode NFC, lower case, no accents, no punctuation,
 *   single spaces. Letters of any alphabet, digits and emoji are kept, so a
 *   name never turns empty just because it is not Latin.
 * - Roaster `name_key`: also without generic words ("coffee", "roasters"…).
 * - Coffee `name_key`: also without the roaster's name, weights ("250g") and
 *   forms ("en grano", "whole bean"…).
 * - `dedupe_key = roaster_id|name_key`.
 */

const KEEP = /[\p{L}\p{N}\p{Extended_Pictographic}]+/gu;

export function normalizeText(input: string): string {
  const stripped = input
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .normalize('NFC')
    .toLowerCase()
    // Letters that do not decompose into base + accent.
    .replace(/ß/g, 'ss')
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(/œ/g, 'oe')
    .replace(/ł/g, 'l')
    .replace(/đ/g, 'd');
  return (stripped.match(KEEP) ?? []).join(' ');
}

/** Words that say nothing about which roaster it is (plan 6.1). */
export const ROASTER_GENERIC_WORDS: ReadonlySet<string> = new Set([
  'coffee',
  'coffees',
  'roasters',
  'roaster',
  'roastery',
  'roasting',
  'cafe',
  'cafes',
  'tostadores',
  'tostador',
  'tostaderos',
  'torrefactors',
  'torrefactor',
  'co',
  'company',
]);

/** Removes words, unless that would leave nothing (then the text stays as it was). */
function withoutWords(text: string, drop: (word: string, index: number, words: string[]) => boolean): string {
  const words = text.split(' ').filter((w) => w.length > 0);
  const kept = words.filter((word, i) => !drop(word, i, words));
  return (kept.length > 0 ? kept : words).join(' ');
}

export function roasterNameKey(name: string): string {
  return withoutWords(normalizeText(name), (word) => ROASTER_GENERIC_WORDS.has(word));
}

/**
 * "1,5 kg" / "2.5 lb": joins the decimal before normalizing, which would turn
 * the comma into a space and leave "1" behind. Only next to a unit, so
 * "Lot 1.2" keeps its two numbers.
 */
const DECIMAL_WEIGHT = /(\d)[.,](\d+)(?= ?(?:g|gr|grs|gramos|grams|kg|kilo|kilos|oz|lb|lbs)(?![\p{L}\p{N}]))/giu;
/** Weights printed on the bag: 250g, 1 kg, 12 oz, 2lb, 500 gr. */
const WEIGHT = /(?:^| )\d+ ?(?:g|gr|grs|gramos|grams|kg|kilo|kilos|oz|lb|lbs)(?= |$)/g;
/** Forms (plan 6.1), longest first. */
const FORMS = [
  'whole beans',
  'whole bean',
  'en grano',
  'en gra',
  'grano',
  'beans',
  'molido',
  'molt',
  'ground',
];
/** "Café de Burundi" → "Burundi" (memory: the name is the origin, not the shop title). */
const LEADING = /^(?:cafe|coffee)(?: de| del| from)? /;

export function coffeeNameKey(name: string, roasterName = ''): string {
  const full = normalizeText(name.replace(DECIMAL_WEIGHT, '$1$2'));
  let key = ` ${full} `;
  const roaster = normalizeText(roasterName);
  const roasterKey = roasterNameKey(roasterName);
  for (const part of [roaster, roasterKey]) {
    if (part.length > 0) key = key.split(` ${part} `).join(' ');
  }
  key = key.replace(WEIGHT, ' ');
  for (const form of FORMS) key = key.split(` ${form} `).join(' ');
  key = key.replace(/ +/g, ' ').trim().replace(LEADING, '');
  return key.length > 0 ? key : full;
}

export function dedupeKey(roasterId: string, nameKey: string): string {
  return `${roasterId}|${nameKey}`;
}

/** Trigrams of each word, padded like pg_trgm ("  w", " wo", "wor", "ord", "rd "). */
export function trigrams(text: string): Set<string> {
  const grams = new Set<string>();
  for (const word of text.split(' ')) {
    if (word.length === 0) continue;
    const chars = Array.from(`  ${word} `);
    for (let i = 0; i + 3 <= chars.length; i++) grams.add(chars.slice(i, i + 3).join(''));
  }
  return grams;
}

/** Shared trigrams over all trigrams (0–1); 1 means the same words. */
export function trigramSimilarity(a: string, b: string): number {
  const left = trigrams(a);
  const right = trigrams(b);
  if (left.size === 0 && right.size === 0) return a === b ? 1 : 0;
  let shared = 0;
  for (const gram of left) if (right.has(gram)) shared += 1;
  return shared / (left.size + right.size - shared);
}

/** Plan 6.3: "trigramas ≥ 0,6". */
export const SIMILAR_NAME_THRESHOLD = 0.6;

/**
 * The composition as a comparable key: the set of (country, process) pairs,
 * order ignored (plan 6.3). Empty when there are no origins.
 */
export function componentsKey(origins: readonly { countryCode: string; process?: string | null | undefined }[]): string {
  return [...new Set(origins.map((o) => `${o.countryCode}:${o.process ?? ''}`))].sort().join(',');
}

export interface SimilarCandidate {
  id: string;
  name_key: string;
  /** `country:process` pairs joined by commas, in any order (SQL group_concat). */
  components: string | null;
}

export interface Similar {
  id: string;
  reason: 'name' | 'components';
  dismissed: boolean;
}

/**
 * Block 6.2: which candidates of the same roaster look like this coffee, by
 * name (trigram similarity ≥ SIMILAR_NAME_THRESHOLD) or by the same set of
 * components. The API stores them on submit; the admin panel recomputes them.
 */
export function findSimilar(
  nameKey: string,
  components: string,
  candidates: readonly SimilarCandidate[],
  dismissed: ReadonlySet<string>,
  max: number,
): Similar[] {
  const found: Similar[] = [];
  for (const candidate of candidates) {
    const theirs = (candidate.components ?? '').split(',').filter((part) => part.length > 0).sort().join(',');
    const reason =
      trigramSimilarity(nameKey, candidate.name_key) >= SIMILAR_NAME_THRESHOLD
        ? 'name'
        : components !== '' && components === theirs
          ? 'components'
          : null;
    if (reason !== null) found.push({ id: candidate.id, reason, dismissed: dismissed.has(candidate.id) });
    if (found.length >= max) break;
  }
  return found;
}
