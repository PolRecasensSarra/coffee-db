# Remembrew Coffee DB

Community catalog of (mostly specialty) coffees used by the Remembrew app.

| Folder | What it holds |
|---|---|
| `web/` | Catalog web (Astro, static, served by Cloudflare Pages) |
| `admin/` | Admin panel (separate origin) |
| `worker/` | Cloudflare Worker: session check and `/data/*` behind App Check |
| `firebase/` | Firestore rules, indexes and their emulator tests |
| `schema/` | Single source of enums and catalogs, plus normalization test vectors |
| `packages/core-ts/` | Validation and normalization in TypeScript |
| `packages/ui/`, `packages/data/` | Code shared by the two webs (UI, the only data module) |
| `scripts/` | Admin, import, publish and alert scripts run by Actions |
| `docs/` | Documentation |

## Development

Needs Node 26, pnpm and Java 21+ (Firestore emulator).

```sh
pnpm install
pnpm lint
pnpm typecheck
pnpm test        # core-ts
pnpm test:rules  # Firestore rules against the emulator
pnpm build       # web
```

## License

Code: [PolyForm Strict 1.0.0](LICENSE). Catalog content (entries, photos, published data): all rights reserved.
