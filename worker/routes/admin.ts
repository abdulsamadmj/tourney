/**
 * POST /api/admin/captains: admin-only captain provisioning. Replaces the
 * `provision-captain` Supabase Edge Function with the same request/response shape:
 * creates the account (temporary password, must change on first login), the captain
 * profile, and links it to a team that has no captain yet.
 */
import { generateTempPassword, hashPassword, iterationsFrom, passwordProblem } from '../auth/password';
import { notify, requireAdmin, type Ctx } from '../context';
import { badRequest, conflict, id, json, notFound, nowIso, readJson, str } from '../http';
import { EMAIL_RE } from './auth';

export async function provisionCaptain(c: Ctx): Promise<Response> {
  requireAdmin(c);
  const body = await readJson(c.request, 4096);
  const email = (str(body, 'email', { required: true, max: 254 }) ?? '').trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw badRequest('Enter a valid email address.');
  const teamId = id(body, 'team_id')!;
  const displayName = (str(body, 'display_name', { max: 120 }) ?? '').trim() || email;
  const requested = str(body, 'temporary_password', { max: 256 });
  if (requested !== undefined) {
    const problem = passwordProblem(requested);
    if (problem) throw badRequest(problem);
  }
  const password = requested ?? generateTempPassword();

  const db = c.env.DB;
  const team = await db.prepare('SELECT id, name, tournament_id, captain_user_id FROM teams WHERE id = ?').bind(teamId).first<{
    id: string;
    name: string;
    tournament_id: string;
    captain_user_id: string | null;
  }>();
  if (!team) throw notFound('Team not found');
  if (team.captain_user_id) throw conflict(`Team "${team.name}" already has a captain assigned.`);
  if (await db.prepare('SELECT 1 FROM auth_users WHERE email = ?').bind(email).first()) {
    throw conflict(`An account for ${email} already exists.`);
  }

  const userId = crypto.randomUUID();
  const now = nowIso();
  const res = await db.batch([
    db
      .prepare('INSERT INTO auth_users (id, email, password_hash, must_change_password, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)')
      .bind(userId, email, await hashPassword(password, iterationsFrom(c.env.PASSWORD_HASH_ITERATIONS)), now, now),
    db
      .prepare(`INSERT INTO profiles (id, display_name, email, role, created_at, updated_at) VALUES (?, ?, ?, 'captain', ?, ?)`)
      .bind(userId, displayName, email, now, now),
    db.prepare('UPDATE teams SET captain_user_id = ?, updated_at = ? WHERE id = ? AND captain_user_id IS NULL').bind(userId, now, teamId),
  ]);
  if (res[2].meta.changes !== 1) {
    // Another admin assigned a captain in between: undo the account (profile cascades).
    await db.prepare('DELETE FROM auth_users WHERE id = ?').bind(userId).run();
    throw conflict(`Team "${team.name}" already has a captain assigned.`);
  }
  notify(c, team.tournament_id, 'auction', 'captain');
  return json({
    success: true,
    captain_user_id: userId,
    email,
    team_name: team.name,
    temporary_password: password,
    message: `Captain account created for ${email} and assigned to ${team.name}. Share the temporary password securely.`,
  });
}
