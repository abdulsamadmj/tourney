/**
 * Tourney Worker: JSON API under /api/*, R2 media under /media/*, page HTML with link-preview
 * metadata plus robots.txt / sitemap.xml (worker/pages.ts, the routes in wrangler.jsonc
 * run_worker_first), and the built SPA for everything else (served by the assets binding).
 * Routing is a hand-rolled method + path table, no framework.
 */
import { loadSession } from './auth/session';
import { impersonationGuard, type Ctx } from './context';
import { errorResponse, forbidden, json } from './http';
import { handlePages } from './pages';
import { ogRenderer } from './og/stub';

/** wrangler.jsonc triggers.crons: the link preview cron (the other one is the daily cleanup). */
const OG_CRON = '*/30 * * * *';
import { AUDIT_RETENTION_DAYS } from './platform/audit';
import * as auction from './routes/auction';
import * as auth from './routes/auth';
import * as badminton from './routes/badminton';
import * as captains from './routes/captains';
import * as duplicate from './routes/duplicate';
import * as funding from './routes/funding';
import * as google from './routes/google';
import * as imports from './routes/imports';
import * as lineups from './routes/lineups';
import * as matches from './routes/matches';
import * as media from './routes/media';
import * as members from './routes/members';
import * as narration from './routes/narration';
import * as og from './routes/og';
import * as platform from './routes/platform';
import * as playerRoutes from './routes/players';
import * as recovery from './routes/recovery';
import * as referee from './routes/referee';
import * as replay from './routes/replay';
import * as soundboard from './routes/soundboard';
import * as storage from './routes/storage';
import * as tenants from './routes/tenants';
import * as wrapped from './routes/wrapped';
import * as t from './routes/tournaments';

export { AuctionRoom } from './auction/room';
export { OgRenderer } from './og/renderer';

type Params = Record<string, string>;
type Handler = (c: Ctx, p: Params) => Promise<Response>;

const ROUTES: { method: string; pattern: RegExp; handler: Handler }[] = [];

/**
 * Register `METHOD /path/:param` (params match ids: [A-Za-z0-9_-]{1,80}, unless `patterns` gives
 * a param its own regex source).
 */
function route(method: string, path: string, handler: Handler, patterns: Record<string, string> = {}): void {
  const source = path.replace(/:(\w+)/g, (_, name: string) => `(?<${name}>${patterns[name] ?? '[A-Za-z0-9_-]{1,80}'})`);
  ROUTES.push({ method, pattern: new RegExp(`^${source}$`), handler });
}

// Auth. Organisers: Google only; captains: invite links; the break-glass recovery link. Nothing else
// under /api/auth/ is routed (404). The password endpoints that existed before Google-only answer
// 410 password_sign_in_removed.
route('GET', '/api/auth/me', auth.me);
route('POST', '/api/auth/logout', auth.logout);
route('POST', '/api/auth/invite', auth.invite);
route('POST', '/api/auth/recover', recovery.redeem);
route('POST', '/api/auth/google/start', google.start);
route('GET', '/api/auth/callback/google', google.callback);
for (const path of ['/api/auth/login', '/api/auth/signup', '/api/auth/password', '/api/auth/password/set', '/api/auth/google/unlink']) {
  route('POST', path, auth.gone);
}

// Platform console (section 3.3): platform admins only (401 signed out, 404 otherwise)
route('GET', '/api/platform/overview', platform.overview);
route('GET', '/api/platform/users', platform.users);
route('GET', '/api/platform/users/:id', platform.user);
route('DELETE', '/api/platform/users/:id', platform.deleteUser);
route('POST', '/api/platform/users/:id/disable', platform.disableUser);
route('POST', '/api/platform/users/:id/enable', platform.enableUser);
route('POST', '/api/platform/users/:id/sign-out', platform.signOutUser);
route('POST', '/api/platform/users/:id/platform-admin', platform.setPlatformAdmin);
route('POST', '/api/platform/users/:id/impersonate', platform.impersonate);
route('POST', '/api/platform/impersonation/stop', platform.stopImpersonation);
route('GET', '/api/platform/tournaments', platform.tournaments);
route('DELETE', '/api/platform/tournaments/:id', platform.deleteTournament);
route('POST', '/api/platform/tournaments/:id/disable', platform.disableTournament);
route('POST', '/api/platform/tournaments/:id/enable', platform.enableTournament);
route('POST', '/api/platform/tournaments/:id/visibility', platform.setVisibility);
route('POST', '/api/platform/tournaments/:id/transfer', platform.transferTournament);
route('GET', '/api/platform/settings', platform.getSettings);
route('PATCH', '/api/platform/settings', platform.patchSettings);
route('GET', '/api/platform/audit', platform.audit);
route('GET', '/api/platform/abuse', platform.abuse);
route('POST', '/api/platform/abuse/disable-ip', platform.disableIp);

