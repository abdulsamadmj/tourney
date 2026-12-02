/**
 * Platform console API: /api/platform/* (docs/design/AUTH_PLATFORM_PLAN.md section 3.3).
 *
 * Rules:
 *   - First line of every handler: requirePlatformAdmin(c) (401 signed out, 404 otherwise, also
 *     while viewing as someone), except stopImpersonation (needs a session with impersonatedBy).
 *   - Every write puts auditStatement(c, {...}) in the SAME db.batch as the change. The two writes
 *     the auth engine owns (impersonation sessions, the password hash of a reset) are audited
 *     right next to the engine call. `detail` never holds a password or token.
 *   - Guards (worker/platform/queries.ts, unit-tested): nobody disables, deletes or unmakes
 *     themselves; platform admins are never disabled, deleted or viewed as; the last platform
 *     admin cannot be revoked; captains never get a password or the admin role.
 *   - Disabling a user and "sign out everywhere" delete their rows in auth_sessions AND sessions.
 *   - Platform admin grant/revoke writes platform_role AND is_platform_admin (rollback mirror).
 *   - Storage column: storageInfo(row) (worker/platform/storage.ts) with the full tournaments row.
 */
import type {
  AbuseReport,
  AuditEntry,
  AuditPage,
  DisableIpResult,
  OkResult,
  OwnsTournamentsDetails,
  PlatformOverview,
  PlatformSettings,
  PlatformSettingsResponse,
  PlatformTournamentsPage,
  PlatformUserDetail,
  PlatformUserSession,
  PlatformUsersPage,
  ResetPasswordResult,
} from '../../src/types/platform';
import type { TournamentRole } from '../../src/types/tenancy';
import { getEngine, googleConfigured, withCookies } from '../auth/engine';
import { isPlaceholderEmail } from '../auth/invite';
import { generateTempPassword } from '../auth/password';
import { notify, requirePlatformAdmin, requireUser, type Ctx } from '../context';
import { HttpError, badRequest, id, json, notFound, readJson } from '../http';
import { GLOBAL_MEDIA_CAP_BYTES, LIVE_AUCTION_WINDOW_HOURS, effectiveLimits } from '../limits';
import { auditStatement, decodeAudit, type AuditInput } from '../platform/audit';
import {
  ABUSE_IDLE_DAYS,
  ABUSE_LIST_MAX,
  ABUSE_WINDOW_DAYS,
  AUDIT_PAGE,
  OVERVIEW_RECENT,
  SIGNUPS_FROM_IP_SQL,
  TOURNAMENTS_PAGE,
  TOURNAMENT_SELECT,
  USERS_PAGE,
  USER_ACTIVITY,
  USER_SELECT,
  auditPageSql,
  canDelete,
  canDisable,
  canDisableTournament,
  canGrantAdmin,
  canImpersonate,
  canReceiveTournament,
  canResetPassword,
  canRevokeAdmin,
  confirmMatches,
  decodeTournamentRow,
  decodeUserRow,
  encodeCursor,
  guardUser,
  pageOf,
  parseAuditQuery,
  parseBool,
  parseIp,
  parseReason,
  parseTournamentQuery,
  parseUserQuery,
  tournamentsPageSql,
  usersPageSql,
  type TournamentSqlRow,
  type UserSqlRow,
} from '../platform/queries';
import {
  effectiveSignupMode,
  forgetSettings,
  getSettings as loadSettings,
  settingStatements,
  signupModeVar,
  validateSettingsPatch,
} from '../platform/settings';
import { STORAGE_INFO_COLUMNS, storageInfo } from '../platform/storage';
import { deleteTournament as deleteTenant, transferOwner } from './tenants';

type Params = Record<string, string>;

const OK: OkResult = { success: true };
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();

/** JSON body, or {} for a POST sent without one (the actions whose fields are all optional). */
async function bodyOf(c: Ctx, maxBytes = 2048): Promise<Record<string, unknown>> {
  const type = c.request.headers.get('content-type');
  const length = c.request.headers.get('content-length');
  if (!type && (!length || length === '0')) return {};
  return readJson(c.request, maxBytes);
}

