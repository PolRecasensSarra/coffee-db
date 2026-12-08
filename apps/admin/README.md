# apps/admin — Worker `coffee-db-admin`

Admin panel and `/v1/admin/*` (blocks 3, 5 and 12) on a separate origin
with a strict CSP. Binding: `DB` only, never `LIBRARY`.

## Who is admin (block 3)

Every `/v1/admin/*` call passes, in order and with no D1 query:

1. a Firebase ID token of this environment's project, verified (RS256,
   issuer, audience, expiry);
2. its uid listed in the `ADMIN_UIDS` Worker secret;
3. `email_verified`;
4. the second factor: a signed `__Host-admin-2fa` cookie (12 h, HttpOnly,
   SameSite=Strict) that a 6-digit authenticator code unlocks
   (`POST /v1/admin/session`, 5 tries a minute);
5. destructive actions (level `adminRecent`, block 5): a sign-in younger
   than 12 h (`auth_time`). Google accounts sign in again with Google.

No Cloudflare Access: the Zero Trust Free plan asks for a payment method
(checked 2026-12-07). The TOTP code does the same job for free.

## Secrets (per environment, never in the repo)

| Secret | Set with |
|---|---|
| `ADMIN_UIDS` | `wrangler secret put ADMIN_UIDS --env dev` (also on `coffee-db-api`) |
| `ADMIN_TOTP_SECRET` | `node scripts/admin-totp.mjs dev` (Pol, on his PC) |

Missing secrets deny everyone. Rotating `ADMIN_TOTP_SECRET` ends every admin
session. Removing a uid from `ADMIN_UIDS` takes effect at once.

## The page

`panel/main.ts` is bundled by `pnpm build` (esbuild) into `public/app.js`.
For now it only signs in with Google, shows the User UID, asks for the code
and says whether you are the admin. The real panel is block 12.
