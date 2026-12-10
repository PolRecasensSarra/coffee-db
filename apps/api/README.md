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

Secrets (`wrangler secret put --env …`): `ADMIN_UIDS`,
`GITHUB_APP_PRIVATE_KEY`, `UNSUBSCRIBE_SECRET`
(`node scripts/unsubscribe-secret.mjs dev|prod`).

Tests (`pnpm --filter @coffee-db/api test`) run in workerd with a real local
D1: a route × user-type matrix (`test/matrix.test.ts`) and the Principle 1
budgets with 10,000 sample coffees (`test/budgets.test.ts`).