/** Runs a batch whose last statement is the audit row. */
async function write(c: Ctx, changes: D1PreparedStatement[], audit: AuditInput): Promise<D1Result[]> {
  return c.env.DB.batch([...changes, auditStatement(c, audit)]);
}

/** Deletes every session of a user in both tables (and "view as" sessions they opened). */
function endSessions(c: Ctx, userId: string): D1PreparedStatement[] {
  return [
    c.env.DB.prepare('DELETE FROM auth_sessions WHERE user_id = ?1 OR impersonated_by = ?1').bind(userId),
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
  ];
}

async function findUser(c: Ctx, userId: string): Promise<UserSqlRow | null> {
  return c.env.DB.prepare(`${USER_SELECT} WHERE u.id = ?`).bind(userId).first<UserSqlRow>();
}

async function loadUser(c: Ctx, userId: string): Promise<UserSqlRow> {
  const row = await findUser(c, userId);
  if (!row) throw notFound('User not found');
  return row;
}

/** Audit label of a user: the email, or the name for captains. */
const userLabel = (row: UserSqlRow) => (isPlaceholderEmail(row.email) ? decodeUserRow(row).name || row.id : row.email);
const userTarget = (row: UserSqlRow) => ({ target_type: 'user' as const, target_id: row.id, target_label: userLabel(row) });

async function loadTournament(c: Ctx, tournamentId: string): Promise<TournamentSqlRow> {
  const row = await c.env.DB.prepare(`${TOURNAMENT_SELECT} WHERE t.id = ?`).bind(tournamentId).first<TournamentSqlRow>();
  if (!row) throw notFound('Tournament not found');
  return row;
}

const tournamentTarget = (t: { id: string; name: string; slug: string }) => ({
  target_type: 'tournament' as const,
  target_id: t.id,
  target_label: `${t.name} (${t.slug})`,
});

// ---------------------------------------------------------------- overview

/** GET /api/platform/overview -> PlatformOverview */
export async function overview(c: Ctx, _p: Params): Promise<Response> {
  requirePlatformAdmin(c);
  const db = c.env.DB;
  const today = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  const since = new Date(Date.now() - LIVE_AUCTION_WINDOW_HOURS * 3600_000).toISOString();
  const [[totals, recent], settings, mode, limits] = await Promise.all([
    db.batch([
      db
        .prepare(
          `SELECT (SELECT COUNT(*) FROM auth_users) AS users,
                  (SELECT COUNT(*) FROM auth_users u JOIN profiles p ON p.id = u.id WHERE p.role = 'captain') AS captains,
                  (SELECT COUNT(*) FROM tournaments) AS tournaments,
                  (SELECT COUNT(*) FROM auctions WHERE status = 'active' AND updated_at > ?1) AS live_auctions,
                  (SELECT COALESCE(SUM(media_bytes), 0) FROM tournaments) AS media_bytes,
                  (SELECT COUNT(*) FROM platform_audit WHERE action = 'user.signup' AND at >= ?2) AS signups_today,
                  (SELECT COUNT(*) FROM platform_audit WHERE action = 'user.signup' AND at >= ?3) AS signups_7d,
                  (SELECT COUNT(*) FROM platform_audit WHERE action = 'user.signup' AND at >= ?4) AS signups_30d`,
        )
        .bind(since, today, new Date(Date.now() - 7 * 86_400_000).toISOString(), new Date(Date.now() - 30 * 86_400_000).toISOString()),
      db.prepare(`SELECT * FROM platform_audit ORDER BY id DESC LIMIT ${OVERVIEW_RECENT}`),
    ]),
    loadSettings(c),
    effectiveSignupMode(c),
    effectiveLimits(c),
  ]);
  const t = (totals.results[0] ?? {}) as Record<string, number>;
  const users = Number(t.users) || 0;
  const captains = Number(t.captains) || 0;
  const out: PlatformOverview = {
    users,
    organisers: users - captains,
    captains,
    tournaments: Number(t.tournaments) || 0,
    live_auctions: Number(t.live_auctions) || 0,
    max_live_auctions: limits.max_live_auctions,
    media_bytes: Number(t.media_bytes) || 0,
    media_cap_bytes: GLOBAL_MEDIA_CAP_BYTES,
    signups_today: Number(t.signups_today) || 0,
    signups_7d: Number(t.signups_7d) || 0,
    signups_30d: Number(t.signups_30d) || 0,
    signup_mode: mode,
    google: googleConfigured(c.env) && settings.google_signin === 'on',
    recent: (recent.results as Record<string, unknown>[]).map(decodeAudit),
  };
  return json(out);
}

