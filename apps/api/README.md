# apps/api — Worker `coffee-db-api`

User API (`/v1/*`, block 5), internal API for the Actions (`/v1/internal/*`,
GitHub OIDC only) and the cron (`*/10 * * * *`, block 7). Bindings: `DB`
(catalog) and `LIBRARY` (personal libraries). Owns the D1 migrations
(`migrations_dir` in `wrangler.jsonc`).

```sh
pnpm --filter @coffee-db/api migrate:local   # local D1
pnpm --filter @coffee-db/api dev             # http://localhost:8787
```
