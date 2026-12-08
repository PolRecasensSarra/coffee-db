-- Block 21.2 (the table), created in block 5 with POST /v1/library/sync.
-- One table for everything a user keeps in their cloud library: each row is
-- one item of the phone (its uuid) as JSON. Unknown fields stay in `data`
-- as they came, so an old app never drops fields of a newer one (21.4).
--
-- updated_at is the SERVER's time, and strictly increasing per user (the
-- sync statement takes max(now, last + 1)), so a cursor never skips a
-- change written by another request. A deletion keeps the row as a
-- tombstone (data NULL, deleted_at set) for 90 days (block 7 purges them).
CREATE TABLE items (
  uid TEXT NOT NULL CHECK (length(uid) BETWEEN 1 AND 128),
  kind TEXT NOT NULL CHECK (kind IN ('coffee', 'purchase', 'equipment', 'recipe', 'wishlist', 'settings')),
  id TEXT NOT NULL CHECK (length(id) BETWEEN 1 AND 64),
  data TEXT CHECK (data IS NULL OR (json_valid(data) AND json_type(data) = 'object' AND length(data) <= 32768)),
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER,
  PRIMARY KEY (uid, kind, id),
  CHECK ((data IS NULL) = (deleted_at IS NOT NULL))
) STRICT, WITHOUT ROWID;

-- Changes after the cursor, in cursor order; also the per-user maximum.
CREATE INDEX items_changes ON items (uid, updated_at, kind, id);

INSERT INTO meta (key, value, updated_at)
VALUES ('schema_version', '1', CAST(unixepoch('subsec') * 1000 AS INTEGER));
