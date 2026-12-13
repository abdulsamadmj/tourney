/**
 * The badminton big screen's moments (docs/design/BADMINTON.md section 3), the football moments'
 * family and quality (MatchMoment.tsx: the same broadcast effects from momentFx, the rd-show stage,
 * real recordings from cues.ts, the theme's accent, the narrator in English):
 *
 *   start     "Now on Court 1": both entries' colours clash, the court draws itself, the entries
 *             slide in with their photos, COURT 1 slams down.
 *   game      a game won (best of 3 / 5): the winner's colours flood the stage, GAME, then the game's
 *             score lands with the games tally.
 *   match     game and match: the face-off with the games won, then the winner alone and big (their
 *             photos catching the light), the score line and "Into the Semi-finals" / "Champion".
 *   next      "Up next on Court 1": the players slam in one by one (photos), then the time.
 *   round     a category's round drawn (BadmintonRoundReveal.tsx).
 *   champion  a category's champions (here: BadmintonChampionMoment).
 *
 * Each plays once and calls onDone; in clip mode (clip.ts) it reports its timeline and cue sheet
 * on window.__clip instead of sounding, and holds its last frame.
 */
import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type { LiveMatch, MatchEventRecord } from '@/lib/matchday/contract';
import { useSfxState } from '@/lib/sfx';
import { useTheme } from '@/theme/ThemeProvider';
import { useShowInk } from '@/features/auction/rounds/shared';
import { setRoundsBusy } from '@/features/auction/rounds/busy';
import { stageClearTimeout, stageTimeout } from '@/features/auction/live/stageClock';
import type { TeamsById } from '@/features/tournament/live/visuals/shared';
import { emitNarration, type BadmintonNarration } from '@/lib/announcer/matchNarration';
import { gamesWords, pointsWords } from '@/lib/announcer/badmintonScript';
import { numberWords } from '@/lib/announcer/numbers';
import { gamesLine, gamesWon, parseScore, type BadmintonGameEventData, type Side } from '@/lib/sport/badminton';
import { time12 } from '@/lib/clock12';
import '@/features/auction/rounds/rounds.css';
import '../live.css';
import '../moments.css';
import './badminton.css';
import '../home-colours.css';
import { CLIP, clipState, siteUrl } from '../clip';
import { badmintonChampionCues, badmintonCues, badmintonUpNextCues, type MomentCue } from '../cues';
import { playCueSheet } from '../sfx';
import { Confetti, Echoes, Glint, Shockwave, Stinger } from '../momentFx';
import type { PlayersById } from '../model';
import { CourtLines, EntryFaces, EntryName, entryOf, paintVars, type Entry } from './parts';
import { bdMeta, categoryName, championOf, liveScore, nextStepOf, nextStepWords, roundLabelOf, spokenEntry, type BdBoardMatch, type BdContext } from './model';

type Phase = 'in' | 'hit' | 'out';

export interface BdMomentShared {
  variant: 'stage' | 'phone';
  teamsById: TeamsById;
  players: PlayersById;
  /** The tournament's matches (round labels, where a winner goes, the next match). */
  matches: BdBoardMatch[];
  ctx: BdContext;
  reducedMotion: boolean;
  onDone?: () => void;
  /** A newer moment is waiting: leave now. */
  cut?: boolean;
}

export interface BdPlan {
  impact: number;
  second?: number;
  end: number;
}

/** Reduced motion: the result at once, held a little shorter. */
export const reducedPlan = (p: BdPlan, reduced: boolean): BdPlan => (reduced ? { impact: 0, ...(p.second != null ? { second: 0 } : {}), end: Math.max(1800, Math.round(p.end * 0.7)) } : p);

/**
 * One moment's clock: the impact, the second beat, the exit and the end; the busy flag (a deploy
 * waits), the sound (cue sheet once per key) or, in a clip, the timeline and cues for the recorder;
 * the narrator's line, landing on the impact.
 */
