-- Block 6: schema-v2 adds no table or column. It publishes the shared
-- test vectors of the duplicate keys (schema/test-vectors) so the app can
-- pin them with the catalog. meta keeps the version catalog.json says.
UPDATE meta SET value = '2', updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
WHERE key = 'schema_version';
