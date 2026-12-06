import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, animate, motion } from 'motion/react';
import confetti from 'canvas-confetti';
import type { Player } from '@/types/database.types';
import type { RoadSquadPlayer, RoadToFinalProps } from '@/lib/tournament/format/contract';
import { useSfxState } from '@/lib/sfx';
import { monogram, readableInk } from '@/features/auction/live/teamIdentity';
import { PlayerPhoto } from '@/features/auction/console/PlayerPhoto';
import { ShowCrest, paintOf, rand, splitName, useShowInk, type TeamPaint } from '@/features/auction/rounds/shared';
import { setRoundsBusy } from '@/features/auction/rounds/busy';
import { stageClearTimeout, stageNow, stagePerfNow, stageTimeout } from '@/features/auction/live/stageClock';
import '@/features/auction/rounds/rounds.css';
import './tournament.css';
import './road.css';
import { asTeam, type TeamLike } from './shared';
import { slotText } from './model';
import {
  CARD_MS,
  MAX_PARADE,
  PEN_MS,
  TICK_MS,
  beatAt,
  roadElapsed,
  roadMoments,
  roadPlan,
  roadStops,
  roadStoryOf,
  tableVerdict,
  ticksOf,
  tieStamp,
  type Beat,
  type Cue,
  type RoadMatch,
  type RoadPlan,
  type RoadResult,
  type RoadStory,
} from './road';
import { playRoadCue } from './roadSfx';

/* ------------------------------------------------------------------ clock */

interface Clock {
  /** ms into the sequence (advanced at each moment of the plan). */
  t: number;
  /** ms into the sequence when this screen joined (moments before it are shown without animation). */
  mountT: number;
  startedAt: number;
}

function useRoadClock(startedAt: number, plan: RoadPlan | null): Clock {
  const [clock, setClock] = useState<Clock>(() => {
    const t = roadElapsed(startedAt, stageNow());
    return { t, mountT: t, startedAt };
  });
  useEffect(() => {
    const t0 = roadElapsed(startedAt, stageNow());
    setClock({ t: t0, mountT: t0, startedAt });
    if (!plan || !Number.isFinite(t0)) return;
    const anchor = stagePerfNow() - t0;
    const timers = roadMoments(plan, t0).map(m =>
      stageTimeout(() => setClock(c => (c.startedAt === startedAt ? { ...c, t: Math.max(c.t, m) } : c)), m - (stagePerfNow() - anchor)),
    );
    return () => timers.forEach(x => stageClearTimeout(x));
  }, [startedAt, plan]);
  return clock;
}

/* ------------------------------------------------------------------ helpers */

const RESULT_WORD: Record<RoadResult, string> = { W: 'Win', D: 'Draw', L: 'Loss' };

/** Player-like shape for PlayerPhoto (only name and photo are read). */
const asPlayer = (p: RoadSquadPlayer): Player => ({ id: p.id, full_name: p.full_name, photo_url: p.photo_url ?? null }) as Player;

const POS: Record<string, string> = { GK: 'GK', DEF: 'DEF', MID: 'MID', FWD: 'FWD', ALL_ROUNDER: 'ALL' };

/** Per beat: has moment `m` (ms from the beat's start) happened after this screen joined? */
interface BeatCtx {
  beat: Beat;
  /** ms into the beat. */
  lt: number;
  /** The moment plays as an animation here (false: it was already past when the screen joined). */
  fresh: (m: number) => boolean;
  /** The moment has been reached. */
  past: (m: number) => boolean;
  reduced: boolean;
  variant: 'stage' | 'phone';
  story: RoadStory;
  teamsById: RoadToFinalProps['teamsById'];
  team: TeamLike;
  paint: TeamPaint;
  dark: string;
  mine: boolean;
}

const spring = { type: 'spring', stiffness: 360, damping: 20 } as const;
const fade = { duration: 0.35 } as const;

/** A crest for the show (bare logo, else the monogram plate in the team's colours). */
const Crest: React.FC<{ team: TeamLike | null | undefined; dark: string; className?: string }> = ({ team, dark, className = '' }) => {
  if (!team) return <div className={`rd-crest rf-crest rf-crest-unknown rd-display ${className}`}>?</div>;
  const t = asTeam(team);
  return <ShowCrest team={t} paint={paintOf(t, dark)} className={`rf-crest rd-display ${className}`} monogram={monogram(team.name)} />;
};

/** Letters that build in one by one (title builds). */
const Letters: React.FC<{ text: string; delay: number; animateIn: boolean; reduced: boolean; step?: number; className?: string }> = ({
  text,
  delay,
  animateIn,
  reduced,
  step = 0.035,
  className,
}) => (
  <span className={className} aria-label={text}>
    {[...text].map((ch, i) => (
      <motion.span
        key={i}
        aria-hidden
        className="rf-letter"
        initial={!animateIn ? false : reduced ? { opacity: 0 } : { opacity: 0, y: '0.45em', scale: 1.6, filter: 'blur(10px)' }}
        animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
        transition={reduced ? { duration: 0.4, delay } : { duration: 0.5, delay: delay + i * step, ease: [0.2, 0.9, 0.2, 1] }}
      >
        {ch === ' ' ? ' ' : ch}
      </motion.span>
    ))}
  </span>
);

/** A number that pops when it changes (score ticks, points). */
const Digit: React.FC<{ value: number | string; animateIn: boolean; className?: string }> = ({ value, animateIn, className }) => (
  <span className={`rf-digit ${className ?? ''}`}>
    <AnimatePresence initial={false} mode="popLayout">
      <motion.span
        key={String(value)}
        initial={animateIn ? { y: '-60%', opacity: 0, scale: 1.4 } : false}
        animate={{ y: 0, opacity: 1, scale: 1 }}
        exit={{ y: '60%', opacity: 0, transition: { duration: 0.12 } }}
        transition={{ type: 'spring', stiffness: 700, damping: 26 }}
      >
        {value}
      </motion.span>
    </AnimatePresence>
  </span>
);