// ---------------------------------------------------------------- users

/** GET /api/platform/users?q=&kind=&status=&cursor= -> PlatformUsersPage */
export async function users(c: Ctx, _p: Params): Promise<Response> {
  requirePlatformAdmin(c);
  const q = parseUserQuery(c.url.searchParams);
  const now = Date.now();
  const { sql, args } = usersPageSql(q, new Date(now).toISOString());
  const { results } = await c.env.DB.prepare(sql).bind(...args).all<UserSqlRow>();
  const page: PlatformUsersPage = pageOf(results, USERS_PAGE, r => decodeUserRow(r, now), r => encodeCursor(r.created_at, r.id));
  return json(page);
}

/** GET /api/platform/users/:id -> PlatformUserDetail */
export async function user(c: Ctx, p: Params): Promise<Response> {
  requirePlatformAdmin(c);
  const db = c.env.DB;
  const now = new Date().toISOString();
  const [row, memberships, captain, sessions, activity] = await db.batch([
    db.prepare(`${USER_SELECT} WHERE u.id = ?`).bind(p.id),
    db
      .prepare(
        `SELECT m.tournament_id, t.slug, t.name, m.role FROM tournament_members m JOIN tournaments t ON t.id = m.tournament_id
          WHERE m.user_id = ? ORDER BY m.role = 'owner' DESC, t.created_at DESC`,
      )
      .bind(p.id),
    db
      .prepare(
        `SELECT p.tournament_id, t.slug, t.name, tm.id AS team_id, tm.name AS team_name
           FROM profiles p JOIN tournaments t ON t.id = p.tournament_id
           LEFT JOIN teams tm ON tm.captain_user_id = p.id
          WHERE p.id = ? AND p.role = 'captain' LIMIT 1`,
      )
      .bind(p.id),
    db
      .prepare(
        `SELECT id, 'organiser' AS kind, created_at, updated_at AS last_seen_at, expires_at, ip_address AS ip, user_agent, impersonated_by
           FROM auth_sessions WHERE user_id = ?1 AND expires_at > ?2
         UNION ALL
         SELECT substr(id, 1, 16), 'legacy', created_at, last_seen_at, expires_at, ip, user_agent, NULL
           FROM sessions WHERE user_id = ?1 AND expires_at > ?2
         ORDER BY created_at DESC LIMIT 50`,
      )
      .bind(p.id, now),
    db.prepare(`SELECT * FROM platform_audit WHERE target_type = 'user' AND target_id = ? ORDER BY id DESC LIMIT ${USER_ACTIVITY}`).bind(p.id),
  ]);
  const raw = row.results[0] as UserSqlRow | undefined;
  if (!raw) throw notFound('User not found');
  const base = decodeUserRow(raw);
  const out: PlatformUserDetail = {
    ...base,
    memberships: (memberships.results as { tournament_id: string; slug: string; name: string; role: TournamentRole }[]).map(m => ({
      tournament_id: m.tournament_id,
      slug: m.slug,
      name: m.name,
      role: m.role,
    })),
    captain: base.kind === 'captain' ? ((captain.results[0] as PlatformUserDetail['captain']) ?? null) : null,
    sessions: sessions.results as unknown as PlatformUserSession[],
    activity: (activity.results as Record<string, unknown>[]).map(decodeAudit),
  };
  return json(out);
}

