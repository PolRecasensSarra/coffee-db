# Runbook

## Publish now (also the takedown)

The cron publishes by itself at most every 15 minutes
(`PUBLISH_MIN_INTERVAL_MIN`). To do it sooner, press **Publish now** in the
admin panel, or start the workflow by hand:

```
gh workflow run publish.yml -f environment=prod -f mode=publish
```

A takedown is: reject or delete the coffee in the panel, then publish. To take
down a whole roaster, **Delete roaster** on its page removes it and all its
coffees for good (only a backup brings them back). The
coffee and its photo leave the app's files with that run. `mode=rebuild` writes
everything again from the database; the cron also does it once a week.

## Add coffees from roaster websites

Coffees taken from roaster websites go in with **Import** in the panel
(file format `brewari-catalog` v1). Only facts the roaster publishes:
origin, process, varieties, altitude, tasting notes, formats, link. No copied
text, and photos only from roasters that said yes.

- **SCA score:** every specialty coffee (`isSpecialty: true`) gets its
  `scaScore` when the roaster publishes it (title, spec table or text, e.g.
  "Puntuación SCA", "Cupping Score", "puntos SCA"). Use the number for that
  coffee only: not a score of a related coffee on the same page, not a range
  ("84 and 85 points") and not a competition result. If the page shows no
  score, leave it out; never guess. Robusta "cupping" scores are not SCA.
- Import never changes a coffee that already exists. To add a missing score
  to one, edit the coffee in the panel (Catalog → coffee → SCA score → Save).

## Remove a photo from the history of coffee-db-assets

A photo that is no longer published is deleted from the branch, but git keeps
it in its history. When it must disappear (legal request, personal data):

1. Take it out of the catalog with "Remove front photo" (or back) in the panel,
   **before** deleting the coffee: the photo of a deleted coffee stays in
   `private/kept/`, in case it is restored. Then publish, so the current commit
   no longer has it. "Delete forever" (on a deleted coffee) also takes the photo
   out of `private/kept/` with the next publication, but not out of the git
   history: the steps below are still needed.
