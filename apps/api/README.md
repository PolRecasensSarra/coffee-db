# apps/api — Worker `coffee-db-api`

User API (`/v1/*`, block 5), internal API for the Actions (`/v1/internal/*`,
GitHub OIDC only) and the cron (`*/10 * * * *`, block 7). Bindings: `DB`
(catalog), `LIBRARY` (personal libraries) and `USER_LIMIT` (bursts per uid).
Owns the D1 migrations (`migrations_dir` in `wrangler.jsonc`).

```sh
pnpm --filter @coffee-db/api migrate:local   # local D1
pnpm --filter @coffee-db/api dev             # http://localhost:8787
```

## How a request goes through (block 5.2)

`src/routes.ts` declares every route: level (`public`, `user`,
`verifiedUser`, `internal`), whether it is a user write, its maximum of D1
queries and of body bytes. Anything else is `404`. `src/pipeline.ts` checks,
in order: App Check → ID token (`email_verified` for `verifiedUser`) → rate
limit → `lockdown` (user writes) → the handler validates with Zod `.strict()`
and writes with one `batch()`. Errors always look like
`{ "error": { "code": "…", "message": "…" } }` (`src/errors.ts`). Each
request logs one line: route, status, duration, queries and rows (no uid).

SQL only lives in `packages/db` (a lint rule fails otherwise).

## Personal library and account deletion

- `POST /v1/library/sync` (block 21.4): the phone sends its changed items
  (≤ 500, ≤ 32 KB each, ≤ 1 MB in all) and its cursor, and gets back what
  changed since (≤ 500 per page). Last write wins per item with the server's
  time; a deletion is a tombstone kept 90 days. A cursor older than that
  answers `resync: true` and the whole library again. Unknown fields are
  kept as they come. Lockdown only stops writing, never downloading.
  A user uploads at most 3,000 items and 10 million characters per UTC day
  (`429`, the phone tries again later); each photo stored counts as one item.
- `PUT|GET|DELETE /v1/library/photos/:coffeeId` (card BumxdFXf): the user's own
  photo of a library coffee, in its own D1 (`PHOTOS`). One WebP (≤ 120 KB,
  ≤ 1200 px) per coffee, at most 500 per user (`409`). `PUT` answers the
  photo id (SHA-256); `GET` gives the bytes with `X-Photo-Id`; `DELETE` is fine
  when there is none. A coffee synced as deleted loses its photo too.
- `DELETE /v1/me` (block 5.5): needs a sign-in of < 5 minutes. Deletes the
  user row (their coffees and reports stay with no author), their photos and their library in
  chunks (`202` = call again) and the Auth account with their own token
  (`FIREBASE_API_KEY`, the public web key). Repeatable until it answers 200.

## Internal routes (block 5.7)

Only GitHub OIDC tokens from this repository on `main`, and each route only
from its own workflow (`workflows` in `src/routes.ts`), among the ones
`GITHUB_OIDC_WORKFLOWS` enables per environment.

- `publish.yml`: `GET changes?kind=coffees|roasters&cursor=&until=` (with
  origins, packages and barcodes), `GET photos?ids=` (up to 10, base64),
  `POST publish/complete` (slugs, published photos out, cursor, version and
  `until` as `last_publish_at` in one batch; the same version again writes the
  same, an older one is `409`), `GET events`,
  `POST events/ack`. Each event comes with the current state of its coffee:
  `coffeeName`, `roasterName` (both cut to 80), `status`, `mergedIntoStatus`,
  `author`, `notify` (the author wants emails) and `duplicates`;
  `digest.daily` also brings `pendingCoffees` and `openReports`.
- `daily.yml`: `GET export?db=&table=&cursor=` (one page of an allowlisted
  table, by primary key) and `POST accounts/reconcile` (uids gone from Auth:
  same as `DELETE /v1/me` in D1; `done: false` = call again).
- `publish.yml` and `daily.yml`: `GET state` (version, cursor, last change and
  publication, `backups` still stored) and `POST jobs/report` (how the job ended, and
  its alerts).
- `lockdown.yml`: `POST lockdown` (`{ enabled }`, with an audit row).

## Cron (block 7)

`src/cron.ts`, every 10 minutes. Each step is on its own and nothing throws.

- Publication: starts `publish.yml` when the catalog changed since the last
  publication (or "Publish now" was asked, or, with `NOTIFY_EVENTS=true`,
  notices are waiting), at most every `PUBLISH_MIN_INTERVAL_MIN` minutes (5
  after "Publish now"). On Sundays from 04:00 UTC, once, with `mode: rebuild`.
- `daily.yml` once a day from 03:00 UTC.
- Cleanup once a day: coffees rejected over 90 days ago (and pending roasters
  left empty), audit rows over 2 years, notices sent over 90 days ago, daily
  counters over 30 days, library tombstones over 90 days.
- Once an hour: quota use of the day into `meta.health`
  (`CF_ANALYTICS_TOKEN`, `CF_ACCOUNT_ID`), and jobs without a successful
  report (publication 2 h, backup 26 h).
- Alerts are `events` rows `alert.<code>`, at most one of each per day.
- With `NOTIFY_EVENTS=true`, in the run that starts `daily.yml`: notices unsent
  for over 3 days are given up (`alert.notify_failed`), and a `digest.daily`
  event is added if coffees, reports or proposed changes are waiting.

`CRON_JOBS` (`publish`, `daily`) says what it may start. It reads 3 rows and
writes nothing on most runs; ≤ 20 queries and ≤ 6 outgoing requests per run.

Secrets (`wrangler secret put --env …`): `ADMIN_UIDS`,
`GITHUB_APP_PRIVATE_KEY`, `CF_ANALYTICS_TOKEN` (Cloudflare API token with only
Account Analytics: Read), `UNSUBSCRIBE_SECRET`
(`node scripts/unsubscribe-secret.mjs dev|prod`).

Tests (`pnpm --filter @coffee-db/api test`) run in workerd with a real local
D1: a route × user-type matrix (`test/matrix.test.ts`) and the Principle 1
budgets with 10,000 sample coffees (`test/budgets.test.ts`).