/** POST /api/platform/users/:id/disable {reason?} -> OkResult */
export async function disableUser(c: Ctx, p: Params): Promise<Response> {
  const actor = requirePlatformAdmin(c);
  const reason = parseReason((await bodyOf(c)).reason);
  const target = await loadUser(c, p.id);
  const refused = canDisable(actor.userId, guardUser(target));
  if (refused) throw refused;
  await write(
    c,
    [
      c.env.DB
        .prepare(`UPDATE auth_users SET disabled = 1, disabled_reason = ?, disabled_until = NULL, updated_at = ? WHERE id = ? AND platform_role <> 'admin'`)
        .bind(reason, new Date().toISOString(), target.id),
      ...endSessions(c, target.id),
    ],
    { action: 'user.disable', ...userTarget(target), detail: reason ? { reason } : null },
  );
  return json(OK);
}

/** POST /api/platform/users/:id/enable -> OkResult */
export async function enableUser(c: Ctx, p: Params): Promise<Response> {
  requirePlatformAdmin(c);
  const target = await loadUser(c, p.id);
  await write(
    c,
    [
      c.env.DB
        .prepare('UPDATE auth_users SET disabled = 0, disabled_reason = NULL, disabled_until = NULL, updated_at = ? WHERE id = ?')
        .bind(new Date().toISOString(), target.id),
    ],
    { action: 'user.enable', ...userTarget(target) },
  );
  return json(OK);
}

/** POST /api/platform/users/:id/sign-out -> OkResult */
export async function signOutUser(c: Ctx, p: Params): Promise<Response> {
  requirePlatformAdmin(c);
  const target = await loadUser(c, p.id);
  await write(c, endSessions(c, target.id), { action: 'user.sign_out', ...userTarget(target) });
  return json(OK);
}

/**
 * POST /api/platform/users/:id/reset-password -> ResetPasswordResult
 * The temporary password is returned once: never logged, never in the audit row.
 */
export async function resetPassword(c: Ctx, p: Params): Promise<Response> {
  const actor = requirePlatformAdmin(c);
  const target = await loadUser(c, p.id);
  const refused = canResetPassword(actor.userId, guardUser(target));
  if (refused) throw refused;
  const engine = await getEngine(c);
  const temp = generateTempPassword();
  // Sessions end and the change is forced first (with the audit row); then the new hash.
  await write(
    c,
    [
      c.env.DB.prepare('UPDATE auth_users SET must_change_password = 1, updated_at = ? WHERE id = ?').bind(new Date().toISOString(), target.id),
      ...endSessions(c, target.id),
    ],
    { action: 'user.password_reset', ...userTarget(target) },
  );
  await engine.adminSetPassword(c, target.id, temp);
  const out: ResetPasswordResult = { temp_password: temp };
  return json(out);
}

/** POST /api/platform/users/:id/platform-admin {grant} -> OkResult */
export async function setPlatformAdmin(c: Ctx, p: Params): Promise<Response> {
  const actor = requirePlatformAdmin(c);
  const grant = parseBool(await bodyOf(c), 'grant');
  const target = await loadUser(c, p.id);
  const g = guardUser(target);
  const db = c.env.DB;
  const now = new Date().toISOString();
  if (grant) {
    const refused = canGrantAdmin(g);
    if (refused) throw refused;
    if (g.platformRole === 'admin') return json(OK);
    await write(c, [db.prepare(`UPDATE auth_users SET platform_role = 'admin', is_platform_admin = 1, updated_at = ? WHERE id = ?`).bind(now, target.id)], {
      action: 'user.platform_admin.grant',
      ...userTarget(target),
    });
    return json(OK);
  }
  const admins = await db.prepare(`SELECT COUNT(*) AS n FROM auth_users WHERE platform_role = 'admin'`).first<{ n: number }>();
  const refused = canRevokeAdmin(actor.userId, g, Number(admins?.n ?? 0));
  if (refused) throw refused;
  if (g.platformRole !== 'admin') return json(OK);
  const [revoked] = await write(
    c,
    [
      // Guarded again in SQL so two admins revoking each other at once cannot leave none.
      db
        .prepare(
          `UPDATE auth_users SET platform_role = 'user', is_platform_admin = 0, updated_at = ?1
            WHERE id = ?2 AND (SELECT COUNT(*) FROM auth_users WHERE platform_role = 'admin') > 1`,
        )
        .bind(now, target.id),
      // "View as" sessions they opened end with the role.
      db.prepare('DELETE FROM auth_sessions WHERE impersonated_by = ?').bind(target.id),
    ],
    { action: 'user.platform_admin.revoke', ...userTarget(target) },
  );
  if (!revoked.meta.changes) throw new HttpError(400, 'At least one platform admin must remain.', 'last_platform_admin');
  return json(OK);
}

