import { useEffect, useMemo, useRef, useState } from 'react';
import { claimOnce } from '@/lib/sfx/once';
import type { LiveMatch } from '@/lib/matchday/contract';
import type { MatchAnnouncerFlavour, TournamentLive, TournamentStage } from '@/lib/tournament/format/contract';
import type { PlayersById } from '@/features/matchday/live/model';
import { firstRoundWord, podiumOf } from '@/features/tournament/live/visuals/model';
import { announcerEngine } from './engine';
import type { AnnouncerContext } from './prefs';
import type { Line } from './script';
import { MATCH_SPEED, RecentPicker, resolveMatchScript, scoreCtx, spellDigits, type MatchScript } from './matchScript';
import { splitParts } from './script';
import { stageLabel } from '@/features/matchday/live/model';
import { CLIP, clipState, useClipGo } from '@/features/matchday/live/clip';
import { emitNarration, narrationFor, onNarration, type NarrationNames, type TournamentNarration } from './matchNarration';

export interface UseMatchNarrationOptions {
  /** 'screen' (the public dashboard; default ON) or 'console' (captain phone; default OFF). */
  context?: AnnouncerContext;
  teamsById: Record<string, { name: string } | undefined>;
  players: PlayersById;
  /** Tournament stage changes narrate the draws starting and the champions. */
  tournament?: Pick<TournamentLive, 'loading' | 'flow' | 'matches'> | null;
  /** Live matches on screen: their likely lines are rendered ahead (neural voice). */
  liveMatches?: LiveMatch[];
  /** Voice tuning from the theme (`experience.announcer`: rate / pitch). */
  voice?: { rate?: number; pitch?: number } | null;
  /** The theme's match-day script overrides (`TournamentVisuals.matchAnnouncer`). */
  flavour?: Partial<MatchScript> | MatchAnnouncerFlavour | null;
}

const isGroupCode = (code: string | null) => !code || /^(G|L)-/i.test(code);

/**
 * What the fixtures reveal says as it starts: the group fixtures (count, the first match) or the
 * knockout stage (the round and its ties). Pure.
 */
export function fixturesNarration(
  kind: 'group' | 'knockout',
  matches: Pick<TournamentLive, 'matches'>['matches'],
): TournamentNarration {
  if (kind === 'group') {
    const own = matches.filter(m => isGroupCode(m.code) || m.stage === 'group');
    const first = [...own].sort((a, b) => (Date.parse(a.scheduled_at ?? '') || Infinity) - (Date.parse(b.scheduled_at ?? '') || Infinity))[0] ?? null;
    return { kind: 'fixtures_list', count: own.length, knockout: false, first: first ? { home_team_id: first.home_team_id, away_team_id: first.away_team_id } : null };
  }
  const ko = matches.filter(m => !isGroupCode(m.code) && m.stage !== 'group');
  const firstRound = ko.filter(m => m.home_team_id && m.away_team_id && m.code !== 'F' && m.code !== '3P');
  const ties = (firstRound.length ? firstRound : ko).map(m => ({ home_team_id: m.home_team_id, away_team_id: m.away_team_id }));
  return { kind: 'knockout_start', round: firstRoundWord(Math.max(2, ties.length * 2)), ties };
}

/** Delays so a stage line lands with its screen (the board settles first). */
const STAGE_DELAY_MS = 900;

/**
 * How long a match-day line may wait for its neural clip. A moment stays on screen for seconds, so
 * a line that is still rendering (a long sentence, the first clip after the voice loads) is worth
 * waiting for; the auction's 1.5s would drop it in silence when the browser fallback is off.
 */
export const MATCH_LINE_WAIT_MS = 4500;

type PrefetchMatch = { code: string | null; status: string; home_team_id: string | null; away_team_id: string | null; scheduled_at: string | null; venue: string | null };

/**
 * The next match to kick off: the earliest scheduled one with both teams (null: none). Its
 * kick-off lines are rendered ahead, so the first words of a match never wait. Pure.
 */
