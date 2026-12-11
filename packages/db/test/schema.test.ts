/**
 * The catalog schema defends itself (plan 4.2–4.5, Principle 3.3): every
 * CHECK, UNIQUE and foreign key has a case that breaks it, and every query of
 * plan 4.8 uses an index (Principle 1, rule 7).
 */
import { LIMITS, SCHEMA_VERSION, STATES, newUuidV7 } from '@coffee-db/core-ts';
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { CATALOG_QUERIES } from '../src/index.ts';

type Row = Record<string, string | number | null | ArrayBuffer>;

const NOW = 1765184007936;
let clock = NOW;
const id = (): string => newUuidV7((clock += 1));

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.CATALOG_MIGRATIONS);
});

function insert(table: string, row: Row): Promise<D1Result> {
  const keys = Object.keys(row);
  return env.DB.prepare(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`)
    .bind(...Object.values(row))
    .run();
}

async function rejects(promise: Promise<unknown>, kind: 'CHECK' | 'UNIQUE' | 'FOREIGN KEY' | 'NOT NULL'): Promise<void> {
  await expect(promise).rejects.toThrow(new RegExp(`${kind} constraint failed`));
}

function userRow(overrides: Row = {}): Row {
  return { uid: `uid-${clock++}`, created_at: NOW, ...overrides };
}

function roasterRow(overrides: Row = {}): Row {
  return { id: id(), name: 'Nomad Coffee', name_key: 'nomad coffee', created_at: NOW, updated_at: NOW, ...overrides };
}

async function roaster(overrides: Row = {}): Promise<string> {
  const row = roasterRow(overrides);
  await insert('roasters', row);
  return row.id as string;
}

async function user(overrides: Row = {}): Promise<string> {
  const row = userRow(overrides);
  await insert('users', row);
  return row.uid as string;
}

/** A valid coffee row; name_key is unique per call so active coffees never clash. */
async function coffeeRow(overrides: Row = {}): Promise<Row> {
  const roasterId = (overrides.roaster_id as string | undefined) ?? (await roaster());
  const nameKey = (overrides.name_key as string | undefined) ?? `burundi ${clock++}`;
  return {
    id: id(),
    name: 'Burundi',
    roaster_id: roasterId,
    composition: 'singleOrigin',
    created_via: 'app',
    created_at: NOW,
    updated_at: NOW,
    name_key: nameKey,
    dedupe_key: `${roasterId}|${nameKey}`,
    ...overrides,
  };
}

async function coffee(overrides: Row = {}): Promise<string> {
  const row = await coffeeRow(overrides);
  await insert('coffees', row);
  return row.id as string;
}

async function count(sql: string, ...params: (string | number)[]): Promise<number> {
  const row = await env.DB.prepare(sql).bind(...params).first<{ n: number }>();
  return row?.n ?? 0;
}

describe('migration 0002', () => {
  it('creates every table of plan 4.5', async () => {
    const { results } = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all<{
      name: string;
    }>();
    const names = results.map((r) => r.name);
    for (const table of [
      'users', 'roasters', 'coffees', 'coffee_origins', 'coffee_packages', 'barcodes', 'pending_photos',
      'audit_log', 'reports', 'events', 'stats', 'meta', 'settings',
    ]) {
      expect(names).toContain(table);
    }
  });

  it('records the schema version of catalog.json in meta', async () => {
    const row = await env.DB.prepare("SELECT value FROM meta WHERE key = 'schema_version'").first<{ value: string }>();
    expect(Number(row?.value)).toBe(SCHEMA_VERSION);
  });

  it('uses STRICT tables (wrong types are refused)', async () => {
    await expect(insert('users', userRow({ created_at: 'yesterday' }))).rejects.toThrow(/cannot store TEXT/);
  });

  it('accepts a full, valid coffee with all its parts', async () => {
    const uid = await user();
    const coffeeId = await coffee({
      created_by: uid,
      description: 'Washed lot.',
      product_url: 'https://nomadcoffee.es/burundi',
      edition: 'Lote 23',
      limited_edition: 1,
      is_decaf: 1,
      decaf_method: 'swissWater',
      sca_score: 86.5,
      arabica_percent: 100,
      best_for: '["filter"]',
      roaster_notes: '["Red fruits"]',
      certifications: '["organic"]',
      slug: 'nomad-burundi',
      reviewed_by: 'admin',
      reviewed_at: NOW,
    });
    await insert('coffee_origins', { coffee_id: coffeeId, position: 0, country_code: 'BI', altitude_min: 1700, altitude_max: 1900, varieties: '["Red Bourbon"]', percent: 100 });
    await insert('coffee_packages', { coffee_id: coffeeId, position: 0, weight_g: 250, form: 'wholeBean', barcode: '8412345678905' });
    await insert('barcodes', { barcode: '8412345678905', coffee_id: coffeeId });
    await insert('pending_photos', { coffee_id: coffeeId, side: 'front', webp: new Uint8Array([1, 2, 3]).buffer });
    await insert('reports', { id: id(), coffee_id: coffeeId, reason: 'wrongData', created_by: uid, created_at: NOW });
    await insert('events', { id: id(), type: 'coffee_submitted', coffee_id: coffeeId, uid, created_at: NOW });
    expect(await count('SELECT count(*) AS n FROM coffees WHERE id = ?', coffeeId)).toBe(1);
  });
});

describe('ids, dates and yes/no (plan 4.2)', () => {
  it.each(['roasters', 'coffees'])('%s refuses an id that is not a UUID v7', async (table) => {
    const row = table === 'roasters' ? roasterRow({ id: 'not-a-uuid' }) : await coffeeRow({ id: crypto.randomUUID() });
    await rejects(insert(table, row), 'CHECK');
  });

  it.each(['audit_log', 'reports', 'events'])('%s refuses an id that is not a UUID v7', async (table) => {
    const coffeeId = await coffee();
    const rows: Record<string, Row> = {
      audit_log: { id: 'x', admin_uid: 'admin', action: 'approve', created_at: NOW },
      reports: { id: 'x', coffee_id: coffeeId, reason: 'spam', created_at: NOW },
      events: { id: 'x', type: 'coffee_submitted', created_at: NOW },
    };
    await rejects(insert(table, rows[table]!), 'CHECK');
  });

  it.each([
    'has_front_photo', 'has_back_photo', 'limited_edition', 'discontinued', 'is_decaf', 'is_specialty',
  ])('coffees.%s only takes 0 or 1', async (column) => {
    await rejects(insert('coffees', await coffeeRow({ [column]: 2 })), 'CHECK');
  });

  it.each(['notify_by_email', 'banned'])('users.%s only takes 0 or 1', async (column) => {
    await rejects(insert('users', userRow({ [column]: -1 })), 'CHECK');
  });

  it('dates are integers (milliseconds), not text', async () => {
    await expect(insert('roasters', roasterRow({ created_at: '2026-12-08' }))).rejects.toThrow(/cannot store TEXT/);
  });
});

describe('JSON lists (json_valid and maximum length)', () => {
  const lists: [string, number][] = [
    ['best_for', LIMITS.bestFor],
    ['roaster_notes', LIMITS.roasterNotes],
    ['certifications', LIMITS.certifications],
    ['possible_duplicates', LIMITS.possibleDuplicates],
  ];

  it.each(lists)('coffees.%s refuses invalid JSON, a non-list and more than %i items', async (column, max) => {
    await rejects(insert('coffees', await coffeeRow({ [column]: '[oops' })), 'CHECK');
    await rejects(insert('coffees', await coffeeRow({ [column]: '{"a":1}' })), 'CHECK');
    await rejects(insert('coffees', await coffeeRow({ [column]: JSON.stringify(Array(max + 1).fill('x')) })), 'CHECK');
    await insert('coffees', await coffeeRow({ [column]: JSON.stringify(Array(max).fill('x')) }));
  });

  it('coffee_origins.varieties refuses invalid JSON and more than the limit', async () => {
    const coffeeId = await coffee();
    await rejects(insert('coffee_origins', { coffee_id: coffeeId, position: 0, country_code: 'BI', varieties: 'Bourbon' }), 'CHECK');
    const tooMany = JSON.stringify(Array(LIMITS.varieties + 1).fill('Bourbon'));
    await rejects(insert('coffee_origins', { coffee_id: coffeeId, position: 0, country_code: 'BI', varieties: tooMany }), 'CHECK');
  });

  it('audit_log before/after and settings values must be JSON', async () => {
    await rejects(insert('audit_log', { id: id(), admin_uid: 'a', action: 'edit', before: '{x', created_at: NOW }), 'CHECK');
    await rejects(insert('audit_log', { id: id(), admin_uid: 'a', action: 'edit', after: 'nope', created_at: NOW }), 'CHECK');
    await rejects(insert('settings', { key: 'lockdown', value: 'on', updated_at: NOW }), 'CHECK');
    await insert('settings', { key: 'lockdown', value: 'false', updated_at: NOW });
  });
});

describe('text limits match catalog.json', () => {
  const coffeeTexts: [string, number][] = [
    ['name', LIMITS.name],
    ['description', LIMITS.description],
    ['edition', LIMITS.edition],
    ['importer', LIMITS.importer],
  ];

  it.each(coffeeTexts)('coffees.%s takes %i characters and no more', async (column, max) => {
    await insert('coffees', await coffeeRow({ [column]: 'x'.repeat(max) }));
    await rejects(insert('coffees', await coffeeRow({ [column]: 'x'.repeat(max + 1) })), 'CHECK');
  });

  it('coffees.description cannot grow past the limit on update either', async () => {
    const row = await coffeeRow({ description: 'Short.' });
    await insert('coffees', row);
    await rejects(
      env.DB.prepare('UPDATE coffees SET description = ? WHERE id = ?')
        .bind('x'.repeat(LIMITS.description + 1), row.id)
        .run(),
      'CHECK',
    );
  });

  it('coffees.name cannot be blank', async () => {
    await rejects(insert('coffees', await coffeeRow({ name: '   ' })), 'CHECK');
  });

  const originTexts: [string, number][] = [
    ['region', LIMITS.region],
    ['producer', LIMITS.producer],
    ['washing_station', LIMITS.washingStation],
    ['harvest', LIMITS.harvest],
    ['process_detail', LIMITS.processDetail],
  ];

  it.each(originTexts)('coffee_origins.%s takes %i characters and no more', async (column, max) => {
    const coffeeId = await coffee();
    await insert('coffee_origins', { coffee_id: coffeeId, position: 0, country_code: 'BI', [column]: 'x'.repeat(max) });
    await rejects(
      insert('coffee_origins', { coffee_id: coffeeId, position: 1, country_code: 'BI', [column]: 'x'.repeat(max + 1) }),
      'CHECK',
    );
  });

  it('roasters.name takes the limit and is never blank', async () => {
    await insert('roasters', roasterRow({ name: 'x'.repeat(LIMITS.roasterName) }));
    await rejects(insert('roasters', roasterRow({ name: 'x'.repeat(LIMITS.roasterName + 1) })), 'CHECK');
    await rejects(insert('roasters', roasterRow({ name: '' })), 'CHECK');
    await rejects(insert('roasters', roasterRow({ name_key: '' })), 'CHECK');
  });

  it('reports.text takes the limit and no more', async () => {
    const coffeeId = await coffee();
    await insert('reports', { id: id(), coffee_id: coffeeId, reason: 'other', text: 'x'.repeat(LIMITS.reportText), created_at: NOW });
    await rejects(
      insert('reports', { id: id(), coffee_id: coffeeId, reason: 'other', text: 'x'.repeat(LIMITS.reportText + 1), created_at: NOW }),
      'CHECK',
    );
  });

  it('URLs are https only and within the limit', async () => {
    await rejects(insert('coffees', await coffeeRow({ product_url: 'http://nomad.es' })), 'CHECK');
    await rejects(insert('coffees', await coffeeRow({ product_url: 'javascript:alert(1)' })), 'CHECK');
    await rejects(insert('coffees', await coffeeRow({ product_url: `https://${'x'.repeat(LIMITS.url)}` })), 'CHECK');
    await rejects(insert('roasters', roasterRow({ website: 'ftp://nomad.es' })), 'CHECK');
    await insert('roasters', roasterRow({ website: 'https://nomadcoffee.es' }));
  });

  it('country codes are two upper-case letters', async () => {
    await rejects(insert('roasters', roasterRow({ country_code: 'es' })), 'CHECK');
    await rejects(insert('roasters', roasterRow({ country_code: 'ESP' })), 'CHECK');
    const coffeeId = await coffee();
    await rejects(insert('coffee_origins', { coffee_id: coffeeId, position: 0, country_code: 'bi' }), 'CHECK');
  });

  it('short keys have a length limit', async () => {
    await rejects(insert('stats', { key: '', value: 0, updated_at: NOW }), 'CHECK');
    await rejects(insert('settings', { key: 'x'.repeat(61), value: '1', updated_at: NOW }), 'CHECK');
    await rejects(insert('events', { id: id(), type: '', created_at: NOW }), 'CHECK');
    await rejects(insert('audit_log', { id: id(), admin_uid: '', action: 'edit', created_at: NOW }), 'CHECK');
    await rejects(insert('audit_log', { id: id(), admin_uid: 'a', action: 'x'.repeat(41), created_at: NOW }), 'CHECK');
    await rejects(insert('users', userRow({ uid: '' })), 'CHECK');
    await rejects(insert('coffees', await coffeeRow({ slug: '' })), 'CHECK');
  });
});