/** Shoot-out count-up: alternate kicks (champion first) while both sides have goals left. */
export function pensShown(p: { for: number; against: number }, steps: number): { mine: number; theirs: number } {
  let mine = 0;
  let theirs = 0;
  for (let k = 0; k < steps; k++) {
    const mineTurn = (k % 2 === 0 && mine < p.for) || theirs >= p.against;
    if (mineTurn && mine < p.for) mine++;
    else if (theirs < p.against) theirs++;
  }
  return { mine, theirs };
}

/* ------------------------------------------------------------------ the show */

/**
 * The Road to the Final, shared design (every theme gets it with its own fonts, accent and stage
 * ink): a cold open, the draw, each group match, the table, the knockout ties, the final, the
 * champions explosion and the squad's team photo, with a road rail along the bottom. Driven by
 * `startedAt` (late joiners land on the right beat); onDone when over.
 */
export const SharedRoadToFinal: React.FC<RoadToFinalProps> = props => {
  const { variant, teamsById, myTeamId, reducedMotion: reduced, startedAt, squads, onDone, matches, groups, standings, format } = props;
  const story = useMemo(() => roadStoryOf({ matches, groups, standings, format }), [matches, groups, standings, format]);
  const squad = useMemo(() => (story ? orderSquad(squads[story.champion] ?? []) : []), [story, squads]);
  const plan = useMemo(() => (story ? roadPlan(story, squad.length, reduced) : null), [story, squad.length, reduced]);
  const { t, mountT } = useRoadClock(startedAt, plan);
  const { dark, light } = useShowInk();
  const { on: sound } = useSfxState();
  const team = story ? teamsById[story.champion] : undefined;
  const paint = paintOf(team ? asTeam(team) : null, dark);
  const mine = Boolean(team && team.id === myTeamId);
  const over = !plan || !team || t >= plan.total;
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const shakeRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const prevT = useRef<number | null>(null);
  const [flash, setFlash] = useState<{ key: number; big: boolean } | null>(null);
  const finalKey = matches.find(m => (m.code ?? '').toUpperCase() === 'F')?.id ?? team?.id ?? 'done';

  useEffect(() => {
    if (over) doneRef.current?.();
  }, [over]);

  useEffect(() => {
    const key = `road:${startedAt}`;
    setRoundsBusy(key, !over);
    return () => setRoundsBusy(key, false);
  }, [startedAt, over]);

  // Cues: sound, haptics, shake, flash, paper, as the clock crosses each one (never the ones that
  // were past when this screen joined).
  useEffect(() => {
    if (!plan || over) return;
    const from = prevT.current ?? mountT - 1;
    prevT.current = t;
    const due = plan.cues.filter(c => c.at > from && c.at <= t && c.at >= mountT);
    for (const c of due) {
      playRoadCue(c, String(startedAt), { sound, vibrate: variant === 'phone', mine, finalKey });
      if (!reduced) react(c);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, plan, mountT]);

  const react = (c: Cue) => {
    const el = shakeRef.current;
    const k = variant === 'phone' ? 0.6 : 1;
    const shake = (a: number) =>
      el && animate(el, { x: [0, -a, a * 0.8, -a * 0.5, a * 0.25, 0], y: [0, a * 0.6, -a * 0.5, a * 0.3, 0, 0] }, { duration: 0.4, ease: 'easeOut' });
    switch (c.kind) {
      case 'open':
        setFlash({ key: c.at, big: false });
        break;
      case 'stamp':
        shake(6 * k);
        break;
      case 'clash':
        shake((c.power ?? 0) > 0.8 ? 18 * k : 10 * k);
        setFlash({ key: c.at, big: (c.power ?? 0) > 0.8 });
        break;
      case 'land':
        shake((c.power ?? 0) > 0.8 ? 14 * k : 8 * k);
        break;
      case 'champions':
        shake(22 * k);
        setFlash({ key: c.at, big: true });
        fireConfetti(canvasRef.current, paint, variant, 'burst');
        break;
      case 'card':
        shake((4 + (c.power ?? 0) * 6) * k);
        break;
      case 'captain':
        shake(14 * k);
        setFlash({ key: c.at, big: false });
        break;
      case 'shutter':
        setFlash({ key: c.at, big: true });
        fireConfetti(canvasRef.current, paint, variant, 'rain');
        break;
      default:
        break;
    }
  };

  if (over || !plan || !story || !team) return null;
  const beat = beatAt(plan, t)!;
  const beatIndex = plan.beats.indexOf(beat);
  const lt = t - beat.start;
  const ctx: BeatCtx = {
    beat,
    lt,
    fresh: m => beat.start + m >= mountT - 30,
    past: m => lt >= m,
    reduced,
    variant,
    story,
    teamsById,
    team,
    paint,
    dark,
    mine,
  };
  const flood = beat.kind === 'champions' || beat.kind === 'squad' ? 1 : beat.kind === 'draw' && lt >= beat.at.open ? 0.85 : beat.kind === 'open' ? 0 : 0.32;
  const stops = roadStops(story, plan);
  const railOn = beat.kind !== 'open' && beat.kind !== 'champions' && beat.kind !== 'squad';
  // The big floods (champions, team photo) in the team's own first colour, whatever the stage ink.
  const primary = asTeam(team).primary_color;
  const style = {
    '--rd-dark': dark,
    '--rd-light': light,
    '--rd-team': paint.fill,
    '--rd-team-2': paint.second,
    '--rd-team-ink': paint.ink,
    '--rd-glow': beat.kind === 'open' ? 'var(--accent)' : paint.second,
    '--rf-flood': primary,
    '--rf-flood-ink': readableInk(primary, dark),
    '--rf-flood-2': primary === paint.fill ? paint.second : paint.fill,
  } as React.CSSProperties;

  return (
    <motion.div
      className="rd-show rf-root"
      style={style}
      data-variant={variant}
      data-beat={beat.kind}
      data-road-beat={`${beat.kind}${beat.kind === 'match' || beat.kind === 'tie' ? `-${beat.index + 1}` : ''}`}
      data-reduced={reduced ? '' : undefined}
      data-mine={mine ? '' : undefined}
      data-road-to-final=""
      initial={{ opacity: mountT > 0 ? 1 : 0 }}
      animate={{ opacity: t >= plan.fadeOut ? 0 : 1 }}
      transition={{ duration: t >= plan.fadeOut ? (reduced ? 0.35 : 0.65) : 0.5 }}
      role="region"
      aria-label={`The road to the final: ${team.name}`}
      aria-live="polite"
    >
      <div className="rd-layer rd-vignette" />
      <motion.div className="rd-layer dr-flood rf-flood" initial={false} animate={{ opacity: flood }} transition={{ duration: 0.6 }} />
      <div className="rd-layer dr-rays rf-rays" data-on={beat.kind === 'champions' || (beat.kind === 'draw' && lt >= beat.at.open) ? '' : undefined} />
      <div className="rd-layer rf-noise" />

      <div className="rf-shake" ref={shakeRef}>
        <AnimatePresence mode="popLayout" initial={false}>
          <motion.div
            key={beatIndex}
            className="rf-beat"
            data-kind={beat.kind}
            initial={ctx.fresh(0) ? (reduced ? { opacity: 0 } : { opacity: 0, scale: 1.04 }) : false}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduced ? { opacity: 0, transition: { duration: 0.3 } } : { opacity: 0, scale: 0.96, filter: 'blur(6px)', transition: { duration: 0.32 } }}
            transition={{ duration: reduced ? 0.35 : 0.4 }}
          >
            <BeatView ctx={ctx} squad={squad} />
          </motion.div>
        </AnimatePresence>
      </div>

      {beat.kind !== 'open' && beat.kind !== 'champions' && beat.kind !== 'squad' && (
        <header className="rf-head">
          <span className="rf-head-tag rd-label">The road to the final</span>
          {beat.kind !== 'final' && <span className="rf-head-chapter rd-display">{chapterOf(beat, story)}</span>}
          {mine && <span className="dr-mine rd-display rf-head-mine">Your team</span>}
        </header>
      )}

      <AnimatePresence>{railOn && <Rail key="rail" stops={stops} beatIndex={beatIndex} past={ctx.past} beat={beat} reduced={reduced} />}</AnimatePresence>

      <canvas ref={canvasRef} className="rf-confetti" aria-hidden />
      {(beat.kind === 'champions' || beat.kind === 'squad') && !reduced && <Paper />}
      {flash && !reduced && <div key={flash.key} className="rd-flash rf-flash" data-big={flash.big ? '' : undefined} onAnimationEnd={() => setFlash(null)} />}
      {beat.kind === 'final' && ctx.past(beat.at.dark) && <div className="rf-lights-out" />}
    </motion.div>
  );
};

