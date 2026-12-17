/**
 * What a client may send for a coffee (plan 4.4, Principle 3.3): a strict
 * whitelist built from catalog.json. Control fields (status, author, dates,
 * keys, review, merge, photo flags) are not here: the API sets them.
 */
import { z } from 'zod';
import { COUNTRY_CODES, LIMITS, enumValues, type EnumName } from './catalog.ts';
import { UUID_V7 } from './ids.ts';

const L = LIMITS;

export const uuidV7Schema = z.string().regex(UUID_V7, 'Expected a lower-case UUID v7');

export const enumOf = <K extends EnumName>(name: K) => z.enum(enumValues(name));

/** Trimmed text of 1..max characters. */
const text = (max: number) => z.string().trim().min(1).max(max);

const httpsUrl = z.url({ protocol: /^https$/, hostname: z.regexes.domain }).max(L.url);

/** A list without repeated items. */
function uniqueList<T extends z.ZodType<string>>(item: T, max: number) {
  return z
    .array(item)
    .max(max)
    .refine((list) => new Set(list).size === list.length, 'Repeated items')
    .default([]);
}

export const roasterRefSchema = z.union([
  z.strictObject({ id: uuidV7Schema }),
  z.strictObject({ name: text(L.roasterName) }),
]);

export const packageSchema = z.strictObject({
  weightG: z.int().min(1).max(L.weightGMax).optional(),
  form: enumOf('form'),
  // As printed on the bag; only valid GTINs also go into `barcodes`.
  barcode: z.string().regex(/^\d{6,14}$/).optional(),
});

const altitude = z.int().min(0).max(L.altitudeMax);

export const originSchema = z
  .strictObject({
    countryCode: z.enum(COUNTRY_CODES),
    region: text(L.region).optional(),
    producer: text(L.producer).optional(),
    washingStation: text(L.washingStation).optional(),
    altitudeMin: altitude.optional(),
    altitudeMax: altitude.optional(),
    varieties: uniqueList(text(L.listItem), L.varieties),
    harvest: text(L.harvest).optional(),
    process: enumOf('process').optional(),
    processDetail: text(L.processDetail).optional(),
    percent: z.int().min(1).max(100).optional(),
  })
  .refine(
    (o) => o.altitudeMin === undefined || o.altitudeMax === undefined || o.altitudeMin <= o.altitudeMax,
    { message: 'altitudeMin is above altitudeMax', path: ['altitudeMin'] },
  );

export const coffeeSubmissionSchema = z
  .strictObject({
    id: uuidV7Schema,
    // Identity
    name: text(L.name),
    roaster: roasterRefSchema,
    packages: z.array(packageSchema).max(L.packages).default([]),
    description: text(L.description).optional(),
    productUrl: httpsUrl.optional(),
    edition: text(L.edition).optional(),
    limitedEdition: z.boolean().default(false),
    discontinued: z.boolean().default(false),
    // Composition
    composition: enumOf('composition'),
    origins: z.array(originSchema).max(L.origins).default([]),
    importer: text(L.importer).optional(),
    // In the cup
    roastLevel: enumOf('roastLevel').optional(),
    bestFor: uniqueList(enumOf('bestFor'), L.bestFor),
    species: enumOf('species').optional(),
    arabicaPercent: z.int().min(1).max(100).optional(),
    isDecaf: z.boolean().default(false),
    decafMethod: enumOf('decafMethod').optional(),
    // Quality and profile
    isSpecialty: z.boolean().default(false),
    scaScore: z.number().min(80).max(100).optional(),
    roasterNotes: uniqueList(text(L.listItem), L.roasterNotes),
    certifications: uniqueList(enumOf('certification'), L.certifications),
    // Plan 6.3: similar coffees the user saw and said "No, it's another coffee".
    dismissedDuplicates: uniqueList(uuidV7Schema, 20),
  })
  .superRefine((coffee, ctx) => {
    const percent = coffee.origins.reduce((sum, o) => sum + (o.percent ?? 0), 0);
    if (percent > 100) {
      ctx.addIssue({ code: 'custom', message: 'Origin percentages add up to more than 100', path: ['origins'] });
    }
    if (coffee.decafMethod !== undefined && !coffee.isDecaf) {
      ctx.addIssue({ code: 'custom', message: 'decafMethod needs isDecaf', path: ['decafMethod'] });
    }
  });

export type CoffeeSubmission = z.output<typeof coffeeSubmissionSchema>;
export type CoffeeSubmissionInput = z.input<typeof coffeeSubmissionSchema>;
