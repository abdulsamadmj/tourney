import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { DrawVisualProps, GroupDrawPick, KnockoutDrawPick } from '@/lib/tournament/format/contract';
import { useSfxState } from '@/lib/sfx';
import { setRoundsBusy } from '../../../rounds/busy';
import { useViewport } from '../../../rounds/shared';
import { stageClearTimeout, stageTimeout } from '../../../live/stageClock';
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
import { Flap, FlapRow, ReducedCtx, Silk } from '../Flap';
import { AMBER } from '../parts';
import { preloadSolariSamples } from '../sfx';
import { fitTiles, scramble, settle } from '../rounds/util';
import { DARK, TCrest, nameOf, paintOfTeam, splitRows, two } from './common';
import { playSolariDraw } from './sfx';
import '../rounds/rounds.css';
import './tournament.css';

export interface SolariDrawShowProps {
  variant: 'stage' | 'phone';
  reducedMotion: boolean;
  onDone?: () => void;
  pickKey: string;
  team: TeamLike;
  mine: boolean;
  /** "GROUP DRAW" / "KNOCKOUT DRAW" (flaps). */
  tag: string;
  /** "Pick 3 of 8". */
  label: string;
  /** Teams in the pot when this one was drawn. */
  balls: number;
  /** "GROUP A" / "SEMI-FINAL 1" (amber flaps). */
  slotMain: string;
  /** "POSITION 3" / "HOME". */
  slotSub: string;
  /** "Automatically to Group B", "Fixed bracket"... */
  kicker: string | null;
  /** Under the name: "Pot 2", "Winner Group A". */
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

/** Columns landed so far: one more every `ms` while `on`. */
function useLock(on: boolean, len: number, ms: number): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!on) {
      setN(0);
      return;
    }
    setN(1);
    const id = window.setInterval(() => setN(x => Math.min(len, x + 1)), ms);
    return () => window.clearInterval(id);
  }, [on, len, ms]);
  return on ? n : 0;
}

/**
 * One draw pick as the departures board (~4.2 s, the shared drawPlan beats):
 *   shake  the board turns over: every drum on the TEAM row hunts, the big drum spins
 *   pick   IN THE POT flips down one, the drums spin down (suspense), STATUS: CALLING in amber
 *   open   the team's name lands letter by letter on its own colours, the crest turns over
 *   slot   the destination lands in amber: GROUP B · POSITION 4 (forced: AUTOMATICALLY TO ...)
 *   fly    the board falls away to the draw board, the crest flies into its row
 *   land   the hit: the row flashes amber, the board jolts, a heavy flap; onDone shortly after.
 * Reduced motion: everything lands at once as a cross-fade, then the board.
 */
