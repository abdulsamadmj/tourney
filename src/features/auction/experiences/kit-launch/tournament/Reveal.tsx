import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { DrawVisualProps, GroupDrawPick, KnockoutDrawPick } from '@/lib/tournament/format/contract';
import { useSfxState } from '@/lib/sfx';
import { rand } from '@/features/auction/rounds/shared';
import { setRoundsBusy } from '@/features/auction/rounds/busy';
import { stageClearTimeout, stageTimeout } from '@/features/auction/live/stageClock';
import { DRAW_STEPS, drawAtLeast, drawPlan, type DrawStep } from '@/features/tournament/live/visuals/timing';
import { asTeam, type TeamLike } from '@/features/tournament/live/visuals/shared';
import { drawPickKey, groupPickInfo, isGroupDraw, isGroupPick, isKnockoutDraw, knockoutPickInfo, slotText, tieName } from '@/features/tournament/live/visuals/model';
import { Crest, EASE, EASE_IN, OPEN, PUNCH, SHUT, fillOf, inkOn, pad2 } from '../shared';
import { Hanger, Shirt } from '../rounds/Shirt';
import { playKitDrawStep } from './sfx';
import '../rounds/rounds.css';
import './tournament.css';

const MAX_RAIL = 10;

export interface KitDrawShowProps {
  variant: 'stage' | 'phone';
  reducedMotion: boolean;
  onDone?: () => void;
  pickKey: string;
  team: TeamLike;
  mine: boolean;
  /** "Group draw" / "Knockout draw". */
  tag: string;
  number: number;
  total: number;
  /** Kits on the rail when this one was drawn. */
  balls: number;
  /** "Group A" / "Semi-final 1". */
  slotMain: string;
  /** "Position 3" / "Home". */
  slotSub: string;
  /** Swing tag on the shirt once the slot is drawn: ["Group A", "No. 3"]. */
  tag2: [string, string];
  /** "Automatically to Group B" (forced), "Fixed bracket". */
  kicker: string | null;
  /** Under the name ("Pot 2", "Winner Group A"). */
  sub?: string | null;
  /** `data-draw-slot` of the board slot the crest flies into. */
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
 * Kit Launch draw pick, a product launch in the studio (same beats as the shared draw, ~4 s):
 * the rail of unbranded sample kits rattles; the lights go down and one kit drops onto its hanger
 * under the spots, its swing tag a question mark, while the poster's enormous ultramarine number
 * counts the pick; the flashbulbs pop, the shirt is dyed in the club's colours from the hem up and
 * the poster cuts to the crest and the name; the ultramarine slot band shutters open ("Group A ·
 * Position 3", or the red "Automatically to ..." block for a forced pick) and the tag reads it;
 * then the crest flies into its slot on the board with a hit. Reduced motion: the finished poster,
 * held, then the board.
 */
export const KitDrawShow: React.FC<KitDrawShowProps> = props => {
  const { variant, reducedMotion: reduced, pickKey, team, mine, tag, number, total, balls, slotMain, slotSub, tag2, kicker, sub, target, forced } = props;
  const [step, setStep] = useState<DrawStep>(reduced ? 'slot' : 'shake');
  const [fly, setFly] = useState<Fly | null>(null);
  const [leaving, setLeaving] = useState(false);
  const doneRef = useRef(props.onDone);
  doneRef.current = props.onDone;
  const crestRef = useRef<HTMLDivElement>(null);
  const { on: sound } = useSfxState();
  const t = asTeam(team);
  const fill = fillOf(t);
  const ink = inkOn(fill);
  const phone = variant === 'phone';

  useEffect(() => {
    const plan = drawPlan(reduced, forced);
    const busy = `kld:${pickKey}`;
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
    playKitDrawStep(reduced && step === 'slot' ? 'open' : step, pickKey, { sound, vibrate: phone, mine, forced });
  }, [step, pickKey, sound, phone, mine, forced, reduced]);

  // The flight: from the crest on the poster to its slot on the board (`[data-draw-slot]`).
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

  const picked = drawAtLeast(step, 'pick');
  const opened = drawAtLeast(step, 'open');
  const slotted = drawAtLeast(step, 'slot');
  const flying = drawAtLeast(step, 'fly');
  const lightsDown = picked && !opened;
  const rail = Math.max(1, Math.min(MAX_RAIL, balls)) - (picked ? 1 : 0);
  const fade = { duration: 0.25 };
  const punch = (delay = 0) =>
    reduced
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { ...fade, delay } }
      : { initial: { opacity: 0, scale: PUNCH }, animate: { opacity: 1, scale: 1 }, transition: { duration: 0.12, ease: EASE, delay } };
  const shutter = (delay = 0) =>
    reduced
      ? { initial: { opacity: 0 }, animate: { opacity: 1 }, transition: { ...fade, delay } }
      : { initial: { clipPath: SHUT }, animate: { clipPath: OPEN }, transition: { duration: 0.16, ease: EASE, delay } };

  return (
    <motion.div
      className="klt-show"
      style={{ '--klr-team': fill, '--klr-team-ink': ink } as React.CSSProperties}
      data-variant={variant}
      data-step={step}
      data-lights={lightsDown ? 'down' : undefined}
      data-reduced={reduced ? '' : undefined}
      data-fly={flying ? '' : undefined}
      data-mine={mine ? '' : undefined}
      data-forced={forced ? '' : undefined}
      data-draw-reveal=""
      initial={{ opacity: 0 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      exit={{ opacity: 0, transition: { duration: 0.25 } }}
      transition={{ duration: reduced ? 0.25 : 0.15 }}
      role="dialog"
      aria-label={`${tag}: ${team.name} to ${slotMain}, ${slotSub}`}
      aria-live="polite"
    >
      {/* the set: the rail of sample kits, the hero kit on its hanger */}
      <div className="klt-set klt-f">
        <div className="klr-cyc" />
        <div className="klr-dim" />
        <div className="klr-spot klr-spot-a" />
        <div className="klr-spot klr-spot-b" />
        {opened && <div className="klt-set-dye" />}

        {!reduced && (
          <div className="klt-rail" data-on={step === 'shake' ? '' : undefined} data-away={opened ? '' : undefined} aria-hidden>
            <i className="klt-rail-bar" />
            <div className="klt-rail-kits">
              {Array.from({ length: rail }, (_, i) => (
                <span
                  className="klt-rail-kit"
                  key={i}
                  style={{ '--d': `${0.32 + rand(i, 6) * 0.2}s`, '--delay': `${-rand(i, 7)}s`, '--sw': `${4 + rand(i, 8) * 6}deg` } as React.CSSProperties}
                >
                  <Hanger className="klt-rail-hanger" />
                  <Shirt team={null} face="front" className="klt-rail-shirt" />
                </span>
              ))}
            </div>
          </div>
        )}

        {(picked || reduced) && (
          <motion.div
            className="klt-rig"
            initial={reduced ? { opacity: 0 } : { y: '-80vh', rotate: 0 }}
            animate={reduced ? { opacity: 1 } : { y: 0, rotate: [0, 0, 5, -3, 1.4, 0] }}
            transition={reduced ? fade : { y: { type: 'spring', stiffness: 260, damping: 22 }, rotate: { duration: 1.6, times: [0, 0.2, 0.38, 0.56, 0.76, 1] } }}
          >
            <Hanger className="klt-rig-hanger" />
            <div className="klt-rig-shirt">
              <Shirt team={null} face="front" className="klt-rig-svg" />
              <div className="klt-rig-dye" style={{ clipPath: opened ? OPEN : 'inset(100% 0% 0% 0%)', transition: reduced ? 'none' : 'clip-path 0.45s cubic-bezier(.2,.8,.2,1)' }}>
                <Shirt team={t} face="front" className="klt-rig-svg" />
              </div>
              <motion.div
                className="klt-tag"
                initial={reduced ? false : { rotate: -40, y: '-30%', opacity: 0 }}
                animate={{ rotate: reduced ? 0 : [-40, 14, -8, 4, 0], y: '0%', opacity: 1 }}
                transition={reduced ? fade : { duration: 0.9, ease: 'easeOut', delay: 0.25 }}
              >
                <i className="klt-tag-string" />
                <div className="klt-tag-card" key={slotted ? 'slot' : 'q'}>
                  {slotted ? (
                    <>
                      <span>{tag2[0]}</span>
                      <b>{tag2[1]}</b>
                    </>
                  ) : (
                    <>
                      <span>Next kit</span>
                      <b>?</b>
                    </>
                  )}
                </div>
              </motion.div>
            </div>
          </motion.div>
        )}
        <div className="klt-floor" />
      </div>

      {/* the poster column */}
      <div className="klt-copy">
        <header className="klt-head klt-f">
          <span className="klr-chipblock">{tag}</span>
          <span className="klr-label">
            Pick {pad2(number)} of {pad2(total)}
          </span>
          {mine && <span className="klt-mine">Your team</span>}
        </header>

        <div className="klt-body">
          <AnimatePresence initial={false}>
            {!opened && (
              <motion.div
                key="num"
                className="klt-num klt-f"
                exit={{ clipPath: SHUT, transition: { duration: 0.1, ease: EASE_IN } }}
                initial={{ clipPath: OPEN }}
                animate={{ clipPath: OPEN }}
              >
                <b data-pulse={picked ? '' : undefined}>{pad2(number)}</b>
                <span className="klr-label">{picked ? 'Into the light' : 'Next kit drop'}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {opened && (
            <div className="klt-reveal">
              <motion.div
                ref={crestRef}
                className="klt-crest-wrap"
                initial={false}
                animate={fly ? { x: fly.x, y: fly.y, scale: fly.scale, opacity: 1 } : { x: 0, y: 0, scale: 1, opacity: 1 }}
                transition={fly ? { duration: 0.5, ease: [0.55, 0, 0.25, 1] } : { duration: 0 }}
              >
                <motion.span className="klt-crest-in" {...punch()}>
                  <Crest team={t} className="klt-crest" />
                </motion.span>
              </motion.div>
              <div className="klt-name-box klt-f">
                <motion.span
                  className="klt-name"
                  {...punch(0.06)}
                  style={{ originX: 0, ['--chars' as string]: Math.max(7, team.name.length) } as React.CSSProperties}
                >
                  {team.name}
                </motion.span>
                {sub && <span className="klt-sub">{sub}</span>}
              </div>
              <AnimatePresence>
                {slotted && (
                  <motion.div key="slot" className="klt-slot klt-f" {...shutter()}>
                    {kicker && <span className="klt-kicker">{kicker}</span>}
                    <span className="klt-plate">
                      <span>{slotMain}</span>
                      <i aria-hidden>·</i>
                      <span>{slotSub}</span>
                    </span>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}
        </div>
      </div>

      {!reduced && step === 'open' && <Flashbulbs key={`bulbs-${pickKey}`} phone={phone} />}

      {fly?.hit && step === 'land' && (
        <div className="klt-hit" style={{ left: fly.hit.left, top: fly.hit.top, width: fly.hit.width, height: fly.hit.height }} aria-hidden />
      )}
    </motion.div>
  );
};

/** Photographers' flashbulbs: a full white pop and a few bursts over the set. */
export const Flashbulbs: React.FC<{ phone: boolean; loop?: boolean }> = ({ phone, loop }) => (
  <div className="klr-bulbs klt-bulbs" data-loop={loop ? '' : undefined} aria-hidden>
    {!loop && <i className="klr-bulb-full" />}
    {Array.from({ length: phone ? 3 : 6 }, (_, i) => (
      <i
        key={i}
        className="klr-bulb"
        style={
          {
            left: `${(phone ? 12 : 50) + rand(i, 51) * (phone ? 76 : 46)}%`,
            top: `${8 + rand(i, 52) * (phone ? 40 : 70)}%`,
            animationDelay: loop ? `${Math.round(rand(i, 53) * 4000)}ms` : `${i * 70 + Math.round(rand(i, 53) * 60)}ms`,
          } as React.CSSProperties
        }
      />
    ))}
  </div>
);

/* ------------------------------------------------------------------ the two draws */

/** Group draw pick: "Group A · Position 3"; forced: "Automatically to Group B". */
export const KitGroupDrawReveal: React.FC<DrawVisualProps> = ({ variant, pick, state, teamsById, myTeamId, reducedMotion, onDone }) => {
  const team = pick ? teamsById[pick.team_id] : undefined;
  const playable = Boolean(pick && team && isGroupDraw(state) && isGroupPick(pick));
  useEffect(() => {
    if (!playable) onDone?.();
  }, [playable]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!playable || !pick || !team || !isGroupDraw(state)) return null;
  const p = pick as GroupDrawPick;
  const info = groupPickInfo(state, p);
  return (
    <KitDrawShow
      variant={variant}
      reducedMotion={reducedMotion}
      onDone={onDone}
      pickKey={drawPickKey(state, p)}
      team={team}
      mine={Boolean(myTeamId && myTeamId === p.team_id)}
      tag="Group draw"
      number={info.number}
      total={info.total}
      balls={info.ballsBefore}
      slotMain={`Group ${p.group_name}`}
      slotSub={`Position ${p.position}`}
      tag2={[`Group ${p.group_name}`, `No. ${p.position}`]}
      kicker={info.forced ? `Automatically to Group ${p.group_name}` : info.forcedPosition ? `Last place in Group ${p.group_name}` : null}
      sub={info.pots > 1 ? `Pot ${info.pot}` : null}
      target={`${p.group_name}-${p.position}`}
      forced={info.forced}
    />
  );
};

/** Knockout draw pick: "Semi-final 1 · Home", the qualifier's slot under the name. */
export const KitKnockoutDrawReveal: React.FC<DrawVisualProps> = ({ variant, pick, state, teamsById, myTeamId, reducedMotion, onDone }) => {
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
    <KitDrawShow
      variant={variant}
      reducedMotion={reducedMotion}
      onDone={onDone}
      pickKey={drawPickKey(state, p)}
      team={team}
      mine={Boolean(myTeamId && myTeamId === p.team_id)}
      tag="Knockout draw"
      number={info.number}
      total={info.total}
      balls={info.ballsBefore}
      slotMain={tieName(p.tie)}
      slotSub={side}
      tag2={[p.tie, side]}
      kicker={info.fixed ? 'Fixed bracket' : info.forced ? `Automatically to ${tieName(p.tie)}` : null}
      sub={slotText(p.slot)}
      target={`${p.tie}-${p.side}`}
      forced={info.forced || info.fixed}
    />
  );
};
