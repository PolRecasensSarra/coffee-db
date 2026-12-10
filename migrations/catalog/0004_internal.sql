-- Block 5.7: publication reads roasters changed since a cursor
-- (updated_at, id), like coffees_updated does for coffees.
CREATE INDEX roasters_updated ON roasters (updated_at, id);