/** DELETE /api/platform/users/:id {confirm_email} -> OkResult (409 owns_tournaments) */
export async function deleteUser(c: Ctx, p: Params): Promise<Response> {
  const actor = requirePlatformAdmin(c);
  const body = await bodyOf(c);
  const target = await loadUser(c, p.id);
  const owned = target.owned_count
    ? (
        await c.env.DB
          .prepare(
            `SELECT t.id, t.slug, t.name FROM tournament_members m JOIN tournaments t ON t.id = m.tournament_id
              WHERE m.user_id = ? AND m.role = 'owner' ORDER BY t.created_at DESC`,
          )
          .bind(target.id)
          .all<{ id: string; slug: string; name: string }>()
      ).results
    : [];
  const refused = canDelete(actor.userId, guardUser(target), owned.length);
  if (refused) {
    if (refused.code === 'owns_tournaments') {
      const details: OwnsTournamentsDetails = { tournaments: owned };
      throw new HttpError(refused.status, refused.message, refused.code, details);
    }
    throw refused;
  }
  const row = decodeUserRow(target);
  if (!confirmMatches(row, body.confirm_email)) {
    throw new HttpError(400, row.email ? 'Type the email address exactly to delete this account.' : 'Type the name exactly to delete this account.', 'email_mismatch', {
      field: 'confirm_email',
    });
  }
  // Cascades: profile, both session tables, sign-in accounts, memberships, captain invites.
  await write(c, [c.env.DB.prepare(`DELETE FROM auth_users WHERE id = ? AND platform_role <> 'admin'`).bind(target.id)], {
    action: 'user.delete',
    ...userTarget(target),
    detail: { kind: row.kind, co_admin_of: row.co_admin_count },
  });
  return json(OK);
}

/**
 * POST /api/platform/users/:id/impersonate -> OkResult + session cookies. Read-only, 30 minutes
 * (the impersonation guard in index.ts). 400 sign_in_again when the admin is on an old tf_session.
 */
export async function impersonate(c: Ctx, p: Params): Promise<Response> {
  const actor = requirePlatformAdmin(c);
  const target = await loadUser(c, p.id);
  const refused = canImpersonate(actor.userId, guardUser(target));
  if (refused) throw refused;
  const engine = await getEngine(c);
  const { setCookies } = await engine.impersonate(c, target.id);
  await auditStatement(c, { action: 'impersonation.start', ...userTarget(target) }).run();
  return json(OK, 200, withCookies(undefined, setCookies));
}

/** POST /api/platform/impersonation/stop (the impersonated session itself; no platform-admin check). */
export async function stopImpersonation(c: Ctx, _p: Params): Promise<Response> {
  requireUser(c);
  const s = c.session!;
  if (!s.impersonatedBy) throw badRequest('Not viewing as anyone.');
  const engine = await getEngine(c);
  const { setCookies } = await engine.stopImpersonating(c);
  // The session is the target's: the audit actor is the admin who opened it.
  await auditStatement(c, {
    action: 'impersonation.stop',
    target_type: 'user',
    target_id: s.actor.userId,
    target_label: s.actor.email,
    actor: { userId: s.impersonatedBy, email: s.impersonatorEmail ?? null },
  }).run();
  return json(OK, 200, withCookies(undefined, setCookies));
}

