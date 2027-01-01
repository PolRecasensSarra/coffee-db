-- The panel counts the new roasters (pending, with a coffee in the queue) from the few pending ones.
CREATE INDEX roasters_pending ON roasters (status) WHERE status = 'pending';
