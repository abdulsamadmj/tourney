-- ============================================================================
-- Phase 2: better-auth bridge (auth_users stays the user table), platform console.
-- Additive only.
-- ============================================================================

-- better-auth "user" fields that auth_users lacks.
ALTER TABLE auth_users ADD COLUMN name TEXT NOT NULL DEFAULT '';
ALTER TABLE auth_users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1));
ALTER TABLE auth_users ADD COLUMN image TEXT;
-- Admin plugin: role, ban reason, ban expiry. `banned` maps onto the existing `disabled` column.
ALTER TABLE auth_users ADD COLUMN platform_role TEXT NOT NULL DEFAULT 'user' CHECK (platform_role IN ('user', 'admin'));
ALTER TABLE auth_users ADD COLUMN disabled_reason TEXT;
ALTER TABLE auth_users ADD COLUMN disabled_until TEXT;

-- Organiser sessions (better-auth). Captain sessions stay in `sessions`.
CREATE TABLE IF NOT EXISTS auth_sessions (
    id TEXT PRIMARY KEY NOT NULL,
    token TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    ip_address TEXT,
    user_agent TEXT,
    impersonated_by TEXT REFERENCES auth_users(id) ON DELETE CASCADE
) STRICT;
CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expires ON auth_sessions(expires_at);

-- Sign-in methods: 'credential' (password hash) and 'google' (account_id = Google sub).
CREATE TABLE IF NOT EXISTS auth_accounts (
    id TEXT PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    access_token TEXT,
    refresh_token TEXT,
    id_token TEXT,
    access_token_expires_at TEXT,
    refresh_token_expires_at TEXT,
    scope TEXT,
    password TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE (provider_id, account_id)
) STRICT;
CREATE INDEX IF NOT EXISTS idx_auth_accounts_user ON auth_accounts(user_id);

-- OAuth state and other short-lived values.
CREATE TABLE IF NOT EXISTS auth_verifications (
    id TEXT PRIMARY KEY NOT NULL,
    identifier TEXT NOT NULL,
    value TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS idx_auth_verifications_identifier ON auth_verifications(identifier);

-- Platform console.
ALTER TABLE tournaments ADD COLUMN disabled_at TEXT;
ALTER TABLE tournaments ADD COLUMN disabled_reason TEXT;

-- No foreign keys: rows must outlive the users and tournaments they describe.
CREATE TABLE IF NOT EXISTS platform_audit (
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    actor_user_id TEXT,
    actor_email TEXT,
    action TEXT NOT NULL,
    target_type TEXT CHECK (target_type IN ('user', 'tournament', 'setting', 'session')),
    target_id TEXT,
    target_label TEXT,
    detail TEXT,              -- JSON, never secrets or passwords
    ip TEXT
) STRICT;
CREATE INDEX IF NOT EXISTS idx_platform_audit_at ON platform_audit(at);
CREATE INDEX IF NOT EXISTS idx_platform_audit_target ON platform_audit(target_type, target_id, at);

CREATE TABLE IF NOT EXISTS platform_settings (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL,      -- JSON
    updated_by TEXT,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
) STRICT;

-- ---------------------------------------------------------------- backfill
-- 1. Names, platform role. email_verified stays 0 for everyone: no address was ever verified
--    (0005 set email_verified_at for old accounts without proof), and a verified flag is what
--    lets a Google account with the same address link itself in.
UPDATE auth_users
   SET name = COALESCE((SELECT p.display_name FROM profiles p WHERE p.id = auth_users.id), ''),
       platform_role = CASE WHEN is_platform_admin = 1 THEN 'admin' ELSE 'user' END;

-- 2. Password hashes become 'credential' accounts. Repeatable (also the repair step after a rollback).
INSERT INTO auth_accounts (id, account_id, provider_id, user_id, password, created_at, updated_at)
SELECT 'cred_' || u.id, u.id, 'credential', u.id, u.password_hash, u.created_at, u.updated_at
  FROM auth_users u
 WHERE u.password_hash LIKE 'pbkdf2_sha256$%'
   AND NOT EXISTS (SELECT 1 FROM auth_accounts a WHERE a.user_id = u.id AND a.provider_id = 'credential');
