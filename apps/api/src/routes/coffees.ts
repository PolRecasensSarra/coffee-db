import { isAdminUid } from '@coffee-db/auth';
import {
  LIMITS,
  PHOTO_MAX_SIDE,
  SIMILAR_NAME_THRESHOLD,
  coffeeNameKey,
  coffeeSubmissionSchema,
  componentsKey,
  dedupeKey,
  isCatalogBarcode,
  newUuidV7,
  readWebpInfo,
  roasterNameKey,
  trigramSimilarity,
  uuidV7Time,
  type CoffeeSubmission,
} from '@coffee-db/core-ts';
import { CATALOG_QUERIES, CATALOG_WRITES, STAT_KEYS, constraintOf, utcDayKey, type Query } from '@coffee-db/db';
import { ApiError, forbidden, invalid } from '../errors.ts';
import { describeIssues, readBody, tokenOf, type Ctx } from '../pipeline.ts';

/**
 * POST /v1/coffees (block 5.4): one multipart request with the coffee as
 * JSON (`coffee`) and up to two WebP photos (`front`, `back`).
 *
 * The id (`catalog_id`, UUID v7 made by the phone) is the idempotency key: a
 * retry by the same author answers 200 with the current state; the same id
 * from someone else is a 409, never a retry. The API recomputes every key
 * (a client cannot send them), resolves the roaster, checks exact duplicates
 * (barcode or roaster + name: 409 with the existing coffee) and stores the
 * similar ones for the admin. Everything is written in one batch: if a
 * UNIQUE (a simultaneous twin) or a CHECK of `users` (30 pending, 20 a day)
 * stops it, nothing is written.
 */

const MIN_SECONDS_BETWEEN = 30;
const FUTURE_SKEW_MS = 60_000;
const SIDES = ['front', 'back'] as const;
type Side = (typeof SIDES)[number];

interface Parsed {
  coffee: CoffeeSubmission;
  photos: Partial<Record<Side, Uint8Array>>;
}

async function readSubmission(c: Ctx): Promise<Parsed> {
  const type = c.req.header('Content-Type') ?? '';
  if (!/^multipart\/form-data;/i.test(type)) throw new ApiError(415, 'invalid', 'Send multipart/form-data.');
  const bytes = await readBody(c);
  let form: FormData;
  try {
    form = await new Request('https://form.local/', { method: 'POST', headers: { 'Content-Type': type }, body: bytes }).formData();
  } catch {
    throw invalid('The form is not valid.');
  }
  const names = [...form.keys()];
  for (const name of names) {
    if (name !== 'coffee' && name !== 'front' && name !== 'back') throw invalid('Only coffee, front and back are allowed.');
    if (form.getAll(name).length !== 1) throw invalid('Each part only once.');
  }
  const raw = form.get('coffee');
  if (raw === null) throw invalid('Check these fields: coffee.');
  let json: unknown;
  try {
    json = JSON.parse(typeof raw === 'string' ? raw : await raw.text());
  } catch {
    throw invalid('The coffee is not valid JSON.');
  }
  const parsed = coffeeSubmissionSchema.safeParse(json);
  if (!parsed.success) throw invalid(describeIssues(parsed.error));

  const photos: Partial<Record<Side, Uint8Array>> = {};
  for (const side of SIDES) {
    const part = form.get(side);
    if (part === null) continue;
    if (typeof part === 'string') throw invalid(`The ${side} photo must be a file.`);
    const data = new Uint8Array(await part.arrayBuffer());
    if (data.byteLength > LIMITS.photoBytes) throw new ApiError(413, 'tooLarge', `The ${side} photo is larger than 120 KB.`);
    const info = readWebpInfo(data);
    if (info === null) throw invalid(`The ${side} photo is not a WebP image.`);
    if (info.width > PHOTO_MAX_SIDE || info.height > PHOTO_MAX_SIDE) {
      throw invalid(`The ${side} photo is larger than ${PHOTO_MAX_SIDE} px.`);
    }
    photos[side] = data;
  }
  return { coffee: parsed.data, photos };
}

interface OwnerRow {
  id: string;
  created_by: string | null;
  status: string;
  merged_into: string | null;
}
interface UserRow {
  banned: number;
  pending_count: number;
  day_key: number;
  day_count: number;
  last_submit_at: number | null;
}
interface RoasterRow {
  id: string;
  name: string;
  status: string;
  merged_into: string | null;
}
interface TakenRow {
  barcode: string;
  coffee_id: string;
  name: string;
  status: string;
}
interface CandidateRow {
  id: string;
  name: string;
  name_key: string;
  status: string;
  components: string | null;
}

