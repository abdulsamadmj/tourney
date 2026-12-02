/**
 * Sign-in methods as plain SQL on auth_accounts (migration 0006), shared by both engines
 * (handRolled.ts, betterAuth.ts): the password hash ('credential' row, mirrored to
 * auth_users.password_hash so the previous Worker keeps working after a code rollback) and
 * disconnecting Google.
 */
import { HttpError } from '../http';
import type { SessionInfo } from './session';

export function readCredential(db: D1Database, userId: string) {
  return db
    .prepare(`SELECT id, password FROM auth_accounts WHERE user_id = ? AND provider_id = 'credential'`)
    .bind(userId)
    .first<{ id: string; password: string | null }>();
}

/** Writes a credential hash (create or update) and its mirror, plus `extra`, in one batch. */
export async function writeCredential(db: D1Database, userId: string, hash: string, extra: D1PreparedStatement[] = []): Promise<void> {
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `INSERT INTO auth_accounts (id, account_id, provider_id, user_id, password, created_at, updated_at)
         VALUES (?, ?, 'credential', ?, ?, ?, ?)
         ON CONFLICT (provider_id, account_id) DO UPDATE SET password = excluded.password, updated_at = excluded.updated_at`,
      )
      .bind(crypto.randomUUID(), userId, userId, hash, now, now),
    db.prepare('UPDATE auth_users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(hash, now, userId),
    ...extra,
  ]);
}

/** Deletes the user's sessions in both tables except the current one (after a password change). */
export function endOtherSessions(db: D1Database, session: Pick<SessionInfo, 'kind' | 'sessionId' | 'actor'>): D1PreparedStatement[] {
  const userId = session.actor.userId;
  return [
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ? AND id <> ?').bind(userId, session.kind === 'organiser' ? session.sessionId : ''),
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').bind(userId, session.kind === 'legacy' ? session.sessionId : ''),
  ];
}

/** Disconnects Google; 400 last_sign_in_method when it is the only way to sign in. */
export async function unlinkGoogleAccount(db: D1Database, userId: string): Promise<void> {
  const rows = await db
    .prepare(`SELECT provider_id, password FROM auth_accounts WHERE user_id = ?`)
    .bind(userId)
    .all<{ provider_id: string; password: string | null }>();
  const accounts = rows.results ?? [];
  if (!accounts.some(a => a.provider_id === 'google')) throw new HttpError(400, 'No Google account is connected.', 'google_not_linked');
  const others = accounts.filter(a => a.provider_id !== 'google' && (a.provider_id !== 'credential' || a.password));
  if (!others.length) throw new HttpError(400, 'Google is your only way to sign in. Set a password first.', 'last_sign_in_method');
  await db.prepare(`DELETE FROM auth_accounts WHERE user_id = ? AND provider_id = 'google'`).bind(userId).run();
}