function orderSquad(list: RoadSquadPlayer[]): RoadSquadPlayer[] {
  const capt = list.filter(p => p.captain);
  const rest = list.filter(p => !p.captain);
  // Captain last (the climax of the parade); capped so the parade keeps its pace.
  return [...rest.slice(0, MAX_PARADE - Math.min(1, capt.length)), ...capt.slice(0, 1)];
}

function chapterOf(beat: Beat, story: RoadStory): string {
  switch (beat.kind) {
    case 'draw':
      return 'The draw';
    case 'match':
      return story.matches[beat.index]?.label ?? 'Match';
    case 'table':
      return story.table ? (story.league ? 'The table' : `${story.table.name} · final table`) : 'The table';
    case 'tie':
      return story.ties[beat.index]?.label ?? 'Knockout';
    case 'final':
      return 'The final';
    default:
      return '';
  }
}

const BeatView: React.FC<{ ctx: BeatCtx; squad: RoadSquadPlayer[] }> = ({ ctx, squad }) => {
  switch (ctx.beat.kind) {
    case 'open':
      return <OpenBeat ctx={ctx} />;
    case 'draw':
      return <DrawBeat ctx={ctx} />;
    case 'match':
      return <MatchBeat ctx={ctx} />;
    case 'table':
      return <TableBeat ctx={ctx} />;
    case 'tie':
      return <TieBeat ctx={ctx} />;
    case 'final':
      return <FinalBeat ctx={ctx} />;
    case 'champions':
      return <ChampionsBeat ctx={ctx} />;
    case 'squad':
      return <SquadBeat ctx={ctx} squad={squad} />;
  }
};

/* ------------------------------------------------------------------ 1. cold open */

const OpenBeat: React.FC<{ ctx: BeatCtx }> = ({ ctx }) => {
  const { beat, fresh, past, reduced, story, team, dark } = ctx;
  return (
    <div className="rf-open">
      <motion.div
        className="rf-open-sil"
        initial={fresh(0) ? { opacity: 0, scale: 0.85 } : false}
        animate={{ opacity: past(beat.at.who) ? 1 : 0.4, scale: reduced ? 1 : 1.06 }}
        transition={reduced ? fade : { opacity: { duration: 1.2 }, scale: { duration: beat.dur / 1000, ease: 'linear' } }}
        aria-hidden
      >
        <Crest team={team} dark={dark} className="rf-sil-crest" />
        <motion.span
          className="rf-open-who rd-display"
          initial={false}
          animate={{ opacity: past(beat.at.who) ? 1 : 0, scale: past(beat.at.who) ? 1 : 0.4, rotate: -8 }}
          transition={reduced ? fade : spring}
        >
          ?
        </motion.span>
      </motion.div>
      <h1 className="rf-open-title rd-display">
        <Letters text="The road" delay={beat.at.title / 1000} animateIn={fresh(beat.at.title)} reduced={reduced} className="rf-open-l1" />
        <Letters text="to the final" delay={beat.at.title / 1000 + 0.35} animateIn={fresh(beat.at.title)} reduced={reduced} className="rf-open-l2" />
      </h1>
      <motion.p
        className="rf-open-sub rd-label"
        initial={fresh(beat.at.sub) ? { opacity: 0, letterSpacing: '0.6em' } : false}
        animate={{ opacity: past(beat.at.sub) ? 1 : 0, letterSpacing: '0.28em' }}
        transition={{ duration: 0.8 }}
      >
        {story.teams > 1 ? `${story.teams} teams · one champion` : 'One champion'}
      </motion.p>
    </div>
  );
};

