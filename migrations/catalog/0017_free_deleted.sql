-- A deleted coffee no longer holds its barcodes: they can be added again.
DELETE FROM barcodes WHERE coffee_id IN (SELECT id FROM coffees WHERE status = 'deleted');
-- A roaster with a coffee in the catalog is approved. The publication has to see it changed.
UPDATE roasters SET status = 'approved', updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
WHERE status = 'pending' AND id IN (SELECT roaster_id FROM coffees WHERE status = 'approved');
UPDATE meta SET value = CAST(CAST(unixepoch('subsec') * 1000 AS INTEGER) AS TEXT), updated_at = CAST(unixepoch('subsec') * 1000 AS INTEGER)
WHERE key = 'last_change_at';