// ---------------------------------------------------------------- tournaments

/** GET /api/platform/tournaments?q=&status=&cursor= -> PlatformTournamentsPage */
export async function tournaments(c: Ctx, _p: Params): Promise<Response> {
  requirePlatformAdmin(c);
  const q = parseTournamentQuery(c.url.searchParams);
  const { sql, args } = tournamentsPageSql(q, STORAGE_INFO_COLUMNS);
  const { results } = await c.env.DB.prepare(sql).bind(...args).all<TournamentSqlRow>();
  const more = results.length > TOURNAMENTS_PAGE;
  const rows = more ? results.slice(0, TOURNAMENTS_PAGE) : results;
  const last = rows[rows.length - 1];
  const page: PlatformTournamentsPage = {
    items: rows.map(r => decodeTournamentRow(r, storageInfo(r))),
    next_cursor: more && last ? encodeCursor(last.created_at, last.id) : null,
  };
  return json(page);
}

/** POST /api/platform/tournaments/:id/disable {reason?, force?} -> OkResult */
export async function disableTournament(c: Ctx, p: Params): Promise<Response> {
  requirePlatformAdmin(c);
  const body = await bodyOf(c);
  const reason = parseReason(body.reason);
  if (body.force !== undefined && typeof body.force !== 'boolean') throw badRequest('force must be true or false', { field: 'force' });
  const t = await loadTournament(c, p.id);
  const refused = canDisableTournament(t.auction_status, body.force === true);
  if (refused) throw refused;
  const now = new Date().toISOString();
  await write(
    c,
    [c.env.DB.prepare('UPDATE tournaments SET disabled_at = COALESCE(disabled_at, ?1), disabled_reason = ?2, updated_at = ?1 WHERE id = ?3').bind(now, reason, t.id)],
    { action: 'tournament.disable', ...tournamentTarget(t), detail: { reason, ...(t.auction_status === 'active' ? { forced_while_live: true } : {}) } },
  );
  notify(c, t.id, 'auction', 'tournament_disabled');
  notify(c, t.id, 'matches', 'tournament_disabled');
  return json(OK);
}

/** POST /api/platform/tournaments/:id/enable -> OkResult */
export async function enableTournament(c: Ctx, p: Params): Promise<Response> {
  requirePlatformAdmin(c);
  const t = await loadTournament(c, p.id);
  await write(
    c,
    [c.env.DB.prepare('UPDATE tournaments SET disabled_at = NULL, disabled_reason = NULL, updated_at = ? WHERE id = ?').bind(new Date().toISOString(), t.id)],
    { action: 'tournament.enable', ...tournamentTarget(t) },
  );
  notify(c, t.id, 'auction', 'tournament_enabled');
  notify(c, t.id, 'matches', 'tournament_enabled');
  return json(OK);
}

/** POST /api/platform/tournaments/:id/visibility {is_public} -> OkResult */
export async function setVisibility(c: Ctx, p: Params): Promise<Response> {
  requirePlatformAdmin(c);
  const isPublic = parseBool(await bodyOf(c), 'is_public');
  const t = await loadTournament(c, p.id);
  await write(
    c,
    [c.env.DB.prepare('UPDATE tournaments SET is_public = ?, updated_at = ? WHERE id = ?').bind(isPublic ? 1 : 0, new Date().toISOString(), t.id)],
    { action: 'tournament.visibility', ...tournamentTarget(t), detail: { is_public: isPublic } },
  );
  return json(OK);
}

/**
 * POST /api/platform/tournaments/:id/transfer {user_id} -> OkResult. Any active organiser
 * account (added as a member when needed); the previous owner stays as co-admin.
 */
