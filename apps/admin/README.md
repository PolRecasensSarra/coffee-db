# apps/admin — Worker `coffee-db-admin`

Admin panel and `/v1/admin/*` (blocks 3, 5 and 12) on a separate origin
with a strict CSP. Binding: `DB` only, never `LIBRARY`.

## Who is admin (block 3)

Every `/v1/admin/*` call passes, in order and with no D1 query:

1. a Firebase ID token of this environment's project, verified (RS256,
   issuer, audience, expiry);
2. its uid listed in the `ADMIN_UIDS` Worker secret;
3. `email_verified`;
4. the second factor: a signed `__Host-admin-2fa` cookie (12 h, HttpOnly,
   SameSite=Strict) that a 6-digit authenticator code unlocks
   (`POST /v1/admin/session`, 5 tries a minute);
5. destructive actions (level `adminRecent`, block 5): a sign-in younger
   than 12 h (`auth_time`). Google accounts sign in again with Google.

No Cloudflare Access: the Zero Trust Free plan asks for a payment method
(checked 2026-12-07). The TOTP code does the same job for free.

## The admin API (block 5.6)

`src/routes.ts` declares every route with its level, its maximum of D1
queries and of body bytes; anything else is a 404. Coffees: queue, search,
the card with its similar coffees recomputed, create (approved), edit,
approve / reject / delete / restore, approve, delete or restore a batch of 50,
delete a deleted one forever (`erase`), merge field by
field (block 6.4, with `frontPhoto: 'from'` to keep the front photo of the
one that goes) and photos. Roasters (search, edit, merge), users (the last
things one sent, ban, unban), reports (resolve), stats, health, audit, lockdown and "Publish now".

Import of a backup file (block 13): `POST /v1/admin/import/check` takes up
to 20 `{ key, id, name, roaster, barcodes[] }` and answers for each `key`
`new`, `similar`, `exists` (same code, or same roaster and name) or
`imported` (that id was already imported); it writes nothing.
`POST /v1/admin/import` takes one coffee, like `POST /v1/admin/coffees`, and
creates it approved with `created_via = 'import'` and a `coffee_import` audit
row; repeating the same id answers `200` with `already: true`.

`GET /v1/admin/not-duplicates` answers what the Duplicates screen leaves out of
the published catalog: `pairs` marked as different, and the coffees (`gone`:
merged or deleted) and roasters (`goneRoasters`) that left since the last
publication. `POST` marks a pair `{ first, second }` and `DELETE`, with the same
body, takes it back.

`GET /v1/admin/roasters?new=1` lists only the new roasters (pending, with a
coffee in the queue). Giving a roaster the name of another one answers `409
duplicate_name` with `existing`.

- Every write is one `batch()` that ends with its `audit_log` row, its
  event (outbox) and the counters it moves.
- Editing a coffee or a roaster needs `If-Match: <updated_at>`: `428`
  without it, `409` if someone changed it first. The check runs inside the
  batch (`assertChanges`), so a lost race writes nothing.
- Errors keep the block 3 shape: `{ "error": "<code>", … }`.
- Tests run in workerd with a real local D1 (`pnpm --filter
  @coffee-db/admin test`): a route × caller matrix, the behaviour of each
  route and budgets with 10,000 sample coffees. Block 3's guard tests run in
  Node (`vitest.node.config.ts`).

## Secrets (per environment, never in the repo)

| Secret | Set with |
|---|---|
| `ADMIN_UIDS` | `wrangler secret put ADMIN_UIDS --env dev` (also on `coffee-db-api`) |
| `ADMIN_TOTP_SECRET` | `node scripts/admin-totp.mjs dev` (Pol, on his PC) |

Missing secrets deny everyone. Rotating `ADMIN_TOTP_SECRET` ends every admin
session. Removing a uid from `ADMIN_UIDS` takes effect at once.

## The page

A React single page (hash routes) built by Vite from `panel/` into `public/`
(only build output, not in git). Everything is bundled: no CDNs, fonts or
analytics, and nothing inline, so the strict CSP holds. API and Firebase
calls go through `packages/data`; shared components live in `packages/ui`.

- Sign in (Google, or email and password), the 6-digit code, and signing in
  again before destructive actions. The top bar shows the environment (`prod`
  in red).
- Queue: pending coffees with their possible duplicates; approve up to 50.
- Review: the editable card and photos, similar coffees compared field by
  field, approve / reject / delete / restore / merge, with shortcuts (`?`).

- Import (block 13): reads a Brewari backup in the browser, shows a table to
  pick coffees and photos, and uploads them one at a time. Only catalog fields
  leave the browser (`panel/src/import/`). It reads only the version
  the app writes now (5): when the app raises it, raise it here too.
- Export (block 13): "Export catalog" in Catalog downloads every published
  coffee with its front photo as one file that Import reads, e.g. to copy a
  catalog from dev to prod. The files come from `coffee-db-content` over a
  service binding (`GET /v1/admin/export/file`, no D1 query).
- Catalog (search by name and state, new coffee, replace a photo), Roasters
  (edit, merge), Users (by uid, ban and unban), Reports, System (stats,
  health, "Publish now", lockdown) and Audit.

Emails are not stored: to close an account, disable it in the Firebase
console.

One request per action and no polling. Run it locally with `pnpm --filter
@coffee-db/admin dev` (port 8789); its screens are tested in jsdom with a
fake API (`vitest.panel.config.ts`).
