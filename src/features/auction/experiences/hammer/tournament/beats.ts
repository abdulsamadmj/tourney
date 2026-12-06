/**
 * The draw-reveal plumbing this theme's tournament screens share with the shared design
 * (src/features/tournament/live/visuals/DrawReveal.tsx): what a pick says (slot, forced, target
 * board slot) and its beats (timing.ts drawPlan: shake, pick, open, slot, fly, land), the sounds and
 * haptics (visuals/sfx.ts), the crest flight into `[data-draw-slot=target] [data-slot-crest]` and
 * the hit that shakes `[data-tournament-board]`. The look is the theme's own (Reveal.tsx).
 */
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DrawVisualProps, GroupDrawPick, KnockoutDrawPick } from '@/lib/tournament/format/contract';
import { useSfxState } from '@/lib/sfx';
import { setRoundsBusy } from '@/features/auction/rounds/busy';
import { stageClearTimeout, stageTimeout } from '@/features/auction/live/stageClock';
import { DRAW_STEPS, drawAtLeast, drawPlan, type DrawStep } from '@/features/tournament/live/visuals/timing';
import { playDrawStep } from '@/features/tournament/live/visuals/sfx';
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
import type { Team } from '@/types/database.types';
import { asTeam } from '@/features/tournament/live/visuals/shared';

export type { DrawStep };
export { drawAtLeast };

/** Everything a reveal shows about one pick. */
export interface DrawShow {
  kind: 'group' | 'knockout';
  pickKey: string;
  /** The team as the app's Team (missing colours filled in) for the theme's crest helpers. */
  team: Team;
  mine: boolean;
  /** 1-based pick number and the draw's total. */
  number: number;
  total: number;
  /** Balls in the pot when this one was drawn. */
  balls: number;
  /** "Group A" / "Semi-final 1". */
  slotMain: string;
  /** "Position 3" / "Home". */
  slotSub: string;
  /** "Automatically to Group B", "Last place in Group A", "Fixed bracket"... */
  kicker: string | null;
  /** Line under the name: "Pot 2", "Winner Group A". */
  sub: string | null;
  /** `data-draw-slot` of the board slot the crest flies to ("A-3", "SF1-home"). */
  target: string;
  forced: boolean;
  /** Group letter ("A") or tie code ("SF1"). */
  where: string;
  /** Position in the group (1..) or the side. */
  spot: number | 'home' | 'away';
}

/** The pick as a show (null when there is nothing to play: no pick, wrong kind, unknown team). */
export function drawShowOf(kind: 'group' | 'knockout', p: DrawVisualProps): DrawShow | null {
  const { pick, state, teamsById, myTeamId } = p;
  const raw = pick ? teamsById[pick.team_id] : undefined;
  if (!pick || !raw) return null;
  const team = asTeam(raw);
  const mine = Boolean(myTeamId && myTeamId === pick.team_id);
  if (kind === 'group') {
    if (!isGroupDraw(state) || !isGroupPick(pick)) return null;
    const g = pick as GroupDrawPick;
    const info = groupPickInfo(state, g);
    return {
      kind,
      pickKey: drawPickKey(state, g),
      team,
      mine,
      number: info.number,
      total: info.total,
      balls: info.ballsBefore,
      slotMain: `Group ${g.group_name}`,
      slotSub: `Position ${g.position}`,
      kicker: info.forced ? `Automatically to Group ${g.group_name}` : info.forcedPosition ? `Last place in Group ${g.group_name}` : null,
      sub: info.pots > 1 ? `Pot ${info.pot}` : null,
      target: `${g.group_name}-${g.position}`,
      forced: info.forced,
      where: g.group_name,
      spot: g.position,
    };
  }
  if (!isKnockoutDraw(state) || isGroupPick(pick)) return null;
  const k = pick as KnockoutDrawPick;
  const info = knockoutPickInfo(state, k);
  return {
    kind,
    pickKey: drawPickKey(state, k),
    team,
    mine,
    number: info.number,
    total: info.total,
    balls: info.ballsBefore,
    slotMain: tieName(k.tie),
    slotSub: k.side === 'home' ? 'Home' : 'Away',
    kicker: info.fixed ? 'Fixed bracket' : info.forced ? `Automatically to ${tieName(k.tie)}` : null,
    sub: slotText(k.slot),
    target: `${k.tie}-${k.side}`,
    forced: info.forced || info.fixed,
    where: k.tie,
    spot: k.side,
  };
}

/** Nothing to play: report done at once so the reveal queue never blocks. */
export function useSkipWhenEmpty(show: DrawShow | null, onDone?: () => void) {
  const playable = Boolean(show);
  useEffect(() => {
    if (!playable) onDone?.();
  }, [playable]); // eslint-disable-line react-hooks/exhaustive-deps
}

export interface Fly {
  x: number;
  y: number;
  scale: number;
  hit: { left: number; top: number; width: number; height: number } | null;
}

/**
 * The beats of one pick: timers (marks the rounds busy while it plays), sounds and haptics per
 * beat, the flight of `crestRef` into the board slot at `fly`, the board shake at `land`, onDone at
 * the end. Reduced motion: the result at once, a fade to the board (`leaving`).
 */
export function useDrawBeats(show: DrawShow, opts: { variant: 'stage' | 'phone'; reduced: boolean; onDone?: () => void }) {
  const { variant, reduced } = opts;
  const { pickKey, forced, mine, target } = show;
  const [step, setStep] = useState<DrawStep>(reduced ? 'slot' : 'shake');
  const [fly, setFly] = useState<Fly | null>(null);
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(opts.onDone);
  doneRef.current = opts.onDone;
  const crestRef = useRef<HTMLDivElement>(null);
  const { on: sound } = useSfxState();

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

  useEffect(() => {
    if (reduced && step !== 'slot' && step !== 'land') return;
    playDrawStep(reduced && step === 'slot' ? 'open' : step, pickKey, { sound, vibrate: variant === 'phone', mine, forced });
  }, [step, pickKey, sound, variant, mine, forced, reduced]);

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
      scale: Math.max(0.05, size / Math.max(1, Math.max(b.width, b.height))),
      hit: slot ? (({ left, top, width, height }) => ({ left, top, width, height }))(slot.getBoundingClientRect()) : null,
    });
  }, [step, target, reduced]);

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

  return { step, at: (s: DrawStep) => drawAtLeast(step, s), fly, leaving, crestRef };
}

/** The motion target of the flying crest (rest, open or in flight). */
export function crestMotion(fly: Fly | null, opened: boolean, reduced: boolean) {
  return {
    animate: fly ? { x: fly.x, y: fly.y, scale: fly.scale, opacity: 1 } : opened ? { x: 0, y: 0, scale: 1, opacity: 1 } : { x: 0, y: 0, scale: 0.4, opacity: 0 },
    transition: fly
      ? { duration: 0.5, ease: [0.55, 0, 0.25, 1] as [number, number, number, number] }
      : reduced
        ? { duration: 0.25 }
        : { type: 'spring' as const, stiffness: 330, damping: 18 },
  };
}

/** The slot outline flash where the crest lands. */
export const HitFlash: React.FC<{ fly: Fly | null; on: boolean; className: string }> = ({ fly, on, className }) =>
  fly?.hit && on
    ? React.createElement('div', {
        className,
        style: { position: 'fixed', left: fly.hit.left, top: fly.hit.top, width: fly.hit.width, height: fly.hit.height },
        'aria-hidden': true,
      })
    : null;
