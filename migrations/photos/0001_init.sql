-- Users' own coffee photos (card BumxdFXf, 19 dic). Its own database so the
-- library stays small and its daily export does not carry images. One photo
-- per library coffee; only the owner's uid (from the token) reaches it.
CREATE TABLE meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;

INSERT INTO meta (key, value, updated_at)
VALUES ('database', 'photos', CAST(unixepoch('subsec') * 1000 AS INTEGER));

-- photo_id: SHA-256 (hex) of `bytes`, computed by the server. Not WITHOUT
-- ROWID: rows hold blobs of up to 120 KB.
CREATE TABLE photos (
  uid TEXT NOT NULL CHECK (length(uid) BETWEEN 1 AND 128),
  coffee_id TEXT NOT NULL CHECK (length(coffee_id) BETWEEN 1 AND 64),
  photo_id TEXT NOT NULL CHECK (length(photo_id) = 64),
  bytes BLOB NOT NULL CHECK (length(bytes) BETWEEN 1 AND 122880),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (uid, coffee_id)
) STRICT;

INSERT INTO meta (key, value, updated_at)
VALUES ('schema_version', '1', CAST(unixepoch('subsec') * 1000 AS INTEGER));
