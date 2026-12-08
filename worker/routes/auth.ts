/**
 * /api/auth/*: cookie sessions. Organisers sign in with Google only (routes/google.ts, through the
 * auth engine; organiser sessions in auth_sessions); captains with an invite link (own `sessions`
 * table, no engine). The break-glass recovery link is routes/recovery.ts.
 *
 * Password sign-in, sign-up and password changes were removed (Google-only): those paths answer
 * 410 `password_sign_in_removed` (`gone`). AppConfig.google and the effective sign-up mode come
 * from the platform settings (read in the same batch as the rest of the session payload).
 */
import { getEngine, withCookies } from '../auth/engine';
import { INVITE_SESSION_DAYS, hashInviteToken, inviteState, isInviteToken, isPlaceholderEmail } from '../auth/invite';
import {
  clearOrganiserCookies,
  clearSessionCookie,
  clientIp,
  createSession,
  destroyOrganiserSession,
  destroySession,
  sessionCookie,
  ttlDays,
} from '../auth/session';
import { ACCOUNT_PERSON_COLUMNS, ACCOUNT_PERSON_JOIN, accountKind, type AccountPersonRow } from '../db/captains';
import { playerSessionInfo } from './players';
import { SETTINGS_SQL, getSettings, parseSettingRows, signupModeVar, stricterMode } from '../platform/settings';
import type { PlatformSettings } from '../../src/types/platform';
import type { AppConfig, Membership, SessionPayload } from '../../src/types/tenancy';
import type { Profile } from '../../src/types/database.types';
import type { Ctx } from '../context';
import { findCaptainTeam, getProfile } from '../db/queries';
import { HttpError, badRequest, json, readJson } from '../http';
import { APP_LIMITS } from '../limits';
import { googleEnabledWith } from './google';

const WINDOW_MINUTES = 15;
const MAX_FAILS_PER_IP = 30;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** SIGNUP_MODE var: open | invite | closed (anything else: closed). The setting can only make it stricter. */
export function signupMode(env: Env): AppConfig['signup'] {
  return signupModeVar(env);
}

/**
 * Platform configuration for the SPA, from already loaded settings (pure). Sign-up (a first Google
 * sign-in creating an account) is the stricter of the SIGNUP_MODE var (kill switch) and the
 * signup_mode setting. `google`: both Google secrets are set and the setting google_signin is on;
 * when it is false no organiser can sign in (the SPA says so).
 */
export function buildAppConfig(c: Pick<Ctx, 'env' | 'url'>, settings: PlatformSettings): AppConfig {
  return {
    signup: stricterMode(signupMode(c.env), settings.signup_mode),
    email: false,
    default_tournament_slug: c.env.DEFAULT_TOURNAMENT_SLUG?.trim() || null,
    // The owned-tournaments cap is a platform setting (effectiveLimits reads the same row), so the
    // dashboard's "n of N" matches what POST /api/tournaments enforces.
    limits: { ...APP_LIMITS, tournaments_per_account: settings.tournaments_per_account },
    google: googleEnabledWith(c.env, settings),
  };
}

/** Platform configuration for the SPA (inside every SessionPayload). One settings query per request. */
export async function appConfig(c: Pick<Ctx, 'env' | 'url'>): Promise<AppConfig> {
  return buildAppConfig(c, await getSettings(c));
}

/** Payload for a signed-out browser (one query: the platform settings). */
export async function signedOutPayload(c: Ctx): Promise<SessionPayload> {
  return { user: null, impersonation: null, profile: null, captainTeam: null, captainTournament: null, memberships: [], config: await appConfig(c) };
}

/**
 * Session payload for /api/auth/me, /login, /signup and /invite: profile, captain team and
 * tournament, memberships (owner first, then newest) and the platform config.
 *
 * Only organisers have a profile row. A captain, a player and a referee are worked out from the
 * person behind the account (0021, docs/design/CAPTAIN_AS_PLAYER.md); the SPA still reads a captain
 * or referee session through `profile`, so one is built for them here (never stored):
 *   captain   profile {role 'captain', the player's name, photo, phone, tournament, player_id},
 *             captainTeam (their squad's team), captainTournament, player;
 *   player    no profile, player (a former captain too: their link still signs them in, as a player);
 *   referee   profile {role 'captain', no tournament, the referee label}, refereeTournaments
 *             (the SPA's referee check, unchanged since 0017).
 */
