# Setup (block 2)

How the accounts and environments are wired. Nothing here is secret: secrets
live only in GitHub Environment secrets and Cloudflare Worker secrets.

## Environments

| | dev | prod |
|---|---|---|
| Firebase project | `remembrew-dev` (number 888389064916) | `remembrew-prod` (number 887961926994) |
| D1 catalog (EU) | `coffee-db-dev` | `coffee-db-prod` |
| D1 library (EU) | `library-dev` | `library-prod` |
| D1 photos (EU) | `photos-dev` | `photos-prod` |
| API | `https://coffee-db-api-dev.brewari.workers.dev` | `https://coffee-db-api-prod.brewari.workers.dev` |
| Content | `https://coffee-db-content-dev.brewari.workers.dev` | `https://coffee-db-content-prod.brewari.workers.dev` |
| Admin | `https://coffee-db-admin-dev.brewari.workers.dev` | `https://coffee-db-admin-prod.brewari.workers.dev` |
| GitHub Environment | `dev` (branch `main`) | `prod` (`main`, tags `api-v*`, `web-v*`; required reviewer) |

All on Firebase Spark and Cloudflare Workers Free, with no payment method.

`publish.yml` runs in prod from a third GitHub Environment, `prod-jobs`
(branch `main` only, **no** reviewer, or every publication would wait for an
approval). It has the variables of `prod` the jobs use (`API_URL`,
`CONTENT_URL`, `FIREBASE_PROJECT_ID`, `GCP_WORKLOAD_PROVIDER`, `GCP_SA_EMAIL`)
and `AGE_RECIPIENT`, and the secrets `CLOUDFLARE_API_TOKEN` (Workers Scripts:
Edit), `CLOUDFLARE_ACCOUNT_ID`, `ASSETS_DEPLOY_KEY` and `BACKUPS_APP_PRIVATE_KEY`.

## Private repositories

`coffee-db-assets` holds the published files, one branch per environment. The
workflows use a deploy key of that repository only (with write access), stored
as the secret `ASSETS_DEPLOY_KEY` of `dev`, `prod` and `prod-jobs`.

`coffee-db-backup-store` holds the backups, one release a day per environment,
deleted after 30 days. The workflows use the GitHub App "Brewari backups"
(Contents: read and write, no webhook), installed on that repository only: a
deploy key cannot touch releases, and a personal token expires. Its client id
is the variable `BACKUPS_APP_CLIENT_ID` and its private key the secret
`BACKUPS_APP_PRIVATE_KEY`, both in `dev` and `prod-jobs`. It is not the cron's
App, whose key is in the API Worker and must not reach the backups. The files are encrypted with [age](https://age-encryption.org):
the public key is the variable `AGE_RECIPIENT` (`dev`, `prod-jobs`), and the
private key lives only in the admin's password manager.

## Firebase (per project)

- Auth: Google and Email/Password, one account per email, email enumeration
  protection on, password policy minimum 10 characters, authorized domains
  = the content and admin `*.workers.dev` hosts.
- Apps: web "Coffee DB web", web "Coffee DB admin", Android
  `com.polrecasens.brewari` (`.dev` in dev) with the debug (dev only) and
  upload key fingerprints. Play App Signing fingerprint: add when the app is
  on Google Play.
- App Check: the web apps use the reCAPTCHA Enterprise / Fraud Defense
  provider (reCAPTCHA classic v3 no longer accepts new registrations); the
  API is enabled without billing (free tier, no charges possible). Android
  uses Play Integrity once on Google Play; debug tokens until then. App
  Check is not enforced on Auth yet (blocks 9, 14).

## Cloudflare

- One Free account, 2FA, subdomain `brewari.workers.dev`.
- D1 created with `wrangler d1 create <name> --jurisdiction=eu`.
- D1 `photos-dev` and `photos-prod` (users' own photos), created like the others with `--jurisdiction=eu`.
- API token `github-actions-coffee-db`: Account · Workers Scripts · Edit and
  Account · D1 · Edit, one-year expiry. Stored as `CLOUDFLARE_API_TOKEN` in
  both GitHub Environments.
- Not used (they ask for a payment method on Free): R2, Zero Trust / Access.
- API token "brewari-analytics": Account · Account Analytics · Read, only
  this account, no expiry. Stored as the Worker secret `CF_ANALYTICS_TOKEN` of
  `coffee-db-api` in each environment (quota use, read by the cron).
- Rate limiting binding (`ratelimits`): works on Free.

## GitHub

- GitHub App "Brewari Coffee DB cron" (App ID 6105329, installation
  190201396 on `coffee-db` only), permission Actions: read & write. Its
  private key is the Worker secret `GITHUB_APP_PRIVATE_KEY` of
  `coffee-db-api` in each environment:
  `Get-Content key.pem -Raw | pnpm wrangler secret put GITHUB_APP_PRIVATE_KEY --env dev`
  (run in `apps/api`). Delete the downloaded `.pem` afterwards; a new key
  can be generated at any time.
- Environment variables: `API_URL`, `CONTENT_URL`, `FIREBASE_PROJECT_ID`,
  `FIREBASE_WEB_APP_ID`, `FIREBASE_WEB_API_KEY`, `GCP_WORKLOAD_PROVIDER`,
  `GCP_SA_EMAIL`, `ADMIN_URL`. Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`,
  `APP_CHECK_DEBUG_TOKEN` (dev only).

## Google Cloud (per Firebase project)

- Service account `github-actions@<project>.iam.gserviceaccount.com`, role
  `roles/firebaseauth.viewer` only (read users; cannot change anything).
- Workload Identity pool `github`, provider `coffee-db`: issuer
  `https://token.actions.githubusercontent.com`, condition = owner id,
  repository `PolRecasensSarra/coffee-db`, ref `refs/heads/main` and the
  listed workflow files only (`gcp-ping.yml`, `daily.yml`, `publish.yml`). The pool may impersonate the service account
  (`roles/iam.workloadIdentityUser`). No keys are stored anywhere.
- Changing permissions (admin uid, disabling a user) is done by hand by Pol,
  never by a workflow.

## Email notices (block 8)

`publish.yml` sends them over Gmail SMTP from an account used only for this,
with 2-step verification and an app password (kept in the password manager).

- Secrets of `dev` and `prod-jobs`: `SMTP_USER`, `SMTP_APP_PASSWORD`,
  `ADMIN_EMAIL` (where the admin notices arrive) and `UNSUBSCRIBE_SECRET`
  (same value as in the API Worker). Variable `ADMIN_URL`.
- `node scripts/email-secrets.mjs` asks for the first three and stores them
  with `ADMIN_URL`; `node scripts/unsubscribe-secret.mjs dev|prod` makes the
  last one.
- Authors' addresses are read from Auth with the job's Workload Identity
  token, so the provider condition lists `publish.yml`.
- Without these secrets the step says "not configured" and marks nothing.

## Admin (block 3)

- Pol's Brewari account (Google) in each project; its User UID is the
  `ADMIN_UIDS` Worker secret of `coffee-db-admin` and `coffee-db-api`.
- Second factor: `ADMIN_TOTP_SECRET` secret of `coffee-db-admin`, created
  with `node scripts/admin-totp.mjs dev|prod` and kept in Pol's
  authenticator app. Details in `apps/admin/README.md`.

## Checks

- `Smoke test` (manual): API ping 200 with OIDC / 401 without; `/data/ping.json` 401 without
  App Check / 200 with the debug token.
- `GCP access check`: Workload Identity works and the account is read-only.