/* ------------------------------------------------------------------ 2. the draw */

const DrawBeat: React.FC<{ ctx: BeatCtx }> = ({ ctx }) => {
  const { beat, fresh, past, reduced, story, team, paint, variant } = ctx;
  const opened = past(beat.at.open);
  const draw = story.draw!;
  return (
    <div className="rf-draw" style={{ '--dr-hero': variant === 'phone' ? 'min(34vh, 66vw)' : 'min(40vh, 40vw)' } as React.CSSProperties}>
      <div className="rf-draw-hero">
        {!reduced && (
          <AnimatePresence>
            {!opened && (
              <motion.div
                key="ball"
                className="dr-held"
                initial={fresh(0) ? { y: '45vh', scale: 0.3, rotate: -120 } : false}
                animate={{ y: 0, scale: 1, rotate: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.05 } }}
                transition={{ type: 'spring', stiffness: 200, damping: 17 }}
              >
                <div className="dr-ball dr-ball-hero">
                  <span className="dr-ball-q rd-display">?</span>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        )}
        {!reduced && opened && fresh(beat.at.open) && (
          <>
            <div className="dr-half dr-half-top" />
            <div className="dr-half dr-half-bot" />
            <Sparks />
            <div className="po-shock rf-shock" />
          </>
        )}
        <motion.div
          className="rf-draw-crest"
          initial={fresh(beat.at.open) ? { scale: 0.2, opacity: 0, rotate: reduced ? 0 : -20 } : false}
          animate={opened ? { scale: 1, opacity: 1, rotate: 0 } : { scale: 0.2, opacity: 0, rotate: -20 }}
          transition={reduced ? fade : { type: 'spring', stiffness: 320, damping: 15 }}
        >
          <ShowCrest team={asTeam(team)} paint={paint} className="rf-crest rf-crest-hero rd-display" monogram={monogram(team.name)} />
        </motion.div>
      </div>
      <div className="rf-draw-copy">
        <AnimatePresence>
          {opened && (
            <motion.div
              key="name"
              className="rf-name rd-display"
              initial={fresh(beat.at.open) ? (reduced ? { opacity: 0 } : { opacity: 0, y: 30, scale: 1.3 }) : false}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={reduced ? fade : { type: 'spring', stiffness: 420, damping: 24, delay: 0.1 }}
            >
              {team.name}
            </motion.div>
          )}
        </AnimatePresence>
        <AnimatePresence>
          {past(beat.at.slot) && (
            <motion.div
              key="slot"
              className="dr-slot-plate rf-plate rd-display"
              initial={fresh(beat.at.slot) ? (reduced ? { opacity: 0 } : { opacity: 0, y: 50, scaleX: 1.6 }) : false}
              animate={{ opacity: 1, y: 0, scaleX: 1 }}
              transition={reduced ? fade : { type: 'spring', stiffness: 520, damping: 26 }}
            >
              <span>Group {draw.group}</span>
              <i aria-hidden>·</i>
              <span>Position {draw.position}</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ 3. a group match */

const Stamp: React.FC<{ result: RoadResult | 'go'; text: string; animateIn: boolean; reduced: boolean; className?: string }> = ({ result, text, animateIn, reduced, className = '' }) => (
  <motion.div
    className={`rf-stamp rd-display ${className}`}
    data-result={result}
    initial={animateIn ? (reduced ? { opacity: 0 } : { opacity: 0, scale: 2.6, rotate: -18 }) : false}
    animate={{ opacity: 1, scale: 1, rotate: -6 }}
    transition={reduced ? fade : { type: 'spring', stiffness: 600, damping: 22 }}
  >
    {text}
  </motion.div>
);

const MatchBeat: React.FC<{ ctx: BeatCtx }> = ({ ctx }) => {
  const { beat, lt, fresh, past, reduced, story, teamsById, team, dark, variant } = ctx;
  const m = story.matches[beat.index];
  if (!m) return null;
  const opp = m.opponent ? teamsById[m.opponent] : null;
  const ticks = ticksOf(m.gf, m.ga);
  const k = reduced ? ticks : past(beat.at.score) ? Math.min(ticks, Math.floor((lt - beat.at.score) / TICK_MS)) : 0;
  const stamped = past(beat.at.stamp);
  const pointsUp = past(beat.at.points);
  const gained = m.points - m.pointsBefore;
  const fromSide = beat.index % 2 === 0 ? 1 : -1;
  return (
    <div className="rf-match">
      <div className="rf-fixture" data-result={stamped ? m.result : undefined}>
        <div className="rf-side rf-side-mine">
          <Crest team={team} dark={dark} className="rf-crest-mid" />
          <span className="rf-side-name rd-display">{team.name}</span>
        </div>
        <div className="rf-score-col">
          <span className="rf-venue rd-label">{m.home ? 'Home' : 'Away'}</span>
          <div className="rf-score rd-display" data-on={past(beat.at.score) ? '' : undefined}>
            <Digit value={Math.min(m.gf, k)} animateIn={!reduced && fresh(beat.at.score)} />
            <i>–</i>
            <Digit value={Math.min(m.ga, k)} animateIn={!reduced && fresh(beat.at.score)} />
          </div>
          <div className="rf-stamp-slot">{stamped && <Stamp result={m.result} text={RESULT_WORD[m.result]} animateIn={fresh(beat.at.stamp)} reduced={reduced} />}</div>
        </div>
        <motion.div
          className="rf-side rf-side-opp"
          initial={fresh(0) ? (reduced ? { opacity: 0 } : { x: `${fromSide * (variant === 'phone' ? 70 : 55)}vw`, rotate: fromSide * 200, scale: 1.8, opacity: 0 }) : false}
          animate={{ x: 0, rotate: 0, scale: 1, opacity: 1 }}
          transition={reduced ? fade : { type: 'spring', stiffness: 150, damping: 17, mass: 0.9 }}
        >
          <Crest team={opp} dark={dark} className="rf-crest-mid" />
          <span className="rf-side-name rd-display">{opp?.name ?? 'Opponent'}</span>
        </motion.div>
      </div>
      <div className="rf-points">
        <span className="rd-label">Points</span>
        <b className="rd-display">
          <Digit value={pointsUp ? m.points : m.pointsBefore} animateIn={!reduced && fresh(beat.at.points)} />
        </b>
        <AnimatePresence>
          {pointsUp && gained > 0 && (
            <motion.span
              key="gain"
              className="rf-gain rd-display"
              initial={fresh(beat.at.points) && !reduced ? { opacity: 0, y: 20, scale: 0.6 } : false}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={spring}
            >
              +{gained}
            </motion.span>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ 4. the table */

const TableBeat: React.FC<{ ctx: BeatCtx }> = ({ ctx }) => {
  const { beat, fresh, past, reduced, story, teamsById, dark, variant } = ctx;
  const table = story.table!;
  const lifted = reduced || past(beat.at.lift);
  const byId = new Map(table.rows.map(r => [r.team_id, r]));
  const order = lifted ? table.rows.map(r => r.team_id) : table.startOrder.filter(id => byId.has(id)).concat(table.rows.map(r => r.team_id).filter(id => !table.startOrder.includes(id)));
  const phone = variant === 'phone';
  const many = table.rows.length > 6;
  return (
    <div className="rf-table-wrap" data-many={many ? '' : undefined}>
      <div className="rf-table" role="table" aria-label={table.name}>
        <div className="rf-tr rf-th rd-label" role="row">
          <span>#</span>
          <span className="rf-c-team">Team</span>
          {!phone && <span>P</span>}
          <span>W</span>
          <span>D</span>
          <span>L</span>
          {!phone && <span>GD</span>}
          <span className="rf-c-pts">Pts</span>
        </div>
        {order.map((id, i) => {
          const r = byId.get(id)!;
          const me = id === story.champion;
          const t = teamsById[id];
          const cut = !story.league && i === table.advance - 1 && lifted;
          return (
            <motion.div
              key={id}
              layout={!reduced}
              className="rf-tr"
              role="row"
              data-me={me ? '' : undefined}
              data-lifted={me && lifted ? '' : undefined}
              data-q={lifted && r.rank <= table.advance ? '' : undefined}
              data-cut={cut ? '' : undefined}
              initial={fresh(beat.at.rows) ? (reduced ? { opacity: 0 } : { opacity: 0, x: -60 }) : false}
              animate={{ opacity: 1, x: 0, scale: me && lifted && !reduced ? (phone ? 1.03 : 1.05) : 1 }}
              transition={{
                layout: { type: 'spring', stiffness: 170, damping: 22 },
                opacity: { duration: 0.3, delay: reduced ? 0 : beat.at.rows / 1000 + i * 0.12 },
                x: { duration: 0.35, delay: beat.at.rows / 1000 + i * 0.12 },
                scale: { type: 'spring', stiffness: 260, damping: 18 },
              }}
            >
              <span className="rf-c-rank rd-display">{lifted ? r.rank : '·'}</span>
              <span className="rf-c-team">
                <span className="rf-row-crest">
                  <Crest team={t} dark={dark} className="rf-crest-row" />
                </span>
                <span className="rf-row-name rd-display">{t?.name ?? 'Team'}</span>
              </span>
              {!phone && <span>{r.played}</span>}
              <span>{r.won}</span>
              <span>{r.drawn}</span>
              <span>{r.lost}</span>
              {!phone && <span>{r.gd > 0 ? `+${r.gd}` : r.gd}</span>}
              <span className="rf-c-pts rd-display">{r.points}</span>
            </motion.div>
          );
        })}
      </div>
      <div className="rf-verdict-slot">
        {past(beat.at.verdict) && (
          <Stamp
            result={table.rank <= table.advance ? 'W' : 'D'}
            text={tableVerdict(table, story.league)}
            animateIn={fresh(beat.at.verdict)}
            reduced={reduced}
            className="rf-stamp-wide"
          />
        )}
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ 5. knockout tie / 6. final */

/** Score panel for a knockout match (with the shoot-out count-up). */
const KoScore: React.FC<{ ctx: BeatCtx; m: RoadMatch; big?: boolean }> = ({ ctx, m, big }) => {
  const { beat, lt, fresh, past, reduced } = ctx;
  const rolling = !reduced && beat.at.roll !== undefined && past(beat.at.roll) && !past(beat.at.score);
  const shown = past(beat.at.score);
  const pensOn = m.pens && past(beat.at.pens);
  const steps = m.pens ? (reduced ? m.pens.for + m.pens.against : Math.max(0, Math.floor((lt - beat.at.pens - 600) / PEN_MS))) : 0;
  const pens = m.pens ? pensShown(m.pens, steps) : null;
  return (
    <div className="rf-ko-score" data-big={big ? '' : undefined}>
      <div className="rf-score rd-display" data-on={shown ? '' : undefined}>
        {rolling ? (
          <>
            <Roller />
            <i>–</i>
            <Roller slow />
          </>
        ) : shown ? (
          <motion.span
            className="rf-score-nums"
            key="nums"
            initial={fresh(beat.at.score) && !reduced ? { scale: 2.4, opacity: 0, filter: 'blur(8px)' } : false}
            animate={{ scale: 1, opacity: 1, filter: 'blur(0px)' }}
            transition={{ type: 'spring', stiffness: 520, damping: 20 }}
          >
            <span>{m.gf}</span>
            <i>–</i>
            <span>{m.ga}</span>
          </motion.span>
        ) : (
          <span className="rf-score-vs">v</span>
        )}
      </div>
      <AnimatePresence>
        {pensOn && pens && (
          <motion.div
            key="pens"
            className="rf-pens"
            initial={fresh(beat.at.pens) && !reduced ? { opacity: 0, y: 30, scaleY: 0.3 } : false}
            animate={{ opacity: 1, y: 0, scaleY: 1 }}
            transition={spring}
          >
            <span className="rf-pens-tag rd-label">Penalties</span>
            <span className="rf-pens-nums rd-display">
              <Digit value={pens.mine} animateIn={!reduced} />
              <i>–</i>
              <Digit value={pens.theirs} animateIn={!reduced} />
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

/** Digits spinning while the score is about to land (a slot machine). */
const Roller: React.FC<{ slow?: boolean }> = ({ slow }) => (
  <span className="rf-roller" data-slow={slow ? '' : undefined} aria-hidden>
    <span>
      {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((n, i) => (
        <b key={i}>{n}</b>
      ))}
    </span>
  </span>
);

const FaceOff: React.FC<{ ctx: BeatCtx; m: RoadMatch; big?: boolean; decided: boolean }> = ({ ctx, m, big, decided }) => {
  const { beat, fresh, reduced, teamsById, team, dark, variant } = ctx;
  const opp = m.opponent ? teamsById[m.opponent] : null;
  const far = variant === 'phone' ? 80 : 60;
  const enter = (dir: 1 | -1) =>
    fresh(0) ? (reduced ? { opacity: 0 } : { x: `${dir * far}vw`, scale: big ? 1.6 : 1.3, opacity: 0, filter: 'blur(14px)' }) : false;
  const t = { type: 'spring', stiffness: big ? 120 : 150, damping: big ? 14 : 16, delay: 0.05 } as const;
  const clashFresh = fresh(beat.at.clash);
  return (
    <div className="rf-faceoff" data-big={big ? '' : undefined} data-decided={decided ? '' : undefined}>
      <motion.div className="rf-side rf-side-mine" initial={enter(-1)} animate={{ x: 0, scale: 1, opacity: 1, filter: 'blur(0px)' }} transition={reduced ? fade : t}>
        <Crest team={team} dark={dark} className={big ? 'rf-crest-big' : 'rf-crest-mid'} />
        <span className="rf-side-name rd-display">{team.name}</span>
        {m.sources.mine && <span className="rf-side-src rd-label">{slotText(m.sources.mine)}</span>}
      </motion.div>
      <KoScore ctx={ctx} m={m} big={big} />
      <motion.div className="rf-side rf-side-opp" initial={enter(1)} animate={{ x: 0, scale: 1, opacity: 1, filter: 'blur(0px)' }} transition={reduced ? fade : t}>
        <Crest team={opp} dark={dark} className={big ? 'rf-crest-big' : 'rf-crest-mid'} />
        <span className="rf-side-name rd-display">{opp?.name ?? 'Opponent'}</span>
        {m.sources.theirs && <span className="rf-side-src rd-label">{slotText(m.sources.theirs)}</span>}
      </motion.div>
      {!reduced && clashFresh && ctx.past(beat.at.clash) && <i className="rf-clash" key="clash" aria-hidden />}
    </div>
  );
};

const TieBeat: React.FC<{ ctx: BeatCtx }> = ({ ctx }) => {
  const { beat, fresh, past, reduced, story } = ctx;
  const m = story.ties[beat.index];
  if (!m) return null;
  const decided = past(beat.at.stamp);
  return (
    <div className="rf-tie">
      <FaceOff ctx={ctx} m={m} decided={decided} />
      <div className="rf-verdict-slot">
        {decided && <Stamp result="go" text={tieStamp(story, beat.index)} animateIn={fresh(beat.at.stamp)} reduced={reduced} className="rf-stamp-wide" />}
      </div>
    </div>
  );
};

const FinalBeat: React.FC<{ ctx: BeatCtx }> = ({ ctx }) => {
  const { beat, fresh, past, reduced, story } = ctx;
  const m = story.final;
  if (!m) return null;
  const whistle = past(beat.at.whistle);
  return (
    <div className="rf-final">
      <div className="rf-final-title rd-display">
        <Letters text="The final" delay={0.1} animateIn={fresh(0)} reduced={reduced} step={0.05} />
      </div>
      <FaceOff ctx={ctx} m={m} big decided={whistle} />
      <div className="rf-verdict-slot">
        <AnimatePresence>
          {whistle && (
            <motion.div
              key="ft"
              className="rf-ft rd-display"
              initial={fresh(beat.at.whistle) && !reduced ? { opacity: 0, scale: 1.8, letterSpacing: '0.6em' } : false}
              animate={{ opacity: 1, scale: 1, letterSpacing: '0.2em' }}
              transition={{ duration: 0.5, ease: [0.2, 0.9, 0.2, 1] }}
            >
              Full time
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ 7. champions */

const ChampionsBeat: React.FC<{ ctx: BeatCtx }> = ({ ctx }) => {
  const { beat, fresh, past, reduced, story, team, paint, mine } = ctx;
  const f = story.final;
  const line = f
    ? `Won the final ${f.gf}–${f.ga}${f.pens ? ` · ${f.pens.for}–${f.pens.against} on penalties` : ''}`
    : story.league
      ? 'Top of the league'
      : null;
  return (
    <div className="rf-champ">
      <motion.div
        className="rf-champ-crest"
        initial={fresh(beat.at.slam) ? (reduced ? { opacity: 0 } : { scale: 4.5, opacity: 0, rotate: -25, filter: 'blur(16px)' }) : false}
        animate={past(beat.at.slam) ? { scale: 1, opacity: 1, rotate: 0, filter: 'blur(0px)' } : { scale: 4.5, opacity: 0 }}
        transition={reduced ? fade : { type: 'spring', stiffness: 380, damping: 17 }}
      >
        <ShowCrest team={asTeam(team)} paint={paint} className="rf-crest rf-crest-champ rd-display" monogram={monogram(team.name)} />
        {!reduced && past(beat.at.slam) && fresh(beat.at.slam) && <i className="po-shock rf-shock rf-shock-big" />}
      </motion.div>
      <div className="rf-champ-word rd-display">
        {past(beat.at.word) &&
          [...'Champions'].map((ch, i) => (
            <motion.span
              key={i}
              className="rf-letter"
              initial={fresh(beat.at.word) ? (reduced ? { opacity: 0 } : { opacity: 0, y: '-1.2em', scale: 2.2, rotate: (rand(i, 3) - 0.5) * 40 }) : false}
              animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }}
              transition={reduced ? fade : { type: 'spring', stiffness: 700, damping: 22, delay: i * 0.055 }}
            >
              {ch}
            </motion.span>
          ))}
      </div>
      <AnimatePresence>
        {past(beat.at.name) && (
          <motion.div
            key="name"
            className="rf-champ-name rd-display"
            initial={fresh(beat.at.name) ? (reduced ? { opacity: 0 } : { opacity: 0, letterSpacing: '0.5em', scale: 1.2 }) : false}
            animate={{ opacity: 1, letterSpacing: '0.02em', scale: 1 }}
            transition={reduced ? fade : { duration: 0.6, ease: [0.2, 0.9, 0.1, 1] }}
          >
            {team.name}
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {line && beat.at.score !== undefined && past(beat.at.score) && (
          <motion.div key="line" className="rf-champ-line rd-label" initial={fresh(beat.at.score) ? { opacity: 0, y: 12 } : false} animate={{ opacity: 1, y: 0 }} transition={fade}>
            {line}
          </motion.div>
        )}
        {line && reduced && past(beat.at.name) && (
          <motion.div key="line-r" className="rf-champ-line rd-label" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={fade}>
            {line}
          </motion.div>
        )}
      </AnimatePresence>
      {mine && past(beat.at.name) && <div className="dr-mine rd-display rf-champ-mine">Your team</div>}
    </div>
  );
};

/* ------------------------------------------------------------------ 8. the squad */

/** Team-photo rows: one row up to 6 (phone 4 a row), else two (back row first, captain centre front). */
function photoRows(n: number, phone: boolean): number[][] {
  if (n === 0) return [];
  const idx = Array.from({ length: n }, (_, i) => i);
  const perRow = phone ? 4 : 7;
  if (n <= (phone ? 4 : 6)) return [centreLast(idx)];
  const rowsN = Math.ceil(n / perRow);
  const size = Math.ceil(n / rowsN);
  // The captain (last index) stands in the front (last) row, the others share the rows evenly.
  const front = Math.min(size, n);
  const back = idx.slice(0, n - front);
  const rows: number[][] = [];
  const backRows = rowsN - 1;
  for (let r = 0, from = 0; r < backRows; r++) {
    const take = Math.ceil((back.length - from) / (backRows - r));
    rows.push(back.slice(from, from + take));
    from += take;
  }
  rows.push(centreLast(idx.slice(n - front)));
  return rows;
}

/** Puts the last index (the captain) in the middle of the row. */
function centreLast(row: number[]): number[] {
  if (row.length < 2) return row;
  const cap = row[row.length - 1];
  const others = row.slice(0, -1);
  const mid = Math.floor(others.length / 2);
  return [...others.slice(0, mid), cap, ...others.slice(mid)];
}

const SquadBeat: React.FC<{ ctx: BeatCtx; squad: RoadSquadPlayer[] }> = ({ ctx, squad }) => {
  const { beat, lt, fresh, past, reduced, team, paint, variant, mine } = ctx;
  const n = squad.length;
  const phone = variant === 'phone';
  const rows = photoRows(n, phone);
  const landedAt = (i: number) => (i === n - 1 ? beat.at.captain + 420 : beat.at.cards + i * CARD_MS + 420);
  const flyAt = (i: number) => landedAt(i) - 420;
  const photo = past(beat.at.photo);
  const perRow = Math.max(1, ...rows.map(r => r.length));
  return (
    <div className="rf-squad" style={{ '--rf-cols': perRow, '--rf-rows': rows.length } as React.CSSProperties} data-photo={photo ? '' : undefined}>
      <motion.header
        className="rf-squad-head"
        initial={fresh(0) ? (reduced ? { opacity: 0 } : { opacity: 0, y: -30 }) : false}
        animate={{ opacity: 1, y: 0 }}
        transition={reduced ? fade : spring}
      >
        <ShowCrest team={asTeam(team)} paint={paint} className="rf-crest rf-crest-head rd-display" monogram={monogram(team.name)} />
        <div>
          <div className="rd-label rf-squad-tag">{mine ? 'Your champions' : 'The champions'}</div>
          <div className="rf-squad-name rd-display">{team.name}</div>
        </div>
      </motion.header>
      <div className="rf-photo">
        {rows.map((row, r) => (
          <div className="rf-photo-row" key={r} data-front={r === rows.length - 1 ? '' : undefined}>
            {row.map(i => {
              const p = squad[i];
              const captain = i === n - 1 && p.captain;
              const shown = reduced ? past(beat.at.cards) : lt >= flyAt(i);
              return (
                <div className="rf-slot" key={p.id} data-captain={captain ? '' : undefined}>
                  {shown && <ParadeCard p={p} index={i} captain={captain} fly={!reduced && fresh(flyAt(i))} reduced={reduced} />}
                  {!reduced && fresh(flyAt(i)) && lt >= landedAt(i) && <i className="sr-ring rf-ring" />}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <AnimatePresence>
        {photo && (
          <motion.div
            key="band"
            className="rf-photo-band rd-display"
            initial={fresh(beat.at.photo) && !reduced ? { opacity: 0, y: 40, scaleX: 1.4 } : false}
            animate={{ opacity: 1, y: 0, scaleX: 1 }}
            transition={spring}
          >
            Champions
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const ParadeCard: React.FC<{ p: RoadSquadPlayer; index: number; captain: boolean; fly: boolean; reduced: boolean }> = ({ p, index, captain, fly, reduced }) => {
  const { first, last } = splitName(p.full_name);
  const r1 = rand(index, 41);
  const r2 = rand(index, 42);
  const ang = r1 * Math.PI * 2;
  const initial = !fly
    ? reduced
      ? { opacity: 0 }
      : false
    : {
        x: `${Math.cos(ang) * (80 + r2 * 30)}vw`,
        y: `${Math.sin(ang) * (60 + r2 * 30)}vh`,
        rotateY: (r2 > 0.5 ? 1 : -1) * 540,
        rotateZ: (r1 - 0.5) * 120,
        scale: captain ? 3.4 : 2.6,
        opacity: 0,
      };
  const pos = p.position ? POS[p.position] ?? p.position : null;
  return (
    <motion.div
      className="rf-card"
      data-captain={captain ? '' : undefined}
      initial={initial}
      animate={{ x: 0, y: 0, rotateY: 0, rotateZ: 0, scale: 1, opacity: 1 }}
      transition={reduced ? fade : { duration: 0.42, ease: [0.5, 0.05, 0.9, 0.45] }}
    >
      <PlayerPhoto player={asPlayer(p)} className="rf-card-photo" />
      {pos && <span className="rf-card-pos rd-display">{pos}</span>}
      {captain && <span className="rf-card-cap rd-display">C</span>}
      <div className="rf-card-name">
        {first && <span className="rf-card-first">{p.nickname || first}</span>}
        <span className="rf-card-last rd-display" style={last.length > 7 ? ({ fontSize: `${((1.4 * 7.5) / last.length).toFixed(2)}em` } as React.CSSProperties) : undefined}>
          {last}
        </span>
      </div>
      {captain && <span className="rf-card-ribbon rd-label">Captain</span>}
    </motion.div>
  );
};

/* ------------------------------------------------------------------ the rail */

const Rail: React.FC<{ stops: ReturnType<typeof roadStops>; beatIndex: number; past: (m: number) => boolean; beat: Beat; reduced: boolean }> = ({
  stops,
  beatIndex,
  beat,
  past,
  reduced,
}) => {
  if (!stops.length) return null;
  const doneUpTo = (s: (typeof stops)[number]) => {
    if (s.beat < beatIndex) return true;
    if (s.beat > beatIndex) return false;
    // The current stop shows its result once the beat's verdict landed.
    const v = beat.at.stamp ?? beat.at.slot ?? beat.at.verdict ?? beat.at.whistle;
    return v !== undefined && past(v);
  };
  const cur = Math.max(0, stops.findIndex(s => s.beat === beatIndex));
  const fill = stops.length > 1 ? (Math.max(0, stops.findIndex(s => s.beat >= beatIndex)) / (stops.length - 1)) * 100 : 100;
  return (
    <motion.nav
      className="rf-rail"
      aria-label="The road"
      initial={{ opacity: 0, y: 30 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 30, transition: { duration: 0.25 } }}
      transition={reduced ? fade : { duration: 0.4 }}
    >
      <div className="rf-rail-line">
        <motion.i initial={false} animate={{ width: `${fill}%` }} transition={{ duration: reduced ? 0.2 : 0.6, ease: 'easeOut' }} />
      </div>
      <ol>
        {stops.map((s, i) => {
          const done = doneUpTo(s);
          return (
            <li key={s.key} data-now={i === cur && s.beat === beatIndex ? '' : undefined} data-done={done ? '' : undefined} data-result={done ? s.result : undefined} data-kind={s.kind}>
              <span className="rf-stop rd-display">{done && s.result ? s.result : ''}</span>
              <span className="rf-stop-label rd-label">{s.label}</span>
            </li>
          );
        })}
      </ol>
    </motion.nav>
  );
};

/* ------------------------------------------------------------------ particles */

const Sparks: React.FC = () => (
  <div className="rd-sparks" data-mode="out" aria-hidden>
    {Array.from({ length: 28 }, (_, i) => {
      const r1 = rand(i, 2);
      const r2 = rand(i, 3);
      const style = {
        '--a': `${(i / 28) * 360 + r1 * 12}deg`,
        '--r': `${30 + r2 * 40}vmin`,
        '--s': `${4 + Math.round(r1 * 8)}px`,
        '--d': `${0.7 + r2 * 0.7}s`,
        '--delay': `${r2 * 0.06}s`,
        '--c': i % 3 === 0 ? '#ffffff' : undefined,
      } as React.CSSProperties;
      return <i className="rd-spark" key={i} style={style} />;
    })}
  </div>
);

const Paper: React.FC = () => (
  <div className="tv-paper rf-paper" aria-hidden>
    {Array.from({ length: 44 }, (_, i) => {
      const style = {
        left: `${rand(i, 11) * 100}%`,
        '--d': `${4 + rand(i, 12) * 4}s`,
        '--delay': `${-rand(i, 13) * 8}s`,
        '--sway': `${(rand(i, 14) - 0.5) * 16}vw`,
        '--spin': `${(rand(i, 15) - 0.5) * 1440}deg`,
        '--c': i % 3 === 0 ? 'var(--rd-team-2)' : i % 3 === 1 ? 'var(--rd-team)' : '#ffffff',
      } as React.CSSProperties;
      return <i key={i} style={style} />;
    })}
  </div>
);

function fireConfetti(canvas: HTMLCanvasElement | null, paint: TeamPaint, variant: 'stage' | 'phone', kind: 'burst' | 'rain'): void {
  if (!canvas) return;
  try {
    const fire = confetti.create(canvas, { resize: true, useWorker: false, disableForReducedMotion: true });
    const accent = typeof window !== 'undefined' ? getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ffffff' : '#ffffff';
    const colors = [paint.fill, paint.second, '#ffffff', accent];
    const phone = variant === 'phone';
    if (kind === 'burst') {
      const side = (x: number, angle: number) =>
        void fire({ particleCount: phone ? 70 : 140, angle, spread: 65, startVelocity: phone ? 50 : 75, ticks: 300, gravity: 0.9, scalar: phone ? 0.8 : 1.2, colors, origin: { x, y: 0.95 } });
      side(0.05, 62);
      side(0.95, 118);
      window.setTimeout(() => void fire({ particleCount: phone ? 80 : 160, spread: 360, startVelocity: phone ? 32 : 46, ticks: 260, scalar: phone ? 0.8 : 1.1, colors, origin: { x: 0.5, y: 0.42 } }), 380);
      window.setTimeout(() => {
        side(0.15, 70);
        side(0.85, 110);
      }, 1300);
    } else {
      void fire({ particleCount: phone ? 90 : 180, spread: 120, startVelocity: phone ? 30 : 42, angle: 270, ticks: 320, gravity: 0.7, scalar: phone ? 0.8 : 1.1, colors, origin: { x: 0.5, y: -0.05 } });
    }
  } catch {
    /* confetti never breaks the screen */
  }
}

export default SharedRoadToFinal;