export const SolariDrawShow: React.FC<SolariDrawShowProps> = props => {
  const { variant, reducedMotion: reduced, pickKey, team, mine, tag, label, balls, slotMain, slotSub, kicker, sub, target, forced } = props;
  const phone = variant === 'phone';
  const [step, setStep] = useState<DrawStep>(reduced ? 'slot' : 'shake');
  const [fly, setFly] = useState<Fly | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [frame, setFrame] = useState(0);
  const doneRef = useRef(props.onDone);
  doneRef.current = props.onDone;
  const crestRef = useRef<HTMLDivElement>(null);
  const { on: sound } = useSfxState();
  const { w: vw, h: vh } = useViewport();

  useEffect(preloadSolariSamples, []);

  useEffect(() => {
    const plan = drawPlan(reduced, forced);
    const busy = `sft:${pickKey}`;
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
    playSolariDraw(reduced && step === 'slot' ? 'open' : step, pickKey, { sound, vibrate: phone, mine, forced });
  }, [step, pickKey, sound, phone, mine, forced, reduced]);

  const opened = drawAtLeast(step, 'open');
  const slotted = drawAtLeast(step, 'slot');
  const flying = drawAtLeast(step, 'fly');
  const picked = drawAtLeast(step, 'pick');

  // The name: hunting until open, then landing left to right.
  const name = nameOf(team, 16);
  const lock = useLock(opened && !reduced, name.length, forced ? 26 : 42);
  const hunting = !reduced && !flying && (!opened || lock < name.length);
  const slow = step === 'pick';
  useEffect(() => {
    if (!hunting) return;
    const id = window.setInterval(() => setFrame(f => f + 1), slow ? 210 : 95);
    return () => window.clearInterval(id);
  }, [hunting, slow]);

  // The flight: from the crest's place on the board to its row on the draw board underneath.
  useLayoutEffect(() => {
    if (reduced) {
      if (flying) setLeaving(true);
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
      scale: Math.max(0.04, size / Math.max(1, b.height)),
      hit: slot ? (({ left, top, width, height }) => ({ left, top, width, height }))(slot.getBoundingClientRect()) : null,
    });
  }, [step, target, reduced, flying]);

  // The hit jolts the board under the show.
  useEffect(() => {
    if (step !== 'land' || reduced) return;
    const board = document.querySelector<HTMLElement>('[data-tournament-board]');
    if (!board) return;
    board.setAttribute('data-hit', '');
    const x = window.setTimeout(() => board.removeAttribute('data-hit'), 420);
    return () => {
      window.clearTimeout(x);
      board.removeAttribute('data-hit');
    };
  }, [step, reduced]);

  const paint = paintOfTeam(team);
  const potLeft = picked ? balls - 1 : balls;
  const status = slotted ? (forced ? 'AUTOMATIC' : 'ALLOCATED') : opened ? 'DRAWN' : picked ? 'CALLING' : 'DRAWING';

  // ------------------------------------------------------------ sizes (px, from the viewport)
  const u = vh / 100;
  const pad = phone ? 16 : Math.round((2.6 * vw) / 100);
  const rows = phone ? splitRows(name, 10) : [name];
  const rowLen = Math.max(...rows.map(r => r.length));
  const slotLen = phone ? Math.max(slotMain.length, slotSub.length) : slotMain.length + slotSub.length;
  let s: { crest: number; col: number; name: number; slot: number; head: number; label: number; silk: number; sub: number; status: number };
  if (phone) {
    const col = vw - pad * 2;
    s = {
      crest: Math.round(Math.min(26 * u, col * 0.62)),
      col,
      name: fitTiles(col, rowLen, 8.5 * u),
      slot: fitTiles(col, slotLen, 6.4 * u),
      head: fitTiles(col * 0.62, tag.length, 3.6 * u),
      label: 14,
      silk: 12,
      sub: Math.min(2.6 * u, 20),
      status: fitTiles(col, 9, 5 * u),
    };
  } else {
    const crest = Math.round(Math.min(46 * u, vw * 0.28));
    const col = vw - pad * 3 - crest;
    s = {
      crest,
      col,
      name: fitTiles(col, rowLen, 17 * u),
      slot: fitTiles(col, slotLen, 11 * u, 1.6),
      head: Math.min(4.6 * u, 56),
      label: Math.max(16, 3 * u),
      silk: Math.max(14, 2.1 * u),
      sub: Math.max(18, 3.4 * u),
      status: Math.min(6.4 * u, 76),
    };
  }

  // per row: its share of the landed columns (rows land one after the other)
  let offset = 0;
  const rowTexts = rows.map(r => {
    const rowLock = Math.max(0, Math.min(r.length, lock - offset));
    offset += r.length;
    if (reduced) return opened ? r : '';
    if (!opened) return scramble(r.length, frame + offset * 7, r);
    return settle(r, rowLock, frame + offset * 7);
  });

  const nameRows = (
    <div className="sft-name-rows">
      {rows.map((r, i) => (
        <span key={i} style={{ fontSize: s.name }}>
          <FlapRow
            text={rowTexts[i]}
            length={r.length}
            stagger={0}
            steps={3}
            weight={7}
            ink={opened ? undefined : 'var(--muted)'}
            landedBg={opened ? paint.fill : undefined}
            landedInk={opened ? paint.ink : undefined}
            label={team.name}
          />
        </span>
      ))}
    </div>
  );

  const slotRows = (
    <div className="sft-slot" data-phone={phone ? '' : undefined} style={{ columnGap: s.slot * 0.28 }}>
      <span style={{ fontSize: s.slot }}>
        <FlapRow
          text={slotted ? slotMain : ''}
          length={slotMain.length}
          stagger={35}
          steps={4}
          weight={7}
          landedBg={AMBER}
          landedInk={DARK}
          label={slotMain}
        />
      </span>
      {!phone && (
        <span className="sf-plain sft-dot" style={{ fontSize: s.slot * 0.7, opacity: slotted ? 1 : 0 }} aria-hidden>
          ·
        </span>
      )}
      <span style={{ fontSize: s.slot }}>
        <FlapRow text={slotted ? slotSub : ''} length={slotSub.length} stagger={35} delay={slotMain.length * 35} steps={4} weight={7} label={slotSub} />
      </span>
    </div>
  );

  const crest = (
    <div className="sft-crest-box" style={{ width: s.crest, height: s.crest }}>
      {!reduced && !opened && (
        <span className="sft-f sft-drum" style={{ fontSize: s.crest * 0.86 }} aria-hidden>
          <Flap ch={picked ? '?' : scramble(1, frame)} steps={2} weight={7} ink={picked ? AMBER : 'var(--muted)'} />
        </span>
      )}
      <motion.div
        ref={crestRef}
        className="sft-crest-fly"
        initial={false}
        animate={
          fly
            ? { x: fly.x, y: fly.y, scale: fly.scale, opacity: 1 }
            : opened
              ? { x: 0, y: 0, scale: 1, opacity: 1, rotateX: 0 }
              : { x: 0, y: 0, scale: 0.9, opacity: 0, rotateX: -80 }
        }
        transition={fly ? { duration: 0.5, ease: [0.55, 0, 0.25, 1] } : reduced ? { duration: 0.15, ease: 'linear' } : { duration: 0.26, ease: [0.3, 0.2, 0.6, 1] }}
      >
        <TCrest team={team} size={Math.round(s.crest * 0.92)} box />
      </motion.div>
    </div>
  );

  const silk = (t: string, color?: string) => <Silk style={{ fontSize: s.silk, color }}>{t}</Silk>;

  const subLine = (
    <motion.span
      className="sf-plain sft-sub"
      style={{ fontSize: s.sub, minHeight: s.sub }}
      initial={false}
      animate={{ opacity: opened && sub ? 1 : 0 }}
      transition={{ duration: 0.12, delay: opened && !reduced ? 0.4 : 0, ease: 'linear' }}
    >
      {sub || ' '}
    </motion.span>
  );

  const kickerLine = (
    <span className="sf-plain sft-kicker" style={{ fontSize: s.sub, minHeight: s.sub, opacity: slotted && kicker ? 1 : 0 }}>
      {kicker || ' '}
    </span>
  );

  return (
    <ReducedCtx.Provider value={reduced}>
      <motion.div
        className="sft-show sf-root"
        data-variant={variant}
        data-step={step}
        data-fly={flying ? '' : undefined}
        data-mine={mine ? '' : undefined}
        data-forced={forced ? '' : undefined}
        data-draw-reveal=""
        initial={{ opacity: 0 }}
        animate={{ opacity: leaving ? 0 : 1 }}
        exit={{ opacity: 0, transition: { duration: 0.22 } }}
        transition={{ duration: leaving ? 0.25 : 0.12, ease: 'linear' }}
        role="dialog"
        aria-label={`${tag}: ${team.name} to ${slotMain}, ${slotSub}`}
        aria-live="polite"
      >
        <header className="sfr-head sft-f" style={{ padding: phone ? `12px ${pad}px` : `0 ${pad}px` }}>
          <span className="sft-head-left">
            <span style={{ fontSize: s.head }}>
              <FlapRow text={tag} length={tag.length} stagger={30} steps={4} weight={7} ink={AMBER} label={tag} />
            </span>
            {!phone && (
              <span className="sf-plain" style={{ fontSize: s.label, color: 'var(--ink)' }}>
                {label}
              </span>
            )}
          </span>
          <span className="sft-head-right">
            {silk(phone ? 'Pot' : 'In the pot')}
            <span style={{ fontSize: phone ? 26 : 4.4 * u }}>
              <FlapRow text={two(potLeft)} length={2} kind="digits" steps={1} weight={7} ink={AMBER} label={`${potLeft} in the pot`} />
            </span>
          </span>
        </header>
        <div className="sf-dbl sft-f" />

        {phone ? (
          <main className="sft-main-phone" style={{ padding: `${Math.round(1.6 * u)}px ${pad}px` }}>
            <div className="sft-f sft-phone-label">
              {silk(label)}
              {mine && <span className="sf-plain sft-mine">Your team</span>}
            </div>
            {crest}
            <div className="sft-block sft-f">
              {silk('Team')}
              {nameRows}
              {subLine}
            </div>
            <div className="sft-block sft-f">
              {silk('Allocated to', slotted ? AMBER : undefined)}
              {kickerLine}
              {slotRows}
            </div>
          </main>
        ) : (
          <main className="sft-main" style={{ padding: `${Math.round(3 * u)}px ${pad}px`, columnGap: pad }}>
            {crest}
            <div className="sft-col" style={{ width: s.col }}>
              <div className="sft-block sft-f">
                {silk('Team')}
                {nameRows}
                {subLine}
              </div>
              <div className="sf-dbl sft-f" />
              <div className="sft-block sft-f">
                {silk('Allocated to', slotted ? AMBER : undefined)}
                {kickerLine}
                {slotRows}
              </div>
            </div>
          </main>
        )}

        <div className="sf-dbl sft-f" />
        <footer className="sfr-foot sft-f" data-landed={slotted ? '' : undefined} style={{ padding: phone ? `${Math.round(1.6 * u)}px ${pad}px ${Math.round(2.6 * u)}px` : `0 ${pad}px` }}>
          <div className="sft-status">
            {silk('Status')}
            <span style={{ fontSize: s.status }}>
              <FlapRow
                text={status}
                length={9}
                stagger={30}
                steps={4}
                weight={7}
                ink={slotted ? undefined : picked ? AMBER : 'var(--ink)'}
                landedBg={slotted ? AMBER : undefined}
                landedInk={slotted ? DARK : undefined}
                label={status}
              />
            </span>
            {!phone && mine && <span className="sf-plain sft-mine" style={{ fontSize: s.status * 0.6 }}>Your team</span>}
          </div>
        </footer>
      </motion.div>

      <AnimatePresence>
        {fly?.hit && step === 'land' && (
          <motion.div
            key="hit"
            className="sft-hit"
            style={{ left: fly.hit.left, top: fly.hit.top, width: fly.hit.width, height: fly.hit.height }}
            initial={{ opacity: 1 }}
            animate={{ opacity: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.6, ease: 'linear' }}
            aria-hidden
          />
        )}
      </AnimatePresence>
    </ReducedCtx.Provider>
  );
};

