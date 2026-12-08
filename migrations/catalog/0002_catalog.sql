-- Block 4: the catalog tables (plan 4.2–4.5 and 4.8), schema v1.
--
-- Conventions (4.2):
--   ids        TEXT, UUID v7 (36 characters, version digit 7)
--   dates      INTEGER, milliseconds since 1970 in UTC
--   yes/no     INTEGER with CHECK (x IN (0, 1))
--   lists      TEXT JSON with CHECK (json_valid(x)) and a maximum length
--   uid        TEXT, the Firebase uid
-- Enums (form, roast level, process…) are checked by the API (Zod, from
-- schema/catalog.json), never here: a new value needs no migration. Only what
-- never changes has a CHECK: states, ranges and size limits (the numbers are
-- the `limits` of catalog.json; a test keeps both in step).
--
-- Foreign keys: the parts of a coffee (origins, packages, barcodes, photos,
-- reports, events) go with it (ON DELETE CASCADE). Links between entities
-- never cascade: a roaster with coffees, or a coffee others were merged into,
-- cannot be deleted. Deleting a user keeps their coffees and reports without
-- an author (ON DELETE SET NULL, decision 22).

CREATE TABLE users (
  uid TEXT PRIMARY KEY NOT NULL CHECK (length(uid) BETWEEN 1 AND 128),
  created_at INTEGER NOT NULL,
  notify_by_email INTEGER NOT NULL DEFAULT 1 CHECK (notify_by_email IN (0, 1)),
  pending_count INTEGER NOT NULL DEFAULT 0 CHECK (pending_count BETWEEN 0 AND 30),
  last_submit_at INTEGER,
  -- UTC day number (days since 1970) of day_count.
  day_key INTEGER NOT NULL DEFAULT 0 CHECK (day_key >= 0),
  day_count INTEGER NOT NULL DEFAULT 0 CHECK (day_count BETWEEN 0 AND 20),
  approved_count INTEGER NOT NULL DEFAULT 0 CHECK (approved_count >= 0),
  banned INTEGER NOT NULL DEFAULT 0 CHECK (banned IN (0, 1)),
  accepted_terms_version INTEGER CHECK (accepted_terms_version >= 1)
) STRICT;

CREATE TABLE roasters (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND substr(id, 15, 1) = '7'),
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  name_key TEXT NOT NULL CHECK (length(name_key) BETWEEN 1 AND 120),
  country_code TEXT CHECK (length(country_code) = 2 AND country_code = upper(country_code)),
  website TEXT CHECK (website LIKE 'https://%' AND length(website) <= 500),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'merged')),
  merged_into TEXT REFERENCES roasters (id),
  coffee_count INTEGER NOT NULL DEFAULT 0 CHECK (coffee_count >= 0),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  CHECK ((status = 'merged') = (merged_into IS NOT NULL)),
  CHECK (merged_into IS NULL OR merged_into <> id)
) STRICT;

