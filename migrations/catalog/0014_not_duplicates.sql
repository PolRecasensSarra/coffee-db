-- Admin panel, Duplicates: pairs the admin said are different coffees.
CREATE TABLE not_duplicates (
  first_id TEXT NOT NULL REFERENCES coffees (id) ON DELETE CASCADE,
  second_id TEXT NOT NULL REFERENCES coffees (id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (first_id, second_id),
  CHECK (first_id < second_id)
) STRICT, WITHOUT ROWID;

-- The pairs of a coffee on either side (and its cascade).
CREATE INDEX not_duplicates_second ON not_duplicates (second_id);
