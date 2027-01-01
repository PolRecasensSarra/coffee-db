/** Whether users still have to get the latest changes, for the strip above every screen. */
import type { AdminClient, Health } from '@coffee-db/data';
import { useCallback, useEffect, useState } from 'react';

export type PublishState = 'unpublished' | 'requested' | 'failed' | undefined;

const number = (value: unknown) => (typeof value === 'number' ? value : 0);

/** When the newest publication that reported ended, if it failed. Anything unexpected is as if it was not there. */
function failedAt(meta: Health['meta']): number | undefined {
  const reports = ['job.publish', 'job.rebuild'].flatMap((key) => {
    try {
      const { ok, finishedAt } = JSON.parse(meta[key]?.value ?? '{}') as { ok?: unknown; finishedAt?: unknown };
      return typeof ok === 'boolean' && typeof finishedAt === 'number' ? [{ ok, finishedAt }] : [];
    } catch {
      return [];
    }
  });
  const newest = reports.sort((a, b) => b.finishedAt - a.finishedAt)[0];
  return newest?.ok === false ? newest.finishedAt : undefined;
}

export function publishStateOf({ meta, settings }: Health): PublishState {
  const change = Number(meta.last_change_at?.value ?? 0);
  const published = Number(meta.last_publish_at?.value ?? 0);
  if (change <= published) return undefined;
  const requested = number(settings.publish_requested?.value);
  const failed = failedAt(meta);
  if (failed !== undefined && failed > published && failed > requested) return 'failed';
  return requested >= change ? 'requested' : 'unpublished';
}

export const lockedDown = (health: Health) => (health.settings.lockdown?.value as { enabled?: boolean } | undefined)?.enabled === true;

interface PublishInfo {
  state: PublishState;
  /** "Publish now" was accepted. */
  requested: () => void;
  /** Users cannot write; the last known value when asking fails. */
  lockdown: boolean;
}

/** Asked on every change of screen, and after a change made without leaving it. Never in the way: a failure shows nothing. */
export function usePublishState(client: AdminClient, page: string, signedIn: boolean, round: number): PublishInfo {
  const [state, setState] = useState<PublishState>();
  const [lockdown, setLockdown] = useState(false);
  useEffect(() => {
    if (!signedIn) return;
    let live = true;
    client
      .health()
      .then((health) => {
        if (!live) return;
        setLockdown(lockedDown(health));
        setState(publishStateOf(health));
      })
      .catch(() => live && setState(undefined));
    return () => {
      live = false;
    };
  }, [client, page, signedIn, round]);
  const requested = useCallback(() => setState('requested'), []);
  return { state, requested, lockdown };
}