// Tenants: my tournaments, create, delete, transfer (section 3.1)
route('GET', '/api/tournaments', tenants.list);
route('GET', '/api/slug-check', tenants.slugCheck);
route('POST', '/api/tournaments', tenants.create);
route('DELETE', '/api/tournaments/:id', tenants.remove);
route('POST', '/api/tournaments/:id/transfer', tenants.transfer);
route('POST', '/api/tournaments/:id/duplicate', duplicate.duplicate);

// Co-admins
route('GET', '/api/tournaments/:id/members', members.list);
route('POST', '/api/tournaments/:id/member-invites', members.createInvite);
route('DELETE', '/api/tournaments/:id/member-invites/:inviteId', members.revokeInvite);
route('DELETE', '/api/tournaments/:id/members/:userId', members.removeMember);
route('POST', '/api/member-invites/preview', members.previewInvite);
route('POST', '/api/member-invites/accept', members.acceptInvite);

// Tournament, settings, standings
route('GET', '/api/tournament', t.getTournament);
route('PATCH', '/api/tournaments/:id', t.updateTournament);
route('PATCH', '/api/tournaments/:id/settings', t.updateSettings);
route('GET', '/api/tournaments/:id/standings', t.standings);

// Teams and captains
route('GET', '/api/tournaments/:id/teams', t.teams);
route('GET', '/api/teams/:id', t.team);
route('POST', '/api/teams', t.createTeam);
route('PATCH', '/api/teams/:id', t.updateTeam);
route('DELETE', '/api/teams/:id', t.deleteTeam);
route('GET', '/api/captains', t.captains);
route('GET', '/api/admin/captains', captains.list);
route('POST', '/api/admin/captains', captains.create);
route('PATCH', '/api/admin/captains/:id', captains.update);
route('POST', '/api/admin/captains/:id/invite', captains.regenerate);
route('POST', '/api/admin/captains/:id/invite/share', captains.share);
route('DELETE', '/api/admin/captains/:id/invite', captains.revoke);
route('POST', '/api/admin/invites/regenerate', captains.regenerateAll);

// Players and media
route('GET', '/api/tournaments/:id/players', t.players);
route('POST', '/api/players', t.createPlayer);
route('PATCH', '/api/players/:id', t.updatePlayer);
route('DELETE', '/api/players/:id', t.deletePlayer);
route('POST', '/api/players/:id/captain', captains.makeCaptain);
route('POST', '/api/media/:bucket', media.upload);

// Player module (worker/routes/players.ts): sign-in links (admin), the player's own photo, match stats
route('GET', '/api/admin/player-links', playerRoutes.links);
route('POST', '/api/admin/players/:id/login-link', playerRoutes.shareLink);
route('DELETE', '/api/admin/players/:id/login-link', playerRoutes.revokeLink);
route('POST', '/api/player/photo', playerRoutes.photo);
route('GET', '/api/tournaments/:id/player-stats', playerRoutes.stats);

// Bring-your-own storage (WP-S): owner changes, co-admins read
route('GET', '/api/tournaments/:id/storage', storage.get);
route('PUT', '/api/tournaments/:id/storage', storage.save);
route('PATCH', '/api/tournaments/:id/storage', storage.patch);
route('DELETE', '/api/tournaments/:id/storage', storage.disconnect);
route('POST', '/api/tournaments/:id/storage/verify', storage.verify);
route('POST', '/api/tournaments/:id/storage/activate', storage.activate);
route('POST', '/api/tournaments/:id/storage/migrate', storage.migrate);

// CSV bulk import (admin, all-or-nothing)
route('POST', '/api/admin/import/teams', imports.teams);
route('POST', '/api/admin/import/players', imports.players);

