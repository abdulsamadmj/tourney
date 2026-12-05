import React, { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { AnimatePresence, animate, motion } from 'motion/react';
import type { Player, PlayerPosition, TeamMember } from '@/types/database.types';
import type { SquadRevealProps } from '../../../rounds/contract';
import { buildLineup, LINES, type Line } from '../../../rounds/formation';
import { revealMomentAt, revealPlan } from '../../../rounds/timing';
import { setRoundsBusy } from '../../../rounds/busy';
import { sortMembers } from '../../../rounds/SquadReveal';
import { POS_SHORT, rand, useViewport } from '../../../rounds/shared';
import { Crest, EASE, Fit, HalftonePhoto, InkStamp, fillOf, inkOn, pad2, useFitText } from '../shared';
import { splitDecks, stickerTilt, useRevealClock } from './clock';
import { STICKER_ASPECT, fitSheet } from './layout';
import { STAMP_LEAD, playRevealCue, preloadPressRounds } from './sfx';
import { Greek, Print, Roller, SLAM } from './parts';
import './rounds.css';
import { stageClearTimeout, stageTimeout } from '../../../live/stageClock';

type Member = TeamMember & { player?: Player };

const LINE_WORD: Record<Line | 'BENCH', string> = { GK: 'Goalkeeper', DEF: 'Defence', MID: 'Midfield', FWD: 'Attack', BENCH: 'Substitutes' };
const posOf = (m: Member) => (m.player?.position ?? 'ALL_ROUNDER') as PlayerPosition;
const surname = (full: string | null | undefined) => {
  const w = (full ?? '').trim().split(/\s+/).filter(Boolean);
  return w.length > 1 ? w.slice(1).join(' ') : w[0] ?? 'Player';
};

/**
 * Matchday Press squad reveal: the back page.
 *   intro     the back page slides up; the press roller prints the club's name across it and the
 *             riso band "the squad, in full"
 *   players   each player's halftone sticker is tossed in spinning and slapped into its dashed
 *             slot on the drawn pitch (ink shadow collapses, a halftone burst, the page nudges);
 *             the typeset team sheet prints that line as it lands
 *   lockup    SQUAD COMPLETE is rubber-stamped across the team sheet; fanfare and cheer
 * Timed by rounds/timing revealPlan from `startedAt`: late joiners land mid-sequence or on the end
 * state. Reduced motion: fades on the same beats.
 */
export const PressSquadReveal: React.FC<SquadRevealProps> = ({ team, members, variant, playersOnField, label, mine, startedAt, reducedMotion: reduced, sound }) => {
  const phone = variant === 'phone';
  const fill = fillOf(team);
  const ink = inkOn(team);
  const { w: vw, h: vh } = useViewport();
  const lineup = useMemo(() => buildLineup(sortMembers(members), m => m.player?.position, playersOnField), [members, playersOnField]);
  const order = lineup.order;
  const indexOf = useMemo(() => new Map(order.map((m, i) => [m.id, i])), [order]);
  const plan = useMemo(() => revealPlan(order.length, reduced), [order.length, reduced]);
  const { t, mountT } = useRevealClock(startedAt, plan);
  const m = revealMomentAt(plan, t);
  const staticUpTo = plan.impacts.filter(x => x <= mountT + plan.flight).length;
  const nudgeRef = useRef<HTMLDivElement>(null);
  const prevLanded = useRef<number | null>(null);
  const busyKey = `sr:mp:${team.id}:${startedAt}`;
  const cueKey = `${team.id}:${startedAt}`;
  const cue = { sound, vibrate: phone, mine: !!mine };

  useEffect(preloadPressRounds, []);
  useEffect(() => {
    setRoundsBusy(busyKey, t < plan.settled);
    return () => setRoundsBusy(busyKey, false);
  }, [busyKey, t, plan.settled]);
  useEffect(() => {
    if (mountT < plan.introEnd - 300) playRevealCue({ kind: 'intro' }, cueKey, cue);
  }, [cueKey, mountT, plan.introEnd, sound]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (m.flying !== null && m.flying >= staticUpTo && !reduced) playRevealCue({ kind: 'whoosh', i: m.flying }, cueKey, cue);
  }, [m.flying, staticUpTo, cueKey, sound, reduced]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const from = prevLanded.current ?? staticUpTo;
    prevLanded.current = m.landed;
    const n = order.length;
    for (let i = Math.max(from, staticUpTo); i < m.landed; i++) {
      const power = n > 1 ? i / (n - 1) : 1;
      playRevealCue({ kind: 'slam', i, power }, cueKey, cue);
      const el = nudgeRef.current;
      if (el && !reduced) {
        const a = (phone ? 3 : 4) + power * (phone ? 3 : 5);
        animate(el, { x: [0, a, -a * 0.6, a * 0.3, 0], y: [0, a * 0.4, 0, 0, 0] }, { duration: 0.26, ease: 'easeOut' });
      }
    }
  }, [m.landed, staticUpTo, order.length, cueKey, sound, reduced, phone]); // eslint-disable-line react-hooks/exhaustive-deps
  const lockup = m.phase === 'lockup';
  const playLock = lockup && mountT < plan.lockup;
  useEffect(() => {
    if (lockup && mountT < plan.lockup) playRevealCue({ kind: 'lockup' }, cueKey, cue);
  }, [lockup, mountT, plan.lockup, cueKey, sound]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = nudgeRef.current;
    if (!playLock || reduced || !el) return;
    const c = animate(el, { x: [0, 0, 6, -3, 0] }, { duration: 0.3, times: [0, STAMP_LEAD / 0.3, 0.6, 0.8, 1] });
    return () => c.stop();
  }, [playLock, reduced]);

  const fit = fitSheet(variant, vw, vh, LINES.map(l => lineup.lines[l].length), lineup.bench.length);
  const lines = (phone ? [...LINES].reverse() : [...LINES]).filter(l => lineup.lines[l].length > 0);
  const landed = Math.min(m.landed, order.length);
  const latest = landed > 0 ? landed - 1 : -1;

  const renderSlot = (mem: Member, bench: boolean) => {
    const i = indexOf.get(mem.id) ?? 0;
    const state = i < m.landed ? 'landed' : m.flying === i ? 'flying' : 'pending';
    const live = i >= staticUpTo;
    const h = bench ? fit.benchH : fit.cardH;
    return (
      <div className="mpr-slot" key={mem.id} data-bench={bench ? '' : undefined} style={{ '--h': `${h}px`, '--w': `${Math.round(h * STICKER_ASPECT)}px`, '--tilt': `${stickerTilt(i)}deg` } as React.CSSProperties}>
        <div className="mpr-slot-ghost" data-hide={state !== 'pending' ? '' : undefined}>
          <span className="mp-mono">{POS_SHORT[posOf(mem)]}</span>
          <b>{i + 1}</b>
        </div>
        {/* mounted (hidden) from the start so its halftone is drawn before it flies */}
        <Sticker key={`s-${mem.id}`} member={mem} index={i} out={state !== 'pending'} fly={live && !reduced} flightMs={plan.flight} reduced={reduced} captain={mem.assignment_type === 'captain'} h={h} />
        {state === 'landed' && live && !reduced && <i className="mpr-burst" key={`b-${i}`} />}
      </div>
    );
  };

  const sheetGroups: { key: Line | 'BENCH'; items: Member[] }[] = [
    ...LINES.filter(l => lineup.lines[l].length).map(l => ({ key: l, items: lineup.lines[l] })),
    ...(lineup.bench.length ? [{ key: 'BENCH' as const, items: lineup.bench }] : []),
  ];

  return (
    <motion.div
      className="mpr-show mpr-sr"
      data-variant={variant}
      data-phase={m.phase}
      data-mine={mine ? '' : undefined}
      data-reduced={reduced ? '' : undefined}
      data-squad-reveal=""
      style={{ '--t-fill': fill, '--t-ink': ink } as React.CSSProperties}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2 }}
      role="region"
      aria-label={`${mine ? 'Your squad' : 'Squad reveal'}: ${team.name}`}
    >
      <div className="mpr-sheet">
        <div className="mpr-sheet-in" ref={nudgeRef}>
          <header className="mpr-sr-head">
            <div className="mpr-sr-top mp-mono">
              <span>The Matchday Press · back page</span>
              <span className="mpr-sr-top-label">{mine ? 'Your squad' : 'Squad reveal'}{label ? ` · ${label}` : ''}</span>
            </div>
            <div className="mpr-sr-main">
              <span className="mpr-sr-crest">
                <Crest team={team} size="1.3em" />
              </span>
              <div className="mpr-sr-title">
                <span className="mp2-serif mpr-sr-kicker">{lockup ? (mine ? 'your squad, in full' : 'the squad, in full') : mine ? 'your squad, as it lands' : 'the squad, as it lands'}</span>
                <Fit className="mpr-sr-name">{team.name}</Fit>
              </div>
              <div className="mpr-sr-stats">
                {lineup.formation && !phone && (
                  <div className="mpr-sr-stat">
                    <span className="mp-mono">Formation</span>
                    <b>{lineup.formation}</b>
                  </div>
                )}
                <div className="mpr-sr-stat mpr-sr-count" data-full={landed === order.length ? '' : undefined}>
                  <span className="mp-mono">Signed</span>
                  <b>
                    <span className="mpr-sr-num">
                      <i className="mp-hl" />
                      <span>{pad2(landed)}</span>
                    </span>
                    <small>/{pad2(order.length)}</small>
                  </b>
                </div>
              </div>
            </div>
          </header>

          <div className="mpr-sr-body" style={{ '--cols': fit.benchCols } as React.CSSProperties}>
            <div className="mpr-pitch">
              <div className="mpr-pitch-marks" aria-hidden>
                <i className="mpr-mk-half" />
                <i className="mpr-mk-circle" />
                <i className="mpr-mk-box mpr-mk-a" />
                <i className="mpr-mk-box mpr-mk-b" />
              </div>
              <div className="mpr-lines">
                {lines.map(l => (
                  <div className="mpr-line" key={l} data-line={l}>
                    <span className="mpr-line-tag mp-mono">{phone ? l : LINE_WORD[l]}</span>
                    <div className="mpr-line-slots">{lineup.lines[l].map(mem => renderSlot(mem, false))}</div>
                  </div>
                ))}
              </div>
            </div>
            {lineup.bench.length > 0 && (
              <div className="mpr-bench">
                <span className="mpr-line-tag mp-mono">{phone ? 'Subs' : 'Substitutes'}</span>
                <div className="mpr-bench-grid">{lineup.bench.map(mem => renderSlot(mem, true))}</div>
              </div>
            )}
            {!phone && (
              <aside className="mpr-teamsheet">
                <div className="mpr-ts-title">Team sheet</div>
                {sheetGroups.map(g => (
                  <section key={g.key} className="mpr-ts-group">
                    <span className="mp2-serif mpr-ts-h">{LINE_WORD[g.key]}</span>
                    <ol>
                      {g.items.map(mem => {
                        const i = indexOf.get(mem.id) ?? 0;
                        const on = i < m.landed;
                        return (
                          <li key={mem.id} data-latest={i === latest && !lockup ? '' : undefined}>
                            {!on && <i className="mpr-ts-greek" style={{ width: `${48 + rand(i, 5) * 40}%` }} />}
                            <Print on={on} reduced={reduced} className="mpr-ts-row">
                              <span className="mpr-ts-no mp-mono">{i + 1}</span>
                              <span className="mpr-ts-name">
                                {i === latest && !lockup && <i className="mp-hl" />}
                                <span>{mem.player?.full_name ?? 'Player'}</span>
                              </span>
                              {mem.assignment_type === 'captain' && <em className="mp2-serif">(c)</em>}
                            </Print>
                          </li>
                        );
                      })}
                    </ol>
                  </section>
                ))}
              </aside>
            )}
          </div>

          {lockup && (
            <motion.div
              className="mpr-sr-stamp"
              initial={reduced || !playLock ? (reduced && playLock ? { opacity: 0 } : false) : { scale: 1.3, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={reduced ? { duration: 0.25 } : { delay: STAMP_LEAD - 0.07, duration: 0.07, ease: SLAM, opacity: { delay: STAMP_LEAD - 0.07, duration: 0.01 } }}
            >
              <InkStamp text={phone ? 'COMPLETE' : 'SQUAD COMPLETE'} color="var(--mp-verm)" plate="var(--surface)" seed={order.length + 7} />
            </motion.div>
          )}
        </div>
        {playLock && !reduced && (
          <motion.i
            className="mpr-flash"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 0, 0.55, 0] }}
            transition={{ duration: 0.4, times: [0, STAMP_LEAD / 0.4, (STAMP_LEAD + 0.03) / 0.4, 1] }}
          />
        )}
      </div>

      <AnimatePresence>
        {m.phase === 'intro' && <Intro key="intro" team={team} label={label} mine={!!mine} reduced={reduced} skip={mountT > 0} count={order.length} formation={lineup.formation} phone={phone} />}
      </AnimatePresence>
    </motion.div>
  );
};

