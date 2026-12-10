# scripts

Node scripts run by GitHub Actions (publish, alerts, backups; block 7) and
admin tools Pol runs on his PC:

- `publish.ts`, `publish-complete.ts` and the small steps around them: the
  `publish.yml` workflow (format in [docs/DATA.md](../docs/DATA.md), procedures
  in [docs/RUNBOOK.md](../docs/RUNBOOK.md)).
- `admin-totp.mjs dev|prod`: the admin panel's 6-digit second factor (block 3).
- `unsubscribe-secret.mjs dev|prod`: the key of the one-click unsubscribe
  links, set in the API Worker and in the GitHub environment (block 5/8).