export function nextKickoff<M extends PrefetchMatch>(matches: M[]): M | null {
  const at = (m: M) => Date.parse(m.scheduled_at ?? '') || Infinity;
  return [...matches].filter(m => m.status === 'scheduled' && m.home_team_id && m.away_team_id).sort((a, b) => at(a) - at(b))[0] ?? null;
}


/**
 * The match-day narrator. Mount ONCE per page (TournamentLiveScreen, the captain phone): speaks every
 * moment the screens emit as they play (emitNarration: match events at their overlay's impact,
 * draw picks as the ball opens, the fixtures / knockout stage as the fixtures reveal starts) and
 * narrates tournament stage changes itself (a draw starting, the champions). The first snapshot is never narrated (a reload says
 * nothing); every line is claimed once; the narrator toggle, the admin's settings and the visible-tab
 * rule apply as for the auction (the shared engine). Malayalam commentary stays off for match day.
 */
export function useMatchNarration(o: UseMatchNarrationOptions): void {
  const ctx = o.context ?? 'screen';
  const engine = announcerEngine();
  const script = useMemo(() => resolveMatchScript(o.flavour as Partial<MatchScript> | null | undefined), [o.flavour]);
  const picker = useMemo(() => new RecentPicker(), []);
  const names = useRef<NarrationNames>({ teams: o.teamsById, players: o.players });
  names.current = { teams: o.teamsById, players: o.players };
  const scriptRef = useRef(script);
  scriptRef.current = script;

  // Clip mode (the WhatsApp recorder): nothing is spoken; the line goes to the recorder instead.
  useEffect(() => (CLIP ? undefined : engine.attach(ctx)), [engine, ctx]);
  const rate = o.voice?.rate;
  const pitch = o.voice?.pitch;
  useEffect(() => {
    if (rate != null || pitch != null) engine.setFlavour({ rate, pitch });
  }, [engine, rate, pitch]);

  // Moments the screens play.
  useEffect(
    () =>
      onNarration(m => {
        const planned = narrationFor(m, scriptRef.current, picker, names.current);
        if (CLIP) {
          if (planned) clipState({ narration: { text: planned.line.text, delayMs: planned.delayMs ?? 0 } });
          return;
        }
        if (!planned || !claimOnce(`narr:${planned.key}`, 10 * 60_000)) return;
        engine.say(planned.line as Line, planned.kind, { waitMs: MATCH_LINE_WAIT_MS, ...(planned.delayMs ? { delayMs: planned.delayMs } : {}) });
      }),
    [engine, picker],
  );

  // Tournament stage changes (never the first snapshot).
  const t = o.tournament;
  const stage: TournamentStage | null = t && !t.loading ? (t.flow?.stage ?? 'setup') : null;
  const prevStage = useRef<TournamentStage | null>(null);
  const tRef = useRef(t);
  tRef.current = t;
  // Clip mode, a stage clip: the knockout stage's or the champions' line, from the go.
  const go = useClipGo();
  useEffect(() => {
    if (CLIP?.type !== 'stage' || go === null || !stage) return;
    const matches = tRef.current?.matches ?? [];
    const champ = podiumOf(matches).champion;
    const moment: TournamentNarration | null = CLIP.stage === 'knockout' ? fixturesNarration('knockout', matches) : champ ? { kind: 'champions', team_id: champ } : null;
    const planned = moment ? narrationFor(moment, scriptRef.current, picker, names.current) : null;
    clipState({ narration: planned ? { text: planned.line.text, delayMs: STAGE_DELAY_MS } : null });
  }, [go, stage, picker]);

  useEffect(() => {
    if (!stage || CLIP) return;
    const before = prevStage.current;
    prevStage.current = stage;
    const draw = tRef.current?.flow?.draw_state ?? null;
    // The screen switches to the dashboard as a draw starts: a draw started moments ago with no ball
    // drawn yet is still welcomed on the first snapshot (a reload later is not).
    const justStarted = !!draw && draw.picks.length === 0 && Date.now() - (Date.parse(draw.started_at) || 0) < 20_000;
    if (before === stage || (!before && !((stage === 'group_draw' || stage === 'knockout_draw') && justStarted))) return;
    const matches = tRef.current?.matches ?? [];
    let moment: TournamentNarration | null = null;
    // The fixtures (group stage, league, knockout) are narrated by the fixtures reveal as it starts
    // (TournamentStage, fixturesNarration): after the draw's last pick reveals, not over them.
    if (stage === 'group_draw' || stage === 'knockout_draw') moment = { kind: 'stage_start', stage };
    else if (stage === 'completed') {
      const champ = podiumOf(matches).champion;
      if (champ) moment = { kind: 'champions', team_id: champ };
    }
    if (!moment) return;
    const m = moment;
    const timer = window.setTimeout(() => emitNarration(m), stage === 'completed' ? 1600 : STAGE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [stage]);

  // Neural voice: render ahead the shared exclamations, the next match's kick-off lines and each live
  // match's next-goal score lines (again whenever the voice becomes ready: the first clips after a
  // load are the slowest).
  const sig = (o.liveMatches ?? []).map(m => `${m.match_id}:${m.home_score}-${m.away_score}:${m.status}`).join('|');
  const next = nextKickoff(o.tournament?.matches ?? []);
  const nextSig = next ? `${next.home_team_id}:${next.away_team_id}:${next.code}` : '';
  const liveRef = useRef(o.liveMatches);
  liveRef.current = o.liveMatches;
  const nextRef = useRef(next);
  nextRef.current = next;
  const [ready, setReady] = useState(0);
  useEffect(() => engine.onNeuralReady(() => setReady(n => n + 1)), [engine]);
  useEffect(() => {
    if (CLIP) return;
    const t0 = window.setTimeout(() => {
      const parts = new Set<string>(['Goal!', 'Own goal!', "It's in!", 'Kick-off!', "And we're under way!", "We're off!", 'Second half!']);
      const lines: Line[] = [];
      const add = (raw: string, speed: number) => {
        const ps = splitParts(raw);
        if (ps.length) lines.push({ text: ps.join(' '), parts: ps, moment: 'goal', speed });
      };
      const k = nextRef.current;
      const home = k?.home_team_id ? names.current.teams[k.home_team_id]?.name : null;
      const away = k?.away_team_id ? names.current.teams[k.away_team_id]?.name : null;
      if (k && home && away) {
        const stage = stageLabel(k.code);
        const ctx = { home, away, stage: stage ? spellDigits(stage) : null, venue: k.venue ? spellDigits(k.venue) : null, homeCaptain: null, awayCaptain: null, lineups: false };
        try {
          const out = scriptRef.current.kickoff(ctx);
          for (const v of Array.isArray(out) ? out : [out]) add(v, MATCH_SPEED.kickoff ?? 1);
        } catch {
          /* a theme's script failed: nothing to render ahead */
        }
      }
      for (const m of liveRef.current ?? []) {
        const h = (m.home_team_id && names.current.teams[m.home_team_id]?.name) || null;
        const a = (m.away_team_id && names.current.teams[m.away_team_id]?.name) || null;
        if (!h || !a) continue;
        for (const [hs, as, team] of [
          [m.home_score + 1, m.away_score, h],
          [m.home_score, m.away_score + 1, a],
        ] as const) {
          const s = scoreCtx(h, a, hs, as);
          parts.add(s.level ? `Level at ${s.score}!` : `${team} lead ${s.score}.`);
        }
      }
      for (const p of parts) lines.unshift({ text: p, parts: [p], moment: 'goal', speed: 1.08 });
      for (const p of ['Half time!', 'Full time!', 'Red card!']) lines.push({ text: p, parts: [p], moment: 'fullTime', speed: 1 });
      engine.prefetch(lines);
    }, 1200);
    return () => window.clearTimeout(t0);
  }, [sig, nextSig, ready, engine]);
}
