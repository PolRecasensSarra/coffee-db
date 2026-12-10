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