export function useBdTimeline(o: {
  momentKey: string;
  /** window.__clip.kind (`bd_start`...). */
  clipKind: string;
  plan: BdPlan;
  reduced: boolean;
  /** Seconds from the impact. */
  cues: MomentCue[];
  narration: BadmintonNarration | null;
  onDone?: () => void;
  cut?: boolean;
  haptics?: number[];
}): { phase: Phase; second: boolean; plan: BdPlan } {
  const plan = reducedPlan(o.plan, o.reduced);
  const [phase, setPhase] = useState<Phase>(plan.impact > 0 ? 'in' : 'hit');
  const [second, setSecond] = useState(plan.second === 0);
  const doneRef = useRef(o.onDone);
  doneRef.current = o.onDone;
  const { on: sound } = useSfxState();
  useEffect(() => {
    const busy = `bd:${o.momentKey}`;
    setRoundsBusy(busy, true);
    const timers = [
      plan.impact > 0 ? stageTimeout(() => setPhase('hit'), plan.impact) : null,
      plan.second ? stageTimeout(() => setSecond(true), plan.second) : null,
      CLIP ? null : stageTimeout(() => setPhase('out'), Math.max(plan.impact + 200, plan.end - 380)),
      stageTimeout(() => {
        setRoundsBusy(busy, false);
        if (CLIP) clipState({ state: 'done', endMs: plan.end });
        else doneRef.current?.();
      }, plan.end),
    ].filter(Boolean) as ReturnType<typeof stageTimeout>[];
    if (CLIP) {
      clipState({
        state: 'playing',
        startedAt: Date.now(),
        kind: o.clipKind,
        impactMs: plan.impact,
        secondMs: plan.second,
        endMs: plan.end,
        cues: o.cues.map(c => ({ ...c, url: siteUrl(c.src) })),
        narration: null,
      });
    } else playCueSheet(o.momentKey, o.cues, { sound, impactS: plan.impact / 1000, haptics: o.haptics });
    if (o.narration) emitNarration({ ...o.narration, delayMs: plan.impact } as BadmintonNarration);
    return () => {
      timers.forEach(x => stageClearTimeout(x));
      setRoundsBusy(busy, false);
    };
  }, [o.momentKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!o.cut) return;
    setPhase('out');
    const t = window.setTimeout(() => doneRef.current?.(), 260);
    return () => window.clearTimeout(t);
  }, [o.cut]);
  return { phase, second, plan };
}

/** The show's root props (the rd-show stage in the theme's ink, the moment's paint). */
function showProps(variant: 'stage' | 'phone', phase: Phase, reduced: boolean, dark: string, light: string, lead: Entry | null, extra: React.CSSProperties = {}) {
  return {
    style: {
      '--rd-dark': dark,
      '--rd-light': light,
      '--rd-team': lead?.paint.fill ?? 'var(--accent)',
      '--rd-team-2': lead?.paint.second ?? 'var(--accent)',
      '--rd-team-ink': lead?.paint.ink ?? '#fff',
      '--rd-glow': lead?.paint.second ?? 'var(--accent)',
      ...extra,
    } as React.CSSProperties,
    'data-variant': variant,
    'data-phase': phase,
    'data-reduced': reduced ? '' : undefined,
    initial: { opacity: 0 },
    animate: { opacity: phase === 'out' ? 0 : 1 },
    exit: { opacity: 0, transition: { duration: 0.2 } },
    transition: { duration: reduced ? 0.2 : 0.28 },
    role: 'status' as const,
    'aria-live': 'polite' as const,
  };
}

/** Letters slamming in one by one (the football moments' BIG word). */
export const BigWord: React.FC<{ text: string; phase: Phase; reduced: boolean; className?: string; children?: React.ReactNode }> = ({ text, phase, reduced, className = '', children }) => (
  <h2 className={`lm-big rd-display ${className}`} aria-label={text} style={{ '--len': Math.max(4, text.length) } as React.CSSProperties}>
    {children}
    {[...text].map((ch, i) =>
      reduced ? (
        <span key={i}>{ch === ' ' ? ' ' : ch}</span>
      ) : (
        <motion.span
          key={i}
          initial={{ scale: 3.2, opacity: 0, y: '-0.2em' }}
          animate={phase === 'in' ? { scale: 3.2, opacity: 0, y: '-0.2em' } : { scale: 1, opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 520, damping: 22, delay: i * 0.035 }}
        >
          {ch === ' ' ? ' ' : ch}
        </motion.span>
      ),
    )}
  </h2>
);

/** "Men's Singles · Semi-finals" (and the court). */
function labelOf(m: { code?: string | null; category?: string | null; venue?: string | null }, matches: BdBoardMatch[], ctx: BdContext, withCourt = false): string {
  const cat = bdMeta(m).category;
  return [cat ? categoryName(ctx, cat) : null, roundLabelOf(matches, m), withCourt ? m.venue : null].filter(Boolean).join(' · ');
}

const spokenRound = (label: string | null) => (label ? label.replace(/\d+/g, d => numberWords(Number(d))).toLowerCase() : null);

