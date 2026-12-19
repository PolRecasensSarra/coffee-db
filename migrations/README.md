# migrations

One folder per D1 database, applied with `wrangler d1 migrations apply`
(configured as `migrations_dir` in `apps/api/wrangler.jsonc`):

- `catalog/`: `coffee-db-dev`, `coffee-db-prod` (binding `DB`).
- `library/`: `library-dev`, `library-prod` (binding `LIBRARY`, block 21).
- `photos/`: `photos-dev`, `photos-prod` (binding `PHOTOS`, users' own coffee photos).

Migrations only add (expand/contract): a column or table is removed in a
later release, once no deployed code uses it.

## Catalog conventions (plan 4.2)

- Ids: `TEXT` UUID v7; dates: `INTEGER` milliseconds UTC; yes/no: `INTEGER`
  with `CHECK (x IN (0, 1))`; lists: `TEXT` JSON with `json_valid` and a
  maximum length. All tables are `STRICT`.
- Enums are checked by the API (Zod from `schema/catalog.json`), not here.
  Only states, ranges and size limits have a `CHECK`, with the numbers of
  `catalog.json` (`packages/db/test/schema.test.ts` keeps them in step).
- The parts of a coffee go with it (`ON DELETE CASCADE`); links between
  entities never cascade; deleting a user leaves their coffees and reports
  without an author (`ON DELETE SET NULL`).
- Every read lives in `packages/db/src/catalog-queries.ts` and has its index
  here; a test runs `EXPLAIN QUERY PLAN` on each and fails on a `SCAN`.
