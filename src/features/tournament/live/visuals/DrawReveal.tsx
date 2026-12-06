import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { DrawVisualProps, GroupDrawPick, KnockoutDrawPick } from '@/lib/tournament/format/contract';
import { useSfxState } from '@/lib/sfx';
import { monogram } from '@/features/auction/live/teamIdentity';
import { ShowCrest, paintOf, rand, useShowInk } from '@/features/auction/rounds/shared';
import { setRoundsBusy } from '@/features/auction/rounds/busy';
import { stageClearTimeout, stageTimeout } from '@/features/auction/live/stageClock';
import '@/features/auction/rounds/rounds.css';
import './tournament.css';
import { DRAW_STEPS, drawAtLeast, drawPlan, type DrawStep } from './timing';
import { playDrawStep } from './sfx';
import { asTeam, type TeamLike } from './shared';
import { drawPickKey, groupPickInfo, isGroupDraw, isGroupPick, isKnockoutDraw, knockoutPickInfo, slotText, tieName } from './model';

const MAX_BALLS = 12;
const SPARKS = 28;

export interface DrawRevealCoreProps {
  variant: 'stage' | 'phone';
  reducedMotion: boolean;
  onDone?: () => void;
  /** Identity of the pick (restarts the show when it changes). */
  pickKey: string;
  team: TeamLike;
  mine: boolean;
  /** "Group draw" / "Knockout draw". */
  tag: string;
  /** "Pick 3 of 8". */
  label: string;
  /** Balls in the pot when this one was drawn. */
  balls: number;
  /** "Group A" / "Semi-final 1". */
  slotMain: string;
  /** "Position 3" / "Home". */
  slotSub: string;
  /** "Automatically to Group B" (forced picks), "Fixed bracket"... shown over the slot. */
  kicker: string | null;
  /** A line under the team name ("Winner Group A", "Pot 2"). */
  sub?: string | null;
  /** `data-draw-slot` of the board slot the crest flies to. */
  target: string;
  forced: boolean;
}

interface Fly {
  x: number;
  y: number;
  scale: number;
  hit: { left: number; top: number; width: number; height: number } | null;
}

/**
 * One draw pick, in the family of the pack opening (~4.2 s): the pot shakes and the balls tumble, a
 * ball rises out and is held (suspense ticks), it splits open on the team's crest and name in a
 * flood of its colours, the slot stamps in ("GROUP A · POSITION 3"), then the crest flies into its
 * slot on the board underneath (`[data-draw-slot=target]`) with a hit: flash, ring, board shake,
 * SFX, haptics on the captain's phone (strong for their own team). Reduced motion: the result at
 * once, then the board. Calls onDone when it has played.
 */
type Box = Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>;

/** The box is (mostly) inside the viewport. */
export function inViewport(r: Box, vw = window.innerWidth, vh = window.innerHeight): boolean {
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  return r.width > 0 && r.height > 0 && cx >= 0 && cx <= vw && cy >= 0 && cy <= vh;
}

/** A box of `size`'s dimensions centred on the part of `board` inside the viewport. */
export function visibleCentre(board: Box, size: Box, vw = window.innerWidth, vh = window.innerHeight): Box {
  const left = Math.max(0, board.left);
  const top = Math.max(0, board.top);
  const right = Math.min(vw, board.left + board.width);
  const bottom = Math.min(vh, board.top + board.height);
  const cx = right > left ? (left + right) / 2 : vw / 2;
  const cy = bottom > top ? (top + bottom) / 2 : vh / 2;
  return { left: cx - size.width / 2, top: cy - size.height / 2, width: size.width, height: size.height };
}