/* ------------------------------------------------------------------ one sticker */

const Sticker: React.FC<{ member: Member; index: number; out: boolean; fly: boolean; flightMs: number; reduced: boolean; captain: boolean; h: number }> = ({
  member,
  index,
  out,
  fly,
  flightMs,
  reduced,
  captain,
  h,
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const p = member.player ?? null;
  const last = surname(p?.full_name);

  // Tossed in spinning from any side, accelerating into the slot.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !out) return;
    if (reduced) {
      const c = animate(el, { opacity: [0, 1] }, { duration: flightMs / 1000 });
      return () => c.stop();
    }
    if (!fly) return;
    const r1 = rand(index, 61);
    const r2 = rand(index, 62);
    const ang = r1 * Math.PI * 2;
    const spin = (r2 > 0.5 ? 1 : -1) * (300 + Math.round(r1 * 3) * 60);
    const c = animate(
      el,
      {
        x: [`${Math.cos(ang) * (80 + r2 * 30)}vw`, '0vw'],
        y: [`${Math.sin(ang) * (70 + r2 * 20)}vh`, '0vh'],
        rotate: [spin, 0],
        scale: [2.3, 1],
        opacity: [0, 1, 1],
      },
      { duration: flightMs / 1000, ease: [0.5, 0.05, 0.9, 0.45] }
    );
    return () => c.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [out]);

  return (
    <div className="mpr-stk-fly" ref={ref} data-out={out ? '' : undefined} aria-hidden={!out}>
      <div className="mpr-stk" data-impact={out && fly && !reduced ? '' : undefined} style={{ animationDelay: `${flightMs}ms` }}>
        <HalftonePhoto player={p} pitch={Math.max(2.6, h / 62)} />
        <span className="mpr-stk-pos mp-mono">{POS_SHORT[posOf(member)]}</span>
        {captain && <span className="mpr-stk-cap">C</span>}
        <div className="mpr-stk-strip">
          <Fit className="mpr-stk-name" max={h * 0.11}>
            {last}
          </Fit>
        </div>
      </div>
    </div>
  );
};

