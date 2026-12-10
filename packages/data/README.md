# packages/data

The only module the webs use to reach the API and Firebase (Principle 1,
rule 15). Components never call `fetch` themselves.

- `createAdminClient({ getToken })`: one typed function per `/v1/admin/*`
  route. One request per call; the only retry is once with a fresh token on
  `401 unauthorized`. Failures are `AdminApiError { status, code, extra }`.
- `createAuth(config)`: Firebase Auth (Google or email and password), kept
  per tab.

The public API client of the web arrives in block 9.
