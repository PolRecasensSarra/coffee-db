-- Block 15: the roaster's description is short, 300 characters at most
-- (catalog.json, schema-v3). SQLite cannot change the CHECK of 0002 without
-- rebuilding coffees, so two triggers add the tighter limit; the old CHECK
-- (2000) stays as an outer bound. No coffee had a description when this ran.
CREATE TRIGGER coffees_description_max_insert
BEFORE INSERT ON coffees
WHEN length(NEW.description) > 300
BEGIN
  SELECT RAISE(ABORT, 'CHECK constraint failed: description <= 300');
END;

CREATE TRIGGER coffees_description_max_update
BEFORE UPDATE OF description ON coffees
WHEN length(NEW.description) > 300
BEGIN
  SELECT RAISE(ABORT, 'CHECK constraint failed: description <= 300');
END;

UPDATE meta SET value = '3', updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
WHERE key = 'schema_version';