describe('states match catalog.json (the only enums the DB checks)', () => {
  it('coffees.status takes every state and nothing else', async () => {
    const target = await coffee();
    for (const status of STATES.coffeeStatus) {
      await insert('coffees', await coffeeRow({ status, merged_into: status === 'merged' ? target : null }));
    }
    await rejects(insert('coffees', await coffeeRow({ status: 'verified' })), 'CHECK');
  });

  it('roasters.status takes every state and nothing else', async () => {
    const target = await roaster();
    for (const status of STATES.roasterStatus) {
      await insert('roasters', roasterRow({ status, merged_into: status === 'merged' ? target : null }));
    }
    await rejects(insert('roasters', roasterRow({ status: 'rejected' })), 'CHECK');
  });

  it('coffees.created_via takes every origin and nothing else', async () => {
    for (const via of STATES.createdVia) await insert('coffees', await coffeeRow({ created_via: via }));
    await rejects(insert('coffees', await coffeeRow({ created_via: 'email' })), 'CHECK');
  });

  it('pending_photos.side is front or back', async () => {
    const coffeeId = await coffee();
    for (const side of STATES.photoSide) {
      await insert('pending_photos', { coffee_id: coffeeId, side, webp: new Uint8Array([1]).buffer });
    }
    await rejects(insert('pending_photos', { coffee_id: coffeeId, side: 'top', webp: new Uint8Array([1]).buffer }), 'CHECK');
  });

  it('reports take every reason and status, and nothing else', async () => {
    const coffeeId = await coffee();
    for (const reason of STATES.reportReason) {
      for (const status of STATES.reportStatus) {
        await insert('reports', { id: id(), coffee_id: coffeeId, reason, status, created_at: NOW });
      }
    }
    await rejects(insert('reports', { id: id(), coffee_id: coffeeId, reason: 'boring', created_at: NOW }), 'CHECK');
    await rejects(insert('reports', { id: id(), coffee_id: coffeeId, reason: 'spam', status: 'closed', created_at: NOW }), 'CHECK');
  });

  it('enums such as roast level are not checked by the DB (additive changes need no migration)', async () => {
    await insert('coffees', await coffeeRow({ roast_level: 'aNewLevel', composition: 'aNewComposition', species: 'x' }));
  });
});