/** One side of the face-off: the entry's photos and name, sliding in from its side. */
const FaceOffSide: React.FC<{ entry: Entry; side: Side; reduced: boolean; size: string; win?: boolean; lose?: boolean; children?: React.ReactNode }> = ({ entry, side, reduced, size, win, lose, children }) => (
  <motion.div
    className="lm-fo-team bd-fo"
    data-side={side}
    data-win={win ? '' : undefined}
    data-lose={lose ? '' : undefined}
    style={paintVars(entry.paint)}
    initial={reduced ? false : { x: side === 'home' ? '-45vw' : '45vw', opacity: 0 }}
    animate={{ x: 0, opacity: 1 }}
    transition={{ type: 'spring', stiffness: 210, damping: 19, delay: 0.18 }}
  >
    <EntryFaces entry={entry} size={size} />
    <EntryName entry={entry} className="bd-fo-name" />
    {children}
  </motion.div>
);

/* ================================================================== start, game, match */

export type BdMatchMomentKind = 'start' | 'game' | 'match';

const MATCH_PLANS: Record<BdMatchMomentKind, BdPlan> = {
  start: { impact: 650, end: 4600 },
  game: { impact: 600, second: 2000, end: 5600 },
  match: { impact: 650, second: 2400, end: 7800 },
};

/** The game an event won (its data, else the last finished game of the score). */
function gameOf(m: LiveMatch, e: MatchEventRecord | null, ctx: BdContext): BadmintonGameEventData | null {
  const d = e?.data as Partial<BadmintonGameEventData> | null | undefined;
  if (d && d.badminton === 'game' && typeof d.game === 'number' && (d.winner === 'home' || d.winner === 'away')) return d as BadmintonGameEventData;
  const s = liveScore(m, ctx);
  const done = s.games.filter(g => g.winner);
  const g = done[done.length - 1];
  return g ? { badminton: 'game', game: done.length, home: g.home, away: g.away, winner: g.winner!, match: !!s.winner } : null;
}

/** The winner of a finished match (its column, else the score). */
export function winnerSide(m: Pick<LiveMatch, 'winner_team_id' | 'home_team_id' | 'away_team_id' | 'home_score' | 'away_score' | 'badminton'>): Side | null {
  if (m.winner_team_id && m.winner_team_id === m.home_team_id) return 'home';
  if (m.winner_team_id && m.winner_team_id === m.away_team_id) return 'away';
  if (m.badminton?.winner) return m.badminton.winner;
  return m.home_score > m.away_score ? 'home' : m.away_score > m.home_score ? 'away' : null;
}