export async function transferTournament(c: Ctx, p: Params): Promise<Response> {
  const actor = requirePlatformAdmin(c);
  const userId = id(await bodyOf(c), 'user_id')!;
  const t = await loadTournament(c, p.id);
  const target = await findUser(c, userId);
  const refused = canReceiveTournament(target ? guardUser(target) : null);
  if (refused) throw refused;
  await transferOwner(c, t.id, userId, {
    addIfMissing: true,
    enforceQuota: false,
    invitedBy: actor.userId,
    extra: [auditStatement(c, { action: 'tournament.transfer', ...tournamentTarget(t), detail: { from_user_id: t.owner_id, to_user_id: userId, to_email: target!.email } })],
  });
  return json(OK);
}

/** DELETE /api/platform/tournaments/:id {confirm_name} -> OkResult (409 auction_live). Same function as the owner's delete. */
export async function deleteTournament(c: Ctx, p: Params): Promise<Response> {
  requirePlatformAdmin(c);
  const body = await bodyOf(c);
  await deleteTenant(c, p.id, {
    confirmName: body.confirm_name,
    extra: t => [auditStatement(c, { action: 'tournament.delete', ...tournamentTarget(t) })],
  });
  return json(OK);
}

// ---------------------------------------------------------------- settings

async function settingsResponse(c: Ctx): Promise<PlatformSettingsResponse> {
  const [settings, effective] = await Promise.all([loadSettings(c), effectiveSignupMode(c)]);
  return { settings, effective_signup_mode: effective, signup_mode_var: signupModeVar(c.env), google_configured: googleConfigured(c.env) };
}

/** GET /api/platform/settings -> PlatformSettingsResponse */
export async function getSettings(c: Ctx, _p: Params): Promise<Response> {
  requirePlatformAdmin(c);
  return json(await settingsResponse(c));
}

/** PATCH /api/platform/settings PlatformSettingsPatch -> PlatformSettingsResponse. One audit row per request. */
export async function patchSettings(c: Ctx, _p: Params): Promise<Response> {
  const actor = requirePlatformAdmin(c);
  const patch = validateSettingsPatch(await readJson(c.request, 2048));
  const before = await loadSettings(c);
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [key, value] of Object.entries(patch)) changes[key] = { from: before[key as keyof PlatformSettings], to: value };
  await write(c, settingStatements(c, patch, actor.userId), {
    action: 'setting.update',
    target_type: 'setting',
    target_id: Object.keys(patch).join(','),
    target_label: Object.keys(patch).join(', '),
    detail: { changes },
  });
  forgetSettings(c);
  return json(await settingsResponse(c));
}

// ---------------------------------------------------------------- audit and abuse

/** GET /api/platform/audit?action=&target=&actor=&cursor= -> AuditPage (100 per page, newest first) */
export async function audit(c: Ctx, _p: Params): Promise<Response> {
  requirePlatformAdmin(c);
  const { sql, args } = auditPageSql(parseAuditQuery(c.url.searchParams));
  const { results } = await c.env.DB.prepare(sql).bind(...args).all<Record<string, unknown>>();
  const page: AuditPage = pageOf<Record<string, unknown>, AuditEntry>(results, AUDIT_PAGE, decodeAudit, r => String(r.id));
  return json(page);
}

/**
 * GET /api/platform/abuse -> AbuseReport. Sign-ups by IP come from the audit log (user.signup rows
 * carry the IP and the account id, and are written even when RATE_LIMITS is off).
 */