describe('ranges', () => {
  it.each([
    ['sca_score', 79.9], ['sca_score', 100.1], ['arabica_percent', 0], ['arabica_percent', 101],
  ])('coffees.%s refuses %d', async (column, value) => {
    await rejects(insert('coffees', await coffeeRow({ [column]: value })), 'CHECK');
  });

  it('accepts the edges of the ranges', async () => {
    await insert('coffees', await coffeeRow({ sca_score: 80, arabica_percent: 1 }));
    await insert('coffees', await coffeeRow({ sca_score: 100, arabica_percent: 100 }));
  });

  it('a decaf method needs is_decaf', async () => {
    await rejects(insert('coffees', await coffeeRow({ decaf_method: 'swissWater' })), 'CHECK');
  });

  it('reviewed_by and reviewed_at go together', async () => {
    await rejects(insert('coffees', await coffeeRow({ reviewed_by: 'admin' })), 'CHECK');
    await rejects(insert('coffees', await coffeeRow({ reviewed_at: NOW })), 'CHECK');
  });

  it('origins: altitude 0–9000 with min ≤ max, percent 1–100, position 0–9 (max 10)', async () => {
    const coffeeId = await coffee();
    const origin = (row: Row) => insert('coffee_origins', { coffee_id: coffeeId, position: 0, country_code: 'BI', ...row });
    await rejects(origin({ altitude_min: 2000, altitude_max: 1500 }), 'CHECK');
    await rejects(origin({ altitude_min: -1 }), 'CHECK');
    await rejects(origin({ altitude_max: LIMITS.altitudeMax + 1 }), 'CHECK');
    await rejects(origin({ percent: 0 }), 'CHECK');
    await rejects(origin({ percent: 101 }), 'CHECK');
    await rejects(origin({ position: LIMITS.origins }), 'CHECK');
    await rejects(origin({ position: -1 }), 'CHECK');
    await rejects(insert('coffee_origins', { coffee_id: coffeeId, position: 0 }), 'NOT NULL');
    await origin({ position: LIMITS.origins - 1, altitude_min: 1800, altitude_max: 1800 });
  });

  it('packages: weight 1–100000 g, position 0–9 (max 10), form required', async () => {
    const coffeeId = await coffee();
    const pack = (row: Row) => insert('coffee_packages', { coffee_id: coffeeId, position: 0, form: 'wholeBean', ...row });
    await rejects(pack({ weight_g: 0 }), 'CHECK');
    await rejects(pack({ weight_g: LIMITS.weightGMax + 1 }), 'CHECK');
    await rejects(pack({ position: LIMITS.packages }), 'CHECK');
    await rejects(pack({ barcode: '' }), 'CHECK');
    await rejects(insert('coffee_packages', { coffee_id: coffeeId, position: 0 }), 'NOT NULL');
    await pack({ position: LIMITS.packages - 1, weight_g: 1000, barcode: '2000000000008' });
  });

  it('barcodes: 8, 12 or 13 digits, never a shop code starting with 2', async () => {
    const coffeeId = await coffee();
    for (const code of ['1234567', '84123456789055', '84123A5678905', '2000000000008', '20000004']) {
      await rejects(insert('barcodes', { barcode: code, coffee_id: coffeeId }), 'CHECK');
    }
    for (const code of ['96385074', '036000291452', '4006381333931']) {
      await insert('barcodes', { barcode: code, coffee_id: coffeeId });
    }
  });

  it('pending photos: 1 byte to the limit', async () => {
    const coffeeId = await coffee();
    await rejects(insert('pending_photos', { coffee_id: coffeeId, side: 'front', webp: new ArrayBuffer(0) }), 'CHECK');
    await rejects(
      insert('pending_photos', { coffee_id: coffeeId, side: 'front', webp: new ArrayBuffer(LIMITS.photoBytes + 1) }),
      'CHECK',
    );
    await insert('pending_photos', { coffee_id: coffeeId, side: 'back', webp: new ArrayBuffer(LIMITS.photoBytes) });
  });

  it(`users: at most ${LIMITS.pendingPerUser} pending and ${LIMITS.submissionsPerDay} a day (plan 5.8)`, async () => {
    await rejects(insert('users', userRow({ pending_count: LIMITS.pendingPerUser + 1 })), 'CHECK');
    await rejects(insert('users', userRow({ pending_count: -1 })), 'CHECK');
    await rejects(insert('users', userRow({ day_count: LIMITS.submissionsPerDay + 1 })), 'CHECK');
    await rejects(insert('users', userRow({ approved_count: -1 })), 'CHECK');
    await rejects(insert('users', userRow({ day_key: -1 })), 'CHECK');
    await rejects(insert('users', userRow({ accepted_terms_version: 0 })), 'CHECK');
    const uid = await user({ pending_count: LIMITS.pendingPerUser, day_count: LIMITS.submissionsPerDay });
    await rejects(env.DB.prepare('UPDATE users SET pending_count = pending_count + 1 WHERE uid = ?').bind(uid).run(), 'CHECK');
  });

  it('counters never go below 0', async () => {
    await rejects(insert('stats', { key: 'pending', value: -1, updated_at: NOW }), 'CHECK');
    await rejects(insert('roasters', roasterRow({ coffee_count: -1 })), 'CHECK');
  });
});