2. Clone `coffee-db-assets` and, with
   [git-filter-repo](https://github.com/newren/git-filter-repo), remove its
   paths from the environment's branch:
   `git filter-repo --refs prod --invert-paths --path img/<coffee>-<hash>/ --path private/kept/<coffee>-<hash>/ --path private/back/<coffee>-<hash>.webp`
   After a merge, the photo keeps the name of the coffee it came from.
3. `git push --force origin prod`.
4. Run `publish.yml` again.

## When a publication fails

The workflow reports it (System screen, `job.publish`). Nothing is lost: files
are committed first, deployed second and only then confirmed to the API, so the
next run does it again. If the branch of the environment is deleted or rolled
back, the next run rebuilds everything with a higher version; **the published
photos only live there**, so restore the branch rather than starting over.

## Limits

- Cloudflare documents no daily limit of deployments for Workers
  (<https://developers.cloudflare.com/workers/platform/limits/>, checked for
  block 7), so publications every 15 minutes are fine.
- One Worker holds 20,000 static files on the free plan. The alert `files_80`
  comes at 16,000. R2 would need a card, so the next step is to spread `img/`
  over more content Workers, each with its own 20,000.
- The alert `catalog_size` comes when the compressed catalog passes 15 MB.
- `photos-*` holds about 4,000–5,000 photos (500 MB on Free); the `quota` alert comes at 70 %. Next step then: a second photos database, or R2 (needs a card).

## Backups

`daily.yml` stores one release a day per environment in
`coffee-db-backup-store`, named `prod-2026-12-28-030412` (UTC):
`catalog.json.gz.age`, `library-NNN.json.gz.age`, `auth.json.gz.age`
(compressed, then encrypted) and a readable `manifest.json` (date, counts,
sizes, checksums).

**Each backup is deleted for good when it turns 30 days old**, right after a
new one is stored: the privacy policy promises it, so do not keep copies
elsewhere. They are releases and not commits because GitHub keeps old commits
reachable even after a force-push. If the backups stop, nothing is deleted
until they work again; `watchdog.yml` fails every day meanwhile.

Users' photos (D1 `photos-*`) are not in the daily backup: they are too large. D1 Time Travel (7 days on Free) is their only extra copy.

To restore passwords you also need the **password hash parameters** of each
Firebase project (console → Authentication → Users → ⋮). Keep them in the
password manager: they are not in the backups.

## Restore from a backup

For `dev` and `prod`; the example is `prod`. It overwrites both databases. If
the damage is less than 7 days old, use Time Travel instead (next section).

1. Choose a day in the releases of `coffee-db-backup-store` and download its files
   to an empty folder outside any repository:
   `gh release download <name> --repo PolRecasensSarra/coffee-db-backup-store --dir <folder>`.
2. Save the age private key to a file outside any repository.
3. `node scripts/restore.ts --env prod --from <folder> --identity <key file>`.
   It applies nothing: it prints the commands of the next steps. The backup
   must come from the same environment.
4. Close writing: `gh workflow run lockdown.yml -f environment=prod -f enabled=on`.
5. From `apps/api`, run `wrangler d1 time-travel info` for the two databases
   and write the bookmarks down: they are the way back.
6. Run the two `wrangler d1 execute` commands, one at a time. Each one is all
   or nothing. Writing stays closed afterwards.
7. Look at the panel: the number of coffees, a few of them, the users.
8. Run `daily.yml`. A backup brings back accounts deleted after it was made;
   this removes from D1 the ones that no longer exist in Auth. Do it before
   reopening.
9. Run `publish.yml` with `mode=rebuild`.
10. Reopen writing: the same workflow with `enabled=off`.
11. Delete the key file, the downloaded backup and the folder with the plain files.

If something is wrong after step 6, go back with the bookmarks (next section).

Users' own photos (`photos-*`) are not in the backup: this does not touch them
and cannot bring them back.

The accounts file imports into the Auth emulator
(`FIREBASE_AUTH_EMULATOR_HOST`); to check it:
`pnpm exec firebase emulators:exec --only auth --project demo-brewari --config firebase/firebase.json "pnpm --filter @coffee-db/scripts exec vitest run test/emulator.test.ts"`

## Undo with Time Travel

D1 can go back to any moment of the last 7 days (Free plan). From `apps/api`,
for each database that needs it (`coffee-db-prod`, `library-prod`,
`photos-prod`):

1. Close writing with `lockdown.yml`.
2. `pnpm exec wrangler d1 time-travel info coffee-db-prod --env prod` and write
   the bookmark down: it undoes the undo.
3. `pnpm exec wrangler d1 time-travel restore coffee-db-prod --env prod --timestamp=<2026-12-23T03:00:00Z>`,
   or `--bookmark=<bookmark>`.
4. Going back also brings back the `lockdown` setting of that moment: check it
   in the panel.
5. Run `daily.yml`, then `publish.yml` with `mode=rebuild`, and reopen writing.

## Incidents

### Attack or spam

1. Close writing: the panel's button or `lockdown.yml`.
2. Read the audit log and the newest coffees and reports in the panel.
3. Ban the users in the panel and disable their accounts in the Firebase
   console (Authentication → Users).
4. Reject or delete what they sent, and publish.
5. Reopen writing.

### Admin account compromised

1. Secure the Google account: new password, close every session.
2. In Firebase, disable the user, or revoke its sessions.
3. Take its uid out of `ADMIN_UIDS`, on `coffee-db-admin` and `coffee-db-api`:
   `wrangler secret put ADMIN_UIDS --env prod` in `apps/admin` and `apps/api`.
   It takes effect at once.
4. `node scripts/admin-totp.mjs prod`: new second factor, every panel session ends.
5. Read `audit_log` from the day it started, and undo what was touched: by hand
   in the panel, or with Time Travel.
6. Put the uid back when the account is safe.

### A secret leaked

Revoke first, then make a new one and store it where [SETUP.md](SETUP.md) says.
Afterwards read the logs of that service for the days it was exposed.

| Secret | Revoke and replace |
|---|---|
| Cloudflare token | Cloudflare → API tokens → Roll; `CLOUDFLARE_API_TOKEN` in `dev`, `prod` and `prod-jobs` |
| GitHub App key | The App's settings: new key, delete the old one; `GITHUB_APP_PRIVATE_KEY` of `coffee-db-api` |
| Deploy key | Settings → Deploy keys of `coffee-db-assets`: delete, add a new one; `ASSETS_DEPLOY_KEY` in `dev`, `prod` and `prod-jobs` |
| Key of the App "Brewari backups" | The App's settings: new key, delete the old one; `BACKUPS_APP_PRIVATE_KEY` in `dev` and `prod-jobs` |
| Gmail app password | Google account → App passwords: delete, make another; `node scripts/email-secrets.mjs` |
| `UNSUBSCRIBE_SECRET` | `node scripts/unsubscribe-secret.mjs prod`; the links of emails already sent stop working |
| `age` private key | New key pair; `AGE_RECIPIENT` in `dev` and `prod-jobs` |

The old backups still open with the old `age` key. If someone may have both the
key and the repository, delete those releases: `gh release delete <name> --cleanup-tag`.
The next run raises `backup_history` once: that is expected.

### Takedown (rights, GDPR)

1. Reject or delete the coffee in the panel and publish.
2. If the photo must also leave the history, follow "Remove a photo from the
   history of coffee-db-assets".

### Daily quota used up

1. Look at Cloudflare's analytics for what used it.
2. Fix it, or close writing if it is abuse.
3. The limits start again at 00:00 UTC.

### Broken data

1. Close writing.
2. Less than 7 days ago: "Undo with Time Travel". Longer: "Restore from a backup".

### A migration failed in prod

1. The new code is not deployed: migrations run first and `deploy-prod.yml`
   stops there. The API keeps running the old code.
2. Fix the migration and make a new tag, or go back with Time Travel.

### The phone with the codes is lost

1. `node scripts/admin-totp.mjs prod` makes a new key and closes every session.
2. Add it to the new phone.

## Watchdog

`watchdog.yml` runs every day at 07:23 UTC. It fails when the last backup of
prod is over 20 hours old, when one over 30 days was not deleted, or when the
API does not answer 401 without a token. It needs neither the cron, its GitHub
App nor our Gmail: GitHub itself emails
[whoever last edited the `cron` line](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs).

GitHub [disables the schedules](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows)
of a public repository after 60 days without activity. To turn it on again:
Actions → Watchdog → Enable workflow.

## Alerts

Each one appears at most once a day in the panel.

| Alert | What happened | What to do |
|---|---|---|
| `quota` | A daily limit of the free plan passed 70 % | Look at Cloudflare's analytics; if it is abuse, run `lockdown.yml` |
| `publish_stuck` | A job was started and never reported success | Open its last run in GitHub Actions |
| `dispatch_failed` | The cron could not start a workflow | Check the GitHub App and its private key secret |
| `publish_conflict` | Two coffees share a barcode or a name; the newer is not published | Merge or fix them in the panel |
| `files_80` | 16,000 of 20,000 static files | See "Limits" below |
| `catalog_size` | The compressed catalog is over 15 MB | Plan to split the full file |
| `backup_failed` | A backup run failed (the alert comes the same day) or never finished (after 26 hours) | Open the last `daily.yml` run |
| `backup_history` | A backup of the last 30 days is no longer stored | If you did not delete it, replace the key of the App "Brewari backups" (table in "A secret leaked") |
| `reconcile_blocked` | Auth answered too few accounts; none was deleted from D1 | Check the accounts in the Firebase console |
| `auth_hashes_missing` | The backup has no password hashes | Give the service account `firebaseauth.configs.getHashConfig` with a custom role |
| `signup_spike` | Many accounts created in a day | Check them; if it is abuse, run `lockdown.yml` |
| `notify_failed` | A notice stayed unsent for 3 days and was given up | Check the Gmail app password and the last `publish.yml` runs |

## Emails

Every action writes an `events` row in the same batch; the notices step of
`publish.yml` turns the unsent ones into emails and marks them. The cron adds
one `digest.daily` row a day while coffees, reports or proposed changes
wait for review. Notices only count as work for the cron with `NOTIFY_EVENTS = "true"`.
