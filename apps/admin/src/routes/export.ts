/**
 * The published files, so the panel can export the whole catalog with its
 * photos (block 13). Published photos are not in D1: they are read from
 * coffee-db-content over a service binding. No D1 query.
 */
import { AdminError, notFound, readQuery, type AdminCtx } from '../http.ts';
import { z } from 'zod';

/** Only the files the export and the Catalog thumbnails need. */
const PUBLISHED = /^(data\/version\.json|data\/(coffees|roasters)-\d+\.json\.gz|img\/[0-9a-f-]{36}-[0-9a-f]{10}\/(front|thumb)\.webp)$/;

const schema = z.strictObject({ path: z.string().regex(PUBLISHED) });

/** GET /v1/admin/export/file?path=: one published file, as bytes. */
export async function getPublishedFile(c: AdminCtx) {
  const { path } = readQuery(c, schema);
  const content = c.env.CONTENT;
  if (content === undefined) throw new AdminError(503, 'not_configured');
  const found = await content.fetch(new Request(`https://content.internal/${path}`));
  if (found.status === 404) throw notFound();
  if (!found.ok) throw new AdminError(503, 'try_again');
  return new Response(found.body, {
    headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment', 'Cache-Control': 'private, no-store' },
  });
}
