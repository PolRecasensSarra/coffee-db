-- Discover's Popular row (18 dic): how many different people have each
-- catalog coffee in their library. No uid here: only "coffee -> people".
-- Kept by the triggers below in the same statement that writes `items`,
-- so it can never drift, and reading it never reads a library (3.4).

-- A user's live coffees by catalog id: lets the triggers ask "does this
-- person still have this coffee?" without scanning.
CREATE INDEX items_coffee_owner ON items (uid, json_extract(data, '$.catalog_id'))
  WHERE kind = 'coffee' AND deleted_at IS NULL;

CREATE TABLE popular_counts (
  catalog_id TEXT PRIMARY KEY NOT NULL,
  users INTEGER NOT NULL CHECK (users > 0)
) STRICT, WITHOUT ROWID;

-- Most people first, then by id: the Popular list reads only this index.
CREATE INDEX popular_rank ON popular_counts (users DESC, catalog_id);

-- Once, for the libraries that already exist.
INSERT INTO popular_counts (catalog_id, users)
SELECT json_extract(data, '$.catalog_id') AS cid, COUNT(DISTINCT uid)
FROM items
WHERE kind = 'coffee' AND deleted_at IS NULL AND json_extract(data, '$.catalog_id') IS NOT NULL
GROUP BY cid;

-- A new live coffee: +1 if it is this person's first one with that catalog id.
CREATE TRIGGER popular_insert AFTER INSERT ON items
WHEN new.kind = 'coffee' AND new.deleted_at IS NULL AND json_extract(new.data, '$.catalog_id') IS NOT NULL
 AND (SELECT count(*) FROM (SELECT 1 FROM items WHERE uid = new.uid AND kind = 'coffee' AND deleted_at IS NULL
      AND json_extract(data, '$.catalog_id') = json_extract(new.data, '$.catalog_id') LIMIT 2)) = 1
BEGIN
  INSERT INTO popular_counts (catalog_id, users) VALUES (json_extract(new.data, '$.catalog_id'), 1)
  ON CONFLICT (catalog_id) DO UPDATE SET users = users + 1;
END;

-- An item becomes a live coffee with a (new) catalog id: +1 if it is this person's first one.
CREATE TRIGGER popular_update_add AFTER UPDATE ON items
WHEN new.kind = 'coffee' AND new.deleted_at IS NULL AND json_extract(new.data, '$.catalog_id') IS NOT NULL
 AND (old.deleted_at IS NOT NULL OR json_extract(old.data, '$.catalog_id') IS NOT json_extract(new.data, '$.catalog_id'))
 AND (SELECT count(*) FROM (SELECT 1 FROM items WHERE uid = new.uid AND kind = 'coffee' AND deleted_at IS NULL
      AND json_extract(data, '$.catalog_id') = json_extract(new.data, '$.catalog_id') LIMIT 2)) = 1
BEGIN
  INSERT INTO popular_counts (catalog_id, users) VALUES (json_extract(new.data, '$.catalog_id'), 1)
  ON CONFLICT (catalog_id) DO UPDATE SET users = users + 1;
END;

-- A live coffee is deleted or changes catalog id: -1 if this person has no other one with it.
-- The DELETE goes first: with users = 1 the row goes; otherwise the UPDATE lowers it.
CREATE TRIGGER popular_update_remove AFTER UPDATE ON items
WHEN old.kind = 'coffee' AND old.deleted_at IS NULL AND json_extract(old.data, '$.catalog_id') IS NOT NULL
 AND (new.deleted_at IS NOT NULL OR json_extract(new.data, '$.catalog_id') IS NOT json_extract(old.data, '$.catalog_id'))
 AND NOT EXISTS (SELECT 1 FROM items WHERE uid = old.uid AND kind = 'coffee' AND deleted_at IS NULL
      AND json_extract(data, '$.catalog_id') = json_extract(old.data, '$.catalog_id'))
BEGIN
  DELETE FROM popular_counts WHERE catalog_id = json_extract(old.data, '$.catalog_id') AND users = 1;
  UPDATE popular_counts SET users = users - 1 WHERE catalog_id = json_extract(old.data, '$.catalog_id');
END;

-- A row removed (account deletion; tombstone purges never match): same as above.
CREATE TRIGGER popular_delete AFTER DELETE ON items
WHEN old.kind = 'coffee' AND old.deleted_at IS NULL AND json_extract(old.data, '$.catalog_id') IS NOT NULL
 AND NOT EXISTS (SELECT 1 FROM items WHERE uid = old.uid AND kind = 'coffee' AND deleted_at IS NULL
      AND json_extract(data, '$.catalog_id') = json_extract(old.data, '$.catalog_id'))
BEGIN
  DELETE FROM popular_counts WHERE catalog_id = json_extract(old.data, '$.catalog_id') AND users = 1;
  UPDATE popular_counts SET users = users - 1 WHERE catalog_id = json_extract(old.data, '$.catalog_id');
END;
