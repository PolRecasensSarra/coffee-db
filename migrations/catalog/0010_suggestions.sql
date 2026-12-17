-- Changes a user proposes to a coffee of the catalog, pending the admin.
-- `changes` holds only the changed fields, `base` what the coffee said then.
CREATE TABLE suggestions (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND substr(id, 15, 1) = '7'),
  coffee_id TEXT NOT NULL REFERENCES coffees (id) ON DELETE CASCADE,
  created_by TEXT REFERENCES users (uid) ON DELETE SET NULL,
  changes TEXT NOT NULL CHECK (json_valid(changes) AND json_type(changes) = 'object'),
  base TEXT NOT NULL CHECK (json_valid(base) AND json_type(base) = 'object'),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'applied', 'rejected')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  reviewed_by TEXT,
  reviewed_at INTEGER
) STRICT;

-- One open change per user and coffee: a new one takes its place.
CREATE UNIQUE INDEX suggestions_open ON suggestions (coffee_id, created_by) WHERE status = 'open';
CREATE INDEX suggestions_coffee_user ON suggestions (coffee_id, created_by);
CREATE INDEX suggestions_created_by ON suggestions (created_by);
CREATE INDEX suggestions_queue ON suggestions (created_at, id) WHERE status = 'open';

-- The daily limit of changes a user may send (UTC day, as day_key).
ALTER TABLE users ADD COLUMN suggestion_day INTEGER NOT NULL DEFAULT 0 CHECK (suggestion_day >= 0);
ALTER TABLE users ADD COLUMN suggestion_count INTEGER NOT NULL DEFAULT 0 CHECK (suggestion_count BETWEEN 0 AND 20);

UPDATE meta SET value = '4', updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
WHERE key = 'schema_version';