// Auction
route('GET', '/api/tournaments/:id/auction', auction.auction);
route('GET', '/api/tournaments/:id/auction-players', auction.auctionPlayers);
route('GET', '/api/auctions/:id/bids', auction.bids);
route('POST', '/api/tournaments/:id/auction/:op', auction.command);
route('GET', '/api/realtime/:id', auction.realtime);
// Auction Wrapped stats (src/lib/auction/wrapped.ts), same visibility as the auction reads
route('GET', '/api/tournaments/:id/wrapped', wrapped.wrapped);
// Auction Wrapped music: the admin's own track (src/lib/tournament/wrappedSettings.ts)
route('POST', '/api/tournaments/:id/wrapped/music', wrapped.uploadMusic);
route('GET', '/api/tournaments/:id/wrapped/music/:file', wrapped.serveMusic, { file: '[0-9a-f]{40}\\.(?:mp3|ogg|m4a|wav)' });
// Auction replay timeline (src/lib/auction/replay.ts), same visibility as the auction reads
route('GET', '/api/tournaments/:id/replay', replay.replay);

// Link preview images (docs/design/LINK_PREVIEWS.md): drawn on the server with Browser Run
// (worker/og/renderer.ts), served at /og/t/<slug>/<kind>.png and /og/card/<slug>/<kind> (below,
// outside /api). Status and the manual refresh for organisers; the earlier in-browser upload is kept.
route('GET', '/api/tournaments/:id/og', og.status);
route('POST', '/api/tournaments/:id/og/refresh', og.refresh);
route('PUT', '/api/tournaments/:id/og/:kind', og.upload, { kind: 'tournament|auction|wrapped|replay' });

// Malayalam commentary clips (docs/design/MALAYALAM_COMMENTARY.md section 4): owner / co-admin
// writes, public reads with the tournament's visibility.
const CLIP_FILE = { file: '[0-9a-f]{40}\\.(?:opus|mp3)' };
route('GET', '/api/admin/narration/:tournamentId/manifest', narration.adminManifest);
route('PUT', '/api/admin/narration/:tournamentId/manifest', narration.putManifest);
route('PATCH', '/api/admin/narration/:tournamentId/manifest', narration.patchManifest);
route('PUT', '/api/admin/narration/:tournamentId/clips/:file', narration.putClip, CLIP_FILE);
route('GET', '/api/tournaments/:id/narration', narration.publicManifest);
route('GET', '/api/tournaments/:id/narration/clips/:file', narration.publicClip, CLIP_FILE);

// Soundboard (src/lib/soundboard/types.ts): myinstants search for organisers, owner / co-admin
// writes and presses, sounds served with the tournament's visibility.
route('GET', '/api/soundboard/search', soundboard.search);
route('POST', '/api/tournaments/:id/soundboard/import', soundboard.importSound);
route('POST', '/api/tournaments/:id/soundboard/sounds', soundboard.upload);
route('GET', '/api/tournaments/:id/soundboard/sounds/:file', soundboard.serveSound, { file: '[0-9a-f]{40}\\.(?:mp3|ogg|wav)' });
route('POST', '/api/tournaments/:id/soundboard/play', soundboard.play);

// Funding (docs/cloudflare/FUNDING.md): public fund page, organiser review, and the WhatsApp Cloud API
// and Telegram bot webhooks (no cookie; each checks its own signature / secret header).
route('GET', '/api/tournaments/:id/funding', funding.publicFunding);
route('PUT', '/api/tournaments/:id/funding', funding.saveSettings);
route('GET', '/api/tournaments/:id/funding/admin', funding.adminFunding);
route('POST', '/api/tournaments/:id/funding/telegram-link', funding.telegramLink);
route('DELETE', '/api/tournaments/:id/funding/telegram-link', funding.telegramUnlink);
route('PATCH', '/api/tournaments/:id/funding/donations/:donationId', funding.editDonation, { donationId: '[0-9]{1,15}' });
route('POST', '/api/tournaments/:id/funding/donations/:donationId/:op', funding.decideDonation, { donationId: '[0-9]{1,15}', op: 'confirm|reject|reopen' });
route('GET', '/api/tournaments/:id/funding/donations/:donationId/screenshot', funding.screenshot, { donationId: '[0-9]{1,15}' });
route('GET', '/api/webhooks/whatsapp', funding.whatsappVerify);
route('POST', '/api/webhooks/whatsapp', funding.whatsappWebhook);
route('POST', '/api/webhooks/telegram', funding.telegramWebhook);
route('POST', '/api/webhooks/bridge', funding.bridgeWebhook);
route('GET', '/api/webhooks/bridge/outbox', funding.bridgeOutbox);
route('POST', '/api/webhooks/bridge/outbox/:donationId', funding.bridgeOutboxSent, { donationId: '[0-9]{1,15}' });

