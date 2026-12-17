-- Admin panel: the Audit screen filters by kind of action.
CREATE INDEX audit_log_action ON audit_log (action, created_at, id);