export const BadmintonMatchMoment: React.FC<BdMomentShared & { kind: BdMatchMomentKind; match: LiveMatch; event: MatchEventRecord | null; momentKey: string }> = props => {
  const { variant, kind, match: m, event: e, teamsById, players, matches, ctx, reducedMotion: reduced } = props;
  const { dark, light } = useShowInk();
  const theme = useTheme().themeId;
  const home = entryOf(m.home_team_id, teamsById, players, dark, 'Home');
  const away = entryOf(m.away_team_id, teamsById, players, dark, 'Away');
  const score = liveScore(m, ctx);
  const cat = bdMeta(m).category;
  const category = ctx.category(cat);
  const label = labelOf(m, matches, ctx);
  const court = m.venue ?? null;
  const game = kind === 'game' ? gameOf(m, e, ctx) : null;
  const win = kind === 'match' ? winnerSide(m) : kind === 'game' ? (game?.winner ?? null) : null;
  const winner = win === 'home' ? home : win === 'away' ? away : null;
  const loser = win === 'home' ? away : win === 'away' ? home : null;
  const step = kind === 'match' ? nextStepOf(matches, m) : null;
  const doubles = category?.doubles ?? home.lines.length > 1;
  const into = nextStepWords(step, doubles);
  const final = step?.kind === 'champion';
  const lead = kind === 'start' ? null : winner;
  const plan = MATCH_PLANS[kind];

  const narration: BadmintonNarration | null = (() => {
    const key = `${m.match_id}:${kind}:${e?.id ?? 'status'}`;
    const hn = spokenEntry(home.name);
    const an = spokenEntry(away.name);
    if (kind === 'start')
      return { kind: 'badminton', moment: 'start', key, ctx: { home: hn, away: an, court: court ? spokenRound(court) : null, category: category?.name ?? null, round: spokenRound(roundLabelOf(matches, m)) } };
    if (kind === 'game' && game && winner && loser) {
      const upto = gamesWon({ games: score.games.slice(0, game.game) });
      const w = game.winner === 'home' ? [upto.home, upto.away] : [upto.away, upto.home];
      return { kind: 'badminton', moment: 'game', key, ctx: { winner: spokenEntry(winner.name), pair: winner.lines.length > 1, loser: spokenEntry(loser.name), game: game.game, points: pointsWords(game.home, game.away), games: w as [number, number] } };
    }
    if (kind === 'match' && winner && loser) {
      const intoWords = step?.kind === 'round' ? (/^round/i.test(step.label) ? spokenRound(step.label) : `the ${step.label.toLowerCase()}`) : null;
      return { kind: 'badminton', moment: 'match', key, ctx: { winner: spokenEntry(winner.name), pair: winner.lines.length > 1, loser: spokenEntry(loser.name), line: gamesWords(score.games, win === 'home'), into: intoWords, final, category: category?.name ?? null } };
    }
    return null;
  })();

  const t = useBdTimeline({
    momentKey: props.momentKey,
    clipKind: `bd_${kind}`,
    plan,
    reduced,
    cues: badmintonCues(kind, { theme, second: plan.second != null ? (plan.second - plan.impact) / 1000 : undefined }),
    narration,
    onDone: props.onDone,
    cut: props.cut,
    haptics: variant === 'phone' ? (kind === 'match' ? [60, 60, 60, 60, 240] : [40, 50, 40]) : undefined,
  });
  const { phase, second } = t;
  const fx = !reduced && phase !== 'in';
  const phone = variant === 'phone';
  const face = phone ? 'min(26vw, 110px)' : 'min(22vh, 230px)';
  const split = { '--lm-home': home.paint.fill, '--lm-away': away.paint.fill, '--lm-home-2': home.paint.second, '--lm-away-2': away.paint.second } as React.CSSProperties;

  /* ------------------------------------------------------------ now on court */
  if (kind === 'start') {
    const word = court ?? 'Now on';
    return (
      <motion.div className="rd-show lm-show lm-whistle bd-show bd-start" {...showProps(variant, phase, reduced, dark, light, null, split)} data-bd-moment="start" aria-label={`Now on ${court ?? 'court'}: ${home.name} v ${away.name}`}>
        <div className="rd-layer rd-vignette" />
        <div className="lm-split-bg" aria-hidden>
          <i data-side="home" />
          <i data-side="away" />
        </div>
        {!reduced && <CourtLines portrait={phone} />}
        {fx && <Shockwave />}
        {fx && <div className="rd-flash" key="flash" />}
        <div className="lm-show-in lm-hitbox">
          {label && <div className="lm-kicker rd-label">{label}</div>}
          {court && <div className="bd-now rd-display">Now on</div>}
          <BigWord text={word} phase={phase} reduced={reduced} className="lm-whistle-word bd-word">
            {fx && <Echoes text={word} delay={0.25} count={2} />}
          </BigWord>
          <div className="lm-face-off bd-face-off">
            <FaceOffSide entry={home} side="home" reduced={reduced} size={face} />
            <div className="lm-fo-mid rd-display">
              <span className="lm-fo-v">v</span>
            </div>
            <FaceOffSide entry={away} side="away" reduced={reduced} size={face} />
          </div>
        </div>
      </motion.div>
    );
  }

  /* ------------------------------------------------------------ a game won */
  if (kind === 'game') {
    const g = game;
    const upto = g ? gamesWon({ games: score.games.slice(0, g.game) }) : gamesWon(score);
    const word = g ? `Game ${g.game}` : 'Game';
    return (
      <motion.div className="rd-show lm-show lm-goal bd-show bd-game" {...showProps(variant, phase, reduced, dark, light, lead)} data-beat={second ? 'scorer' : undefined} data-bd-moment="game" aria-label={`${word} to ${winner?.name ?? ''}${g ? ` ${g.home}-${g.away}` : ''}`}>
        <div className="rd-layer rd-vignette" />
        <motion.div className="rd-layer lm-flood" initial={false} animate={{ opacity: phase === 'in' ? 0 : 1 }} transition={{ duration: 0.25 }} />
        <div className="rd-layer lm-rays" />
        {!reduced && phase === 'in' && (
          <div className="lm-charge" aria-hidden>
            <i />
            <i />
          </div>
        )}
        {fx && <Stinger dir={win === 'away' ? 'rtl' : 'ltr'} key="sting" />}
        {fx && <div className="rd-flash" key="flash" />}
        {fx && <Shockwave delay={0.05} at={{ x: '50%', y: '42%' }} />}
        {fx && winner && <Confetti colors={[winner.paint.fill, winner.paint.second, `color-mix(in srgb, ${winner.paint.fill} 55%, ${winner.paint.second})`]} count={46} delay={0.15} />}
        <div className="lm-show-in lm-hitbox">
          <div className="lm-goal-a">
            <div className="lm-kicker rd-label">{[court, label].filter(Boolean).join(' · ')}</div>
            {winner && (
              <motion.div className="bd-game-faces" initial={reduced ? false : { scale: 0.2, rotate: -18, opacity: 0 }} animate={phase === 'in' ? { scale: 0.2, rotate: -18, opacity: 0 } : { scale: 1, rotate: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 14 }}>
                <EntryFaces entry={winner} size={phone ? 'min(30vw, 130px)' : 'min(24vh, 250px)'} />
              </motion.div>
            )}
            <BigWord text={word} phase={phase} reduced={reduced} className="lm-goal-word">
              {fx && <Echoes text={word} delay={0.3} />}
            </BigWord>
            {winner && <div className="bd-game-to rd-display">to {winner.lines.join(' & ')}</div>}
          </div>
          <div className="lm-goal-b bd-game-b" aria-hidden={!second}>
            <div className="bd-tally" data-n={score.rules.best_of}>
              {(['home', 'away'] as Side[]).map(side => {
                const en = side === 'home' ? home : away;
                const won = side === 'home' ? upto.home : upto.away;
                return (
                  <div key={side} className="bd-tally-row" data-side={side} data-win={g?.winner === side ? '' : undefined} style={paintVars(en.paint)}>
                    <EntryFaces entry={en} size={phone ? '40px' : 'min(8vh, 84px)'} />
                    <EntryName entry={en} className="bd-tally-name" />
                    <span className="bd-tally-pts rd-display">{g ? g[side] : ''}</span>
                    <span className="bd-tally-games" aria-label={`${won} games`}>
                      {Array.from({ length: Math.floor(score.rules.best_of / 2) + 1 }, (_, i) => (
                        <i key={i} data-on={i < won ? '' : undefined} data-fresh={g?.winner === side && i === won - 1 ? '' : undefined} />
                      ))}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="bd-game-next rd-label">{upto.home === upto.away ? `${numberWord(upto.home)} game all` : `Games ${Math.max(upto.home, upto.away)}–${Math.min(upto.home, upto.away)}`}</div>
          </div>
        </div>
      </motion.div>
    );
  }

  /* ------------------------------------------------------------ game and match */
  // One game (best of 1): its points are the score; else the games won, every game under them.
  const single = score.rules.best_of === 1;
  const w = single ? { home: score.games[0]?.home ?? m.home_score, away: score.games[0]?.away ?? m.away_score } : gamesWon(score);
  const line = gamesLine(score, win === 'away');
  const decided = !!winner;
  return (
    <motion.div
      className="rd-show lm-show lm-whistle bd-show bd-match"
      {...showProps(variant, phase, reduced, dark, light, lead, split)}
      data-beat={second ? 'result' : undefined}
      data-final={final ? '' : undefined}
      data-bd-moment="match"
      aria-label={`Game and match: ${winner?.name ?? ''} ${line}${into ? `, ${into}` : ''}`}
    >
      <div className="rd-layer rd-vignette" />
      <div className="lm-split-bg" aria-hidden>
        <i data-side="home" />
        <i data-side="away" />
      </div>
      {!reduced && <CourtLines portrait={phone} />}
      <motion.div className="rd-layer lm-flood bd-win-flood" initial={false} animate={{ opacity: second && decided ? 1 : 0 }} transition={{ duration: 0.5 }} />
      <div className="rd-layer lm-rays" data-on={second && decided ? '' : undefined} />
      {fx && <Shockwave />}
      {fx && <div className="rd-flash" key="flash" />}
      {!reduced && second && decided && <div className="rd-flash" key="flash2" />}
      {!reduced && second && winner && <Confetti colors={[winner.paint.fill, winner.paint.second, `color-mix(in srgb, ${winner.paint.fill} 55%, ${winner.paint.second})`]} count={final ? 110 : 80} />}
      <div className="lm-show-in lm-hitbox bd-match-a">
        {label && <div className="lm-kicker rd-label">{[court, label].filter(Boolean).join(' · ')}</div>}
        <BigWord text="Game & match" phase={phase} reduced={reduced} className="lm-whistle-word bd-word bd-gm-word">
          {fx && <Echoes text="Game & match" delay={0.25} count={2} />}
        </BigWord>
        <div className="lm-face-off bd-face-off">
          <FaceOffSide entry={home} side="home" reduced={reduced} size={face} win={win === 'home'} lose={win === 'away'} />
          <div className="lm-fo-mid rd-display">
            <span className="lm-fo-score">
              <motion.b initial={reduced ? false : { y: '-0.6em', opacity: 0 }} animate={phase === 'in' ? { y: '-0.6em', opacity: 0 } : { y: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 380, damping: 16, delay: 0.1 }}>
                {w.home}
              </motion.b>
              <i>–</i>
              <motion.b initial={reduced ? false : { y: '-0.6em', opacity: 0 }} animate={phase === 'in' ? { y: '-0.6em', opacity: 0 } : { y: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 380, damping: 16, delay: 0.22 }}>
                {w.away}
              </motion.b>
            </span>
            {!single && <small className="rd-label bd-fo-line">{gamesLine(score)}</small>}
          </div>
          <FaceOffSide entry={away} side="away" reduced={reduced} size={face} win={win === 'away'} lose={win === 'home'} />
        </div>
      </div>
      {winner && (
        <div className="lm-show-in bd-match-b" aria-hidden={!second} style={paintVars(winner.paint)}>
          {label && <div className="lm-kicker rd-label">{label}</div>}
          <motion.div className="bd-hero-faces" initial={reduced ? false : { scale: 0.3, opacity: 0, y: '10vh' }} animate={second ? { scale: 1, opacity: 1, y: 0 } : { scale: 0.3, opacity: 0, y: '10vh' }} transition={{ type: 'spring', stiffness: 260, damping: 15 }}>
            <EntryFaces entry={winner} size={phone ? 'min(40vw, 170px)' : 'min(30vh, 320px)'} />
            {second && !reduced && <Glint delay={0.45} />}
          </motion.div>
          <motion.div className="bd-hero-name" initial={reduced ? false : { opacity: 0, y: 30, scale: 1.25 }} animate={second ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: 30, scale: 1.25 }} transition={{ type: 'spring', stiffness: 380, damping: 22, delay: 0.15 }}>
            <EntryName entry={winner} />
          </motion.div>
          <motion.div className="bd-hero-meta" initial={reduced ? false : { opacity: 0, y: 20 }} animate={second ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }} transition={{ duration: 0.45, delay: 0.35 }}>
            <span className="bd-hero-line rd-display">{line}</span>
            {loser && <span className="bd-hero-beat rd-label">beat {loser.lines.join(' & ')}</span>}
          </motion.div>
          {into && (
            <span className="lm-ribbon rd-display bd-ribbon" data-champion={final ? '' : undefined}>
              {into}
            </span>
          )}
        </div>
      )}
    </motion.div>
  );
};

const numberWord = (n: number) => {
  const s = numberWords(n);
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/* ================================================================== up next */

/** When each face of an up next slams in (seconds from the impact), and the time's beat. */
export function upNextTimes(faces: number): { slams: number[]; second: number; end: number } {
  const slams = Array.from({ length: faces }, (_, i) => 0.5 + i * 0.4);
  const second = (slams[slams.length - 1] ?? 0.2) + 0.65;
  return { slams, second, end: second + 2.6 };
}

/**
 * "Up next on Court 1" (clip `next:<matchId>`, and on the big screen after a result on that court):
 * both entries' colours clash on the court, UP NEXT lands, every player slams in one by one (photos,
 * the lineup reveal's idea for a court of two or four), then the time and the court.
 */
export const BadmintonUpNextMoment: React.FC<BdMomentShared & { match: BdBoardMatch; momentKey: string }> = props => {
  const { variant, match: m, teamsById, players, matches, ctx, reducedMotion: reduced } = props;
  const { dark, light } = useShowInk();
  const theme = useTheme().themeId;
  const home = entryOf(m.home_team_id, teamsById, players, dark, 'To be decided');
  const away = entryOf(m.away_team_id, teamsById, players, dark, 'To be decided');
  const nh = Math.max(1, Math.min(2, home.players.length || home.lines.length));
  const na = Math.max(1, Math.min(2, away.players.length || away.lines.length));
  const times = upNextTimes(nh + na);
  const impact = 650;
  const plan: BdPlan = { impact, second: impact + Math.round(times.second * 1000), end: impact + Math.round(times.end * 1000) };
  const at = m.scheduled_at ? new Date(m.scheduled_at) : null;
  const time = at && !Number.isNaN(at.getTime()) ? time12(at) : null;
  const day = at && !Number.isNaN(at.getTime()) ? at.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) : null;
  const label = labelOf(m, matches, ctx);
  const court = m.venue ?? null;
  const cat = ctx.category(bdMeta(m).category);
  const t = useBdTimeline({
    momentKey: props.momentKey,
    clipKind: 'bd_next',
    plan,
    reduced,
    cues: badmintonUpNextCues(theme, times.second, times.slams),
    narration: { kind: 'badminton', moment: 'next', key: `next:${m.id}`, ctx: { home: spokenEntry(home.name), away: spokenEntry(away.name), court: court ? spokenRound(court) : null, time, category: cat?.name ?? null } },
    onDone: props.onDone,
    cut: props.cut,
  });
  const { phase, second } = t;
  const fx = !reduced && phase !== 'in';
  const phone = variant === 'phone';
  const size = phone ? 'min(27vw, 112px)' : 'min(24vh, 250px)';
  const split = { '--lm-home': home.paint.fill, '--lm-away': away.paint.fill, '--lm-home-2': home.paint.second, '--lm-away-2': away.paint.second } as React.CSSProperties;
  const word = 'Up next';
  return (
    <motion.div className="rd-show lm-show lm-whistle bd-show bd-next" {...showProps(variant, phase, reduced, dark, light, null, split)} data-bd-moment="next" aria-label={`Up next${court ? ` on ${court}` : ''}: ${home.name} v ${away.name}${time ? ` at ${time}` : ''}`}>
      <div className="rd-layer rd-vignette" />
      <div className="lm-split-bg" aria-hidden>
        <i data-side="home" />
        <i data-side="away" />
      </div>
      {!reduced && <CourtLines portrait={phone} />}
      {fx && <Shockwave />}
      {fx && <div className="rd-flash" key="flash" />}
      <div className="lm-show-in lm-hitbox">
        {label && <div className="lm-kicker rd-label">{label}</div>}
        <BigWord text={word} phase={phase} reduced={reduced} className="lm-whistle-word bd-word">
          {fx && <Echoes text={word} delay={0.25} count={2} />}
        </BigWord>
        {court && <div className="bd-now rd-display">on {court}</div>}
        <div className="lm-face-off bd-face-off bd-next-off">
          {(['home', 'away'] as Side[]).map(side => {
            const en = side === 'home' ? home : away;
            const first = side === 'home' ? 0 : nh;
            const n = side === 'home' ? nh : na;
            const node = (
              <div className="lm-fo-team bd-fo" data-side={side} style={paintVars(en.paint)} key={side}>
                {phase === 'in' && !reduced ? (
                  <span className="bd-faces bd-faces-wait" style={{ height: size }} />
                ) : (
                  <EntryFaces entry={en} size={size} slam={reduced ? null : times.slams.slice(first, first + n)} reduced={reduced} />
                )}
                <motion.div initial={reduced ? false : { opacity: 0, y: 16 }} animate={phase === 'in' ? { opacity: 0, y: 16 } : { opacity: 1, y: 0 }} transition={{ duration: 0.35, delay: reduced ? 0 : (times.slams[first + n - 1] ?? 0.4) + 0.1 }}>
                  <EntryName entry={en} className="bd-fo-name" />
                </motion.div>
              </div>
            );
            return side === 'home' ? (
              node
            ) : (
              <React.Fragment key="away-wrap">
                <div className="lm-fo-mid rd-display">
                  <span className="lm-fo-v">v</span>
                </div>
                {node}
              </React.Fragment>
            );
          })}
        </div>
        {(time || court) && (
          <motion.div className="lm-upnext-when" initial={reduced ? false : { opacity: 0, y: 24, scale: 0.9 }} animate={second ? { opacity: 1, y: 0, scale: 1 } : { opacity: 0, y: 24, scale: 0.9 }} transition={{ type: 'spring', stiffness: 300, damping: 18 }}>
            <b className="rd-display">{time ?? court}</b>
            <span className="rd-label">{[time ? court : null, day].filter(Boolean).join(' · ')}</span>
          </motion.div>
        )}
      </div>
    </motion.div>
  );
};

/* ================================================================== category champions */

const CHAMPION_PLAN: BdPlan = { impact: 900, second: 2700, end: 8400 };

/**
 * A category's champions (clip `champion:<category>`, and on the big screen after its final): the
 * light pulls in, the champions' colours flood the stage with sparks and paper, CHAMPION(S) slams
 * down over their photos, then the final they won.
 */
export const BadmintonChampionMoment: React.FC<BdMomentShared & { category: string; momentKey: string }> = props => {
  const { variant, category: catId, teamsById, players, matches, ctx, reducedMotion: reduced } = props;
  const { dark, light } = useShowInk();
  const theme = useTheme().themeId;
  const champ = championOf(matches, catId);
  const cat = ctx.category(catId);
  const name = cat?.name ?? catId;
  const winner = entryOf(champ?.champion, teamsById, players, dark);
  const runner = champ?.runnerUp ? entryOf(champ.runnerUp, teamsById, players, dark) : null;
  const doubles = cat?.doubles ?? winner.lines.length > 1;
  const word = doubles ? 'Champions' : 'Champion';
  const f = champ?.final ?? null;
  const finalScore = !f ? null : f.score_detail != null ? gamesLine(parseScore(f.score_detail), champ!.champion === f.away_team_id) || null : `${Math.max(f.home_score, f.away_score)}–${Math.min(f.home_score, f.away_score)}`;
  const t = useBdTimeline({
    momentKey: props.momentKey,
    clipKind: 'bd_champion',
    plan: CHAMPION_PLAN,
    reduced,
    cues: badmintonChampionCues(theme),
    narration: { kind: 'badminton', moment: 'champion', key: `champion:${catId}`, ctx: { category: name, winner: spokenEntry(winner.name), doubles, runnerUp: runner ? spokenEntry(runner.name) : null } },
    onDone: props.onDone,
    cut: props.cut,
    haptics: variant === 'phone' ? [80, 60, 80, 60, 320] : undefined,
  });
  const { phase, second } = t;
  const fx = !reduced && phase !== 'in';
  const phone = variant === 'phone';
  return (
    <motion.div className="rd-show lm-show lm-goal bd-show bd-champ" {...showProps(variant, phase, reduced, dark, light, winner)} data-beat={second ? 'final' : undefined} data-bd-moment="champion" aria-label={`${name} ${word.toLowerCase()}: ${winner.name}`}>
      <div className="rd-layer rd-vignette" />
      <motion.div className="rd-layer lm-flood" initial={false} animate={{ opacity: phase === 'in' ? 0 : 1 }} transition={{ duration: 0.3 }} />
      <div className="rd-layer lm-rays" />
      {!reduced && phase === 'in' && (
        <div className="lm-charge" aria-hidden>
          <i />
          <i />
        </div>
      )}
      {fx && <div className="rd-flash" key="flash" />}
      {fx && <Shockwave delay={0.02} at={{ x: '50%', y: '40%' }} />}
      {fx && <Sparks color={winner.paint.second} />}
      {fx && <Confetti colors={[winner.paint.fill, winner.paint.second, '#ffffff', `color-mix(in srgb, ${winner.paint.fill} 55%, ${winner.paint.second})`]} count={120} delay={0.05} />}
      {fx && second && <Confetti colors={[winner.paint.second, winner.paint.fill, '#ffffff']} count={70} delay={0.1} key="wave2" />}
      <div className="lm-show-in lm-hitbox bd-champ-in" style={paintVars(winner.paint)}>
        <div className="lm-kicker rd-label bd-champ-cat">{name}</div>
        <motion.div className="bd-hero-faces" initial={reduced ? false : { scale: 0.2, rotate: -14, opacity: 0 }} animate={phase === 'in' ? { scale: 0.2, rotate: -14, opacity: 0 } : { scale: 1, rotate: 0, opacity: 1 }} transition={{ type: 'spring', stiffness: 280, damping: 14 }}>
          <EntryFaces entry={winner} size={phone ? 'min(38vw, 160px)' : 'min(30vh, 320px)'} />
          {fx && <Glint delay={0.5} />}
        </motion.div>
        <BigWord text={word} phase={phase} reduced={reduced} className="lm-goal-word bd-champ-word">
          {fx && <Echoes text={word} delay={0.3} />}
        </BigWord>
        <motion.div className="bd-hero-name" initial={reduced ? false : { opacity: 0, y: 30, scale: 1.3 }} animate={phase === 'in' ? { opacity: 0, y: 30, scale: 1.3 } : { opacity: 1, y: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 380, damping: 22, delay: 0.45 }}>
          <EntryName entry={winner} />
        </motion.div>
        <motion.div className="bd-hero-meta" initial={reduced ? false : { opacity: 0, y: 20 }} animate={second ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }} transition={{ duration: 0.5 }}>
          <span className="rd-label">The final</span>
          {finalScore && <span className="bd-hero-line rd-display">{finalScore}</span>}
          {runner && <span className="bd-hero-beat rd-label">beat {runner.lines.join(' & ')}</span>}
        </motion.div>
      </div>
    </motion.div>
  );
};

const SPARKS = 30;
const Sparks: React.FC<{ color?: string }> = ({ color }) => (
  <div className="rd-sparks" data-mode="out" aria-hidden style={{ top: '40%' }}>
    {Array.from({ length: SPARKS }, (_, i) => (
      <i
        key={i}
        className="rd-spark"
        style={
          {
            '--a': `${(i / SPARKS) * 360}deg`,
            '--r': `${30 + ((i * 37) % 34)}vmax`,
            '--d': `${0.9 + ((i * 13) % 7) / 10}s`,
            '--s': `${4 + ((i * 7) % 8)}px`,
            ...(color && i % 3 === 0 ? { '--c': color } : {}),
          } as React.CSSProperties
        }
      />
    ))}
  </div>
);
