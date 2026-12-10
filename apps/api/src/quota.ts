/**
 * How much of the free daily quotas the account has used today (UTC), from the
 * Cloudflare GraphQL Analytics API (token: Account → Account Analytics →
 * Read). Dataset and field names:
 * https://developers.cloudflare.com/d1/observability/metrics-analytics/
 * https://developers.cloudflare.com/analytics/graphql-api/tutorials/querying-workers-metrics/
 */
import type { Env } from './app.ts';
import type { Fetcher } from './github-app.ts';

const ENDPOINT = 'https://api.cloudflare.com/client/v4/graphql';

/** Free plan: per day for the account; `dbBytes` is the maximum of one database. */
export const QUOTA_LIMITS = { requests: 100_000, rowsRead: 5_000_000, rowsWritten: 100_000, dbBytes: 500_000_000 } as const;

type Metric = keyof typeof QUOTA_LIMITS;

export type Health = Record<Metric, number> & {
  at: number;
  day: string;
  limits: typeof QUOTA_LIMITS;
  percent: Record<Metric, number>;
};

const QUERY = `query Quota($account: String!, $start: Time!, $end: Time!, $day: Date!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      workersInvocationsAdaptive(limit: 10000, filter: { datetime_geq: $start, datetime_leq: $end }) {
        sum { requests }
      }
      d1AnalyticsAdaptiveGroups(limit: 10000, filter: { date_geq: $day, date_leq: $day }) {
        sum { rowsRead rowsWritten }
      }
      d1StorageAdaptiveGroups(limit: 10000, filter: { date_geq: $day, date_leq: $day }) {
        max { databaseSizeBytes }
      }
    }
  }
}`;

interface Answer {
  data?: {
    viewer?: {
      accounts?: Array<{
        workersInvocationsAdaptive: Array<{ sum: { requests: number } }>;
        d1AnalyticsAdaptiveGroups: Array<{ sum: { rowsRead: number; rowsWritten: number } }>;
        d1StorageAdaptiveGroups: Array<{ max: { databaseSizeBytes: number } }>;
      }>;
    };
  };
  errors?: Array<{ message: string }> | null;
}

let warned = false;

/** Null without a token: nothing to measure with (local, or not set up yet). */
export async function quotaHealth(env: Env, fetcher: Fetcher | undefined, now: number): Promise<Health | null> {
  if (!env.CF_ANALYTICS_TOKEN || !env.CF_ACCOUNT_ID) {
    if (!warned) console.warn('cron: quota use not measured (no analytics token)');
    warned = true;
    return null;
  }
  const day = new Date(now).toISOString().slice(0, 10);
  const send = fetcher ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const response = await send(ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: QUERY,
      variables: { account: env.CF_ACCOUNT_ID, start: `${day}T00:00:00Z`, end: new Date(now).toISOString(), day },
    }),
  });
  if (!response.ok) throw new Error(`analytics answered ${response.status}`);
  const answer = (await response.json()) as Answer;
  const account = answer.data?.viewer?.accounts?.[0];
  if (account === undefined || (answer.errors?.length ?? 0) > 0) {
    throw new Error(`analytics: ${answer.errors?.[0]?.message ?? 'no account'}`);
  }
  const sum = <T>(list: T[], value: (item: T) => number) => list.reduce((total, item) => total + value(item), 0);
  const used: Record<Metric, number> = {
    requests: sum(account.workersInvocationsAdaptive, (g) => g.sum.requests),
    rowsRead: sum(account.d1AnalyticsAdaptiveGroups, (g) => g.sum.rowsRead),
    rowsWritten: sum(account.d1AnalyticsAdaptiveGroups, (g) => g.sum.rowsWritten),
    dbBytes: Math.max(0, ...account.d1StorageAdaptiveGroups.map((g) => g.max.databaseSizeBytes)),
  };
  const percent = Object.fromEntries(
    Object.entries(used).map(([metric, value]) => [metric, Math.round((value / QUOTA_LIMITS[metric as Metric]) * 1000) / 10]),
  ) as Record<Metric, number>;
  return { at: now, day, ...used, limits: QUOTA_LIMITS, percent };
}
