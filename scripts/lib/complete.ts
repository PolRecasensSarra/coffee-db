/**
 * After a good deploy: tell the API what is now published. Big lists go in
 * several calls (the route takes ≤ 200 KB); only the last one moves the
 * cursor, so a call that fails leaves the whole work to be done again.
 */
import type { Api } from './api.ts';
import type { PublishResult } from './publish.ts';

const CHUNK = 500;

export async function complete(api: Api, result: PublishResult): Promise<void> {
  const turns = Math.max(1, Math.ceil(result.slugs.length / CHUNK), Math.ceil(result.photos.length / CHUNK));
  for (let i = 0; i < turns; i++) {
    const last = i === turns - 1;
    await api.post('/v1/internal/publish/complete', {
      version: result.version,
      // Only the last call may take the "Publish now" request away.
      startedAt: last ? result.startedAt : 0,
      until: last ? result.until : result.previous.until,
      cursor: last ? result.cursor : result.previous.cursor,
      slugs: result.slugs.slice(i * CHUNK, (i + 1) * CHUNK),
      photos: result.photos.slice(i * CHUNK, (i + 1) * CHUNK),
    });
  }
  await api.post('/v1/internal/jobs/report', {
    job: result.mode,
    startedAt: result.startedAt,
    ok: true,
    alerts: result.alerts,
    files: result.files,
    fullBytes: result.fullBytes,
    counts: result.counts,
  });
}