export const DrawRevealCore: React.FC<DrawRevealCoreProps> = props => {
  const { variant, reducedMotion: reduced, pickKey, team, mine, tag, label, balls, slotMain, slotSub, kicker, sub, target, forced } = props;
  const [step, setStep] = useState<DrawStep>(reduced ? 'slot' : 'shake');
  const [fly, setFly] = useState<Fly | null>(null);
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(props.onDone);
  doneRef.current = props.onDone;
  const crestRef = useRef<HTMLDivElement>(null);
  const { on: sound } = useSfxState();
  const { dark, light } = useShowInk();
  const t = asTeam(team);
  const paint = paintOf(t, dark);

  useEffect(() => {
    const plan = drawPlan(reduced, forced);
    const busy = `dr:${pickKey}`;
    setRoundsBusy(busy, true);
    setStep(reduced ? 'slot' : 'shake');
    setFly(null);
    setLeaving(false);
    const timers = DRAW_STEPS.filter(s => plan.at[s] > 0).map(s => stageTimeout(() => setStep(s), plan.at[s]));
    timers.push(
      stageTimeout(() => {
        setRoundsBusy(busy, false);
        doneRef.current?.();
      }, plan.end),
    );
    return () => {
      timers.forEach(x => stageClearTimeout(x));
      setRoundsBusy(busy, false);
    };
  }, [pickKey, reduced, forced]);

  // Sounds and haptics per beat.
  useEffect(() => {
    if (reduced && step !== 'slot' && step !== 'land') return;
    playDrawStep(reduced && step === 'slot' ? 'open' : step, pickKey, {
      sound,
      vibrate: variant === 'phone',
      mine,
      forced,
    });
  }, [step, pickKey, sound, variant, mine, forced, reduced]);

  // While the show still covers the board, bring the target slot into view (the phone board
  // scrolls): the crest then flies to a slot the viewer can see, and the board is left showing it.
  useEffect(() => {
    if (step !== 'slot' && !(reduced && step === 'fly')) return;
    const slot = document.querySelector<HTMLElement>(`[data-draw-slot="${CSS.escape(target)}"]`);
    if (slot && !inViewport(slot.getBoundingClientRect())) slot.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' as ScrollBehavior });
  }, [step, target, reduced]);

  // The flight: from the crest's place on the show to its slot on the board (or, when the slot
  // still cannot be seen, to the middle of the visible board).
  useLayoutEffect(() => {
    if (reduced) {
      if (drawAtLeast(step, 'fly')) setLeaving(true);
      return;
    }
    if (step !== 'fly') return;
    const slot = document.querySelector<HTMLElement>(`[data-draw-slot="${CSS.escape(target)}"]`);
    const anchor = slot?.querySelector<HTMLElement>('[data-slot-crest]') ?? slot;
    const me = crestRef.current;
    if (!anchor || !me) {
      setFly({ x: 0, y: 0, scale: 0.2, hit: null });
      return;
    }
    const b = me.getBoundingClientRect();
    const seen = inViewport(anchor.getBoundingClientRect());
    const board = document.querySelector<HTMLElement>('[data-tournament-board]');
    const a = seen || !board ? anchor.getBoundingClientRect() : visibleCentre(board.getBoundingClientRect(), anchor.getBoundingClientRect());
    const size = Math.max(16, Math.min(a.width, a.height));
    setFly({
      x: a.left + a.width / 2 - (b.left + b.width / 2),
      y: a.top + a.height / 2 - (b.top + b.height / 2),
      scale: Math.max(0.05, size / Math.max(1, b.height)),
      hit: slot && seen ? (({ left, top, width, height }) => ({ left, top, width, height }))(slot.getBoundingClientRect()) : null,
    });
  }, [step, target, reduced]);

  // The hit shakes the board under the show.
  useEffect(() => {
    if (step !== 'land' || reduced) return;
    const board = document.querySelector<HTMLElement>('[data-tournament-board]');
    if (!board) return;
    board.setAttribute('data-hit', '');
    const x = window.setTimeout(() => board.removeAttribute('data-hit'), 520);
    return () => {
      window.clearTimeout(x);
      board.removeAttribute('data-hit');
    };
  }, [step, reduced]);

  const opened = drawAtLeast(step, 'open');
  const flying = drawAtLeast(step, 'fly');
  const nBalls = Math.max(1, Math.min(MAX_BALLS, balls));
  const style = {
    '--rd-dark': dark,
    '--rd-light': light,
    '--rd-team': paint.fill,
    '--rd-team-2': paint.second,
    '--rd-team-ink': paint.ink,
    ...(opened ? { '--rd-glow': paint.second } : {}),
  } as React.CSSProperties;

  return (
    <motion.div
      className="rd-show dr-root"
      style={style}
      data-variant={variant}
      data-step={step}
      data-reduced={reduced ? '' : undefined}
      data-fly={flying ? '' : undefined}
      data-mine={mine ? '' : undefined}
      data-forced={forced ? '' : undefined}
      data-draw-reveal=""
      initial={{ opacity: 0 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      exit={{ opacity: 0, transition: { duration: 0.25 } }}
      transition={{ duration: reduced ? 0.25 : 0.3 }}
      role="dialog"
      aria-label={`${tag}: ${team.name} to ${slotMain}, ${slotSub}`}
      aria-live="polite"
    >
      <div className="dr-scene">
        <div className="dr-fade">
          <div className="rd-layer rd-vignette" />
          <motion.div className="rd-layer dr-flood" initial={false} animate={{ opacity: opened ? 1 : 0 }} transition={{ duration: opened ? 0.45 : 0.2 }} />
          <div className="rd-layer dr-rays" />

          <header className="po-head dr-head">
            <span className="rd-tag rd-display">{tag}</span>
            <span className="po-label rd-display">{label}</span>
            {mine && <span className="dr-mine rd-display">Your team</span>}
          </header>

          {!reduced && (
            <div className="dr-bowl" data-on={step === 'shake' ? '' : undefined} data-gone={opened ? '' : undefined} aria-hidden>
              <div className="dr-glass" />
              {Array.from({ length: nBalls - (drawAtLeast(step, 'pick') ? 1 : 0) }, (_, i) => {
                const ang = rand(i, 4) * Math.PI * 2;
                const r = Math.sqrt(rand(i, 5)) * 30;
                const s = {
                  left: `${50 + Math.cos(ang) * r}%`,
                  top: `${58 + Math.sin(ang) * r * 0.7}%`,
                  '--d': `${0.28 + rand(i, 6) * 0.25}s`,
                  '--delay': `${-rand(i, 7)}s`,
                  '--tx': `${(rand(i, 8) - 0.5) * 60}%`,
                  '--ty': `${-30 - rand(i, 9) * 50}%`,
                  '--rot': `${(rand(i, 10) - 0.5) * 540}deg`,
                } as React.CSSProperties;
                return <i className="dr-ball dr-ball-sm" key={i} style={s} />;
              })}
            </div>
          )}
        </div>

        <div className="dr-hero">
          {!reduced && (
            <AnimatePresence>
              {drawAtLeast(step, 'pick') && !opened && (
                <motion.div
                  key="ball"
                  className="dr-held"
                  initial={{
                    y: variant === 'phone' ? '45vh' : '34vh',
                    scale: 0.32,
                    rotate: -90,
                  }}
                  animate={{ y: 0, scale: 1, rotate: 0 }}
                  exit={{ opacity: 0, transition: { duration: 0.05 } }}
                  transition={{ type: 'spring', stiffness: 210, damping: 18 }}
                >
                  <div className="dr-ball dr-ball-hero">
                    <span className="dr-ball-q rd-display">?</span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          )}
          {!reduced && opened && (
            <>
              <div className="dr-half dr-half-top" key={`top-${pickKey}`} />
              <div className="dr-half dr-half-bot" key={`bot-${pickKey}`} />
              {step === 'open' && <Sparks />}
              <div className="po-shock dr-shock" key={`shock-${pickKey}`} />
            </>
          )}
          <motion.div
            ref={crestRef}
            className="dr-crest-wrap"
            initial={false}
            animate={
              fly
                ? { x: fly.x, y: fly.y, scale: fly.scale, opacity: 1 }
                : opened
                  ? { x: 0, y: 0, scale: 1, opacity: 1 }
                  : { x: 0, y: 0, scale: 0.25, opacity: 0 }
            }
            transition={fly ? { duration: 0.5, ease: [0.55, 0, 0.25, 1] } : reduced ? { duration: 0.25 } : { type: 'spring', stiffness: 330, damping: 17 }}
          >
            <ShowCrest team={t} paint={paint} className="dr-crest rd-display" monogram={monogram(team.name)} />
          </motion.div>
        </div>

        <div className="dr-fade">
          <div className="dr-copy">
            <AnimatePresence>
              {opened && (
                <motion.div
                  key="name"
                  className="dr-name rd-display"
                  initial={reduced ? { opacity: 0 } : { opacity: 0, y: 30, scale: 1.25 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={reduced ? { duration: 0.25 } : { type: 'spring', stiffness: 420, damping: 24 }}
                >
                  {team.name}
                </motion.div>
              )}
            </AnimatePresence>
            {opened && sub && <div className="dr-sub rd-label">{sub}</div>}
            <AnimatePresence>
              {drawAtLeast(step, 'slot') && (
                <motion.div
                  key="slot"
                  className="dr-slot"
                  initial={reduced ? { opacity: 0 } : { opacity: 0, y: 50, scaleX: 1.6 }}
                  animate={{ opacity: 1, y: 0, scaleX: 1 }}
                  transition={reduced ? { duration: 0.25 } : { type: 'spring', stiffness: 520, damping: 26 }}
                >
                  {kicker && <div className="dr-kicker rd-label">{kicker}</div>}
                  <div className="dr-slot-plate rd-display">
                    <span>{slotMain}</span>
                    <i aria-hidden>·</i>
                    <span>{slotSub}</span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {!reduced && step === 'open' && <div className="rd-flash" key={`flash-${pickKey}`} />}
        </div>
      </div>

      {fly?.hit && step === 'land' && (
        <div
          className="dr-hit"
          style={
            {
              left: fly.hit.left,
              top: fly.hit.top,
              width: fly.hit.width,
              height: fly.hit.height,
            } as React.CSSProperties
          }
          aria-hidden
        />
      )}
    </motion.div>
  );
};

const Sparks: React.FC = () => (
  <div className="rd-sparks" data-mode="out" aria-hidden>
    {Array.from({ length: SPARKS }, (_, i) => {
      const r1 = rand(i, 2);
      const r2 = rand(i, 3);
      const style = {
        '--a': `${(i / SPARKS) * 360 + r1 * 12}deg`,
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

/* ------------------------------------------------------------------ the two draws */

/** Group draw pick: "GROUP A · POSITION 3", forced: "AUTOMATICALLY TO GROUP B". */
export const GroupDrawReveal: React.FC<DrawVisualProps> = ({ variant, pick, state, teamsById, myTeamId, reducedMotion, onDone }) => {
  const team = pick ? teamsById[pick.team_id] : undefined;
  // Nothing to play (no pick, wrong kind, unknown team): done at once so the queue never blocks.
  const playable = Boolean(pick && team && isGroupDraw(state) && isGroupPick(pick));
  useEffect(() => {
    if (!playable) onDone?.();
  }, [playable]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!playable || !pick || !team || !isGroupDraw(state)) return null;
  const p = pick as GroupDrawPick;
  const info = groupPickInfo(state, p);
  return (
    <DrawRevealCore
      variant={variant}
      reducedMotion={reducedMotion}
      onDone={onDone}
      pickKey={drawPickKey(state, p)}
      team={team}
      mine={Boolean(myTeamId && myTeamId === p.team_id)}
      tag="Group draw"
      label={`Pick ${info.number} of ${info.total}`}
      balls={info.ballsBefore}
      slotMain={`Group ${p.group_name}`}
      slotSub={`Position ${p.position}`}
      kicker={info.forced ? `Automatically to Group ${p.group_name}` : info.forcedPosition ? `Last place in Group ${p.group_name}` : null}
      sub={info.pots > 1 ? `Pot ${info.pot}` : null}
      target={`${p.group_name}-${p.position}`}
      forced={info.forced}
    />
  );
};

/** Knockout draw pick: "SEMI-FINAL 1 · HOME", the qualifier's slot under the name ("Winner Group A"). */
export const KnockoutDrawReveal: React.FC<DrawVisualProps> = ({ variant, pick, state, teamsById, myTeamId, reducedMotion, onDone }) => {
  const team = pick ? teamsById[pick.team_id] : undefined;
  const playable = Boolean(pick && team && isKnockoutDraw(state) && !isGroupPick(pick));
  useEffect(() => {
    if (!playable) onDone?.();
  }, [playable]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!playable || !pick || !team || !isKnockoutDraw(state)) return null;
  const p = pick as KnockoutDrawPick;
  const info = knockoutPickInfo(state, p);
  const side = p.side === 'home' ? 'Home' : 'Away';
  return (
    <DrawRevealCore
      variant={variant}
      reducedMotion={reducedMotion}
      onDone={onDone}
      pickKey={drawPickKey(state, p)}
      team={team}
      mine={Boolean(myTeamId && myTeamId === p.team_id)}
      tag="Knockout draw"
      label={`Pick ${info.number} of ${info.total}`}
      balls={info.ballsBefore}
      slotMain={tieName(p.tie)}
      slotSub={side}
      kicker={info.fixed ? 'Fixed bracket' : info.forced ? `Automatically to ${tieName(p.tie)}` : null}
      sub={slotText(p.slot)}
      target={`${p.tie}-${p.side}`}
      forced={info.forced || info.fixed}
    />
  );
};
