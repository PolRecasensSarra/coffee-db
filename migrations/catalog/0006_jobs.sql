-- Block 7: the daily cleanup deletes notices sent more than 90 days ago.
CREATE INDEX events_notified ON events (notified_at) WHERE notified_at IS NOT NULL;
