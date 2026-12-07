# apps/content — Worker `coffee-db-content`

Static files (Astro build in `dist/`) plus a small Worker for the paths in
`run_worker_first`. Today: `/data/*` (the app's catalog data) only with a
valid App Check token. Later (block 9) the catalog web behind the session
cookie. No D1 binding (plan Part 0-A).

```sh
pnpm --filter @coffee-db/content dev   # http://localhost:8788, ENV=local skips App Check
```
