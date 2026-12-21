/**
 * The `scheduled` handler (every 10 minutes, block 7). It stays light: looks
 * for work in D1, starts GitHub workflows, deletes old data and writes down the
 * quota use. The heavy work runs in the workflows.
 *
 * Budget per run: ≤ 20 D1 queries, ≤ 6 outgoing fetches; with nothing to do,
 * ≤ 4 rows read and no write on most runs. Every step has its own try/catch:
 * the handler never throws and logs no data.
 */
import { newUuidV7 } from '@coffee-db/core-ts';
import {
  JOBS_QUERIES,
  JOBS_WRITES,
  INTERNAL_WRITES,
  LIBRARY_PURGE_TOMBSTONES,
  LIBRARY_PURGE_USAGE,
  TOMBSTONE_MS,
  createDb,
  utcDayKey,
  type AlertCode,
  type Db,
  type Query,
} from '@coffee-db/db';
import { dispatchWorkflow, type Fetcher } from './github-app.ts';
import type { Env } from './app.ts';
import { quotaHealth } from './quota.ts';

export interface CronDeps {
  fetcher?: Fetcher;
  /** Milliseconds since the epoch. */
  now?: () => number;
}

type Job = 'publish' | 'daily' | 'rebuild';

/** `meta.cron`. */
export interface CronState {
  lastRunAt?: number;
  dispatched?: Partial<Record<Job, number>>;
  /**
   * First start of a workflow that has not reported success since. Not
   * `dispatched`: a failing job is started again and again, and would never
   * look stuck.
   */
  waiting?: Partial<Record<'publish' | 'daily', number>>;
  dailyDay?: number;
  /** The day (UTC) `publish` last ran, so the most popular coffees are recalculated daily. */
  popularDay?: number;
  cleanupDay?: number;
  weekKey?: string;
  healthAt?: number;
}

