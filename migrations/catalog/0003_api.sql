-- Block 5: "Mis envíos" reads only the index (Principle 1, "≤ 21 filas").
-- D1 counts every row it walks, index entries and table rows alike: with
-- (created_by, updated_at) alone each result cost 2 rows (index + table).
-- This covering index holds everything the query returns, so a page of 20
-- costs about 21 rows. It keeps the created_by prefix that ON DELETE SET NULL
-- needs when an account is deleted.
DROP INDEX coffees_created_by;
CREATE INDEX coffees_created_by ON coffees (created_by, updated_at, id, status, merged_into, name);
