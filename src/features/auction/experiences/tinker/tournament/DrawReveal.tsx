import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import confetti from 'canvas-confetti';
import { AnimatePresence, motion } from 'motion/react';
import type { DrawVisualProps, GroupDrawPick, KnockoutDrawPick } from '@/lib/tournament/format/contract';
import { useSfxState } from '@/lib/sfx';
import { rand } from '@/features/auction/rounds/shared';
import { setRoundsBusy } from '@/features/auction/rounds/busy';
import { stageClearTimeout, stageTimeout } from '@/features/auction/live/stageClock';
import { DRAW_STEPS, drawAtLeast, drawPlan, type DrawStep } from '@/features/tournament/live/visuals/timing';
import type { TeamLike } from '@/features/tournament/live/visuals/shared';
import {
  drawPickKey,
  groupPickInfo,
  isGroupDraw,
  isGroupPick,
  isKnockoutDraw,
  knockoutPickInfo,
  slotText,
  tieName,
} from '@/features/tournament/live/visuals/model';
import { EASE, EASE_OVER, fillOf, useFitWidth } from '../shared';
import { Sparks } from '../rounds/bits';
import { Hl, TCrest } from './parts';
import { playTinkerDraw } from './sfx';
import '../rounds/rounds.css';
import './tournament.css';

const MAX_TAGS = 8;

