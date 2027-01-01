# Published data

What the app downloads from the content Worker (`coffee-db-content`). The
shapes are Zod schemas in
[`packages/core-ts/src/published.ts`](../packages/core-ts/src/published.ts).
They only change by adding fields.

Every request needs a Firebase App Check token (`X-Firebase-AppCheck`), for
`/data/*` and `/img/*`.

| File | Cache | Content |
|---|---|---|
| `/data/version.json` | `no-cache` | `{ version, schemaVersion, publishedAt, full: {file, bytes, sha256}, roasters: {file, bytes, sha256}, patches: [{from, to, file}], popular?: [id] }` (`popular`: up to 10 verified coffee ids, most added first; the app ignores it if missing) |
| `/data/coffees-<version>.json.gz` | immutable | `{ version, coffees: [Coffee] }` |
| `/data/roasters-<version>.json.gz` | immutable | `{ version, roasters: [Roaster] }` |
| `/data/patches/<from>-<to>.json.gz` | immutable | `{ from, to, upserts: [Coffee], removals: [id], merges: [{id, into}], roasters: {upserts: [Roaster], removals: [id]} }` |
| `/img/<coffee>-<hash>/front.webp`, `thumb.webp` | immutable | At most 1200 px and 300 px |

File names in `version.json` are relative to `/data/`. All gzip files are
plain files (the app unzips them), `sha256` is of the downloaded bytes.

## How to keep a copy up to date

1. Read `version.json`. If its `version` is the local one, there is nothing to do.
2. If `patches` has a chain from the local version to `version`, apply them in
   order: `upserts` replace or add by `id`, `removals` delete, `merges` move
   what points at `id` to `into` and delete `id`; then the roasters the same way.
3. Otherwise (no chain, or the first time) download `full` and `roasters`.

Patches are kept for 30 days.

## Rules

- Dates are milliseconds. A value that is not there is a missing key.
- `verified: false` (waiting for review): no `description`, `productUrl` or
  `photo`, and a roaster has no `website`.
- Nothing about who sent a coffee or how it was reviewed is published.
- Two published coffees never share a barcode, or a roaster and a name: if the
  database ever has such a pair, the newer one waits and an alert is raised.

## Where it is kept

The private repository `coffee-db-assets`, one branch per environment (`dev`,
`prod`):

- `data/` and `img/`: exactly what is deployed.
- `private/state.json`: what the publisher remembers between runs.
- `private/back/`: back photos, for the admin only. Never deployed.
- `private/kept/`: front photos of deleted and merged coffees, in case they come
  back. Never deployed. Deleting a roaster deletes them too.
