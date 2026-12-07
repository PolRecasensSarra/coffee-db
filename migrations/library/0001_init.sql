-- Block 2: only `meta`, to prove the migration circuit (local, CI, dev, prod).
-- The personal library tables arrive in block 21.
CREATE TABLE meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

INSERT INTO meta (key, value, updated_at)
VALUES ('database', 'library', CAST(unixepoch('subsec') * 1000 AS INTEGER));
