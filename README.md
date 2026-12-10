# Remembrew Coffee DB

Community catalog of (mostly specialty) coffees used by the Remembrew app,
and the cloud sync of each user's personal library. Firebase (Spark) is used
for Auth and App Check only; the API and the data live on Cloudflare
(Workers Free + D1, EU jurisdiction).

| Folder | What it holds |
|---|---|
| `apps/api/` | Worker `coffee-db-api`: `/v1/*`, `/v1/internal/*` (GitHub OIDC) and the cron. D1: `DB`, `LIBRARY` |
| `apps/content/` | Worker `coffee-db-content`: static files, `/data/*` behind App Check (later the Astro catalog web). No D1 |
| `apps/admin/` | Worker `coffee-db-admin`: admin panel (own origin, strict CSP). D1: `DB` only |
| `packages/auth/` | Token checks shared by the three Workers (App Check, GitHub OIDC) |
| `packages/db/` | The only access to D1: parameterised statements, LIMITs, per-request row counter |
| `packages/core-ts/` | Types, validation and normalization in TypeScript |
| `packages/ui/`, `packages/data/` | Code shared by the webs |
| `migrations/catalog/`, `migrations/library/` | D1 migrations of each database |
| `firebase/` | Firebase Auth emulator only |
| `schema/` | Enums and catalogs, plus test vectors shared with the app |
| `scripts/` | Scripts run by GitHub Actions |
| `docs/` | Documentation: [setup of accounts and environments](docs/SETUP.md), [published data](docs/DATA.md), [runbook](docs/RUNBOOK.md) |

## Development

Needs Node 26, pnpm and Java 21+ (Auth emulator). Wrangler and the Firebase
CLI are repo dependencies: use `pnpm wrangler …` and `pnpm firebase …`.

```sh
pnpm install
pnpm lint
pnpm typecheck
pnpm build          # content (Astro)
pnpm test           # unit tests + Workers/D1 tests in workerd + config checks
pnpm check:deploy   # wrangler dry run of the three Workers, dev and prod
```

Local run (start the API first: the Workers share one local D1 state):

```sh
pnpm --filter @coffee-db/api migrate:local
pnpm --filter @coffee-db/api dev       # :8787
pnpm --filter @coffee-db/content dev   # :8788
pnpm --filter @coffee-db/admin dev     # :8789
pnpm emulators                         # Auth emulator :9099
```

## Deploying

- Merge to `main` → `Deploy dev` (D1 migrations, then the three Workers).
- Tag `api-v*` → API, panel and migrations to prod; tag `web-v*` → content
  to prod. Both wait for approval in the `prod` Environment.
- `Smoke test` (manual) checks `/v1/internal/ping` and
  `/data/ping.json` in an environment.

## License

Code: [PolyForm Strict 1.0.0](LICENSE). Catalog content (entries, photos, published data): all rights reserved.