CREATE TABLE coffees (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND substr(id, 15, 1) = '7'),
  -- Identity
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  roaster_id TEXT NOT NULL REFERENCES roasters (id),
  slug TEXT UNIQUE CHECK (length(slug) BETWEEN 1 AND 200),
  description TEXT CHECK (length(description) <= 2000),
  product_url TEXT CHECK (product_url LIKE 'https://%' AND length(product_url) <= 500),
  has_front_photo INTEGER NOT NULL DEFAULT 0 CHECK (has_front_photo IN (0, 1)),
  has_back_photo INTEGER NOT NULL DEFAULT 0 CHECK (has_back_photo IN (0, 1)),
  edition TEXT CHECK (length(edition) <= 80),
  limited_edition INTEGER NOT NULL DEFAULT 0 CHECK (limited_edition IN (0, 1)),
  discontinued INTEGER NOT NULL DEFAULT 0 CHECK (discontinued IN (0, 1)),
  -- Composition
  composition TEXT NOT NULL,
  importer TEXT CHECK (length(importer) <= 120),
  -- In the cup
  roast_level TEXT,
  best_for TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(best_for) AND json_type(best_for) = 'array' AND json_array_length(best_for) <= 8),
  species TEXT,
  arabica_percent INTEGER CHECK (arabica_percent BETWEEN 1 AND 100),
  is_decaf INTEGER NOT NULL DEFAULT 0 CHECK (is_decaf IN (0, 1)),
  decaf_method TEXT CHECK (decaf_method IS NULL OR is_decaf = 1),
  -- Quality and profile
  is_specialty INTEGER NOT NULL DEFAULT 0 CHECK (is_specialty IN (0, 1)),
  sca_score REAL CHECK (sca_score BETWEEN 80 AND 100),
  roaster_notes TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(roaster_notes) AND json_type(roaster_notes) = 'array' AND json_array_length(roaster_notes) <= 30),
  certifications TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(certifications) AND json_type(certifications) = 'array' AND json_array_length(certifications) <= 10),
  -- Metadata: always set by the API, never by the client (Principle 3.3)
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'merged', 'deleted')),
  created_by TEXT REFERENCES users (uid) ON DELETE SET NULL,
  created_via TEXT NOT NULL CHECK (created_via IN ('web', 'app', 'import', 'admin')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  reviewed_by TEXT,
  reviewed_at INTEGER,
  merged_into TEXT REFERENCES coffees (id),
  possible_duplicates TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(possible_duplicates) AND json_type(possible_duplicates) = 'array' AND json_array_length(possible_duplicates) <= 50),
  name_key TEXT NOT NULL CHECK (length(name_key) BETWEEN 1 AND 120),
  dedupe_key TEXT NOT NULL CHECK (dedupe_key = roaster_id || '|' || name_key),
  CHECK ((status = 'merged') = (merged_into IS NOT NULL)),
  CHECK (merged_into IS NULL OR merged_into <> id),
  CHECK ((reviewed_by IS NULL) = (reviewed_at IS NULL))
) STRICT;

-- One row per component (plan 4.4); at most 10 (position 0–9).
CREATE TABLE coffee_origins (
  coffee_id TEXT NOT NULL REFERENCES coffees (id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 9),
  country_code TEXT NOT NULL CHECK (length(country_code) = 2 AND country_code = upper(country_code)),
  region TEXT CHECK (length(region) <= 120),
  producer TEXT CHECK (length(producer) <= 120),
  washing_station TEXT CHECK (length(washing_station) <= 120),
  altitude_min INTEGER CHECK (altitude_min BETWEEN 0 AND 9000),
  altitude_max INTEGER CHECK (altitude_max BETWEEN 0 AND 9000),
  varieties TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(varieties) AND json_type(varieties) = 'array' AND json_array_length(varieties) <= 10),
  harvest TEXT CHECK (length(harvest) <= 20),
  process TEXT,
  process_detail TEXT CHECK (length(process_detail) <= 200),
  percent INTEGER CHECK (percent BETWEEN 1 AND 100),
  PRIMARY KEY (coffee_id, position),
  CHECK (altitude_min IS NULL OR altitude_max IS NULL OR altitude_min <= altitude_max)
) STRICT, WITHOUT ROWID;

