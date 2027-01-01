/** Counters, publication and the emergency stop. Opening it reads `stats` and `health`. */
import type { Health, Stats } from '@coffee-db/data';
import { Button, ConfirmDialog, Notice, PageHeader, Section } from '@coffee-db/ui';
import { useState } from 'react';
import { useAction } from '../action.ts';
import { asText, date } from '../format.ts';
import { Icon } from '../icons.tsx';
import { useLoad, usePanel } from '../panel.ts';
import { lockedDown } from '../publish-state.ts';
import { Loading } from '../ui.tsx';

/** Shown even when the database has no value yet; any other key shows too. */
const META = ['schema_version', 'catalog_version', 'last_change_at', 'last_publish_at'];

/** The alerts of docs/RUNBOOK.md, in words. */
export const ALERTS: Record<string, string> = {
  quota: 'Close to a daily limit of the free plan',
  publish_stuck: 'A publication started and never finished',
  dispatch_failed: 'A publication could not be started',
  publish_conflict: 'Two coffees share a barcode or a name: the newer one is not published',
  files_80: 'Close to the limit of published files',
  catalog_size: 'The catalog file is getting too big',
  backup_failed: 'A backup failed',
  backup_history: 'A backup of the last 30 days is missing',
  reconcile_blocked: 'The clean-up of deleted accounts was stopped',
  auth_hashes_missing: 'The backup has no passwords',
  signup_spike: 'Many accounts were created in one day',
  notify_failed: 'An email could not be sent for 3 days',
};

const DAY_MS = 86_400_000;
const ALERT_DAYS = 7;

/** `meta.alerts` holds the last day (since 1970, UTC) of each code, for ever: those of the last 7 days, newest first. */
function recentAlerts(value: string | undefined, now: number): { code: string; day: string }[] {
  let days: unknown;
  try {
    days = JSON.parse(value ?? '{}');
  } catch {
    return [];
  }
  if (typeof days !== 'object' || days === null) return [];
  const today = Math.floor(now / DAY_MS);
  return Object.entries(days)
    .filter((entry): entry is [string, number] => entry[0] !== 'digest' && typeof entry[1] === 'number' && entry[1] > today - ALERT_DAYS && entry[1] <= today)
    .sort((a, b) => b[1] - a[1])
    .map(([code, day]) => ({ code, day: new Date(day * DAY_MS).toISOString().slice(0, 10) }));
}

/** The JSON the cron and the workflows write (block 7), in a few words; anything unexpected as it is. */
function jsonText(key: string, value: string): string {
  try {
    const data = JSON.parse(value) as { lastRunAt?: number; finishedAt?: number; ok?: boolean; percent?: Record<string, number> };
    if (key === 'cron' && data.lastRunAt !== undefined) return `ran ${date(data.lastRunAt)}`;
    if (key.startsWith('job.') && data.finishedAt !== undefined) return `${data.ok === true ? 'Done' : 'Failed'} · ${date(data.finishedAt)}`;
    if (key === 'health' && data.percent !== undefined) {
      return Object.entries(data.percent)
        .map(([metric, percent]) => `${metric} ${percent}%`)
        .join(' · ');
    }
  } catch {
    // Not JSON: shown as stored.
  }
  return value;
}

function metaText(key: string, value: string | undefined): string {
  if (value === undefined) return '—';
  if (key === 'cron' || key === 'health' || key.startsWith('job.')) return jsonText(key, value);
  return key.endsWith('_at') && /^\d+$/.test(value) ? date(Number(value)) : value;
}