describe('keys: dedupe_key, merges and UNIQUE', () => {
  it('dedupe_key is always roaster_id|name_key', async () => {
    const roasterId = await roaster();
    await rejects(insert('coffees', await coffeeRow({ roaster_id: roasterId, name_key: 'a', dedupe_key: 'nomad|a' })), 'CHECK');
  });

  it('only one active coffee per roaster + name; rejected, merged and deleted ones do not count', async () => {
    const roasterId = await roaster();
    const same = { roaster_id: roasterId, name_key: 'burundi' };
    const first = await coffee(same);
    await rejects(insert('coffees', await coffeeRow(same)), 'UNIQUE');
    await rejects(insert('coffees', await coffeeRow({ ...same, status: 'approved' })), 'UNIQUE');
    await insert('coffees', await coffeeRow({ ...same, status: 'rejected' }));
    await insert('coffees', await coffeeRow({ ...same, status: 'deleted' }));
    await insert('coffees', await coffeeRow({ ...same, status: 'merged', merged_into: first }));
  });

  it('the same name with another roaster is another coffee', async () => {
    await coffee({ name_key: 'kenya aa' });
    await coffee({ name_key: 'kenya aa' });
  });

  it('two roasters may share a name (identity is the id, not the name)', async () => {
    await roaster({ name: 'Origen', name_key: 'origen', country_code: 'ES' });
    await roaster({ name: 'Origen', name_key: 'origen', country_code: 'MX' });
  });

  it('slug is unique', async () => {
    await coffee({ slug: 'nomad-kenya' });
    await rejects(insert('coffees', await coffeeRow({ slug: 'nomad-kenya' })), 'UNIQUE');
  });

  it('a barcode belongs to one coffee', async () => {
    const a = await coffee();
    const b = await coffee();
    await insert('barcodes', { barcode: '5449000000996', coffee_id: a });
    await rejects(insert('barcodes', { barcode: '5449000000996', coffee_id: b }), 'UNIQUE');
  });

  it('one report per coffee and user', async () => {
    const uid = await user();
    const coffeeId = await coffee();
    await insert('reports', { id: id(), coffee_id: coffeeId, reason: 'spam', created_by: uid, created_at: NOW });
    await rejects(insert('reports', { id: id(), coffee_id: coffeeId, reason: 'other', created_by: uid, created_at: NOW }), 'UNIQUE');
  });

  it('one origin and one package per position, one photo per side', async () => {
    const coffeeId = await coffee();
    await insert('coffee_origins', { coffee_id: coffeeId, position: 0, country_code: 'BI' });
    await rejects(insert('coffee_origins', { coffee_id: coffeeId, position: 0, country_code: 'KE' }), 'UNIQUE');
    await insert('coffee_packages', { coffee_id: coffeeId, position: 0, form: 'ground' });
    await rejects(insert('coffee_packages', { coffee_id: coffeeId, position: 0, form: 'wholeBean' }), 'UNIQUE');
    await insert('pending_photos', { coffee_id: coffeeId, side: 'front', webp: new Uint8Array([1]).buffer });
    await rejects(insert('pending_photos', { coffee_id: coffeeId, side: 'front', webp: new Uint8Array([2]).buffer }), 'UNIQUE');
  });

  it('merged_into is set exactly when merged, and never points at itself', async () => {
    const target = await coffee();
    await rejects(insert('coffees', await coffeeRow({ status: 'merged' })), 'CHECK');
    await rejects(insert('coffees', await coffeeRow({ merged_into: target })), 'CHECK');
    const selfId = id();
    await rejects(insert('coffees', await coffeeRow({ id: selfId, status: 'merged', merged_into: selfId })), 'CHECK');
    const roasterTarget = await roaster();
    await rejects(insert('roasters', roasterRow({ status: 'merged' })), 'CHECK');
    await rejects(insert('roasters', roasterRow({ merged_into: roasterTarget })), 'CHECK');
    const selfRoaster = id();
    await rejects(insert('roasters', roasterRow({ id: selfRoaster, status: 'merged', merged_into: selfRoaster })), 'CHECK');
  });
});

