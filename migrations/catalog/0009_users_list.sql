-- Admin panel: users who sent coffees, most recent submission first.
CREATE INDEX users_last_submit ON users (last_submit_at, uid) WHERE last_submit_at IS NOT NULL;