// Fixtures and matches
route('GET', '/api/tournaments/:id/matches', matches.matches);
// Tournament flow (docs/design/TOURNAMENT_FORMAT.md): stage, draw, groups, standings, compact matches
route('GET', '/api/tournaments/:id/flow', matches.flow);
route('POST', '/api/matches', matches.createMatch);
route('POST', '/api/tournaments/:id/fixtures/generate', matches.generate);
route('PATCH', '/api/matches/:id/status', matches.setStatus);
route('PATCH', '/api/matches/:id/score', matches.setScore);
route('PATCH', '/api/matches/:id/schedule', matches.setSchedule);
// Events: any kind, from the referee console and the admin scorer (worker/routes/referee.ts)
route('POST', '/api/matches/:id/events', referee.addEvent);
route('POST', '/api/matches/:id/finalize', matches.finalize);
// Captain lineups (worker/routes/lineups.ts): public read, the team's captain or an admin writes
route('GET', '/api/matches/:id/lineups', lineups.get);
route('PUT', '/api/matches/:id/lineups/:teamId', lineups.put);

// Referee module and live match engine (docs/design/MATCHDAY.md, worker/routes/referee.ts)
route('POST', '/api/matches/:id/live', referee.live);
route('GET', '/api/matches/:id/live', referee.matchLive);
route('PATCH', '/api/matches/:id/events/:eventId', referee.updateEvent);
route('DELETE', '/api/matches/:id/events/:eventId', referee.deleteEvent);
route('GET', '/api/tournaments/:id/live-matches', referee.liveMatches);
route('GET', '/api/tournaments/:id/referee', referee.board);
route('GET', '/api/tournaments/:id/referees', referee.listReferees);
route('POST', '/api/tournaments/:id/referees', referee.createReferee);
route('POST', '/api/tournaments/:id/referees/:userId/link', referee.refereeLink);
route('DELETE', '/api/tournaments/:id/referees/:userId', referee.revokeReferee);
// Badminton: rally scoring, draw, rounds (docs/design/BADMINTON.md, worker/routes/badminton.ts)
route('POST', '/api/matches/:id/badminton', badminton.action);
route('POST', '/api/tournaments/:id/badminton/draw', badminton.draw);
route('POST', '/api/tournaments/:id/badminton/advance', badminton.advance);

/**
 * Cookie auth + same-origin app: refuse state-changing requests from other sites.
 * (SameSite=Strict already keeps the cookie off them; this also covers logged-out
 * endpoints such as login.)
 */
function checkOrigin(request: Request, url: URL): void {
  if (request.method === 'GET' || request.method === 'HEAD') return;
  const origin = request.headers.get('origin');
  if (origin) {
    let host: string | null = null;
    try {
      host = new URL(origin).host;
    } catch {
      // "null" (sandboxed or privacy-sensitive contexts) or garbage: not our origin
    }
    if (host !== url.host) throw forbidden('Cross-origin request refused');
    return;
  }
  if (request.headers.get('sec-fetch-site') === 'cross-site') throw forbidden('Cross-site request refused');
}

async function handleApi(request: Request, env: Env, exec: ExecutionContext, url: URL): Promise<Response> {
  const matching = ROUTES.filter(r => r.pattern.test(url.pathname));
  if (!matching.length) return json({ error: 'Not found', code: 'not_found' }, 404);
  const hit = matching.find(r => r.method === request.method);
  if (!hit) {
    return json({ error: 'Method not allowed', code: 'method_not_allowed' }, 405, {
      allow: [...new Set(matching.map(r => r.method))].join(', '),
    });
  }
  checkOrigin(request, url);
  const params = (hit.pattern.exec(url.pathname)?.groups ?? {}) as Params;
  const session = await loadSession(env, request, exec);
  impersonationGuard(request.method, url.pathname, session);
  return hit.handler({ request, env, url, exec, session }, params);
}

