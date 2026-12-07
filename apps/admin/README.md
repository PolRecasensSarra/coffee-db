# apps/admin — Worker `coffee-db-admin`

Admin panel and `/v1/admin/*` (blocks 3, 5 and 12) on a separate origin
with a strict CSP. No Cloudflare Access: the Zero Trust Free plan asks for a
payment method, so the admin API is protected by the Firebase ID token and
`ADMIN_UIDS` (block 3). Binding: `DB` only, never `LIBRARY`.
