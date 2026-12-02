ALTER TABLE auth_users ADD COLUMN name TEXT NOT NULL DEFAULT '';
ALTER TABLE auth_users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1));
ALTER TABLE auth_users ADD COLUMN image TEXT;
ALTER TABLE auth_users ADD COLUMN platform_role TEXT NOT NULL DEFAULT 'user' CHECK (platform_role IN ('user', 'admin'));
ALTER TABLE auth_users ADD COLUMN disabled_reason TEXT;
ALTER TABLE auth_users ADD COLUMN disabled_until TEXT;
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
CREATE TABLE IF NOT EXISTS auth_accounts (
    id TEXT PRIMARY KEY NOT NULL,
    account_id TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    access_token TEXT, refresh_token TEXT, id_token TEXT,
    access_token_expires_at TEXT, refresh_token_expires_at TEXT,
    scope TEXT, password TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE (provider_id, account_id)
) STRICT;
CREATE INDEX IF NOT EXISTS idx_auth_accounts_user ON auth_accounts(user_id);
CREATE TABLE IF NOT EXISTS auth_verifications (
    id TEXT PRIMARY KEY NOT NULL,
    identifier TEXT NOT NULL,
    value TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS idx_auth_verifications_identifier ON auth_verifications(identifier);
UPDATE auth_users SET name = COALESCE((SELECT display_name FROM profiles p WHERE p.id = auth_users.id), ''),
       email_verified = CASE WHEN email_verified_at IS NOT NULL THEN 1 ELSE 0 END,
       platform_role = CASE WHEN is_platform_admin = 1 THEN 'admin' ELSE 'user' END;
INSERT INTO auth_accounts (id, account_id, provider_id, user_id, password, created_at, updated_at)
SELECT 'cred_' || u.id, u.id, 'credential', u.id, u.password_hash, u.created_at, u.updated_at
  FROM auth_users u WHERE u.password_hash LIKE 'pbkdf2_sha256$%'
   AND NOT EXISTS (SELECT 1 FROM auth_accounts a WHERE a.user_id = u.id AND a.provider_id = 'credential');