export default {
  async fetch(request, env, exec): Promise<Response> {
    const url = new URL(request.url);
    const started = Date.now();
    if (url.pathname.startsWith('/api/')) {
      let response: Response;
      try {
        response = await handleApi(request, env, exec, url);
      } catch (e) {
        response = errorResponse(e);
      }
      if (response.status >= 500 || url.pathname.includes('/auction/')) {
        console.log(JSON.stringify({ event: 'api', method: request.method, path: url.pathname, status: response.status, ms: Date.now() - started }));
      }
      return response;
    }
    if (url.pathname.startsWith('/media/')) return media.serve(request, env, exec);
    if (url.pathname.startsWith('/og/t/')) {
      try {
        return await og.serve(request, env, exec);
      } catch (e) {
        return errorResponse(e);
      }
    }
    if (url.pathname.startsWith('/og/card/')) {
      try {
        return await og.card(request, env);
      } catch (e) {
        return errorResponse(e);
      }
    }
    return handlePages(request, env, exec, url);
  },

  /**
   * Daily cron: drop expired sessions (both tables), sign-in attempts older than a day, captain
   * invite links that expired or were revoked more than 90 days ago (newer ones stay for the status
   * list), rate events older than 2 days, co-admin invites expired or revoked more than 30 days ago,
   * used or expired email tokens, expired verifications (OAuth state, recovery links) and platform audit
   * rows older than 365 days. Then log platform totals.
   * The 30-minute cron (OG_CRON) only wakes the link preview renderer.
   */
  async scheduled(controller, env): Promise<void> {
    // Every 30 minutes: out-of-date link preview images (worker/og/renderer.ts, bounded per run).
    if (controller.cron === OG_CRON) {
      await ogRenderer(env).cron(env.BETTER_AUTH_URL || 'https://tourney.samadmj4.workers.dev');
      return;
    }
    const now = new Date();
    const nowIso = now.toISOString();
    const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();
    const db = env.DB;
    const [sessions, attempts, invites, rateEvents, memberInvites, emailTokens, authSessions, verifications, audit, fundingEvents, totals] = await db.batch([
      db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(nowIso),
      db.prepare('DELETE FROM login_attempts WHERE attempted_at < ?').bind(daysAgo(1)),
      db.prepare('DELETE FROM invites WHERE expires_at < ?1 OR revoked_at < ?1').bind(daysAgo(90)),
      db.prepare('DELETE FROM rate_events WHERE at < ?').bind(daysAgo(2)),
      db.prepare('DELETE FROM member_invites WHERE expires_at < ?1 OR revoked_at < ?1').bind(daysAgo(30)),
      db.prepare('DELETE FROM email_tokens WHERE used_at IS NOT NULL OR expires_at < ?').bind(nowIso),
      db.prepare('DELETE FROM auth_sessions WHERE expires_at < ?').bind(nowIso),
      db.prepare('DELETE FROM auth_verifications WHERE expires_at < ?').bind(nowIso),
      db.prepare('DELETE FROM platform_audit WHERE at < ?').bind(daysAgo(AUDIT_RETENTION_DAYS)),
      // Webhook redeliveries come within hours; a week of seen ids is plenty.
      db.prepare('DELETE FROM funding_events WHERE at < ?').bind(daysAgo(7)),
      db.prepare(
        `SELECT (SELECT COUNT(*) FROM auth_users) AS users,
                (SELECT COUNT(*) FROM profiles WHERE role = 'admin') AS organisers,
                (SELECT COUNT(*) FROM tournaments) AS tournaments,
                (SELECT COALESCE(SUM(media_bytes), 0) FROM tournaments) AS media_bytes`,
      ),
    ]);
    console.log(
      JSON.stringify({
        event: 'cleanup',
        sessions: sessions.meta.changes,
        attempts: attempts.meta.changes,
        invites: invites.meta.changes,
        rate_events: rateEvents.meta.changes,
        member_invites: memberInvites.meta.changes,
        email_tokens: emailTokens.meta.changes,
        auth_sessions: authSessions.meta.changes,
        auth_verifications: verifications.meta.changes,
        platform_audit: audit.meta.changes,
        funding_events: fundingEvents.meta.changes,
      }),
    );
    console.log(JSON.stringify({ event: 'platform_totals', ...(totals.results[0] ?? {}) }));
  },
} satisfies ExportedHandler<Env>;
