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
- `DELETE /v1/me` (block 5.5): needs a sign-in of < 5 minutes. Deletes the
  user row (their coffees and reports stay with no author), their library in
  chunks (`202` = call again) and the Auth account with their own token
  (`FIREBASE_API_KEY`, the public web key). Repeatable until it answers 200.

Secrets (`wrangler secret put --env …`): `ADMIN_UIDS`,
`GITHUB_APP_PRIVATE_KEY`, `UNSUBSCRIBE_SECRET`
(`node scripts/unsubscribe-secret.mjs dev|prod`).

Tests (`pnpm --filter @coffee-db/api test`) run in workerd with a real local
D1: a route × user-type matrix (`test/matrix.test.ts`) and the Principle 1
budgets with 10,000 sample coffees (`test/budgets.test.ts`).