/* ------------------------------------------------------------------ the two draws */

const upper = (s: string) => s.toUpperCase();

/** Group draw pick: GROUP A · POSITION 3; forced: AUTOMATICALLY TO GROUP B. */
export const SolariGroupDrawReveal: React.FC<DrawVisualProps> = ({ variant, pick, state, teamsById, myTeamId, reducedMotion, onDone }) => {
  const team = pick ? teamsById[pick.team_id] : undefined;
  const playable = Boolean(pick && team && isGroupDraw(state) && isGroupPick(pick));
  useEffect(() => {
    if (!playable) onDone?.();
  }, [playable]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!playable || !pick || !team || !isGroupDraw(state)) return null;
  const p = pick as GroupDrawPick;
  const info = groupPickInfo(state, p);
  return (
    <SolariDrawShow
      variant={variant}
      reducedMotion={reducedMotion}
      onDone={onDone}
      pickKey={drawPickKey(state, p)}
      team={team}
      mine={Boolean(myTeamId && myTeamId === p.team_id)}
      tag="GROUP DRAW"
      label={`Pick ${info.number} of ${info.total}`}
      balls={info.ballsBefore}
      slotMain={upper(`Group ${p.group_name}`)}
      slotSub={upper(`Position ${p.position}`)}
      kicker={info.forced ? `Automatically to Group ${p.group_name}` : info.forcedPosition ? `Last place in Group ${p.group_name}` : null}
      sub={info.pots > 1 ? `Pot ${info.pot}` : null}
      target={`${p.group_name}-${p.position}`}
      forced={info.forced}
    />
  );
};

