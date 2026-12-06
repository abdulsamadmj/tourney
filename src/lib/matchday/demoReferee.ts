/**
 * The offline demo's referee API: the same rules and shapes as worker/routes/referee.ts, applied to
 * the demo store's slice (src/lib/supabase/dataService.ts wires the store in; demo role
 * `?as=referee` referees the seeded tournament, the demo admins run every tournament).
 */
import type { Match, MatchEvent, Player, Team, TeamMember } from '@/types/database.types';
import { LIVE_ACTIONS, applyLiveAction, clockOf, eventMinute, type ClockConfig, type LiveAction } from './clock';
import type { Lineup, LiveMatch } from './contract';
import { lineupForSquad } from './lineup';
import { SCORE_KINDS, inputOf, parseEventInput, scoreDelta, storedTeam, toRecord, type EventInput, type Sides } from './events';
import { buildLiveMatch, isKnockout, isListedLive, liveColumns, liveStateOf, sortLiveMatches } from './live';
import type { EventBody, EventResult, LiveActionResult, MatchControlRole, RefereeBoard, RefereeLink, RefereeSummary } from './refereeTypes';

/** The parts of a demo store slice this module reads and writes. */
export interface DemoMatchSlice {
  tournament: { id: string; slug: string };
  teams: Team[];
  players: Player[];
  teamMembers: TeamMember[];
  matches: Match[];
  matchEvents: MatchEvent[];
  /** Captain lineups (src/lib/matchday/lineupDemo.ts). */
  lineups?: Lineup[];
}

export interface DemoMatchdayDeps<S extends DemoMatchSlice> {
  slice(tournamentId: string): S;
  sliceWithMatch(matchId: string): S;
  save(s: S): void;
  /** Match-control role of the demo account in a tournament. */
  role(tournamentId: string): MatchControlRole | null;
  /** Finalise with the Worker's rules (pens, advancement, stage); throws the demo error. */
  finalize(s: S, matchId: string, home: number, away: number, pens: { home?: number | null; away?: number | null }): void;
  clockConfig(s: S): ClockConfig;
  error(status: number, code: string, message: string): Error;
  newId(prefix: string): string;
  /** Base URL for demo referee links (window.location.origin). */
  origin(): string;
}

const REFEREES_KEY = 'tinker_demo_referees';

interface DemoReferee {
  user_id: string;
  label: string;
  created_at: string;
  links: number;
}

/** Without localStorage (private mode, tests) the list lives in memory for this page. */
let memoryReferees: Record<string, DemoReferee[]> = {};

const hasStorage = () => {
  try {
    return typeof localStorage !== 'undefined' && localStorage !== null;
  } catch {
    return false;
  }
};

function readReferees(): Record<string, DemoReferee[]> {
  if (!hasStorage()) return JSON.parse(JSON.stringify(memoryReferees));
  try {
    const raw = localStorage.getItem(REFEREES_KEY);
    const v = raw ? JSON.parse(raw) : {};
    return v && typeof v === 'object' ? v : {};
  } catch {
    return JSON.parse(JSON.stringify(memoryReferees));
  }
}

function writeReferees(v: Record<string, DemoReferee[]>): void {
  memoryReferees = v;
  if (!hasStorage()) return;
  try {
    localStorage.setItem(REFEREES_KEY, JSON.stringify(v));
  } catch {
    // quota: the in-memory copy stays
  }
}