describe('foreign keys', () => {
  it('refuse a coffee with an unknown roaster, author or merge target', async () => {
    const ghostRoaster = id();
    await rejects(
      insert('coffees', await coffeeRow({ roaster_id: ghostRoaster, name_key: 'x', dedupe_key: `${ghostRoaster}|x` })),
      'FOREIGN KEY',
    );
    await rejects(insert('coffees', await coffeeRow({ created_by: 'nobody' })), 'FOREIGN KEY');
    await rejects(insert('coffees', await coffeeRow({ status: 'merged', merged_into: id() })), 'FOREIGN KEY');
    await rejects(insert('roasters', roasterRow({ status: 'merged', merged_into: id() })), 'FOREIGN KEY');
  });

  it.each(['coffee_origins', 'coffee_packages', 'barcodes', 'pending_photos', 'reports', 'events'])(
    '%s refuses an unknown coffee',
    async (table) => {
      const ghost = id();
      const rows: Record<string, Row> = {
        coffee_origins: { coffee_id: ghost, position: 0, country_code: 'BI' },
        coffee_packages: { coffee_id: ghost, position: 0, form: 'ground' },
        barcodes: { barcode: '12345670', coffee_id: ghost },
        pending_photos: { coffee_id: ghost, side: 'front', webp: new Uint8Array([1]).buffer },
        reports: { id: id(), coffee_id: ghost, reason: 'spam', created_at: NOW },
        events: { id: id(), type: 'coffee_submitted', coffee_id: ghost, created_at: NOW },
      };
      await rejects(insert(table, rows[table]!), 'FOREIGN KEY');
    },
  );

  it('reports and events refuse an unknown user', async () => {
    const coffeeId = await coffee();
    await rejects(insert('reports', { id: id(), coffee_id: coffeeId, reason: 'spam', created_by: 'nobody', created_at: NOW }), 'FOREIGN KEY');
    await rejects(insert('events', { id: id(), type: 'coffee_approved', uid: 'nobody', created_at: NOW }), 'FOREIGN KEY');
  });

  it('deleting a coffee deletes its parts (ON DELETE CASCADE)', async () => {
    const uid = await user();
    const coffeeId = await coffee({ status: 'rejected' });
    await insert('coffee_origins', { coffee_id: coffeeId, position: 0, country_code: 'BI' });
    await insert('coffee_packages', { coffee_id: coffeeId, position: 0, form: 'ground' });
    await insert('barcodes', { barcode: '0012345678905', coffee_id: coffeeId });
    await insert('pending_photos', { coffee_id: coffeeId, side: 'front', webp: new Uint8Array([1]).buffer });
    await insert('reports', { id: id(), coffee_id: coffeeId, reason: 'spam', created_by: uid, created_at: NOW });
    await insert('events', { id: id(), type: 'coffee_rejected', coffee_id: coffeeId, uid, created_at: NOW });
    await env.DB.prepare('DELETE FROM coffees WHERE id = ?').bind(coffeeId).run();
    for (const table of ['coffee_origins', 'coffee_packages', 'barcodes', 'pending_photos', 'reports', 'events']) {
      expect(await count(`SELECT count(*) AS n FROM ${table} WHERE coffee_id = ?`, coffeeId), table).toBe(0);
    }
  });

  it('deleting a user keeps their coffees and reports without an author (decision 22)', async () => {
    const uid = await user();
    const coffeeId = await coffee({ created_by: uid });
    const reportId = id();
    await insert('reports', { id: reportId, coffee_id: coffeeId, reason: 'spam', created_by: uid, created_at: NOW });
    await insert('events', { id: id(), type: 'coffee_approved', uid, created_at: NOW });
    await env.DB.prepare('DELETE FROM users WHERE uid = ?').bind(uid).run();
    expect(await count('SELECT count(*) AS n FROM coffees WHERE id = ? AND created_by IS NULL', coffeeId)).toBe(1);
    expect(await count('SELECT count(*) AS n FROM reports WHERE id = ? AND created_by IS NULL', reportId)).toBe(1);
    expect(await count('SELECT count(*) AS n FROM events WHERE uid = ?', uid)).toBe(0);
  });

  it('a roaster with coffees cannot be deleted; one without can (plan 4.4)', async () => {
    const roasterId = await roaster();
    const coffeeId = await coffee({ roaster_id: roasterId });
    await rejects(env.DB.prepare('DELETE FROM roasters WHERE id = ?').bind(roasterId).run(), 'FOREIGN KEY');
    await env.DB.prepare('DELETE FROM coffees WHERE id = ?').bind(coffeeId).run();
    await env.DB.prepare('DELETE FROM roasters WHERE id = ?').bind(roasterId).run();
  });

  it('a coffee or roaster others were merged into cannot be deleted', async () => {
    const good = await coffee();
    await coffee({ status: 'merged', merged_into: good });
    await rejects(env.DB.prepare('DELETE FROM coffees WHERE id = ?').bind(good).run(), 'FOREIGN KEY');
    const goodRoaster = await roaster();
    await roaster({ status: 'merged', merged_into: goodRoaster });
    await rejects(env.DB.prepare('DELETE FROM roasters WHERE id = ?').bind(goodRoaster).run(), 'FOREIGN KEY');
  });

  it('the audit log keeps its rows when the coffee is gone (no foreign key)', async () => {
    await insert('audit_log', { id: id(), admin_uid: 'admin', action: 'delete', coffee_id: id(), roaster_id: id(), created_at: NOW });
  });
});

