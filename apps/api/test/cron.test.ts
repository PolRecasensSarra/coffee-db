/**
 * The cron (block 7): real local D1, fake clock and fake fetch (GitHub and the
 * analytics API).
 */
import { env } from 'cloudflare:workers';
import { TOMBSTONE_MS } from '@coffee-db/db';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { isoWeek, runCron, type CronState } from '../src/cron.ts';
import type { Env } from '../src/app.ts';
import { libraryRows, librarySql, migrate, row, sql } from './helpers.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Monday 2026-12-07 10:00 UTC. */
const MONDAY = Date.UTC(2026, 11, 7, 10);
const SUNDAY = Date.UTC(2026, 11, 13, 10);

let privateKey: string;
let errors: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  await migrate();
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const der = new Uint8Array((await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer);
  privateKey = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----\n`;
});

beforeEach(async () => {
  await sql("DELETE FROM meta WHERE key NOT IN ('database', 'schema_version')");
  for (const table of ['settings', 'events', 'reports', 'coffees', 'roasters', 'audit_log', 'stats']) await sql(`DELETE FROM ${table}`);
  await librarySql('DELETE FROM items');
  await librarySql('DELETE FROM sync_usage');
  vi.restoreAllMocks();
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  errors = vi.spyOn(console, 'error').mockImplementation(() => {});
});

interface Fake {
  workflows: Array<{ workflow: string; inputs: Record<string, string> }>;
  fetches: number;
  fetcher: (input: string, init?: RequestInit) => Promise<Response>;
}

function fake(options: { dispatchStatus?: number; analytics?: unknown } = {}): Fake {
  const f: Fake = {
    workflows: [],
    fetches: 0,
    fetcher: async (input, init) => {
      f.fetches += 1;
      if (input.endsWith('/graphql')) return Response.json(options.analytics ?? analytics(0));
      if (input.endsWith('/access_tokens')) return Response.json({ token: 'installation-token' }, { status: 201 });
      const status = options.dispatchStatus ?? 204;
      if (status === 204) {
        const workflow = /workflows\/([^/]+)\/dispatches/.exec(input)?.[1] ?? '';
        f.workflows.push({ workflow, inputs: (JSON.parse(String(init?.body)) as { inputs: Record<string, string> }).inputs });
      }
      return new Response(null, { status });
    },
  };
  return f;
}

function analytics(requests: number, rowsRead = 0, rowsWritten = 0, bytes = 0) {
  return {
    data: {
      viewer: {
        accounts: [
          {
            workersInvocationsAdaptive: [{ sum: { requests } }],
            d1AnalyticsAdaptiveGroups: [{ sum: { rowsRead, rowsWritten } }],
            d1StorageAdaptiveGroups: [{ max: { databaseSizeBytes: bytes } }, { max: { databaseSizeBytes: 10 } }],
          },
        ],
      },
    },
    errors: null,
  };
}

interface Used {
  queries: number;
  read: number;
  written: number;
}

/** A D1 binding that adds up what each statement reports. */
function counting(d1: D1Database, used: Used): D1Database {
  const track = <T extends D1Result>(result: T): T => {
    used.queries += 1;
    used.read += result.meta.rows_read ?? 0;
    used.written += result.meta.rows_written ?? 0;
    return result;
  };
  const real = new WeakMap<object, D1PreparedStatement>();
  const wrap = (statement: D1PreparedStatement): D1PreparedStatement => {
    const wrapped = {
      bind: (...params: unknown[]) => wrap(statement.bind(...params)),
      all: async () => track(await statement.all()),
      run: async () => track(await statement.run()),
    } as unknown as D1PreparedStatement;
    real.set(wrapped, statement);
    return wrapped;
  };
  return {
    prepare: (text: string) => wrap(d1.prepare(text)),
    batch: async (statements: D1PreparedStatement[]) => (await d1.batch(statements.map((s) => real.get(s) as D1PreparedStatement))).map(track),
  } as unknown as D1Database;
}

function cronEnv(change: Partial<Env> = {}) {
  const used: Used = { queries: 0, read: 0, written: 0 };
  const testEnv: Env = {
    ...(env as unknown as Env),
    ENV: 'dev',
    DB: counting(env.DB, used),
    LIBRARY: counting(env.LIBRARY, used),
    GITHUB_REPOSITORY: 'PolRecasensSarra/coffee-db',
    GITHUB_APP_ID: '12345',
    GITHUB_APP_INSTALLATION_ID: '678',
    GITHUB_APP_PRIVATE_KEY: privateKey,
    CRON_JOBS: 'publish,daily',
    NOTIFY_EVENTS: 'false',
    PUBLISH_MIN_INTERVAL_MIN: '15',
    CF_ACCOUNT_ID: 'account',
    CF_ANALYTICS_TOKEN: undefined,
    ...change,
  };
  return { env: testEnv, used };
}

async function setMeta(key: string, value: unknown): Promise<void> {
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  await sql('INSERT INTO meta (key, value, updated_at) VALUES (?1, ?2, 1) ON CONFLICT (key) DO UPDATE SET value = ?2', key, text);
}

async function cronState(): Promise<CronState> {
  return JSON.parse((await row<{ value: string }>("SELECT value FROM meta WHERE key = 'cron'"))?.value ?? '{}') as CronState;
}

/** A state where nothing is due at `now`. */
async function settled(now: number, change: CronState = {}): Promise<void> {
  const today = Math.floor(now / DAY);
  await setMeta('cron', { lastRunAt: now - 10 * MINUTE, dailyDay: today, popularDay: today, cleanupDay: today, weekKey: isoWeek(now), healthAt: now - 10 * MINUTE, ...change });
}

async function changed(at: number, published = at - HOUR): Promise<void> {
  await setMeta('last_change_at', String(at));
  await setMeta('last_publish_at', String(published));
}

const run = (testEnv: Env, now: number, f: Fake = fake()) => runCron(testEnv, { now: () => now, fetcher: f.fetcher });

const alertCount = async (code: string) => (await row<{ n: number }>('SELECT count(*) AS n FROM events WHERE type = ?', `alert.${code}`))?.n;

describe('with nothing to do', () => {
  it('reads at most 4 rows, writes none and calls nobody', async () => {
    await settled(MONDAY);
    await changed(MONDAY - 2 * DAY, MONDAY - DAY);
    const { env: testEnv, used } = cronEnv();
    const f = fake();
    expect(await run(testEnv, MONDAY, f)).toEqual({ dispatched: [], alerts: [] });
    expect(used.read).toBeLessThanOrEqual(4);
    expect(used.written).toBe(0);
    expect(f.fetches).toBe(0);
  });

  it('saves the state once an hour', async () => {
    await settled(MONDAY, { lastRunAt: MONDAY - HOUR });
    await run(cronEnv().env, MONDAY);
    expect((await cronState()).lastRunAt).toBe(MONDAY);
  });
});

describe('publication', () => {
  it('starts publish.yml when the catalog changed, not before 15 minutes again', async () => {
    await settled(MONDAY);
    await changed(MONDAY - MINUTE);
    const f = fake();
    expect((await run(cronEnv().env, MONDAY, f)).dispatched).toEqual(['publish']);
    expect(f.workflows).toEqual([{ workflow: 'publish.yml', inputs: { environment: 'dev', mode: 'publish' } }]);
    expect((await cronState()).dispatched?.publish).toBe(MONDAY);
    expect((await run(cronEnv().env, MONDAY + 14 * MINUTE)).dispatched).toEqual([]);
    expect((await run(cronEnv().env, MONDAY + 15 * MINUTE)).dispatched).toEqual(['publish']);
  });

  it('"Publish now" only waits 5 minutes', async () => {
    await settled(MONDAY, { dispatched: { publish: MONDAY - 5 * MINUTE } });
    await sql("INSERT INTO settings (key, value, updated_at) VALUES ('publish_requested', '1', ?)", MONDAY);
    expect((await run(cronEnv().env, MONDAY - MINUTE)).dispatched).toEqual([]);
    expect((await run(cronEnv().env, MONDAY)).dispatched).toEqual(['publish']);
  });

  it('notices count as work only with NOTIFY_EVENTS', async () => {
    await settled(MONDAY);
    await sql("INSERT INTO events (id, type, created_at) VALUES ('0199dddd-0000-7000-8000-000000000009', 'coffee_approved', 1)");
    expect((await run(cronEnv().env, MONDAY)).dispatched).toEqual([]);
    expect((await run(cronEnv({ NOTIFY_EVENTS: 'true' }).env, MONDAY)).dispatched).toEqual(['publish']);
  });

  it('starts nothing that CRON_JOBS does not list', async () => {
    await changed(SUNDAY - MINUTE);
    const f = fake();
    expect((await run(cronEnv({ CRON_JOBS: '' }).env, SUNDAY, f)).dispatched).toEqual([]);
    expect(f.workflows).toEqual([]);
  });
});

describe('Popular, once a day', () => {
  const day = Date.UTC(2026, 11, 8);

  it('starts publish.yml once a day from 04:00 UTC even with no changes, not twice the same day, not before 04:00', async () => {
    await settled(day, { popularDay: Math.floor(day / DAY) - 1 });
    await changed(day - 3 * DAY, day - 2 * DAY);
    const f = fake();
    expect((await run(cronEnv().env, day + 4 * HOUR - MINUTE, f)).dispatched).toEqual([]);
    expect((await run(cronEnv().env, day + 4 * HOUR, f)).dispatched).toEqual(['publish']);
    expect(f.workflows).toEqual([{ workflow: 'publish.yml', inputs: { environment: 'dev', mode: 'publish' } }]);
    expect((await cronState()).popularDay).toBe(Math.floor(day / DAY));
    expect((await run(cronEnv().env, day + 6 * HOUR, f)).dispatched).toEqual([]);
    expect((await run(cronEnv().env, day + DAY + 4 * HOUR, f)).dispatched).toContain('publish');
  });

  it('a publication started for changes counts as the day\'s', async () => {
    await settled(day + 5 * HOUR, { popularDay: Math.floor(day / DAY) - 1 });
    await changed(day + 5 * HOUR - MINUTE);
    expect((await run(cronEnv().env, day + 5 * HOUR)).dispatched).toEqual(['publish']);
    expect((await cronState()).popularDay).toBe(Math.floor(day / DAY));
  });

  it('waits for the publication interval and for CRON_JOBS', async () => {
    await settled(day + 5 * HOUR, { popularDay: Math.floor(day / DAY) - 1, dispatched: { publish: day + 5 * HOUR - 5 * MINUTE } });
    expect((await run(cronEnv().env, day + 5 * HOUR)).dispatched).toEqual([]);
    expect((await run(cronEnv({ CRON_JOBS: 'daily' }).env, day + 6 * HOUR)).dispatched).toEqual([]);
  });
});

describe('daily and weekly', () => {
  it('starts daily.yml once a day, from 03:00 UTC', async () => {
    const day = Date.UTC(2026, 11, 8);
    await settled(day, { dailyDay: Math.floor(day / DAY) - 1 });
    expect((await run(cronEnv().env, day + 3 * HOUR - MINUTE)).dispatched).toEqual([]);
    expect((await run(cronEnv().env, day + 3 * HOUR)).dispatched).toEqual(['daily']);
    expect((await run(cronEnv().env, day + 4 * HOUR)).dispatched).toEqual([]);
  });

  it('rebuilds on Sunday from 04:00 UTC, once a week, never right after a publication', async () => {
    const day = Date.UTC(2026, 11, 13);
    await settled(day, { weekKey: '2026-W49', dispatched: { publish: day + 4 * HOUR - 5 * MINUTE } });
    expect((await run(cronEnv().env, day + 3 * HOUR + 50 * MINUTE)).dispatched).toEqual([]);
    expect((await run(cronEnv().env, day + 4 * HOUR)).dispatched).toEqual([]);
    const f = fake();
    expect((await run(cronEnv().env, day + 4 * HOUR + 10 * MINUTE, f)).dispatched).toEqual(['rebuild']);
    expect(f.workflows).toEqual([{ workflow: 'publish.yml', inputs: { environment: 'dev', mode: 'rebuild' } }]);
    expect((await run(cronEnv().env, day + 5 * HOUR)).dispatched).toEqual([]);
  });

  it('knows ISO weeks', () => {
    expect([isoWeek(Date.UTC(2026, 11, 13)), isoWeek(Date.UTC(2026, 11, 14)), isoWeek(Date.UTC(2027, 0, 1))]).toEqual(['2026-W50', '2026-W51', '2026-W53']);
  });

  it('stays within 20 queries and 6 fetches when everything is due', async () => {
    await changed(SUNDAY - MINUTE);
    await setMeta('cron', { waiting: { publish: SUNDAY - 3 * HOUR, daily: SUNDAY - 30 * HOUR } });
    await sql(
      "INSERT INTO roasters (id, name, name_key, status, created_at, updated_at) VALUES ('0199aaaa-0000-7000-8000-000000000001', 'Old', 'old', 'pending', 1, 1)",
    );
    await sql(
      "INSERT INTO coffees (id, name, roaster_id, composition, status, created_via, created_at, updated_at, name_key, dedupe_key) VALUES ('0199bbbb-0000-7000-8000-000000000001', 'Old', '0199aaaa-0000-7000-8000-000000000001', 'singleOrigin', 'rejected', 'app', 1, 1, 'old', '0199aaaa-0000-7000-8000-000000000001|old')",
    );
    const { env: testEnv, used } = cronEnv({ CF_ANALYTICS_TOKEN: 'token', NOTIFY_EVENTS: 'true' });
    const f = fake({ analytics: analytics(99_000) });
    await run(testEnv, SUNDAY, f);
    expect(used.queries).toBeLessThanOrEqual(20);
    expect(f.fetches).toBeLessThanOrEqual(6);
  });
});

describe('notices', () => {
  const day = Date.UTC(2026, 11, 8, 3);
  const due = () => settled(day, { dailyDay: Math.floor(day / DAY) - 1 });
  const on = () => cronEnv({ NOTIFY_EVENTS: 'true' }).env;
  const digests = async () => (await row<{ n: number }>("SELECT count(*) AS n FROM events WHERE type = 'digest.daily'"))?.n;
  const stat = (key: string, value: number) => sql('INSERT INTO stats (key, value, updated_at) VALUES (?, ?, 1)', key, value);
  const event = (id: number, at: number) =>
    sql("INSERT INTO events (id, type, created_at) VALUES (?, 'coffee_approved', ?)", `0199eeee-0000-7000-8000-00000000000${id}`, at);

  it.each(['coffees.pending', 'reports.open'])('queues one summary a day while %s is above zero', async (key) => {
    await stat(key, 2);
    await due();
    await run(on(), day);
    expect(await digests()).toBe(1);
    // Even if the daily run is repeated the same day.
    await due();
    await run(on(), day + HOUR);
    expect(await digests()).toBe(1);
    await settled(day + DAY, { dailyDay: Math.floor(day / DAY) });
    await run(on(), day + DAY);
    expect(await digests()).toBe(2);
  });

  it('queues no summary with nothing to review, or with notices off', async () => {
    await stat('coffees.pending', 0);
    await due();
    await run(on(), day);
    await sql("UPDATE stats SET value = 3 WHERE key = 'coffees.pending'");
    await due();
    await run(cronEnv().env, day);
    expect(await digests()).toBe(0);
  });

  it('gives up notices unsent for over 3 days and says so', async () => {
    await event(1, day - 3 * DAY - 1);
    await event(2, day - 3 * DAY + 1);
    await due();
    expect((await run(on(), day)).alerts).toEqual(['notify_failed']);
    expect(await row("SELECT group_concat(id) AS ids FROM events WHERE type = 'coffee_approved' AND notified_at IS NULL")).toEqual({
      ids: '0199eeee-0000-7000-8000-000000000002',
    });
    expect(await alertCount('notify_failed')).toBe(1);
  });

  it('says nothing when every notice is recent', async () => {
    await event(1, day - DAY);
    await due();
    expect((await run(on(), day)).alerts).toEqual([]);
  });
});

describe('failures', () => {
  it('a refused dispatch is tried again next time and alerts once a day', async () => {
    await settled(MONDAY);
    await changed(MONDAY - MINUTE);
    const down = fake({ dispatchStatus: 500 });
    expect(await run(cronEnv().env, MONDAY, down)).toEqual({ dispatched: [], alerts: ['dispatch_failed'] });
    expect((await cronState()).dispatched?.publish).toBeUndefined();
    await run(cronEnv().env, MONDAY + 10 * MINUTE, down);
    expect(await alertCount('dispatch_failed')).toBe(1);
    expect((await run(cronEnv().env, MONDAY + 20 * MINUTE)).dispatched).toEqual(['publish']);
  });

  it('a missing App configuration is a failed dispatch, without calling GitHub', async () => {
    await settled(MONDAY);
    await changed(MONDAY - MINUTE);
    const f = fake();
    expect((await run(cronEnv({ GITHUB_APP_PRIVATE_KEY: '' }).env, MONDAY, f)).alerts).toEqual(['dispatch_failed']);
    expect(f.fetches).toBe(0);
  });

  it('one failing step does not stop the others, and nothing is thrown', async () => {
    const day = Date.UTC(2026, 11, 8, 10);
    await settled(day, { cleanupDay: 0 });
    await changed(day - MINUTE);
    const { env: testEnv } = cronEnv({
      LIBRARY: { prepare: () => ({ bind: () => ({ run: () => Promise.reject(new Error('library down')) }) }) } as unknown as D1Database,
    });
    expect((await run(testEnv, day)).dispatched).toEqual(['publish']);
    expect((await cronState()).cleanupDay).toBe(0);
  });

  it('does not throw when the database is down', async () => {
    const down = {
      prepare: () => {
        throw new Error('down');
      },
    } as unknown as D1Database;
    await expect(run(cronEnv({ DB: down }).env, MONDAY)).resolves.toEqual({ dispatched: [], alerts: [] });
  });
});

describe('stuck jobs', () => {
  it('alerts when no publication has succeeded for 2 hours, even if it is started again', async () => {
    await settled(MONDAY, { waiting: { publish: MONDAY - 2 * HOUR }, dispatched: { publish: MONDAY - MINUTE }, healthAt: 0 });
    await setMeta('job.publish', { ok: false, finishedAt: MONDAY - MINUTE });
    expect((await run(cronEnv().env, MONDAY)).alerts).toEqual([]);
    await settled(MONDAY, { waiting: { publish: MONDAY - 2 * HOUR - 1 }, healthAt: 0 });
    expect((await run(cronEnv().env, MONDAY)).alerts).toEqual(['publish_stuck']);
  });

  it('forgets the wait once a report succeeds', async () => {
    await settled(MONDAY, { waiting: { publish: MONDAY - 3 * HOUR, daily: MONDAY - 27 * HOUR }, healthAt: 0 });
    await setMeta('job.rebuild', { ok: true, finishedAt: MONDAY - HOUR });
    await setMeta('job.daily', { ok: true, finishedAt: MONDAY - HOUR });
    expect((await run(cronEnv().env, MONDAY)).alerts).toEqual([]);
    expect((await cronState()).waiting).toEqual({});
  });

  it('alerts when the backup has not succeeded for 26 hours', async () => {
    await settled(MONDAY, { waiting: { daily: MONDAY - 27 * HOUR }, healthAt: 0 });
    expect((await run(cronEnv().env, MONDAY)).alerts).toEqual(['backup_failed']);
  });

  it('remembers the first start, not the latest', async () => {
    await settled(MONDAY);
    await changed(MONDAY - MINUTE);
    await run(cronEnv().env, MONDAY);
    await run(cronEnv().env, MONDAY + 15 * MINUTE);
    expect((await cronState()).waiting?.publish).toBe(MONDAY);
  });
});

describe('daily cleanup', () => {
  const roaster = (n: number) => `0199aaaa-0000-7000-8000-00000000000${n}`;
  const coffee = (n: number) => `0199bbbb-0000-7000-8000-00000000000${n}`;

  async function addRoaster(n: number, status: string, count: number): Promise<void> {
    await sql(
      'INSERT INTO roasters (id, name, name_key, status, coffee_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 1)',
      roaster(n),
      `Roaster ${n}`,
      `roaster ${n}`,
      status,
      count,
    );
  }

  async function addCoffee(n: number, of: number, status: string, updatedAt: number): Promise<void> {
    await sql(
      "INSERT INTO coffees (id, name, roaster_id, composition, status, created_via, created_at, updated_at, name_key, dedupe_key) VALUES (?, 'Coffee', ?, 'singleOrigin', ?, 'app', 1, ?, ?, ?)",
      coffee(n),
      roaster(of),
      status,
      updatedAt,
      `coffee ${n}`,
      `${roaster(of)}|coffee ${n}`,
    );
  }

  const stat = async (key: string) => (await row<{ value: number }>('SELECT value FROM stats WHERE key = ?', key))?.value;
  const due = () => settled(MONDAY, { cleanupDay: 0 });

  it('deletes coffees rejected over 90 days ago, with their parts, and keeps the counters right', async () => {
    await addRoaster(1, 'pending', 1);
    await addRoaster(2, 'approved', 4);
    await addCoffee(1, 1, 'rejected', MONDAY - 91 * DAY);
    await addCoffee(2, 2, 'rejected', MONDAY - 89 * DAY);
    await addCoffee(3, 2, 'rejected', MONDAY - 91 * DAY);
    await addCoffee(4, 2, 'approved', MONDAY - 91 * DAY);
    // Coffee 4 was merged into coffee 3: that one has to stay.
    await sql("UPDATE coffees SET status = 'merged', merged_into = ? WHERE id = ?", coffee(3), coffee(4));
    await addCoffee(5, 2, 'rejected', MONDAY - 91 * DAY);
    await sql("INSERT INTO coffee_origins (coffee_id, position, country_code) VALUES (?, 0, 'ET')", coffee(1));
    await sql("INSERT INTO reports (id, coffee_id, reason, created_at) VALUES ('0199cccc-0000-7000-8000-000000000001', ?, 'spam', 1)", coffee(5));
    for (const [key, value] of [['coffees.rejected', 4], ['roasters.pending', 1], ['reports.open', 1]]) {
      await sql('INSERT INTO stats (key, value, updated_at) VALUES (?, ?, 1)', key, value);
    }
    await due();
    await run(cronEnv().env, MONDAY);
    const left = (await env.DB.prepare('SELECT id FROM coffees ORDER BY id').all<{ id: string }>()).results.map((c) => c.id);
    expect(left).toEqual([coffee(2), coffee(3), coffee(4)]);
    expect(await row('SELECT count(*) AS n FROM coffee_origins WHERE coffee_id = ?', coffee(1))).toEqual({ n: 0 });
    expect(await row('SELECT count(*) AS n FROM reports')).toEqual({ n: 0 });
    // The pending roaster had nothing else; the other loses the one coffee deleted.
    expect(await row('SELECT id FROM roasters WHERE id = ?', roaster(1))).toBeNull();
    expect(await row('SELECT coffee_count FROM roasters WHERE id = ?', roaster(2))).toEqual({ coffee_count: 3 });
    expect([await stat('coffees.rejected'), await stat('roasters.pending'), await stat('reports.open')]).toEqual([2, 0, 0]);
    expect((await cronState()).cleanupDay).toBe(Math.floor(MONDAY / DAY));
  });

  it('trims the audit log, old notices, old daily counters and library tombstones', async () => {
    const audit = (id: number, at: number) =>
      sql("INSERT INTO audit_log (id, admin_uid, action, created_at) VALUES (?, 'admin', 'x', ?)", coffee(id), at);
    await audit(1, MONDAY - 2 * 365 * DAY - DAY);
    await audit(2, MONDAY - 2 * 365 * DAY + DAY);
    const event = (id: number, notified: number | null) =>
      sql("INSERT INTO events (id, type, created_at, notified_at) VALUES (?, 'x', 1, ?)", coffee(id), notified);
    await event(1, MONDAY - 91 * DAY);
    await event(2, MONDAY - 89 * DAY);
    await event(3, null);
    const today = Math.floor(MONDAY / DAY);
    for (const key of [`submissions.${today - 31}`, `submissions.${today - 30}`, `submissions.${today}`, 'coffees.pending']) {
      await sql('INSERT INTO stats (key, value, updated_at) VALUES (?, 1, 1)', key);
    }
    const item = (id: string, deleted: number) =>
      librarySql("INSERT INTO items (uid, kind, id, data, updated_at, deleted_at) VALUES ('u', 'coffee', ?, NULL, ?, ?)", id, deleted, deleted);
    await item('old', MONDAY - TOMBSTONE_MS - 1);
    await item('new', MONDAY - TOMBSTONE_MS + DAY);
    await librarySql("INSERT INTO items (uid, kind, id, data, updated_at) VALUES ('u', 'coffee', 'live', '{}', 1)");
    for (const day of [today - 1, today]) await librarySql("INSERT INTO sync_usage (day, uid, items, chars) VALUES (?, 'u', 1, 1)", day);
    await due();
    await run(cronEnv().env, MONDAY);
    expect(await row('SELECT group_concat(id) AS ids FROM audit_log')).toEqual({ ids: coffee(2) });
    expect(await row('SELECT count(*) AS n FROM events')).toEqual({ n: 2 });
    expect((await env.DB.prepare('SELECT key FROM stats ORDER BY key').all<{ key: string }>()).results.map((r) => r.key)).toEqual([
      'coffees.pending',
      `submissions.${today - 30}`,
      `submissions.${today}`,
    ]);
    expect((await libraryRows<{ id: string }>('SELECT id FROM items ORDER BY id')).map((r) => r.id)).toEqual(['live', 'new']);
    expect(await libraryRows('SELECT day FROM sync_usage')).toEqual([{ day: today }]);
  });

  it('goes on next time while a batch comes back full', async () => {
    await env.DB.prepare(
      "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1001) INSERT INTO stats (key, value, updated_at) SELECT printf('submissions.1%04d', i), 1, 1 FROM n",
    ).run();
    await due();
    await run(cronEnv().env, MONDAY);
    expect((await cronState()).cleanupDay).toBe(0);
    await run(cronEnv().env, MONDAY + 10 * MINUTE);
    expect((await cronState()).cleanupDay).toBe(Math.floor(MONDAY / DAY));
  });
});

describe('quota use', () => {
  const health = async () => JSON.parse((await row<{ value: string }>("SELECT value FROM meta WHERE key = 'health'"))?.value ?? 'null') as unknown;

  it('is written once an hour and alerts from 70 %', async () => {
    await settled(MONDAY, { healthAt: MONDAY - HOUR });
    const f = fake({ analytics: analytics(1000, 50_000, 71_000, 5_000_000) });
    expect((await run(cronEnv({ CF_ANALYTICS_TOKEN: 'token' }).env, MONDAY, f)).alerts).toEqual(['quota']);
    expect(await health()).toMatchObject({
      at: MONDAY,
      day: '2026-12-07',
      requests: 1000,
      rowsRead: 50_000,
      rowsWritten: 71_000,
      dbBytes: 5_000_000,
      percent: { requests: 1, rowsRead: 1, rowsWritten: 71, dbBytes: 1 },
    });
    expect((await run(cronEnv({ CF_ANALYTICS_TOKEN: 'token' }).env, MONDAY + 10 * MINUTE, f)).alerts).toEqual([]);
    expect(f.fetches).toBe(1);
  });

  it('is skipped without a token', async () => {
    await settled(MONDAY, { healthAt: 0 });
    const f = fake();
    await run(cronEnv().env, MONDAY, f);
    expect(f.fetches).toBe(0);
    expect(await health()).toBeNull();
  });

  it.each([[{ data: null, errors: [{ message: 'bad token' }] }], [{ data: { viewer: { accounts: [] } } }]])(
    'logs and goes on when the analytics answer is %j',
    async (answer) => {
      await settled(MONDAY, { healthAt: 0 });
      expect((await run(cronEnv({ CF_ANALYTICS_TOKEN: 'token' }).env, MONDAY, fake({ analytics: answer }))).alerts).toEqual([]);
      expect(await health()).toBeNull();
      expect(errors).toHaveBeenCalled();
    },
  );
});