export async function abuse(c: Ctx, _p: Params): Promise<Response> {
  requirePlatformAdmin(c);
  const db = c.env.DB;
  const since = daysAgo(ABUSE_WINDOW_DAYS);
  const idle = daysAgo(ABUSE_IDLE_DAYS);
  const [byIp, perDay, idleAccounts, empty] = await db.batch([
    db
      .prepare(
        `SELECT ip, COUNT(*) AS count, MAX(at) AS last_at FROM platform_audit
          WHERE action = 'user.signup' AND at > ? AND ip IS NOT NULL
          GROUP BY ip ORDER BY count DESC, last_at DESC LIMIT ${ABUSE_LIST_MAX}`,
      )
      .bind(since),
    db
      .prepare(
        `SELECT substr(u.created_at, 1, 10) AS day, COUNT(*) AS count FROM auth_users u LEFT JOIN profiles p ON p.id = u.id
          WHERE u.created_at > ? AND (p.role IS NULL OR p.role = 'admin') GROUP BY day ORDER BY day DESC`,
      )
      .bind(since),
    db
      .prepare(
        `SELECT u.id, COALESCE(NULLIF(u.name, ''), p.display_name, '') AS name, u.email, u.created_at
           FROM auth_users u LEFT JOIN profiles p ON p.id = u.id
          WHERE (p.role IS NULL OR p.role = 'admin') AND u.platform_role <> 'admin' AND u.created_at < ?
            AND NOT EXISTS (SELECT 1 FROM tournament_members m WHERE m.user_id = u.id AND m.role = 'owner')
          ORDER BY u.created_at LIMIT ${ABUSE_LIST_MAX}`,
      )
      .bind(idle),
    db
      .prepare(
        `SELECT t.id, t.slug, t.name, t.created_at FROM tournaments t
          WHERE t.created_at < ? AND NOT EXISTS (SELECT 1 FROM teams WHERE tournament_id = t.id)
          ORDER BY t.created_at LIMIT ${ABUSE_LIST_MAX}`,
      )
      .bind(idle),
  ]);
  const out: AbuseReport = {
    signups_by_ip: (byIp.results as { ip: string; count: number; last_at: string }[]).map(r => ({ ip: r.ip, count: Number(r.count), last_at: r.last_at })),
    accounts_per_day: (perDay.results as { day: string; count: number }[]).map(r => ({ day: r.day, count: Number(r.count) })),
    idle_accounts: (idleAccounts.results as { id: string; name: string; email: string; created_at: string }[]).map(r => ({
      id: r.id,
      name: r.name,
      email: isPlaceholderEmail(r.email) ? null : r.email,
      created_at: r.created_at,
    })),
    empty_tournaments: empty.results as AbuseReport['empty_tournaments'],
  };
  return json(out);
}

/**
 * POST /api/platform/abuse/disable-ip {ip} -> DisableIpResult. Disables every account that signed
 * up from that IP in the last 7 days and ends their sessions; platform admins are skipped.
 */
export async function disableIp(c: Ctx, _p: Params): Promise<Response> {
  requirePlatformAdmin(c);
  const ip = parseIp((await bodyOf(c)).ip);
  const db = c.env.DB;
  const since = daysAgo(ABUSE_WINDOW_DAYS);
  const { results } = await db
    .prepare(`SELECT id, email, platform_role FROM auth_users WHERE id IN (${SIGNUPS_FROM_IP_SQL}) ORDER BY created_at`)
    .bind(ip, since)
    .all<{ id: string; email: string; platform_role: string }>();
  const shown = (r: { id: string; email: string }) => ({ id: r.id, email: isPlaceholderEmail(r.email) ? null : r.email });
  const out: DisableIpResult = {
    disabled: results.filter(r => r.platform_role !== 'admin').map(shown),
    skipped: results.filter(r => r.platform_role === 'admin').map(shown),
  };
  if (!out.disabled.length) return json(out);
  const affected = `SELECT id FROM auth_users WHERE platform_role <> 'admin' AND id IN (${SIGNUPS_FROM_IP_SQL})`;
  await write(
    c,
    [
      db
        .prepare(`UPDATE auth_users SET disabled = 1, disabled_reason = ?, disabled_until = NULL, updated_at = ? WHERE id IN (${affected})`)
        .bind(`Signed up from ${ip}`, new Date().toISOString(), ip, since),
      db.prepare(`DELETE FROM auth_sessions WHERE user_id IN (${affected})`).bind(ip, since),
      db.prepare(`DELETE FROM sessions WHERE user_id IN (${affected})`).bind(ip, since),
    ],
    {
      action: 'abuse.disable_ip',
      target_label: ip,
      detail: { ip, count: out.disabled.length, user_ids: out.disabled.map(u => u.id), skipped_user_ids: out.skipped.map(u => u.id) },
    },
  );
  return json(out);
}