describe('indexes (plan 4.8): no query walks a whole table', () => {
  it.each(Object.entries(CATALOG_QUERIES))('%s', async (_name, sql) => {
    const params = Array.from({ length: (sql.match(/\?/g) ?? []).length }, () => 'x');
    const plan = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...params).all<{ detail: string }>();
    const details = plan.results.map((row) => row.detail).join('\n');
    expect(details).not.toMatch(/\bSCAN\b/);
    expect(details).not.toMatch(/AUTOMATIC/);
  });

  it('every multi-row query has a LIMIT', () => {
    for (const sql of Object.values(CATALOG_QUERIES)) expect(sql).toMatch(/\bLIMIT\b/);
  });

  it('every ON DELETE lookup uses an index (no SCAN when deleting a user, coffee or roaster)', async () => {
    for (const sql of [
      'SELECT 1 FROM coffees WHERE created_by = ?',
      'SELECT 1 FROM coffees WHERE roaster_id = ?',
      'SELECT 1 FROM coffees WHERE merged_into = ?',
      'SELECT 1 FROM roasters WHERE merged_into = ?',
      'SELECT 1 FROM barcodes WHERE coffee_id = ?',
      'SELECT 1 FROM reports WHERE coffee_id = ?',
      'SELECT 1 FROM reports WHERE created_by = ?',
      'SELECT 1 FROM events WHERE coffee_id = ?',
      'SELECT 1 FROM events WHERE uid = ?',
      'SELECT 1 FROM coffee_origins WHERE coffee_id = ?',
      'SELECT 1 FROM coffee_packages WHERE coffee_id = ?',
      'SELECT 1 FROM pending_photos WHERE coffee_id = ?',
    ]) {
      const plan = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind('x').all<{ detail: string }>();
      expect(plan.results.map((r) => r.detail).join('\n'), sql).not.toMatch(/\bSCAN\b/);
    }
  });
});
