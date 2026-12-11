-- Block 22: the Audit screen filters by coffee, roaster or admin, newest first.
CREATE INDEX audit_log_coffee ON audit_log (coffee_id, created_at, id) WHERE coffee_id IS NOT NULL;
CREATE INDEX audit_log_roaster ON audit_log (roaster_id, created_at, id) WHERE roaster_id IS NOT NULL;
CREATE INDEX audit_log_admin ON audit_log (admin_uid, created_at, id);