/** Knockout draw pick: SEMI-FINAL 1 · HOME, the qualifier's standing under the name. */
export const SolariKnockoutDrawReveal: React.FC<DrawVisualProps> = ({ variant, pick, state, teamsById, myTeamId, reducedMotion, onDone }) => {
  const team = pick ? teamsById[pick.team_id] : undefined;
  const playable = Boolean(pick && team && isKnockoutDraw(state) && !isGroupPick(pick));
  useEffect(() => {
    if (!playable) onDone?.();
  }, [playable]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!playable || !pick || !team || !isKnockoutDraw(state)) return null;
  const p = pick as KnockoutDrawPick;
  const info = knockoutPickInfo(state, p);
  return (
    <SolariDrawShow
      variant={variant}
      reducedMotion={reducedMotion}
      onDone={onDone}
      pickKey={drawPickKey(state, p)}
      team={team}
      mine={Boolean(myTeamId && myTeamId === p.team_id)}
      tag="KNOCKOUT DRAW"
      label={`Pick ${info.number} of ${info.total}`}
      balls={info.ballsBefore}
      slotMain={upper(tieName(p.tie))}
      slotSub={p.side === 'home' ? 'HOME' : 'AWAY'}
      kicker={info.fixed ? 'Fixed bracket' : info.forced ? `Automatically to ${tieName(p.tie)}` : null}
      sub={slotText(p.slot)}
      target={`${p.tie}-${p.side}`}
      forced={info.forced || info.fixed}
    />
  );
};
