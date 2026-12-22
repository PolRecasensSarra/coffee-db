# Runbook

## Publish now (also the takedown)

The cron publishes by itself at most every 15 minutes
(`PUBLISH_MIN_INTERVAL_MIN`). To do it sooner, press **Publish now** in the
admin panel, or start the workflow by hand:

```
gh workflow run publish.yml -f environment=prod -f mode=publish
```

A takedown is: reject or delete the coffee in the panel, then publish. The
coffee and its photo leave the app's files with that run. `mode=rebuild` writes
everything again from the database; the cron also does it once a week.

## Add coffees from roaster websites

Coffees taken from roaster websites go in with **Import** in the panel
(file format `remembrew-catalog` v1). Only facts the roaster publishes:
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

1. Publish first, so the current commit no longer has it.
2. Clone `coffee-db-assets` and, with
   [git-filter-repo](https://github.com/newren/git-filter-repo), remove its
   paths from the environment's branch:
   `git filter-repo --refs prod --invert-paths --path img/<coffee>-<hash>/ --path private/back/<coffee>-<hash>.webp`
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

`daily.yml` keeps one commit a day per environment in `coffee-db-backups`:
`catalog.json.gz.age`, `library-NNN.json.gz.age`, `auth.json.gz.age`
(compressed, then encrypted; older days are `.json.age`, not compressed) and a readable
`manifest.json` (date, counts, sizes, checksums). Git history is the daily
series.

Users' photos (D1 `photos-*`) are not in the daily backup: too large for Git. D1 Time Travel (7 days on Free) is their only extra copy.

Once a year, remove what is older than a year (rewrite the branch with
`git filter-repo` or start it again from the last commit, then force-push). The
next run raises `backup_history` once: that is expected.

To restore passwords you also need the **password hash parameters** of each
Firebase project (console → Authentication → Users → ⋮). Keep them in the
password manager: they are not in the backups.

## Restore dev from a backup

Only `dev` for now. It overwrites the dev databases; D1 Time Travel can undo it.

1. Clone `coffee-db-backups`, branch `dev` (or the commit of the day you want).
2. Save the age private key to a file outside any repository.
3. `node scripts/restore.ts --env dev --from <clone> --identity <key file>`
4. Run the two `wrangler d1 execute` commands it prints, from `apps/api`.
5. Publish with `mode=rebuild`, and delete the key file and the folder with the
   plain files.

The accounts file imports into the Auth emulator
(`FIREBASE_AUTH_EMULATOR_HOST`); to check it:
`pnpm exec firebase emulators:exec --only auth --project demo-remembrew --config firebase/firebase.json "pnpm --filter @coffee-db/scripts exec vitest run test/emulator.test.ts"`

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
| `backup_failed` | A backup run failed | Open the last `daily.yml` run |
| `backup_history` | An earlier backup commit is no longer in the branch | If you did not rewrite it, check who has the deploy key and replace it |
| `reconcile_blocked` | Auth answered too few accounts; none was deleted from D1 | Check the accounts in the Firebase console |
| `auth_hashes_missing` | The backup has no password hashes | Give the service account `firebaseauth.configs.getHashConfig` with a custom role |
| `signup_spike` | Many accounts created in a day | Check them; if it is abuse, run `lockdown.yml` |
| `notify_failed` | A notice stayed unsent for 3 days and was given up | Check the Gmail app password and the last `publish.yml` runs |

## Emails

Every action writes an `events` row in the same batch; the notices step of
`publish.yml` turns the unsent ones into emails and marks them. The cron adds
one `digest.daily` row a day while coffees or reports wait for review. Notices
only count as work for the cron with `NOTIFY_EVENTS = "true"`.