-- Formats of a coffee (weight, form, barcode as printed); at most 10.
CREATE TABLE coffee_packages (
  coffee_id TEXT NOT NULL REFERENCES coffees (id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK (position BETWEEN 0 AND 9),
  weight_g INTEGER CHECK (weight_g BETWEEN 1 AND 100000),
  form TEXT NOT NULL,
  barcode TEXT CHECK (length(barcode) BETWEEN 1 AND 32),
  PRIMARY KEY (coffee_id, position)
) STRICT, WITHOUT ROWID;

-- Valid GTINs only (EAN-8, UPC-A, EAN-13, check digit tested by the API), and
-- never store codes starting with 2 (they repeat between shops).
CREATE TABLE barcodes (
  barcode TEXT PRIMARY KEY NOT NULL
    CHECK (length(barcode) IN (8, 12, 13) AND barcode NOT GLOB '*[^0-9]*' AND barcode NOT LIKE '2%'),
  coffee_id TEXT NOT NULL REFERENCES coffees (id) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;

CREATE TABLE pending_photos (
  coffee_id TEXT NOT NULL REFERENCES coffees (id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('front', 'back')),
  webp BLOB NOT NULL CHECK (length(webp) BETWEEN 1 AND 122880),
  PRIMARY KEY (coffee_id, side)
) STRICT, WITHOUT ROWID;

-- Kept for 2 years (decision 19), so no foreign keys: the log outlives what it
-- describes.
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND substr(id, 15, 1) = '7'),
  admin_uid TEXT NOT NULL CHECK (length(admin_uid) BETWEEN 1 AND 128),
  action TEXT NOT NULL CHECK (length(action) BETWEEN 1 AND 40),
  coffee_id TEXT,
  roaster_id TEXT,
  before TEXT CHECK (json_valid(before)),
  after TEXT CHECK (json_valid(after)),
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE reports (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND substr(id, 15, 1) = '7'),
  coffee_id TEXT NOT NULL REFERENCES coffees (id) ON DELETE CASCADE,
  reason TEXT NOT NULL CHECK (reason IN ('spam', 'offensive', 'wrongData', 'duplicate', 'copyright', 'other')),
  text TEXT CHECK (length(text) <= 500),
  created_by TEXT REFERENCES users (uid) ON DELETE SET NULL,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  UNIQUE (coffee_id, created_by)
) STRICT;

-- Outbox (plan 4.5): written in the same batch() as its action. `type` is
-- checked by the API (new kinds of notice need no migration).
CREATE TABLE events (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36 AND substr(id, 15, 1) = '7'),
  type TEXT NOT NULL CHECK (length(type) BETWEEN 1 AND 40),
  coffee_id TEXT REFERENCES coffees (id) ON DELETE CASCADE,
  uid TEXT REFERENCES users (uid) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  notified_at INTEGER
) STRICT;

-- Counters (Principle 1, rule 8): one row per counter, read by key.
CREATE TABLE stats (
  key TEXT PRIMARY KEY NOT NULL CHECK (length(key) BETWEEN 1 AND 60),
  value INTEGER NOT NULL DEFAULT 0 CHECK (value >= 0),
  updated_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- Admin settings (`lockdown`, Principle 2).
CREATE TABLE settings (
  key TEXT PRIMARY KEY NOT NULL CHECK (length(key) BETWEEN 1 AND 60),
  value TEXT NOT NULL CHECK (json_valid(value)),
  updated_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- Indexes (plan 4.8): only those the defined queries use. Foreign keys get
-- the index their ON DELETE needs.
CREATE INDEX roasters_name_key ON roasters (name_key);
CREATE INDEX roasters_merged_into ON roasters (merged_into) WHERE merged_into IS NOT NULL;
CREATE INDEX coffees_created_by ON coffees (created_by, updated_at);
CREATE UNIQUE INDEX coffees_dedupe_key ON coffees (dedupe_key) WHERE status IN ('pending', 'approved');
CREATE INDEX coffees_roaster ON coffees (roaster_id, status);
CREATE INDEX coffees_status_created ON coffees (status, created_at);
CREATE INDEX coffees_status_updated ON coffees (status, updated_at);
CREATE INDEX coffees_status_name ON coffees (status, name_key);
CREATE INDEX coffees_updated ON coffees (updated_at, id);
CREATE INDEX coffees_merged_into ON coffees (merged_into) WHERE merged_into IS NOT NULL;
CREATE INDEX barcodes_coffee ON barcodes (coffee_id);
CREATE INDEX reports_created_by ON reports (created_by);
CREATE INDEX reports_status ON reports (status, created_at);
CREATE INDEX audit_log_created ON audit_log (created_at);
CREATE INDEX events_pending ON events (created_at) WHERE notified_at IS NULL;
CREATE INDEX events_coffee ON events (coffee_id) WHERE coffee_id IS NOT NULL;
CREATE INDEX events_uid ON events (uid) WHERE uid IS NOT NULL;

INSERT INTO meta (key, value, updated_at)
VALUES ('schema_version', '1', CAST(unixepoch('subsec') * 1000 AS INTEGER));
