-- ====================================================================
-- Captain invite links (passwordless sign-in for captains).
--
-- The admin creates a captain and gets a private link
--   https://<host>/invite#<token>
-- where <token> is 32 random bytes, base64url (43 chars). The token is in the
-- URL fragment, so it never reaches server logs or Referer headers; the SPA
-- POSTs it to /api/auth/invite, which sets a 30-day session cookie.
-- Only the SHA-256 (hex) of the token is stored. A link is reusable (phone and
-- laptop) until it is revoked or expires.
-- ====================================================================

CREATE TABLE IF NOT EXISTS invites (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL REFERENCES auth_users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    expires_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '+30 days')),
    revoked_at TEXT,
    last_used_at TEXT,
    use_count INTEGER NOT NULL DEFAULT 0 CHECK (use_count >= 0)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_invites_user ON invites(user_id, created_at);

-- Sessions opened with an invite remember it, so revoking (or regenerating) a
-- link also signs out the devices that used it.
ALTER TABLE sessions ADD COLUMN invite_id TEXT REFERENCES invites(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_sessions_invite ON sessions(invite_id);
