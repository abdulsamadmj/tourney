-- ============================================================================
-- Bring-your-own storage (WP-S): a tournament owner can keep the tournament's photos and logos
-- in their own S3-compatible bucket (packages/storage). Additive only.
--
--   storage_backends  one row per bucket a tournament connected. At most one is "current"
--                     (status != 'disabled'); retired rows keep their sealed keys so the photos
--                     already in that bucket keep showing, and are deleted once no object uses them.
--   media_objects     where every uploaded file lives: backend id + key, never a URL.
--   storage_audit     insert-only log of every storage change (never a secret).
-- ============================================================================

CREATE TABLE IF NOT EXISTS storage_backends (
    id TEXT PRIMARY KEY NOT NULL,
    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,                 -- @tourney/storage ProviderId ('r2', 'b2', 'aws', ...)
    kind TEXT NOT NULL CHECK (kind IN ('s3', 'azure')),
    config TEXT NOT NULL,                   -- JSON StorageConfig WITHOUT credentials (validated endpoint, region, bucket, ...)
    form TEXT NOT NULL DEFAULT '{}',        -- JSON of the non-secret form answers, to prefill "Edit"
    endpoint_host TEXT NOT NULL,
    bucket TEXT NOT NULL,
    key_id_hint TEXT NOT NULL,              -- maskSecret(accessKeyId): the only credential text GET returns
    access_key_id_sealed TEXT,              -- serializeSealed(), field 'accessKeyId' (NULL for Azure SAS)
    secret_sealed TEXT NOT NULL,            -- field 'secretAccessKey' or 'sasToken'
    key_version INTEGER NOT NULL,           -- CRED_KEK_V<n> used for the seals
    status TEXT NOT NULL DEFAULT 'unverified'
        CHECK (status IN ('unverified', 'active', 'degraded', 'failed', 'disabled')),
    mode TEXT NOT NULL DEFAULT 'private' CHECK (mode IN ('public', 'private')),
    capabilities TEXT NOT NULL DEFAULT '{}',-- JSON of driver.capabilities
    last_verified_at TEXT,
    last_verify_ok INTEGER NOT NULL DEFAULT 0 CHECK (last_verify_ok IN (0, 1)), -- steps 1-4 passed on the last test
    last_verify TEXT,                       -- JSON steps of the last connection test (codes and hints, no secrets)
    last_error_code TEXT,                   -- StorageErrorCode
    consecutive_failures INTEGER NOT NULL DEFAULT 0,
    cache_gen INTEGER NOT NULL DEFAULT 0,   -- bumped on every credential change
    fallback_enabled INTEGER NOT NULL DEFAULT 0 CHECK (fallback_enabled IN (0, 1)),
    fallback_cap_bytes INTEGER NOT NULL DEFAULT 0 CHECK (fallback_cap_bytes >= 0),
    created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    activated_at TEXT,
    disabled_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS idx_storage_backends_tournament ON storage_backends(tournament_id);
-- One current (not retired) bucket per tournament.
CREATE UNIQUE INDEX IF NOT EXISTS ux_storage_backends_current ON storage_backends(tournament_id) WHERE status != 'disabled';

CREATE TABLE IF NOT EXISTS media_objects (
    id TEXT PRIMARY KEY NOT NULL,
    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    backend_id TEXT NOT NULL,               -- 'platform-r2' or storage_backends.id
    key TEXT NOT NULL UNIQUE,               -- <bucket>/<tournament_id>/<time>-<random>.<ext>, the same in every backend
    size INTEGER NOT NULL DEFAULT 0 CHECK (size >= 0), -- 0 = unknown (backfilled rows)
    content_type TEXT,
    etag TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'missing')),
    fallback INTEGER NOT NULL DEFAULT 0 CHECK (fallback IN (0, 1)), -- stored in platform R2 while the tenant bucket was down
    created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    migrated_at TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS idx_media_objects_tournament ON media_objects(tournament_id, backend_id, status);

-- No foreign keys: rows outlive the tournaments and users they describe.
CREATE TABLE IF NOT EXISTS storage_audit (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    tournament_id TEXT NOT NULL,
    backend_id TEXT,
    actor_user_id TEXT,
    action TEXT NOT NULL CHECK (action IN ('save', 'test', 'activate', 'disconnect', 'migrate', 'fallback', 'fallback_settings', 'status')),
    provider TEXT,
    endpoint_host TEXT,
    key_id_hint TEXT,
    result TEXT NOT NULL,                   -- 'ok' or a StorageErrorCode / short code
    detail TEXT,                            -- JSON, never a secret
    ip TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS idx_storage_audit_tournament ON storage_audit(tournament_id, at);

-- ---------------------------------------------------------------- backfill
-- Every file uploaded before 0007 lives in platform R2 under the key its /media/<key> URL names.
-- Sizes are unknown (0) until a copy reads them. Repeatable: keys are unique.
INSERT OR IGNORE INTO media_objects (id, tournament_id, backend_id, key)
SELECT lower(hex(randomblob(16))), tournament_id, 'platform-r2', substr(photo_url, 8)
  FROM players WHERE photo_url LIKE '/media/_%';
INSERT OR IGNORE INTO media_objects (id, tournament_id, backend_id, key)
SELECT lower(hex(randomblob(16))), tournament_id, 'platform-r2', substr(logo_url, 8)
  FROM teams WHERE logo_url LIKE '/media/_%';
INSERT OR IGNORE INTO media_objects (id, tournament_id, backend_id, key)
SELECT lower(hex(randomblob(16))), id, 'platform-r2', substr(logo_url, 8)
  FROM tournaments WHERE logo_url LIKE '/media/_%';
INSERT OR IGNORE INTO media_objects (id, tournament_id, backend_id, key)
SELECT lower(hex(randomblob(16))), id, 'platform-r2', substr(banner_url, 8)
  FROM tournaments WHERE banner_url LIKE '/media/_%';