export async function sessionPayload(c: Ctx, userId: string, email: string): Promise<SessionPayload> {
  const db = c.env.DB;
  const [extra, profileRow] = await Promise.all([
    db.batch([
      db
        .prepare(
          `SELECT u.email_verified, u.platform_role, u.image, u.created_at, u.updated_at, a.id AS google_id, a.email AS google_email,
                  ${ACCOUNT_PERSON_COLUMNS}, lp.photo_url AS player_photo, lp.phone AS player_phone
             FROM auth_users u
             ${ACCOUNT_PERSON_JOIN}
             LEFT JOIN auth_accounts a ON a.user_id = u.id AND a.provider_id = 'google'
            WHERE u.id = ?
            ORDER BY a.updated_at DESC LIMIT 1`,
        )
        .bind(userId),
      db
        .prepare(
          `SELECT m.tournament_id, t.slug, t.name, m.role, t.status, t.tournament_date, t.logo_url
             FROM tournament_members m JOIN tournaments t ON t.id = m.tournament_id
            WHERE m.user_id = ?
            ORDER BY m.role = 'owner' DESC, t.created_at DESC`,
        )
        .bind(userId),
      db.prepare(SETTINGS_SQL),
    ]),
    getProfile(db, userId),
  ]);
  const settings = parseSettingRows((extra[2].results ?? []) as { key: string; value: string }[]);
  const user = (extra[0].results[0] ?? null) as
    | (AccountPersonRow & {
        email_verified: number;
        platform_role: string;
        image: string | null;
        created_at: string;
        updated_at: string;
        google_id: string | null;
        google_email: string | null;
        player_photo: string | null;
        player_phone: string | null;
      })
    | null;
  const kind = profileRow || !user ? null : accountKind(user);
  const player = kind === 'captain' || kind === 'player' ? await playerSessionInfo(db, userId) : null;
  const captainTeam = kind === 'captain' ? await findCaptainTeam(db, userId) : null;
  const captainTournament = kind === 'captain' && player ? player.tournament : null;
  const refereeTournaments =
    kind === 'referee'
      ? ((
          await db
            .prepare(
              `SELECT t.id, t.slug, t.name FROM tournament_referees r JOIN tournaments t ON t.id = r.tournament_id
                WHERE r.user_id = ? AND r.revoked_at IS NULL ORDER BY r.created_at DESC`,
            )
            .bind(userId)
            .all<{ id: string; slug: string; name: string }>()
        ).results ?? [])
      : [];
  const at = user?.created_at ?? new Date(0).toISOString();
  const built = (display_name: string, more: Partial<Profile>): Profile => ({
    id: userId,
    display_name,
    email: null,
    avatar_url: null,
    role: 'captain',
    phone: null,
    tournament_id: null,
    created_at: at,
    updated_at: user?.updated_at ?? at,
    ...more,
  });
  const profile: Profile | null =
    profileRow ??
    (kind === 'captain' && player
      ? built(player.full_name, { avatar_url: user?.player_photo ?? null, phone: user?.player_phone ?? null, tournament_id: player.tournament.id, player_id: player.player_id })
      : kind === 'referee'
        ? built(user?.referee_label ?? 'Referee', {})
        : null);
  return {
    user: {
      id: userId,
      email: isPlaceholderEmail(email) ? null : email,
      email_verified: user?.email_verified === 1,
      is_platform_admin: user?.platform_role === 'admin',
      google_linked: !!user?.google_id,
      google: user?.google_id ? { email: user.google_email ?? null, image: user.image ?? null } : null,
    },
    impersonation:
      c.session?.impersonatedBy && c.session.actor.userId === userId
        ? { by_email: c.session.impersonatorEmail ?? '', expires_at: c.session.expiresAt }
        : null,
    profile,
    captainTeam,
    captainTournament,
    memberships: profileRow ? (extra[1].results as unknown as Membership[]) : [],
    config: buildAppConfig(c, settings),
    player,
    ...(refereeTournaments.length ? { refereeTournaments } : {}),
  };
}

