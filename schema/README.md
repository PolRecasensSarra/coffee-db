# schema

Single source of truth of the catalog (plan block 4.1).

- `catalog.json`: the closed lists (forms, roast levels, processes, species,
  composition, best for, certifications, decaf methods, countries, known
  varieties, flavor wheel), the fixed states the DB also checks, and the size
  limits shared by Zod and the DB `CHECK`s.
- `test-vectors/`: cases that `core-ts` and the app both run (barcodes, ids,
  coffee submissions, duplicate keys and similarity of block 6).

## Changing it

1. Edit `catalog.json`. Changes are **additive only** (a new value, a new
   list): apps ignore unknown fields and treat unknown values as "Other".
   Enums are checked by the API, not by the DB, so a new value needs no
   migration. A new state or a new limit does: change `migrations/catalog`
   in the same PR.
2. Bump `schemaVersion` and regenerate the TypeScript:
   `pnpm --filter @coffee-db/core-ts generate` (a test fails if you forget).
   A change in `test-vectors/` also bumps it, so the app can pin the vectors
   with the same tag. `meta.schema_version` follows it: add a catalog
   migration that updates it (a test checks they match).
3. After merging, tag the commit `schema-vN` (N = `schemaVersion`). The app
   pins that tag: `dart run tool/sync_schema.dart schema-vN` in
   `remembrew-app` copies the file and the test vectors and regenerates its Dart.