export function createDemoMatchday<S extends DemoMatchSlice>(deps: DemoMatchdayDeps<S>) {
  const sidesOf = (m: Match): Sides => ({ home_team_id: m.home_team_id, away_team_id: m.away_team_id });

  const control = (s: S): MatchControlRole => {
    const role = deps.role(s.tournament.id);
    if (!role) throw deps.error(403, 'forbidden', 'Only the referees and admins of this tournament can run its matches.');
    return role;
  };

  const findMatch = (s: S, matchId: string): Match => {
    const m = s.matches.find(x => x.id === matchId);
    if (!m) throw deps.error(404, 'not_found', 'Match not found');
    return m;
  };

  /** A team's lineup for a match, limited to players still in its squad (like the Worker). */
  const lineupOf = (s: S, matchId: string, teamId: string | null): Lineup | null => {
    const l = teamId ? (s.lineups ?? []).find(x => x.match_id === matchId && x.team_id === teamId) : undefined;
    if (!l) return null;
    return lineupForSquad(structuredClone(l), s.teamMembers.filter(tm => tm.team_id === teamId).map(tm => tm.player_id));
  };
  const lineupsOf = (s: S, m: Match) => ({ home: lineupOf(s, m.id, m.home_team_id), away: lineupOf(s, m.id, m.away_team_id) });
  const live = (s: S, m: Match): LiveMatch => buildLiveMatch(m, s.matchEvents, deps.clockConfig(s), lineupsOf(s, m));

  const assertPlayers = (s: S, v: EventInput) => {
    for (const id of [v.player_id, v.assist_player_id, v.player_in_id]) {
      if (id && !s.players.some(p => p.id === id)) throw deps.error(422, 'bad_reference', 'That player does not belong to this tournament.');
    }
  };

  const recomputePens = (s: S, m: Match) => {
    const kicks = s.matchEvents.filter(e => e.match_id === m.id && e.event_type === 'shootout_kick' && (e.data as { scored?: unknown } | null)?.scored === true);
    m.home_pens = kicks.filter(e => e.team_id === m.home_team_id).length;
    m.away_pens = kicks.filter(e => e.team_id === m.away_team_id).length;
  };

  const applyDelta = (m: Match, d: { home: number; away: number }) => {
    m.home_score = Math.max(0, m.home_score + d.home);
    m.away_score = Math.max(0, m.away_score + d.away);
  };

  const storedEvent = (s: S, m: Match, v: EventInput, extra: { id: string; minute: number; created_at: string }): MatchEvent => {
    const team = storedTeam(v.kind, v.team_id, sidesOf(m));
    return {
      id: extra.id,
      match_id: m.id,
      team_id: team,
      player_id: v.player_id,
      assist_player_id: v.assist_player_id,
      player_in_id: v.player_in_id,
      event_type: v.kind,
      period: v.period,
      minute: extra.minute,
      description: v.note,
      note: v.note,
      data: v.data,
      created_by: null,
      created_at: extra.created_at,
      player: s.players.find(p => p.id === v.player_id),
      team: s.teams.find(t => t.id === team),
    };
  };

  const scoreLocked = (m: Match) => {
    if (m.status === 'completed') throw deps.error(409, 'match_completed', 'This match is over. Reopen it to change the score.');
  };

  return {
    /** GET /api/tournaments/:id/referee */
    board(tournamentId: string): RefereeBoard {
      const s = deps.slice(tournamentId);
      const role = control(s);
      const cfg = deps.clockConfig(s);
      const players = new Map(s.players.map(p => [p.id, p]));
      return {
        tournament_id: s.tournament.id,
        role,
        config: cfg,
        matches: [...s.matches].sort((a, b) => a.match_number - b.match_number).map(m => buildLiveMatch(m, s.matchEvents, cfg, lineupsOf(s, m))),
        teams: [...s.teams]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map(t => ({
            id: t.id,
            name: t.name,
            slug: t.slug ?? null,
            logo_url: t.logo_url ?? null,
            primary_color: t.primary_color ?? null,
            secondary_color: t.secondary_color ?? null,
            players: s.teamMembers
              .filter(tm => tm.team_id === t.id)
              .map(tm => ({ tm, p: players.get(tm.player_id) ?? tm.player }))
              .filter((x): x is { tm: TeamMember; p: Player } => !!x.p)
              .map(({ tm, p }) => ({
                id: p.id,
                full_name: p.full_name,
                nickname: p.nickname ?? null,
                photo_url: p.photo_url ?? null,
                position: p.position ?? null,
                player_number: p.player_number ?? null,
                jersey_number: tm.jersey_number ?? null,
              }))
              .sort((a, b) => a.full_name.localeCompare(b.full_name)),
          })),
      };
    },

    /** GET /api/tournaments/:id/live-matches (anyone: the demo is public). */
    liveMatches(tournamentId: string, now = Date.now()): LiveMatch[] {
      const s = deps.slice(tournamentId);
      return sortLiveMatches(s.matches.filter(m => isListedLive(m, now)).map(m => live(s, m)));
    },

    /** GET /api/matches/:id/live */
    matchLive(matchId: string): LiveMatch {
      const s = deps.sliceWithMatch(matchId);
      return live(s, findMatch(s, matchId));
    },

    /** POST /api/matches/:id/live */
    liveAction(matchId: string, action: LiveAction, body: { home_pens?: number | null; away_pens?: number | null } = {}): LiveActionResult {
      const s = deps.sliceWithMatch(matchId);
      const m = findMatch(s, matchId);
      control(s);
      if (!(LIVE_ACTIONS as readonly string[]).includes(action)) throw deps.error(400, 'bad_request', `action must be one of ${LIVE_ACTIONS.join(', ')}`);
      const cfg = deps.clockConfig(s);
      const now = new Date().toISOString();
      const r = applyLiveAction(liveStateOf(m), action, { now, cfg, knockout: isKnockout(m), hasTeams: !!(m.home_team_id && m.away_team_id) });
      if (!r.ok) throw deps.error(r.error.status, r.error.code, r.error.message);
      const cols = liveColumns(r.state);
      const auto = r.event
        ? storedEvent(
            s,
            m,
            { kind: r.event.kind, team_id: null, player_id: null, assist_player_id: null, player_in_id: null, minute: r.event.minute, period: r.event.period, note: null, data: null },
            { id: deps.newId('me'), minute: r.event.minute, created_at: now },
          )
        : null;
      const result: LiveActionResult = { success: true, action, live: null };
      if (action === 'end') {
        const pens = (k: 'home_pens' | 'away_pens') => (typeof body[k] === 'number' ? body[k] : m[k] ?? null);
        const snapshot = { ...m };
        deps.finalize(s, m.id, m.home_score, m.away_score, { home: pens('home_pens'), away: pens('away_pens') }); // throws: nothing changed
        Object.assign(m, { live_phase: null, clock_running: false, clock_started_at: null, clock_elapsed_ms: cols.clock_elapsed_ms });
        if (auto) s.matchEvents.push(auto);
        const winner = m.winner_team_id ?? null;
        Object.assign(result, {
          winner_team_id: winner,
          loser_team_id: isKnockout(snapshot) && winner ? (winner === m.home_team_id ? m.away_team_id : m.home_team_id) : null,
          home_pens: m.home_pens ?? null,
          away_pens: m.away_pens ?? null,
        });
      } else if (action === 'reopen') {
        const knockout = isKnockout(m);
        const next = s.matches.filter(x => x.id === m.next_match_id || x.id === m.loser_next_match_id);
        if (knockout && next.some(x => x.status === 'live' || x.status === 'completed')) {
          throw deps.error(409, 'conflict', 'The next match has already started, so this result can no longer change.');
        }
        if (!knockout && s.matches.some(x => isKnockout(x) && (x.home_team_id || x.away_team_id) && x.status !== 'scheduled')) {
          throw deps.error(409, 'stage_moved_on', 'The knockout stage has started, so group results can no longer change.');
        }
        const winner = m.winner_team_id ?? null;
        const loser = winner ? (winner === m.home_team_id ? m.away_team_id : m.home_team_id) : null;
        const clear = (id: string | null | undefined, slot: string | null | undefined, team: string | null) => {
          const t = id ? s.matches.find(x => x.id === id) : undefined;
          if (!knockout || !t || !team || t.status === 'live' || t.status === 'completed') return;
          if (slot === 'home' && t.home_team_id === team) Object.assign(t, { home_team_id: null, home_team: undefined });
          if (slot === 'away' && t.away_team_id === team) Object.assign(t, { away_team_id: null, away_team: undefined });
        };
        clear(m.next_match_id, m.next_match_slot, winner);
        clear(m.loser_next_match_id, m.loser_next_match_slot, loser);
        const shootout = cols.clock_period === 5;
        Object.assign(m, cols, {
          winner_team_id: null,
          completed_at: null,
          home_pens: shootout ? m.home_pens : null,
          away_pens: shootout ? m.away_pens : null,
        });
        s.matchEvents = s.matchEvents.filter(e => !(e.match_id === m.id && e.event_type === 'full_time'));
      } else {
        Object.assign(m, cols, { current_minute: r.event?.minute ?? eventMinute(clockOf(r.state, cfg), Date.parse(now), cfg).minute });
        if (action === 'start') {
          m.live_at ??= now;
          m.started_at ??= now;
        }
        if (auto) s.matchEvents.push(auto);
      }
      m.updated_at = now;
      deps.save(s);
      result.live = live(s, m);
      return result;
    },

    /** POST /api/matches/:id/events */
    addEvent(matchId: string, body: EventBody): EventResult {
      const s = deps.sliceWithMatch(matchId);
      const m = findMatch(s, matchId);
      control(s);
      const sides = sidesOf(m);
      const parsed = parseEventInput(body as Record<string, unknown>, sides);
      if (!parsed.ok) throw deps.error(parsed.error.status, parsed.error.code, parsed.error.message);
      const v = parsed.value;
      if (SCORE_KINDS.has(v.kind)) scoreLocked(m);
      assertPlayers(s, v);
      const cfg = deps.clockConfig(s);
      const now = new Date().toISOString();
      const state = liveStateOf(m);
      let { minute, period, data } = v;
      if (v.kind === 'shootout_kick') period = 5;
      if (m.status === 'live' && state.period) {
        const em = eventMinute(clockOf(state, cfg), Date.parse(now), cfg);
        if (minute === null) {
          minute = em.minute;
          if (em.stoppage) data = { ...(data ?? {}), stoppage: em.stoppage };
        }
        period ??= state.period;
      }
      const e = storedEvent(s, m, { ...v, period, data }, { id: deps.newId('me'), minute: minute ?? 0, created_at: now });
      s.matchEvents.push(e);
      applyDelta(m, scoreDelta(v.kind, v.team_id, sides));
      if (v.kind === 'shootout_kick') {
        recomputePens(s, m);
        if (m.status === 'live' && m.clock_period !== 5) Object.assign(m, { clock_period: 5, clock_running: false, clock_started_at: null, live_phase: 'playing', clock_period_minutes: null });
      } else if (m.status === 'live') {
        m.current_minute = e.minute;
      }
      m.updated_at = now;
      deps.save(s);
      return { event: toRecord(e, sides), live: live(s, m) };
    },

    /** PATCH /api/matches/:id/events/:eventId */
    updateEvent(matchId: string, eventId: string, body: EventBody): EventResult {
      const s = deps.sliceWithMatch(matchId);
      const m = findMatch(s, matchId);
      control(s);
      const idx = s.matchEvents.findIndex(e => e.id === eventId && e.match_id === m.id);
      if (idx < 0) throw deps.error(404, 'not_found', 'Event not found');
      const sides = sidesOf(m);
      const before = toRecord(s.matchEvents[idx], sides);
      const parsed = parseEventInput(body as Record<string, unknown>, sides, inputOf(before));
      if (!parsed.ok) throw deps.error(parsed.error.status, parsed.error.code, parsed.error.message);
      const v = parsed.value;
      const a = scoreDelta(before.kind, before.team_id, sides);
      const b = scoreDelta(v.kind, v.team_id, sides);
      const diff = { home: b.home - a.home, away: b.away - a.away };
      if (diff.home || diff.away) scoreLocked(m);
      assertPlayers(s, v);
      const old = s.matchEvents[idx];
      const e = { ...storedEvent(s, m, v, { id: old.id, minute: v.minute ?? before.minute, created_at: old.created_at }), updated_at: new Date().toISOString() };
      s.matchEvents[idx] = e;
      applyDelta(m, diff);
      if (before.kind === 'shootout_kick' || v.kind === 'shootout_kick') recomputePens(s, m);
      m.updated_at = new Date().toISOString();
      deps.save(s);
      return { event: toRecord(e, sides), live: live(s, m) };
    },

    /** DELETE /api/matches/:id/events/:eventId */
    deleteEvent(matchId: string, eventId: string): { success: boolean; live: LiveMatch } {
      const s = deps.sliceWithMatch(matchId);
      const m = findMatch(s, matchId);
      control(s);
      const e = s.matchEvents.find(x => x.id === eventId && x.match_id === m.id);
      if (!e) throw deps.error(404, 'not_found', 'Event not found');
      const sides = sidesOf(m);
      const rec = toRecord(e, sides);
      const d = scoreDelta(rec.kind, rec.team_id, sides);
      if (d.home || d.away) scoreLocked(m);
      s.matchEvents = s.matchEvents.filter(x => x.id !== e.id);
      applyDelta(m, { home: -d.home, away: -d.away });
      if (rec.kind === 'shootout_kick') recomputePens(s, m);
      m.updated_at = new Date().toISOString();
      deps.save(s);
      return { success: true, live: live(s, m) };
    },

    // ---- referee links (demo: a link that opens the console as the demo referee)

    listReferees(tournamentId: string): RefereeSummary[] {
      const s = deps.slice(tournamentId);
      if (deps.role(s.tournament.id) !== 'admin') throw deps.error(403, 'forbidden', 'You do not manage this tournament.');
      return (readReferees()[s.tournament.id] ?? []).map(r => ({
        user_id: r.user_id,
        label: r.label,
        created_at: r.created_at,
        active_links: r.links,
        link_expires_at: null,
        last_used_at: null,
        active_sessions: 0,
      }));
    },

    createReferee(tournamentId: string, label?: string): RefereeLink {
      const s = deps.slice(tournamentId);
      if (deps.role(s.tournament.id) !== 'admin') throw deps.error(403, 'forbidden', 'You do not manage this tournament.');
      const all = readReferees();
      const list = all[s.tournament.id] ?? [];
      const ref: DemoReferee = { user_id: deps.newId('ref'), label: (label ?? '').trim().slice(0, 60) || 'Referee', created_at: new Date().toISOString(), links: 1 };
      all[s.tournament.id] = [...list, ref];
      writeReferees(all);
      return { user_id: ref.user_id, label: ref.label, url: demoRefereeUrl(deps.origin(), s.tournament.slug), expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString() };
    },

    refereeLink(tournamentId: string, userId: string): RefereeLink {
      const s = deps.slice(tournamentId);
      if (deps.role(s.tournament.id) !== 'admin') throw deps.error(403, 'forbidden', 'You do not manage this tournament.');
      const all = readReferees();
      const ref = (all[s.tournament.id] ?? []).find(r => r.user_id === userId);
      if (!ref) throw deps.error(404, 'not_found', 'Referee not found');
      ref.links = Math.min(5, ref.links + 1);
      writeReferees(all);
      return { user_id: ref.user_id, label: ref.label, url: demoRefereeUrl(deps.origin(), s.tournament.slug), expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString() };
    },

    revokeReferee(tournamentId: string, userId: string): { success: boolean } {
      const s = deps.slice(tournamentId);
      if (deps.role(s.tournament.id) !== 'admin') throw deps.error(403, 'forbidden', 'You do not manage this tournament.');
      const all = readReferees();
      const list = all[s.tournament.id] ?? [];
      if (!list.some(r => r.user_id === userId)) throw deps.error(404, 'not_found', 'Referee not found');
      all[s.tournament.id] = list.filter(r => r.user_id !== userId);
      writeReferees(all);
      return { success: true };
    },
  };
}

/** The demo's "referee link": the console of the tournament as the demo referee. */
export const demoRefereeUrl = (origin: string, slug: string) => `${origin.replace(/\/+$/, '')}/t/${encodeURIComponent(slug)}/referee?as=referee`;

export type DemoMatchday = ReturnType<typeof createDemoMatchday>;
