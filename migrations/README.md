# migrations

One folder per D1 database, applied with `wrangler d1 migrations apply`
(configured as `migrations_dir` in `apps/api/wrangler.jsonc`):

- `catalog/`: `coffee-db-dev`, `coffee-db-prod` (binding `DB`).
- `library/`: `library-dev`, `library-prod` (binding `LIBRARY`, block 21).

Migrations only add (expand/contract): a column or table is removed in a
later release, once no deployed code uses it.
