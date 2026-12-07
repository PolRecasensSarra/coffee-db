# packages/db

The only access to D1 (Principle 1, rule 15): parameterised statements only,
a LIMIT on every multi-row read, at most 50 queries per request, and a
per-request counter of the rows D1 reports as read and written. Tests run in
workerd against a local D1 with the real migrations.