export interface CronResult {
  dispatched: Job[];
  alerts: AlertCode[];
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const PUBLISH_NOW_MIN_INTERVAL = 5 * MINUTE;
const STUCK_AFTER = { publish: 2 * HOUR, daily: 26 * HOUR } as const;
const REJECTED_KEPT = 90 * DAY;
const AUDIT_KEPT = 2 * 365 * DAY;
const NOTIFIED_KEPT = 90 * DAY;
/** A notice still unsent after this long is given up (`alert.notify_failed`). */
const NOTICE_GIVE_UP = 3 * DAY;
const SUBMISSION_DAYS_KEPT = 30;
const BATCH = 1000;
const REJECTED_BATCH = 100;

function failed(step: string, error: unknown): void {
  console.error(`cron: ${step} failed: ${error instanceof Error ? error.message : 'unknown'}`);
}

/** ISO 8601 week of a moment, e.g. `2026-W50`. */
export function isoWeek(ms: number): string {
  const date = new Date(ms);
  const thursday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 3 - ((date.getUTCDay() + 6) % 7)));
  const week = 1 + Math.floor((thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / (7 * DAY));
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function parseState(value: string | undefined): CronState {
  try {
    const parsed = JSON.parse(value ?? '{}') as unknown;
    return typeof parsed === 'object' && parsed !== null ? (parsed as CronState) : {};
  } catch {
    return {};
  }
}

async function start(env: Env, deps: CronDeps, now: number, workflow: string, inputs: Record<string, string>): Promise<void> {
  if (!env.GITHUB_APP_ID || !env.GITHUB_APP_INSTALLATION_ID || !env.GITHUB_APP_PRIVATE_KEY) {
    throw new Error('GitHub App not configured');
  }
  await dispatchWorkflow({
    appId: env.GITHUB_APP_ID,
    installationId: env.GITHUB_APP_INSTALLATION_ID,
    privateKey: env.GITHUB_APP_PRIVATE_KEY,
    repository: env.GITHUB_REPOSITORY,
    workflow,
    inputs,
    now: Math.floor(now / 1000),
    ...(deps.fetcher === undefined ? {} : { fetcher: deps.fetcher }),
  });
  console.log(`cron: dispatched ${workflow}`);
}

/**
 * The daily cleanup: at most 13 queries. False when a statement reached its
 * limit, so the next run goes on.
 */
async function cleanup(db: Db, library: Db, now: number): Promise<boolean> {
  const rejected = await db.all<{ id: string; roaster_id: string }>({ sql: JOBS_QUERIES.oldRejected, params: [now - REJECTED_KEPT] });
  if (rejected.length > 0) {
    const ids = JSON.stringify(rejected.map((row) => row.id));
    const roasters = JSON.stringify([...new Set(rejected.map((row) => row.roaster_id))]);
    await db.batch(
      [
        { sql: JOBS_WRITES.uncountRejected, params: [ids, now] },
        { sql: JOBS_WRITES.uncountReports, params: [ids, now] },
        { sql: JOBS_WRITES.uncountSuggestions, params: [ids, now] },
        { sql: JOBS_WRITES.uncountRoasterCoffees, params: [ids] },
        { sql: JOBS_WRITES.deleteCoffees, params: [ids] },
        { sql: JOBS_WRITES.uncountOrphanRoasters, params: [roasters, now] },
        { sql: JOBS_WRITES.deleteOrphanPendingRoasters, params: [roasters] },
      ],
      // Counters and rows move together, and a second run finds nothing left.
      { idempotent: true },
    );
  }
  const again = { idempotent: true };
  const removed = [
    await db.run({ sql: JOBS_WRITES.trimAudit, params: [now - AUDIT_KEPT] }, again),
    await db.run({ sql: JOBS_WRITES.trimNotifiedEvents, params: [now - NOTIFIED_KEPT] }, again),
    await db.run(
      { sql: JOBS_WRITES.trimSubmissionStats, params: ['submissions.', `submissions.${utcDayKey(now) - SUBMISSION_DAYS_KEPT}`] },
      again,
    ),
    await library.run({ sql: LIBRARY_PURGE_TOMBSTONES, params: [now - TOMBSTONE_MS] }, again),
    await library.run({ sql: LIBRARY_PURGE_USAGE, params: [utcDayKey(now)] }, again),
  ];
  return rejected.length < REJECTED_BATCH && removed.every((count) => count < BATCH);
}

export async function runCron(env: Env, deps: CronDeps = {}): Promise<CronResult> {
  const now = deps.now?.() ?? Date.now();
  const today = utcDayKey(now);
  const hour = new Date(now).getUTCHours();
  const db = createDb(env.DB, { maxQueries: 20 });
  const library = createDb(env.LIBRARY, { maxQueries: 2 });
  const dispatched: Job[] = [];
  const alerts = new Set<AlertCode>();

  // 1. State.
  let state: CronState;
  let changedAt: number;
  let publishedAt: number;
  let requested: boolean;
  let pendingEvents = false;
  try {
    const meta = await db.all<{ key: string; value: string }>({ sql: JOBS_QUERIES.cronState });
    const of = (key: string) => meta.find((row) => row.key === key)?.value;
    state = parseState(of('cron'));
    changedAt = Number(of('last_change_at') ?? 0);
    publishedAt = Number(of('last_publish_at') ?? 0);
    requested = (await db.first({ sql: JOBS_QUERIES.publishRequested })) !== null;
    if (env.NOTIFY_EVENTS === 'true') pendingEvents = (await db.first({ sql: JOBS_QUERIES.hasPendingEvents })) !== null;
  } catch (error) {
    failed('state', error);
    return { dispatched, alerts: [] };
  }
  const jobs = new Set((env.CRON_JOBS ?? '').split(',').map((job) => job.trim()));
  const sent = (state.dispatched ??= {});
  const waiting = (state.waiting ??= {});
  const before = JSON.stringify(state);

  const launch = async (job: Job, workflow: string, inputs: Record<string, string>): Promise<boolean> => {
    try {
      await start(env, deps, now, workflow, inputs);
    } catch (error) {
      failed(`dispatch of ${job}`, error);
      alerts.add('dispatch_failed');
      return false;
    }
    sent[job] = now;
    waiting[job === 'daily' ? 'daily' : 'publish'] ??= now;
    dispatched.push(job);
    return true;
  };
  const sinceContent = () => now - Math.max(sent.publish ?? 0, sent.rebuild ?? 0);
  const interval = Number(env.PUBLISH_MIN_INTERVAL_MIN || 15) * MINUTE;

  // 2. Publish.
  try {
    const work = changedAt > publishedAt || pendingEvents || requested;
    if (jobs.has('publish') && work && sinceContent() >= (requested ? PUBLISH_NOW_MIN_INTERVAL : interval)) {
      if (await launch('publish', 'publish.yml', { environment: env.ENV, mode: 'publish' })) state.popularDay = today;
    } else if (jobs.has('publish') && hour >= 4 && state.popularDay !== today && sinceContent() >= interval) {
      // Nothing changed, but Popular (a count of libraries) is recalculated once a day.
      if (await launch('publish', 'publish.yml', { environment: env.ENV, mode: 'publish' })) state.popularDay = today;
    }
  } catch (error) {
    failed('publish', error);
  }

  // 3. Daily. With notices on, the same run gives up the old unsent ones and
  // queues the daily summary when something waits for review.
  const writes: Query[] = [];
  try {
    if (jobs.has('daily') && hour >= 3 && state.dailyDay !== today) {
      if (await launch('daily', 'daily.yml', { environment: env.ENV })) {
        state.dailyDay = today;
        if (env.NOTIFY_EVENTS === 'true') {
          const given = await db.run({ sql: JOBS_WRITES.expireEvents, params: [now - NOTICE_GIVE_UP, now] }, { idempotent: true });
          if (given > 0) alerts.add('notify_failed');
          writes.push(
            { sql: JOBS_WRITES.insertDigest, params: [newUuidV7(now), now, today] },
            { sql: JOBS_WRITES.markAlerts, params: [JSON.stringify({ digest: today }), now] },
          );
        }
      }
    }
  } catch (error) {
    failed('daily', error);
  }

  // 4. Weekly rebuild (Sunday UTC).
  try {
    const week = isoWeek(now);
    if (jobs.has('publish') && new Date(now).getUTCDay() === 0 && hour >= 4 && state.weekKey !== week && sinceContent() >= interval) {
      if (await launch('rebuild', 'publish.yml', { environment: env.ENV, mode: 'rebuild' })) state.weekKey = week;
    }
  } catch (error) {
    failed('rebuild', error);
  }

  // 5. Cleanup, once a day.
  try {
    if (hour >= 3 && state.cleanupDay !== today && (await cleanup(db, library, now))) state.cleanupDay = today;
  } catch (error) {
    failed('cleanup', error);
  }

  // 6 and 7. Once an hour: quota use and stuck jobs.
  if (now - (state.healthAt ?? 0) >= HOUR) {
    state.healthAt = now;
    try {
      const health = await quotaHealth(env, deps.fetcher, now);
      if (health !== null) {
        writes.push({ sql: INTERNAL_WRITES.putMeta, params: ['health', JSON.stringify(health), now] });
        if (Object.values(health.percent).some((percent) => percent >= 70)) alerts.add('quota');
      }
    } catch (error) {
      failed('quota', error);
    }
    try {
      if (waiting.publish !== undefined || waiting.daily !== undefined) {
        const rows = await db.all<{ key: string; value: string }>({
          sql: JOBS_QUERIES.stateKeys,
          params: [JSON.stringify(['job.publish', 'job.rebuild', 'job.daily'])],
        });
        const succeededSince = (key: string, since: number) => {
          const report = parseState(rows.find((row) => row.key === key)?.value) as { ok?: boolean; finishedAt?: number };
          return report.ok === true && (report.finishedAt ?? 0) >= since;
        };
        for (const job of ['publish', 'daily'] as const) {
          const since = waiting[job];
          if (since === undefined) continue;
          const reports = job === 'publish' ? ['job.publish', 'job.rebuild'] : ['job.daily'];
          if (reports.some((key) => succeededSince(key, since))) delete waiting[job];
          else if (now - since > STUCK_AFTER[job]) alerts.add(job === 'publish' ? 'publish_stuck' : 'backup_failed');
        }
      }
    } catch (error) {
      failed('stuck check', error);
    }
  }

  // 9. Save: only when something changed, or once an hour.
  try {
    if (alerts.size > 0) {
      const codes = [...alerts];
      writes.push(
        { sql: JOBS_WRITES.insertAlerts, params: [JSON.stringify(codes.map((code) => ({ id: newUuidV7(now), code }))), now, today] },
        { sql: JOBS_WRITES.markAlerts, params: [JSON.stringify(Object.fromEntries(codes.map((code) => [code, today]))), now] },
      );
    }
    if (JSON.stringify(state) !== before || now - (state.lastRunAt ?? 0) >= HOUR) {
      writes.push({ sql: INTERNAL_WRITES.putMeta, params: ['cron', JSON.stringify({ ...state, lastRunAt: now }), now] });
    }
    await db.batch(writes, { idempotent: false });
  } catch (error) {
    failed('save', error);
  }
  return { dispatched, alerts: [...alerts] };
}
