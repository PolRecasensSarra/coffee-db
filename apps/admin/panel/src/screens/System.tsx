/** Counters, publication and the emergency stop. Opening it reads `stats` and `health`. */
import type { Health, Stats } from '@coffee-db/data';
import { Button, ConfirmDialog, Notice } from '@coffee-db/ui';
import { useEffect, useState } from 'react';
import { useAction } from '../action.ts';
import { asText, date } from '../format.ts';
import { useLoad, usePanel } from '../panel.ts';

/** Shown even when the database has no value yet; any other key shows too. */
const META = ['schema_version', 'catalog_version', 'last_change_at', 'last_publish_at'];

export const lockedDown = (health: Health) => (health.settings.lockdown?.value as { enabled?: boolean } | undefined)?.enabled === true;

/** The JSON the cron and the workflows write (block 7), in a few words; anything unexpected as it is. */
function jsonText(key: string, value: string): string {
  try {
    const data = JSON.parse(value) as { lastRunAt?: number; finishedAt?: number; ok?: boolean; percent?: Record<string, number> };
    if (key === 'cron' && data.lastRunAt !== undefined) return `ran ${date(data.lastRunAt)}`;
    if (key.startsWith('job.') && data.finishedAt !== undefined) return `${data.ok === true ? '✓' : '✗'} ${date(data.finishedAt)}`;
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

export function System({ onLockdown }: { onLockdown: (enabled: boolean) => void }) {
  const { client } = usePanel();
  const card = useLoad(() => Promise.all([client.stats(), client.health()]));
  const { busy, message, run } = useAction();
  const [confirming, setConfirming] = useState<'publish' | 'lockdown'>();
  const health = card.data?.[1];
  const locked = health === undefined ? undefined : lockedDown(health);

  useEffect(() => {
    if (locked !== undefined) onLockdown(locked);
  }, [locked, onLockdown]);

  if (card.data === undefined) {
    return card.error === undefined ? <p>Loading…</p> : <Notice kind="error">{card.error}</Notice>;
  }
  const [stats, current] = card.data as [Stats, Health];

  const publish = () => {
    setConfirming(undefined);
    run(async () => {
      const { requestedAt } = await client.publish();
      card.set([stats, { ...current, settings: { ...current.settings, publish_requested: { value: requestedAt, updatedAt: requestedAt } } }]);
      return 'Publication requested.';
    });
  };

  const lockdown = (enabled: boolean) => {
    setConfirming(undefined);
    run(async () => {
      await client.setLockdown(enabled);
      card.set([stats, { ...current, settings: { ...current.settings, lockdown: { value: { enabled }, updatedAt: current.now } } }]);
      return enabled ? 'Lockdown is on.' : 'Lockdown is off.';
    });
  };

  const requested = current.settings.publish_requested?.value;
  const rows: [string, string][] = [
    ...Object.entries(stats.coffees).map(([status, count]): [string, string] => [`Coffees ${status}`, String(count)]),
    ['New roasters', String(stats.roastersPending)],
    ['Open reports', String(stats.reportsOpen)],
    ['Submissions today', String(stats.submissionsToday)],
    ...[...new Set([...META, ...Object.keys(current.meta)])].map((key): [string, string] => [key, metaText(key, current.meta[key]?.value)]),
    ['Publication requested', typeof requested === 'number' ? date(requested) : asText(requested)],
    ['Lockdown', locked === true ? 'ON' : 'off'],
  ];

  return (
    <>
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-semibold">System</h2>
        <Button className="ml-auto" onClick={card.reload}>
          Reload
        </Button>
      </div>
      {message === undefined ? null : <Notice>{message}</Notice>}
      <dl className="grid max-w-md grid-cols-2 gap-1 text-sm">
        {rows.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-stone-600">{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex gap-2">
        <Button disabled={busy} onClick={() => setConfirming('publish')}>
          Publish now
        </Button>
        <Button variant="danger" disabled={busy} onClick={() => setConfirming('lockdown')}>
          {locked === true ? 'Turn lockdown off' : 'Turn lockdown on'}
        </Button>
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