export function System() {
  const { client, toast, changed } = usePanel();
  const card = useLoad(() => Promise.all([client.stats(), client.health()]));
  const { busy, message, run } = useAction();
  const [confirming, setConfirming] = useState<'publish' | 'lockdown'>();
  const health = card.data?.[1];
  const locked = health === undefined ? undefined : lockedDown(health);

  if (card.data === undefined) {
    return card.error === undefined ? <Loading /> : <Notice kind="error">{card.error}</Notice>;
  }
  const [stats, current] = card.data as [Stats, Health];

  const publish = () => {
    setConfirming(undefined);
    run(async () => {
      const { requestedAt } = await client.publish();
      changed();
      card.set([stats, { ...current, settings: { ...current.settings, publish_requested: { value: requestedAt, updatedAt: requestedAt } } }]);
      toast('Publication requested.');
    });
  };

  const lockdown = (enabled: boolean) => {
    setConfirming(undefined);
    run(async () => {
      await client.setLockdown(enabled);
      changed();
      card.set([stats, { ...current, settings: { ...current.settings, lockdown: { value: { enabled }, updatedAt: current.now } } }]);
      toast(enabled ? 'Lockdown is on.' : 'Lockdown is off.');
    });
  };

  const requested = current.settings.publish_requested?.value;
  const counters: [string, string][] = [
    ...Object.entries(stats.coffees).map(([status, count]): [string, string] => [`Coffees ${status}`, String(count)]),
    ['New roasters', String(stats.roastersPending)],
    ['Open reports', String(stats.reportsOpen)],
    ['Submissions today', String(stats.submissionsToday)],
  ];
  const alerts = recentAlerts(current.meta.alerts?.value, current.now);
  const keys = [...new Set([...META, ...Object.keys(current.meta)])].filter((key) => key !== 'alerts');
  const rows: [string, string][] = [
    ...keys.map((key): [string, string] => [key, metaText(key, current.meta[key]?.value)]),
    ['version', current.version ?? '—'],
    ['Publication requested', typeof requested === 'number' ? date(requested) : asText(requested)],
    ['Lockdown', locked === true ? 'ON' : 'off'],
  ];

  return (
    <>
      <PageHeader
        title="System"
        description="Counters, the state of the background jobs, publication and the emergency stop."
        actions={
          <Button onClick={card.reload}>
            <Icon name="reload" />
            Reload
          </Button>
        }
      />
      {message === undefined ? null : <Notice>{message}</Notice>}
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
        {counters.map(([name, value]) => (
          <div key={name} className="flex flex-col gap-1 rounded-xl border border-stone-200 bg-white px-4 py-3 shadow-xs">
            <dt className="text-xs font-medium text-stone-500">{name}</dt>
            <dd className="text-2xl font-bold tracking-tight">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Section title="State">
          <dl className="grid grid-cols-[minmax(9rem,auto)_1fr] text-sm [&>div:last-child>*]:border-b-0">
            {rows.map(([name, value]) => (
              <div key={name} className="contents">
                <dt className="border-b border-stone-100 py-2 pr-4 font-mono text-xs text-stone-600">{name}</dt>
                <dd className={`border-b border-stone-100 py-2 break-all ${name.startsWith('job.') && value.startsWith('Failed') ? 'font-medium text-red-700 dark:text-red-400' : ''}`}>{value}</dd>
              </div>
            ))}
          </dl>
        </Section>
        <div className="flex flex-col gap-5">
          {alerts.length === 0 ? null : (
            <Section title="Alerts">
              <ul className="-mt-1 flex flex-col divide-y divide-stone-100 text-sm">
                {alerts.map(({ code, day }) => (
                  <li key={code} className="flex items-start justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
                    <span>{ALERTS[code] ?? code}</span>
                    <span className="shrink-0 text-xs leading-5 text-stone-500 tabular-nums">{day}</span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
          <Section title="Publication">
            <p className="-mt-2 text-sm text-stone-600">Publishes the catalog now instead of waiting for the next automatic run.</p>
            <Button variant="primary" className="self-start" disabled={busy} onClick={() => setConfirming('publish')}>
              Publish now
            </Button>
          </Section>
          <section className="flex flex-col gap-3 rounded-xl border border-red-200 bg-red-50/60 p-5">
            <h3 className="text-base font-semibold text-red-900 dark:text-red-400">Emergency stop</h3>
            <p className="text-sm text-red-900/80 dark:text-red-400/80">Lockdown stops every write from users at once.</p>
            <Button variant="danger" className="self-start" disabled={busy} onClick={() => setConfirming('lockdown')}>
              {locked === true ? 'Turn lockdown off' : 'Turn lockdown on'}
            </Button>
          </section>
        </div>
      </div>
      <ConfirmDialog open={confirming === 'publish'} title="Publish the catalog now?" confirmLabel="Publish" onConfirm={publish} onClose={() => setConfirming(undefined)} />
      <ConfirmDialog
        open={confirming === 'lockdown'}
        title={locked === true ? 'Let users write again?' : 'Stop all user writes?'}
        confirmLabel="Confirm"
        typeToConfirm="LOCKDOWN"
        danger
        onConfirm={() => lockdown(locked !== true)}
        onClose={() => setConfirming(undefined)}
      />
    </>
  );
}
