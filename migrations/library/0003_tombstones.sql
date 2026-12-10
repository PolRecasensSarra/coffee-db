-- Block 7: the daily cleanup purges library tombstones older than 90 days.
CREATE INDEX items_tombstones ON items (deleted_at) WHERE deleted_at IS NOT NULL;
