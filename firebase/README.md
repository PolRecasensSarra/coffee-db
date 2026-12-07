# firebase

Only the Firebase Auth emulator for local development (plan 2.7). Firebase
is used for Auth and App Check only; nothing here is deployed.

```sh
pnpm emulators   # Auth emulator on 127.0.0.1:9099 (needs Java 21+)
```

`.firebaserc` aliases: `dev` and `prod` for `pnpm firebase --project dev …`.