/** GET /api/auth/me: current session (200 with nulls when signed out, so no console noise). */
export async function me(c: Ctx): Promise<Response> {
  if (!c.session) return json(await signedOutPayload(c));
  const { actor } = c.session;
  // Sliding expiry for organiser sessions happens here only, and loads the engine only when due.
  const refreshed = sessionDueForRefresh(c) ? await (await getEngine(c)).refresh(c) : { setCookies: [] };
  return json(await sessionPayload(c, actor.userId, actor.email), 200, withCookies(undefined, refreshed.setCookies));
}

/** Organiser sessions are extended once older than a day; skip the engine otherwise. */
export function sessionDueForRefresh(c: Pick<Ctx, 'session' | 'env'>, now = Date.now()): boolean {
  const s = c.session;
  if (!s || s.kind !== 'organiser' || s.impersonatedBy) return false;
  const ttlMs = ttlDays(c.env) * 86_400_000;
  return Date.parse(s.expiresAt) - ttlMs + 86_400_000 <= now;
}

/**
 * Removed with passwords (Google-only): POST /api/auth/login, /signup, /password, /password/set and
 * /google/unlink. 410 so an old SPA tab gets a clear answer. (The console's reset-password route is
 * simply gone: 404, like every unknown /api/platform path.)
 */
export async function gone(_c: Ctx): Promise<Response> {
  throw new HttpError(410, 'Password sign-in was removed. Continue with Google instead.', 'password_sign_in_removed');
}

const INVITE_FAIL_KEY = '#invite';

const INVITE_ERRORS = {
  invalid: 'This invite link is not valid. Check that you opened the whole link, or ask the organiser for a new one.',
  revoked: 'This invite link was turned off by the organiser. Ask them for a new one.',
  expired: 'This invite link has expired. Ask the organiser for a new one.',
} as const;

/**
 * Where a signed-in user lands after an invite link. A captain opens their team's player list
 * (`/t/<slug>/captain/squad`), except while their tournament's auction is live (status
 * `active`): then the bidding console (`/t/<slug>/captain/auction`), since the bid clock is
 * running and a link handed out mid-auction is handed out to bid. An organiser account goes to
 * `/dashboard`. A captain not bound to a tournament gets the old path, which the SPA's
 * LegacyRedirect resolves.
 */
export function inviteLanding(role: string | undefined, tournamentSlug: string | null | undefined, auctionLive = false): string {
  if (role === 'admin') return '/dashboard';
  const page = auctionLive ? '/captain/auction' : '/captain/squad';
  return tournamentSlug ? `/t/${encodeURIComponent(tournamentSlug)}${page}` : page;
}

/**
 * POST /api/auth/invite {token}: sign in with a captain invite link. The SPA route /invite
 * reads the token from the URL fragment and posts it here as JSON; the response sets a
 * 30-day session cookie and names the page to open (`redirect`). A classic form post
 * (application/x-www-form-urlencoded) gets a 303 redirect instead, so it also works without
 * the SPA. Costs one SHA-256 and a few D1 queries: no PBKDF2.
 */
