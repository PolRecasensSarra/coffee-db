-- Admin panel: when each user last sent something, a coffee or a proposed change. NULL = nothing yet.
-- `last_submit_at` stays as it is: it holds the limit between coffees.
ALTER TABLE users ADD COLUMN last_sent_at INTEGER;

UPDATE users SET last_sent_at = (
  SELECT max(sent.at) FROM (
    SELECT users.last_submit_at AS at
    UNION ALL
    SELECT max(created_at) FROM suggestions WHERE created_by = users.uid
  ) sent
);

-- The Users list, most recent first. Nothing else read the old one.
CREATE INDEX users_last_sent ON users (last_sent_at, uid) WHERE last_sent_at IS NOT NULL;
DROP INDEX users_last_submit;
