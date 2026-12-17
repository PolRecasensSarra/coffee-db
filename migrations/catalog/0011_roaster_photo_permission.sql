-- Admin panel: did the roaster let us use their photos? Never published.
ALTER TABLE roasters ADD COLUMN photo_permission TEXT CHECK (photo_permission IN ('yes', 'no', 'pending'));
ALTER TABLE roasters ADD COLUMN photo_permission_at INTEGER CHECK (photo_permission_at >= 0);
