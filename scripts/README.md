# scripts

Node scripts run by GitHub Actions (publish, alerts, backups; block 7) and
admin tools Pol runs on his PC:

- `publish.ts`, `publish-complete.ts` and the small steps around them: the
  `publish.yml` workflow (format in [docs/DATA.md](../docs/DATA.md), procedures
  in [docs/RUNBOOK.md](../docs/RUNBOOK.md)).
- `backup.ts`, `backup-publish.ts`: the `daily.yml` workflow (encrypted backup,
  deletion of the ones over 30 days, deleted accounts, alerts).
- `restore.ts --env dev|prod --from <folder> --identity <age key file>`: turns a
  backup into SQL and an accounts file; applies nothing.
- `watchdog.ts`: the `watchdog.yml` workflow (is the last backup of prod recent,
  and are the old ones gone?).
- `admin-totp.mjs dev|prod`: the admin panel's 6-digit second factor (block 3).
- `email-secrets.mjs`: the Gmail account, app password and admin address of
  the email notices, stored in GitHub (block 8).
- `unsubscribe-secret.mjs dev|prod`: the key of the one-click unsubscribe
  links, set in the API Worker and in the GitHub environment (block 5/8).
- `notices.ts --env dev|prod`: the emails of block 8 (notices to the admin and
  to authors), from the unsent events.