export async function invite(c: Ctx): Promise<Response> {
  const type = (c.request.headers.get('content-type') ?? '').toLowerCase();
  const isForm = type.startsWith('application/x-www-form-urlencoded');
  let token: unknown;
  if (isForm) {
    const text = await c.request.text();
    if (text.length > 1024) throw badRequest('Request body too large');
    token = new URLSearchParams(text).get('token');
  } else {
    token = (await readJson(c.request, 1024)).token;
  }

  const db = c.env.DB;
  const ip = clientIp(c.request);
  const since = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString();
  const fails = await db
    .prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND attempted_at > ?')
    .bind(ip, since)
    .first<{ n: number }>();
  if ((fails?.n ?? 0) >= MAX_FAILS_PER_IP) {
    throw new HttpError(429, `Too many failed sign-in attempts. Try again in ${WINDOW_MINUTES} minutes.`, 'rate_limited');
  }

  const row = isInviteToken(token)
    ? await db
        .prepare(
          `SELECT i.id, i.user_id, i.expires_at, i.revoked_at, u.email, u.disabled, p.role, ${ACCOUNT_PERSON_COLUMNS},
                  (SELECT t.slug FROM tournaments t WHERE t.id = lp.tournament_id) AS tournament_slug,
                  EXISTS (SELECT 1 FROM auctions a WHERE a.tournament_id = lp.tournament_id AND a.status = 'active') AS auction_live
             FROM invites i JOIN auth_users u ON u.id = i.user_id LEFT JOIN profiles p ON p.id = u.id
             ${ACCOUNT_PERSON_JOIN}
            WHERE i.token_hash = ?`,
        )
        .bind(await hashInviteToken(token))
        .first<
          AccountPersonRow & {
            id: string;
            user_id: string;
            expires_at: string;
            revoked_at: string | null;
            email: string;
            disabled: number;
            role: string | null;
            tournament_slug: string | null;
            auction_live: number;
          }
        >()
    : null;
  // Who the link is for: an organiser (profile), or the person behind the account (0021).
  const kind = row && !row.role ? accountKind(row) : null;
  const state = !row || row.disabled === 1 || (!row.role && !kind) ? 'invalid' : inviteState(row, Date.now());
  if (!row || state !== 'active') {
    await db.prepare('INSERT INTO login_attempts (email, ip, attempted_at) VALUES (?, ?, ?)').bind(INVITE_FAIL_KEY, ip, new Date().toISOString()).run();
    throw new HttpError(401, INVITE_ERRORS[state === 'active' ? 'invalid' : state], `invite_${state === 'active' ? 'invalid' : state}`);
  }

  // Replace whatever session this browser had (another captain, an old link, an organiser).
  if (c.session) await Promise.all([destroySession(c.env, c.request), destroyOrganiserSession(c.env, c.request)]);
  const now = new Date().toISOString();
  await db.batch([
    db.prepare('UPDATE invites SET use_count = use_count + 1, last_used_at = ? WHERE id = ?').bind(now, row.id),
    db.prepare('UPDATE auth_users SET last_sign_in_at = ? WHERE id = ?').bind(now, row.user_id),
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at < ?').bind(row.user_id, now),
  ]);
  const { token: sessionToken, maxAge } = await createSession(c.env, row.user_id, c.request, { days: INVITE_SESSION_DAYS, inviteId: row.id });
  const cookie = sessionCookie(c.request, sessionToken, maxAge);
  const cookies = withCookies({ 'set-cookie': cookie }, clearOrganiserCookies(c.request));
  // A referee link (0017): the referee console of the referee's tournament.
  const refereeSlug =
    kind === 'referee'
      ? ((await db
          .prepare(
            `SELECT t.slug FROM tournament_referees r JOIN tournaments t ON t.id = r.tournament_id
              WHERE r.user_id = ? AND r.revoked_at IS NULL ORDER BY r.created_at DESC LIMIT 1`,
          )
          .bind(row.user_id)
          .first<{ slug: string }>())?.slug ?? null)
      : null;
  // A player who captains nothing (a former captain too): their player page.
  const redirect =
    kind === 'player' && row.tournament_slug
      ? `/t/${encodeURIComponent(row.tournament_slug)}/me`
      : refereeSlug
        ? `/t/${encodeURIComponent(refereeSlug)}/referee`
        : inviteLanding(row.role ?? kind ?? undefined, row.tournament_slug, row.auction_live === 1);
  if (isForm) {
    cookies.set('location', redirect);
    cookies.set('cache-control', 'no-store');
    return new Response(null, { status: 303, headers: cookies });
  }
  // The new captain session is not c.session: no impersonation, no organiser fields.
  const payload = await sessionPayload({ ...c, session: null }, row.user_id, row.email);
  return json({ ...payload, redirect }, 200, cookies);
}

/** POST /api/auth/logout */
export async function logout(c: Ctx): Promise<Response> {
  // Ends whichever session the browser has and clears both cookie families. No engine needed:
  // deleting the auth_sessions row is all an engine sign-out does.
  await Promise.all([destroySession(c.env, c.request), destroyOrganiserSession(c.env, c.request)]);
  return json({ success: true }, 200, withCookies({ 'set-cookie': clearSessionCookie(c.request) }, clearOrganiserCookies(c.request)));
}
