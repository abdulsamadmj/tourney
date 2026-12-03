-- ============================================================================
-- Google is the only organiser sign-in (docs/design/AUTH_PLATFORM.md). Captains keep their invite
-- links. One additive column, then data only. Google account rows and sessions are left alone, so
-- everyone signed in stays signed in.
-- ============================================================================

-- The Google address of a linked account, shown on /account. Filled in by the next Google sign-in
-- (rows linked before 0008 have none until then).
ALTER TABLE auth_accounts ADD COLUMN email TEXT;

-- Password sign-in methods go. Only organisers ever had one.
DELETE FROM auth_accounts WHERE provider_id = 'credential';

-- No account keeps a password hash (password_hash is NOT NULL: the engine-neutral placeholder), and
-- nobody can be asked to change a password any more.
UPDATE auth_users
   SET password_hash = '!no-password',
       must_change_password = 0
 WHERE password_hash <> '!no-password' OR must_change_password <> 0;

-- Break-glass recovery tokens (scripts/cf-platform.ts recovery-link) use auth_verifications:
-- identifier 'recovery:<sha256 hex of the token>', single use, 15 minutes. No new table.