interface CoreProps {
  variant: 'stage' | 'phone';
  reducedMotion: boolean;
  onDone?: () => void;
  pickKey: string;
  team: TeamLike;
  mine: boolean;
  /** "group draw" / "knockout draw" (after the TinkerSpace word). */
  what: string;
  /** "pick 3 of 8". */
  label: string;
  /** Tags in the tray when this one was drawn. */
  balls: number;
  /** The label-maker strip: "Group A", "Position 3". */
  slotMain: string;
  slotSub: string;
  /** Pink tape over the strip: "automatically to group b". */
  kicker: string | null;
  /** Mono line under the name ("pot 2", "winner group a"). */
  sub: string | null;
  /** `data-draw-slot` on the board the crest flies to. */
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
 * Tinker draw pick (~4.2 s, the shared drawPlan beats) on the maker's bench: a tray of blank part
 * tags rattles on the graph paper (shake); one tag slides out, grows and is held up with pink tape
 * (pick, suspense ticks); it pops in a solder spark and paper squares, leaving the crest bare on
 * the sheet and the name with the yellow highlighter swiped under it (open); a label maker prints
 * the slot on a black strip, "GROUP A · POSITION 3", with pink tape saying "automatically to ..."
 * for a forced pick (slot); the crest flies along a pen line into its slot on the board, which
 * gets its own highlighter swipe and sparks (fly, land). Reduced motion: crest, name and strip at
 * once, held, then the board.
 */
export const TinkerDrawCore: React.FC<CoreProps> = props => {
  const { variant, reducedMotion: reduced, pickKey, team, mine, what, label, balls, slotMain, slotSub, kicker, sub, target, forced } = props;
  const phone = variant === 'phone';
  const [step, setStep] = useState<DrawStep>(reduced ? 'slot' : 'shake');
  const [fly, setFly] = useState<Fly | null>(null);
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(props.onDone);
  doneRef.current = props.onDone;
  const crestRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { on: sound } = useSfxState();
  const fill = fillOf({ name: team.name, primary_color: team.primary_color || '#4B5563', secondary_color: team.secondary_color || '#FFFFFF' });
  const nameFit = useFitWidth<HTMLDivElement>([team.name, phone]);

  useEffect(() => {
    const plan = drawPlan(reduced, forced);
    const busy = `tkt:${pickKey}`;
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

  useEffect(() => {
    if (reduced && step !== 'slot' && step !== 'land') return;
    playTinkerDraw(reduced && step === 'slot' ? 'open' : step, pickKey, { sound, vibrate: phone, mine, forced });
  }, [step, pickKey, sound, phone, mine, forced, reduced]);

  // The flight: from the crest on the bench to its slot on the board.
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
    const a = anchor.getBoundingClientRect();
    const b = me.getBoundingClientRect();
    const size = Math.max(16, Math.min(a.width, a.height));
    setFly({
      x: a.left + a.width / 2 - (b.left + b.width / 2),
      y: a.top + a.height / 2 - (b.top + b.height / 2),
      scale: Math.max(0.05, size / Math.max(1, b.height)),
      hit: slot ? (({ left, top, width, height }) => ({ left, top, width, height }))(slot.getBoundingClientRect()) : null,
    });
  }, [step, target, reduced]);

  // The hit nudges the board under the show.
  useEffect(() => {
    if (step !== 'land' || reduced) return;
    const board = document.querySelector<HTMLElement>('[data-tournament-board]');
    if (!board) return;
    board.setAttribute('data-hit', '');
    const x = window.setTimeout(() => board.removeAttribute('data-hit'), 460);
    return () => {
      window.clearTimeout(x);
      board.removeAttribute('data-hit');
    };
  }, [step, reduced]);

  // Paper squares as the tag pops.
  const opened = drawAtLeast(step, 'open');
  useEffect(() => {
    if (!opened || reduced || !canvasRef.current) return;
    const fire = confetti.create(canvasRef.current, { resize: true, useWorker: false, disableForReducedMotion: true });
    void fire({
      particleCount: phone ? 60 : 120,
      spread: 160,
      startVelocity: phone ? 30 : 44,
      ticks: 200,
      gravity: 1.05,
      scalar: phone ? 0.8 : 1,
      shapes: ['square'],
      colors: [fill, team.secondary_color || '#000000', '#000000', '#FFE816', '#F79CFF'],
      origin: { x: 0.5, y: phone ? 0.36 : 0.38 },
    });
    return () => fire.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opened]);

  const picked = drawAtLeast(step, 'pick');
  const slotOn = drawAtLeast(step, 'slot');
  const flying = drawAtLeast(step, 'fly');
  const nTags = Math.max(1, Math.min(MAX_TAGS, balls));
  const tray = nTags - (picked ? 1 : 0);
  const fade = { duration: 0.18 };

  return (
    <motion.div
      className="tkr tkr-show tkt-show"
      data-variant={variant}
      data-step={step}
      data-reduced={reduced ? '' : undefined}
      data-fly={flying ? '' : undefined}
      data-mine={mine ? '' : undefined}
      data-forced={forced ? '' : undefined}
      data-draw-reveal=""
      style={{ '--team': fill } as React.CSSProperties}
      initial={{ opacity: 0 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      exit={{ opacity: 0, transition: { duration: 0.2 } }}
      transition={{ duration: 0.2 }}
      role="dialog"
      aria-label={`${what}: ${team.name} to ${slotMain}, ${slotSub}`}
      aria-live="polite"
    >
      <div className="tkt-fade">
        <div className="tkr-grid" aria-hidden />
        <header className="tkr-head">
          <span className="tkr-word">
            TinkerSpace <span>{what}</span>
          </span>
          <span className="tkt-head-r">
            {mine && <span className="tkr-tag tkt-mine">your team</span>}
            <span className="tkr-mono tkr-head-right">{label}</span>
          </span>
        </header>

        {/* the parts tray: blank tags rattling, one per team still in the pot */}
        {!reduced && (
          <div className="tkt-tray" data-on={step === 'shake' ? '' : undefined} data-gone={opened ? '' : undefined} aria-hidden>
            <span className="tkr-mono tkt-tray-label">in the tray · {nTags}</span>
            <div className="tkt-tray-row">
              {Array.from({ length: tray }, (_, i) => (
                <i
                  key={i}
                  className="tkt-tag"
                  style={
                    {
                      '--rot': `${(rand(i, 3) - 0.5) * 14}deg`,
                      '--d': `${0.12 + rand(i, 4) * 0.08}s`,
                      '--delay': `${-rand(i, 5) * 0.2}s`,
                    } as React.CSSProperties
                  }
                >
                  <b>?</b>
                </i>
              ))}
            </div>
            {!phone && (
              <i className="tkr-dim tkr-dim-h tkt-tray-dim">
                <span className="tkr-mono">{nTags} parts</span>
              </i>
            )}
          </div>
        )}
      </div>

      {/* the drawn tag, held up with tape (suspense) */}
      {!reduced && (
        <AnimatePresence>
          {picked && !opened && (
            <motion.div
              key="tag"
              className="tkt-held"
              initial={{ y: phone ? '34vh' : '30vh', scale: 0.4, rotate: 8 }}
              animate={{ y: 0, scale: 1, rotate: [-3, -1.5, -3.5, -2.5] }}
              exit={{ scale: 1.25, opacity: 0, transition: { duration: 0.12 } }}
              transition={{ y: { type: 'spring', stiffness: 260, damping: 20 }, scale: { type: 'spring', stiffness: 260, damping: 20 }, rotate: { duration: 0.6, delay: 0.3 } }}
            >
              <i className="tkr-tape" />
              <span className="tkt-held-q">?</span>
              <span className="tkr-mono tkt-held-no">{label}</span>
            </motion.div>
          )}
        </AnimatePresence>
      )}

      {/* the crest, bare on the sheet; it is what flies */}
      <div className="tkt-hero">
        <motion.div
          ref={crestRef}
          className="tkt-hero-crest"
          initial={false}
          animate={
            fly
              ? { x: fly.x, y: fly.y, scale: fly.scale, opacity: 1, rotate: 0 }
              : opened
                ? { x: 0, y: 0, scale: 1, opacity: 1, rotate: 0 }
                : { x: 0, y: 0, scale: 0.4, opacity: 0, rotate: -8 }
          }
          transition={fly ? { duration: 0.5, ease: [0.55, 0, 0.25, 1] } : reduced ? fade : { duration: 0.36, ease: EASE_OVER }}
        >
          <TCrest team={team} size="var(--tkt-hero)" />
        </motion.div>
        {!reduced && step === 'open' && <Sparks key={`sp-${pickKey}`} count={18} />}
      </div>

      <div className="tkt-fade">
        <div className="tkt-copy">
          <div className="tkt-name" ref={nameFit}>
            {opened && (
              <motion.div
                className="tkt-name-line"
                data-fit-line=""
                initial={reduced ? { opacity: 0 } : { clipPath: 'inset(100% 0% 0% 0%)', y: '20%' }}
                animate={reduced ? { opacity: 1 } : { clipPath: 'inset(-10% -5% -10% -5%)', y: '0%' }}
                transition={reduced ? fade : { duration: 0.27, delay: 0.09, ease: EASE }}
              >
                <Hl delay={0.36} instant={reduced}>
                  {team.name}
                </Hl>
              </motion.div>
            )}
          </div>
          {opened && sub && (
            <motion.div className="tkr-mono tkt-sub" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={reduced ? fade : { duration: 0.18, delay: 0.27 }}>
              {sub}
            </motion.div>
          )}
          <div className="tkt-slotline">
            {slotOn && kicker && (
              <motion.span
                className="tkt-kicker tkr-mono"
                initial={reduced ? { opacity: 0 } : { opacity: 0, rotate: -6, scale: 1.3 }}
                animate={{ opacity: 1, rotate: -2.5, scale: 1 }}
                transition={reduced ? fade : { duration: 0.27, ease: EASE_OVER, delay: 0.18 }}
              >
                {kicker}
              </motion.span>
            )}
            {slotOn && (
              <motion.div
                className="tkt-strip"
                initial={reduced ? { opacity: 0 } : { clipPath: 'inset(0% 100% 0% 0%)' }}
                animate={reduced ? { opacity: 1 } : { clipPath: 'inset(0% 0% 0% 0%)' }}
                transition={reduced ? fade : { duration: 0.32, ease: 'linear' }}
              >
                <span>{slotMain}</span>
                <i aria-hidden>·</i>
                <span>{slotSub}</span>
              </motion.div>
            )}
          </div>
        </div>
      </div>

      {fly?.hit && step === 'land' && (
        <div className="tkt-hit" style={{ left: fly.hit.left, top: fly.hit.top, width: fly.hit.width, height: fly.hit.height }} aria-hidden>
          <i className="tkt-hit-swipe" />
          <Sparks count={14} size="sm" />
        </div>
      )}

      <canvas ref={canvasRef} className="tkr-confetti tkt-confetti" aria-hidden />
    </motion.div>
  );
};

/* ------------------------------------------------------------------ the two draws */

/** Group draw pick: strip "GROUP A · POSITION 3"; forced: "automatically to group b". */
export const TinkerGroupDrawReveal: React.FC<DrawVisualProps> = ({ variant, pick, state, teamsById, myTeamId, reducedMotion, onDone }) => {
  const team = pick ? teamsById[pick.team_id] : undefined;
  const playable = Boolean(pick && team && isGroupDraw(state) && isGroupPick(pick));
  useEffect(() => {
    if (!playable) onDone?.();
  }, [playable]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!playable || !pick || !team || !isGroupDraw(state)) return null;
  const p = pick as GroupDrawPick;
  const info = groupPickInfo(state, p);
  return (
    <TinkerDrawCore
      variant={variant}
      reducedMotion={reducedMotion}
      onDone={onDone}
      pickKey={drawPickKey(state, p)}
      team={team}
      mine={Boolean(myTeamId && myTeamId === p.team_id)}
      what="group draw"
      label={`pick ${info.number} of ${info.total}`}
      balls={info.ballsBefore}
      slotMain={`Group ${p.group_name}`}
      slotSub={`Position ${p.position}`}
      kicker={info.forced ? `automatically to group ${p.group_name.toLowerCase()}` : info.forcedPosition ? `last place in group ${p.group_name.toLowerCase()}` : null}
      sub={info.pots > 1 ? `pot ${info.pot}` : null}
      target={`${p.group_name}-${p.position}`}
      forced={info.forced}
    />
  );
};

/** Knockout draw pick: strip "SEMI-FINAL 1 · HOME", the qualifier's slot under the name. */
export const TinkerKnockoutDrawReveal: React.FC<DrawVisualProps> = ({ variant, pick, state, teamsById, myTeamId, reducedMotion, onDone }) => {
  const team = pick ? teamsById[pick.team_id] : undefined;
  const playable = Boolean(pick && team && isKnockoutDraw(state) && !isGroupPick(pick));
  useEffect(() => {
    if (!playable) onDone?.();
  }, [playable]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!playable || !pick || !team || !isKnockoutDraw(state)) return null;
  const p = pick as KnockoutDrawPick;
  const info = knockoutPickInfo(state, p);
  return (
    <TinkerDrawCore
      variant={variant}
      reducedMotion={reducedMotion}
      onDone={onDone}
      pickKey={drawPickKey(state, p)}
      team={team}
      mine={Boolean(myTeamId && myTeamId === p.team_id)}
      what="knockout draw"
      label={`pick ${info.number} of ${info.total}`}
      balls={info.ballsBefore}
      slotMain={tieName(p.tie)}
      slotSub={p.side === 'home' ? 'Home' : 'Away'}
      kicker={info.fixed ? 'fixed bracket' : info.forced ? `automatically to ${tieName(p.tie).toLowerCase()}` : null}
      sub={slotText(p.slot).toLowerCase()}
      target={`${p.tie}-${p.side}`}
      forced={info.forced || info.fixed}
    />
  );
};
