import { AuthError, verifySignedLinkToken } from '@coffee-db/auth';
import { CATALOG_WRITES } from '@coffee-db/db';
import type { ApiDeps } from '../app.ts';
import { readBody, type Ctx } from '../pipeline.ts';

/**
 * One-click unsubscribe (block 8), without signing in: the link carries a
 * token signed with HMAC (uid + expiry). GET only shows a page with a
 * button, so mail scanners that open links change nothing; POST (the button,
 * or the mail client's `List-Unsubscribe-Post`) turns the emails off.
 * Plain text pages, no script, no user data shown.
 */

const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
};

function page(title: string, text: string, form?: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex"><title>${title}</title></head><body><h1>${title}</h1><p>${text}</p>${form ?? ''}</body></html>`;
}

const INVALID = page(
  'This link does not work any more',
  'Open Remembrew and change your email settings in Account.',
);

async function uidOf(c: Ctx, deps: ApiDeps): Promise<string | null | 'unconfigured'> {
  try {
    return await verifySignedLinkToken(
      c.env.UNSUBSCRIBE_SECRET,
      'unsubscribe',
      c.req.query('token'),
      c.env.ENV,
      Math.floor(deps.now() / 1000),
    );
  } catch (error) {
    if (error instanceof AuthError) return 'unconfigured';
    throw error;
  }
}

function unavailable(c: Ctx) {
  return c.body(page('Try again later', 'This page is not available right now.'), 503, PAGE_HEADERS);
}

export async function showUnsubscribe(c: Ctx, deps: ApiDeps) {
  const uid = await uidOf(c, deps);
  if (uid === 'unconfigured') return unavailable(c);
  if (uid === null) return c.body(INVALID, 400, PAGE_HEADERS);
  // The token is only letters, digits, '.', '_' and '-' (checked above): safe in the attribute.
  const token = c.req.query('token') ?? '';
  const form = `<form method="post" action="?token=${token}"><button type="submit">Unsubscribe</button></form>`;
  return c.body(page('Stop Remembrew emails?', 'You will no longer get emails about the coffees you add.', form), 200, PAGE_HEADERS);
}

export async function doUnsubscribe(c: Ctx, deps: ApiDeps) {
  await readBody(c); // At most 1 KB, ignored (`List-Unsubscribe=One-Click`).
  const uid = await uidOf(c, deps);
  if (uid === 'unconfigured') return unavailable(c);
  if (uid === null) return c.body(INVALID, 400, PAGE_HEADERS);
  // A deleted account has no row: nothing to change, same answer.
  await c.get('db').batch([{ sql: CATALOG_WRITES.unsubscribe, params: [uid] }], { idempotent: true });
  return c.body(page('You are unsubscribed', 'You can turn emails back on in Account.'), 200, PAGE_HEADERS);
}