/** A retry of my own submission: the state as it is now. */
function retryAnswer(c: Ctx, row: OwnerRow) {
  return c.json({ id: row.id, status: row.status, mergedInto: row.merged_into }, 200);
}

function duplicate(existing: { id: string; name: string; status: string }, message: string): ApiError {
  return new ApiError(409, 'duplicate', message, { existing: { id: existing.id, name: existing.name, status: existing.status } });
}

const OCCUPIED = new ApiError(409, 'duplicate', 'This id belongs to another coffee.');

export async function postCoffee(c: Ctx, now: number) {
  const { uid } = tokenOf(c);
  const db = c.get('db');
  const { coffee, photos } = await readSubmission(c);

  // Part 0-B: a v7 id whose time is not in the future (it would sort last on purpose).
  if (uuidV7Time(coffee.id) > now + FUTURE_SKEW_MS) throw invalid('The coffee id comes from the future.');

  const barcodes = [...new Set(coffee.packages.flatMap((p) => (p.barcode !== undefined && isCatalogBarcode(p.barcode) ? [p.barcode] : [])))];
  const slots = Array.from({ length: 10 }, (_, i) => barcodes[i] ?? null);
  const typedRoaster = 'name' in coffee.roaster ? coffee.roaster.name : null;
  const typedKey = typedRoaster === null ? null : roasterNameKey(typedRoaster);
  if (typedKey === '') throw invalid('The roaster name needs letters or digits.');

  // Step 4, first round trip: the id, the user, the roaster and the barcodes.
  const [owners, users, roasters, taken] = (await db.batch(
    [
      { sql: CATALOG_QUERIES.coffeeOwner, params: [coffee.id] },
      { sql: CATALOG_QUERIES.userByUid, params: [uid] },
      typedKey === null
        ? { sql: CATALOG_QUERIES.roasterById, params: [(coffee.roaster as { id: string }).id] }
        : { sql: CATALOG_QUERIES.roasterByNameKey, params: [typedKey] },
      { sql: CATALOG_QUERIES.barcodesTaken, params: slots },
    ],
    { idempotent: true },
  )) as unknown as [OwnerRow[], UserRow[], RoasterRow[], TakenRow[]];

  const owner = owners[0];
  if (owner !== undefined) {
    if (owner.created_by === uid) return retryAnswer(c, owner);
    throw OCCUPIED;
  }

  const user = users[0];
  const admin = isAdminUid(uid, c.env.ADMIN_UIDS);
  if (user?.banned === 1) throw forbidden('Your account cannot add coffees.');
  const today = utcDayKey(now);
  if (!admin && user !== undefined) {
    const limited = (message: string) => new ApiError(429, 'rateLimited', message);
    if (user.last_submit_at !== null && now - user.last_submit_at < MIN_SECONDS_BETWEEN * 1000) {
      throw limited('Wait a few seconds before adding another coffee.');
    }
    if (user.pending_count >= LIMITS.pendingPerUser) throw limited('You have too many coffees waiting for review.');
    if (user.day_key === today && user.day_count >= LIMITS.submissionsPerDay) throw limited('You added the most coffees for today.');
  }

  // Step 3: the roaster (chosen id, same name_key, or a new pending one).
  let roaster: { id: string; name: string; isNew: boolean };
  const found = roasters[0];
  if (typedRoaster === null) {
    if (found === undefined) throw invalid('Check these fields: roaster.');
    roaster = { id: found.merged_into ?? found.id, name: found.name, isNew: false };
  } else if (found !== undefined) {
    roaster = { id: found.id, name: found.name, isNew: false };
  } else {
    roaster = { id: newUuidV7(now), name: typedRoaster, isNew: true };
  }

  const nameKey = coffeeNameKey(coffee.name, roaster.name);
  if (nameKey === '') throw invalid('The coffee name needs letters or digits.');
  const key = dedupeKey(roaster.id, nameKey);

  const firstTaken = taken[0];
  if (firstTaken !== undefined) {
    throw duplicate({ id: firstTaken.coffee_id, name: firstTaken.name, status: firstTaken.status }, 'A coffee with this barcode already exists.');
  }

  // Steps 4–5, second round trip: exact duplicate and similar ones of the same roaster.
  const possible: { id: string; reason: 'name' | 'components'; dismissed: boolean }[] = [];
  if (!roaster.isNew) {
    const [exact, candidates] = (await db.batch(
      [
        { sql: CATALOG_QUERIES.exactDuplicate, params: [key] },
        { sql: CATALOG_QUERIES.sameRoasterCandidates, params: [roaster.id] },
      ],
      { idempotent: true },
    )) as unknown as [{ id: string; name: string; status: string }[], CandidateRow[]];
    const twin = exact[0];
    if (twin !== undefined) throw duplicate(twin, 'This coffee already exists.');

    const mine = componentsKey(coffee.origins);
    const dismissed = new Set(coffee.dismissedDuplicates);
    for (const candidate of candidates) {
      const theirs = (candidate.components ?? '').split(',').filter((part) => part.length > 0).sort().join(',');
      const reason =
        trigramSimilarity(nameKey, candidate.name_key) >= SIMILAR_NAME_THRESHOLD
          ? 'name'
          : mine !== '' && mine === theirs
            ? 'components'
            : null;
      if (reason !== null) possible.push({ id: candidate.id, reason, dismissed: dismissed.has(candidate.id) });
      if (possible.length >= LIMITS.possibleDuplicates) break;
    }
  }

  // Step 6: one batch.
  const appId = c.get('appId');
  const createdVia = appId !== null && appId.includes(':web:') ? 'web' : 'app';
  const stats: Record<string, number> = { [STAT_KEYS.coffees('pending')]: 1, [STAT_KEYS.submissionsOn(today)]: 1 };
  if (roaster.isNew) stats[STAT_KEYS.roastersPending] = 1;
  const bool = (value: boolean) => (value ? 1 : 0);
  const writes: Query[] = [
    { sql: CATALOG_WRITES.ensureUser, params: [uid, now] },
    roaster.isNew
      ? { sql: CATALOG_WRITES.insertPendingRoaster, params: [roaster.id, roaster.name, roasterNameKey(roaster.name), now] }
      : { sql: CATALOG_WRITES.countRoasterCoffee, params: [now, roaster.id] },
    {
      sql: CATALOG_WRITES.insertSubmittedCoffee,
      params: [
        coffee.id,
        coffee.name,
        roaster.id,
        coffee.description ?? null,
        coffee.productUrl ?? null,
        bool(photos.front !== undefined),
        bool(photos.back !== undefined),
        coffee.edition ?? null,
        bool(coffee.limitedEdition),
        bool(coffee.discontinued),
        coffee.composition,
        coffee.importer ?? null,
        coffee.roastLevel ?? null,
        JSON.stringify(coffee.bestFor),
        coffee.species ?? null,
        coffee.arabicaPercent ?? null,
        bool(coffee.isDecaf),
        coffee.decafMethod ?? null,
        bool(coffee.isSpecialty),
        coffee.scaScore ?? null,
        JSON.stringify(coffee.roasterNotes),
        JSON.stringify(coffee.certifications),
        uid,
        createdVia,
        now,
        JSON.stringify(possible),
        nameKey,
        key,
      ],
    },
  ];
  if (coffee.origins.length > 0) writes.push({ sql: CATALOG_WRITES.insertOrigins, params: [coffee.id, JSON.stringify(coffee.origins)] });
  if (coffee.packages.length > 0) writes.push({ sql: CATALOG_WRITES.insertPackages, params: [coffee.id, JSON.stringify(coffee.packages)] });
  if (barcodes.length > 0) writes.push({ sql: CATALOG_WRITES.insertBarcodes, params: [coffee.id, JSON.stringify(barcodes)] });
  for (const side of SIDES) {
    const photo = photos[side];
    if (photo !== undefined) writes.push({ sql: CATALOG_WRITES.insertPendingPhoto, params: [coffee.id, side, photo] });
  }
  // Block 13: an admin's "Upload several" has no daily limits.
  if (!admin) writes.push({ sql: CATALOG_WRITES.countSubmission, params: [today, now, uid] });
  writes.push(
    { sql: CATALOG_WRITES.bumpStats, params: [JSON.stringify(stats), now] },
    { sql: CATALOG_WRITES.touchLastChange, params: [String(now), now] },
    { sql: CATALOG_WRITES.insertEvent, params: [newUuidV7(now), 'coffee_submitted', coffee.id, uid, now] },
  );

  try {
    await db.batch(writes, { idempotent: true });
  } catch (error) {
    const rule = constraintOf(error);
    if (rule?.kind === 'unique') {
      // Either the same id won a race (a twin request, or our own first
      // attempt did commit before a transient error), or a twin coffee
      // took the barcode or the name. SQLite may name either index first.
      const again = await db.first<OwnerRow>({ sql: CATALOG_QUERIES.coffeeOwner, params: [coffee.id] });
      if (again !== null) {
        if (again.created_by === uid) return retryAnswer(c, again);
        throw OCCUPIED;
      }
      throw new ApiError(409, 'duplicate', 'This coffee already exists.');
    }
    if (rule?.kind === 'check' && /pending_count|day_count/.test(rule.detail)) {
      throw new ApiError(429, 'rateLimited', 'You added the most coffees allowed for now.');
    }
    throw error;
  }
  return c.json({ id: coffee.id, status: 'pending' }, 201);
}
