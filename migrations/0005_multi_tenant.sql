-- ====================================================================
-- Multi-tenant: per-tournament membership, co-admin invites, rate limits.
-- Additive only. Existing admins keep their access (backfill at the end).
-- ====================================================================

ALTER TABLE auth_users ADD COLUMN email_verified_at TEXT;
ALTER TABLE auth_users ADD COLUMN is_platform_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_platform_admin IN (0, 1));
ALTER TABLE profiles ADD COLUMN tournament_id TEXT REFERENCES tournaments(id) ON DELETE SET NULL;
ALTER TABLE tournaments ADD COLUMN media_bytes INTEGER NOT NULL DEFAULT 0 CHECK (media_bytes >= 0);
ALTER TABLE tournaments ADD COLUMN media_count INTEGER NOT NULL DEFAULT 0 CHECK (media_count >= 0);

CREATE INDEX IF NOT EXISTS idx_profiles_tournament ON profiles(tournament_id);

-- Who manages a tournament. Exactly one owner; any number of admins (capped in the Worker).
CREATE TABLE IF NOT EXISTS tournament_members (
    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner', 'admin')),
    invited_by TEXT REFERENCES auth_users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (tournament_id, user_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_tournament_members_user ON tournament_members(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS ux_tournament_owner ON tournament_members(tournament_id) WHERE role = 'owner';

-- Co-admin invite links: https://<host>/join#<token>. Single use, 7 days. Only the SHA-256 is stored.
CREATE TABLE IF NOT EXISTS member_invites (
    id TEXT PRIMARY KEY NOT NULL,
    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin')),
    token_hash TEXT NOT NULL UNIQUE,
    label TEXT,
    created_by TEXT REFERENCES auth_users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    accepted_by TEXT REFERENCES auth_users(id) ON DELETE SET NULL,
    accepted_at TEXT
) STRICT;

CREATE INDEX IF NOT EXISTS idx_member_invites_tournament ON member_invites(tournament_id, created_at);

-- Generic sliding-window counters (sign-up, tournament create, invite create).
CREATE TABLE IF NOT EXISTS rate_events (
    id INTEGER PRIMARY KEY,
    bucket TEXT NOT NULL,
    key TEXT NOT NULL,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

CREATE INDEX IF NOT EXISTS idx_rate_events ON rate_events(bucket, key, at);

-- Email verification and password reset tokens (used only when email is configured).
CREATE TABLE IF NOT EXISTS email_tokens (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'reset')),
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    expires_at TEXT NOT NULL,
    used_at TEXT
) STRICT;

CREATE INDEX IF NOT EXISTS idx_email_tokens_user ON email_tokens(user_id, purpose);

-- ---------------------------------------------------------------- backfill
-- 1. The earliest admin account becomes owner of every tournament that has no owner.
INSERT INTO tournament_members (tournament_id, user_id, role)
SELECT t.id,
       (SELECT p.id FROM profiles p JOIN auth_users u ON u.id = p.id
         WHERE p.role = 'admin' ORDER BY u.created_at, p.id LIMIT 1),
       'owner'
  FROM tournaments t
 WHERE EXISTS (SELECT 1 FROM profiles WHERE role = 'admin')
   AND NOT EXISTS (SELECT 1 FROM tournament_members m WHERE m.tournament_id = t.id AND m.role = 'owner');

-- 2. Every other existing admin keeps access as co-admin of every existing tournament.
INSERT OR IGNORE INTO tournament_members (tournament_id, user_id, role)
SELECT t.id, p.id, 'admin' FROM tournaments t CROSS JOIN profiles p WHERE p.role = 'admin';

-- 3. Captains belong to their team's tournament (captains without a team: the oldest tournament).
UPDATE profiles
   SET tournament_id = COALESCE(
         (SELECT tm.tournament_id FROM teams tm WHERE tm.captain_user_id = profiles.id ORDER BY tm.created_at LIMIT 1),
         (SELECT id FROM tournaments ORDER BY created_at LIMIT 1))
 WHERE role = 'captain' AND tournament_id IS NULL;

-- 4. The earliest admin is the platform admin.
UPDATE auth_users SET is_platform_admin = 1
 WHERE id = (SELECT p.id FROM profiles p JOIN auth_users u ON u.id = p.id
              WHERE p.role = 'admin' ORDER BY u.created_at, p.id LIMIT 1);

-- 5. Accounts that existed before sign-up count as verified.
UPDATE auth_users SET email_verified_at = created_at
 WHERE email_verified_at IS NULL AND email NOT LIKE '%@invite.invalid';
