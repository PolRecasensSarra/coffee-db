# apps/admin — Worker `coffee-db-admin`

Admin panel and `/v1/admin/*` (blocks 3, 5 and 12) on a separate origin,
behind Cloudflare Access. Every request runs the Worker first and must carry
a valid `Cf-Access-Jwt-Assertion` (except with `ENV=local`). Binding: `DB`
only, never `LIBRARY`.