/* ------------------------------------------------------------------ intro */

const Intro: React.FC<{
  team: SquadRevealProps['team'];
  label?: string;
  mine: boolean;
  reduced: boolean;
  skip: boolean;
  count: number;
  formation: string;
  phone: boolean;
}> = ({ team, label, mine, reduced, skip, count, formation, phone }) => {
  const still = reduced || skip;
  const fill = fillOf(team);
  const ink = inkOn(team);
  return (
    <motion.div
      className="mpr-intro"
      initial={{ opacity: 1 }}
      exit={reduced ? { opacity: 0, transition: { duration: 0.3 } } : { y: '-104%', rotate: -1.5, transition: { duration: 0.36, ease: SLAM } }}
    >
      <motion.div
        className="mpr-intro-page"
        initial={still ? false : { y: '104%', rotate: 1.5 }}
        animate={{ y: '0%', rotate: 0 }}
        transition={{ duration: 0.38, ease: EASE }}
      >
        <div className="mpr-intro-top mp-mono">
          <span>The Matchday Press</span>
          <span>Back page</span>
          <span>{label ? `Squad reveal ${label}` : 'Squad reveal'}</span>
        </div>
        <div className="mpr-intro-body">
          <Print on reduced={reduced} delay={still ? 0 : 0.35} className="mpr-intro-kicker">
            <span className="mp2-serif">{mine ? 'Your squad. Read all about it.' : 'Read all about it: the squad of'}</span>
          </Print>
          <Print on reduced={reduced} delay={still ? 0 : 0.45} roll={still ? 0 : 560} className="mpr-intro-name">
            <Headline text={team.name} />
          </Print>
          <Print on reduced={reduced} delay={still ? 0 : 1.15} className="mpr-intro-band" style={{ background: fill, color: ink }}>
            <motion.span
              className="mpr-intro-crest"
              initial={still ? false : { scale: 1.6, rotate: -18, opacity: 0 }}
              animate={{ scale: 1, rotate: -5, opacity: 1 }}
              transition={{ delay: 1.25, duration: 0.14, ease: SLAM }}
            >
              <Crest team={team} size="1.6em" style={{ borderColor: ink }} />
            </motion.span>
            <Fit className="mpr-intro-band-txt">The squad, in full</Fit>
            {!phone && (
              <span className="mpr-intro-band-meta mp-mono">
                {count} players{formation ? ` · ${formation}` : ''}
              </span>
            )}
          </Print>
          <Print on reduced={reduced} delay={still ? 0 : 1.5} className="mpr-intro-greek">
            <Greek lines={phone ? 3 : 4} cols={phone ? 1 : 3} />
          </Print>
        </div>
        {!still && <RollerAt delay={450} ms={560} />}
      </motion.div>
    </motion.div>
  );
};

/** The club's name as a two-deck headline when long ("NEON / STRIKERS FC"), fitted to the page width. */
const Headline: React.FC<{ text: string }> = ({ text }) => {
  const decks = useMemo(() => splitDecks(text), [text]);
  const ref = useFitText<HTMLDivElement>([text]);
  return (
    <div ref={ref} className="mpr-intro-name-txt">
      {decks.map((d, i) => (
        <span key={i} data-fit className="mpr-deck">
          {d}
        </span>
      ))}
    </div>
  );
};

/** The roller, started after `delay` ms (mounted with the intro). */
const RollerAt: React.FC<{ delay: number; ms: number }> = ({ delay, ms }) => {
  const [on, setOn] = React.useState(false);
  useEffect(() => {
    const a = stageTimeout(() => setOn(true), delay);
    const b = stageTimeout(() => setOn(false), delay + ms + 60);
    return () => {
      stageClearTimeout(a);
      stageClearTimeout(b);
    };
  }, [delay, ms]);
  return on ? <Roller ms={ms} from={0.1} /> : null;
};

export default PressSquadReveal;
