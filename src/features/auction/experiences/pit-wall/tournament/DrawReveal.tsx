import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type { DrawVisualProps, GroupDrawPick, KnockoutDrawPick } from '@/lib/tournament/format/contract';
import { useSfxState } from '@/lib/sfx';
import { setRoundsBusy } from '@/features/auction/rounds/busy';
import { stageClearTimeout, stageTimeout } from '@/features/auction/live/stageClock';
import { DRAW_STEPS, drawAtLeast, drawPlan, type DrawStep } from '@/features/tournament/live/visuals/timing';
import type { TeamLike, TeamsById } from '@/features/tournament/live/visuals/shared';
import {
  drawPickKey,
  groupPickInfo,
  isGroupDraw,
  isGroupPick,
  isKnockoutDraw,
  knockoutPickInfo,
  potIndexOf,
  slotText,
  tieName,
} from '@/features/tournament/live/visuals/model';
import { RollSwap, glue, inkOn, nameK } from '../shared';
import { TChip, fillT } from './parts';
import { playPitDraw } from './sfx';
import { drawRadio, potBefore, scramble, two } from './util';
import '../rounds/rounds.css';
import './tournament.css';

interface CoreProps {
  variant: 'stage' | 'phone';
  reducedMotion: boolean;
  onDone?: () => void;
  pickKey: string;
  team: TeamLike;
  teamsById: TeamsById;
  mine: boolean;
  /** "Group draw" / "Knockout draw". */
  tag: string;
  number: number;
  total: number;
  /** Team ids in the pot when this ball was drawn (the drawn team included). */
  pot: string[];
  /** S2 / S3 sector names and values: "Group" "B", "Position" "P4" / "Tie" "SF1", "Side" "Home". */
  s2: { name: string; value: string };
  s3: { name: string; value: string };
  /** The call plate: "Group B" · "Position 4". */
  slotMain: string;
  slotSub: string;
  /** "Automatically to Group B" (forced), "Fixed bracket". */
  kicker: string | null;
  /** Under the name: "Winner Group A", "Pot 2". */
  sub: string | null;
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

const SHUFFLE_MS = 140;

/**
 * Pit Wall draw pick, as a race start on the timing screens (~4.2 s, the shared drawPlan beats):
 *   shake  the pot tower scrambles (rows reshuffling every 140 ms), the five start lights come on
 *   pick   all five lit and held, the S1 sector scrambles (suspense ticks)
 *   open   lights out: the team panel opens in its colours, the crest rolls in, its pot row goes
 *          white, S1 turns purple (TEAM)
 *   slot   the box call: S2 / S3 purple (GROUP B, P4), the white call plate rolls up
 *          ("BOX BOX · GROUP B · P4", forced: "AUTOMATICALLY TO GROUP B")
 *   fly    the cells drop away, the crest flies into its slot on the board
 *   land   purple sector flash on the slot, the board flashes; onDone
 * Reduced motion: the result at once (fades only), then the board.
 */
const PitWallDrawCore: React.FC<CoreProps> = props => {
  const { variant, reducedMotion: reduced, pickKey, team, teamsById, mine, tag, number, total, pot, s2, s3, slotMain, slotSub, kicker, sub, target, forced } = props;
  const phone = variant === 'phone';
  const [step, setStep] = useState<DrawStep>(reduced ? 'slot' : 'shake');
  const [fly, setFly] = useState<Fly | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [frame, setFrame] = useState(0);
  const doneRef = useRef(props.onDone);
  doneRef.current = props.onDone;
  const crestRef = useRef<HTMLDivElement>(null);
  const { on: sound } = useSfxState();

  useEffect(() => {
    const plan = drawPlan(reduced, forced);
    const busy = `pw-dr:${pickKey}`;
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

  // The pot rows scramble while the gantry lights up.
  useEffect(() => {
    if (reduced || step !== 'shake') return;
    const t = window.setInterval(() => setFrame(f => f + 1), SHUFFLE_MS);
    return () => window.clearInterval(t);
  }, [step, reduced]);

  useEffect(() => {
    if (reduced && step !== 'slot' && step !== 'land') return;
    playPitDraw(reduced && step === 'slot' ? 'open' : step, pickKey, { sound, vibrate: phone, mine, forced });
  }, [step, pickKey, sound, phone, mine, forced, reduced]);

  // The flight: from the crest's dock on the show to its slot on the board.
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
    const size = Math.max(14, Math.min(a.width, a.height));
    setFly({
      x: a.left + a.width / 2 - (b.left + b.width / 2),
      y: a.top + a.height / 2 - (b.top + b.height / 2),
      scale: Math.max(0.04, size / Math.max(1, b.height)),
      hit: slot ? (({ left, top, width, height }) => ({ left, top, width, height }))(slot.getBoundingClientRect()) : null,
    });
  }, [step, target, reduced]);

  // The hit: the board under the show flashes.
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

  const at = (s: DrawStep) => (drawAtLeast(step, s) ? '' : undefined);
  const opened = drawAtLeast(step, 'open');
  const flying = drawAtLeast(step, 'fly');
  const fill = fillT(team);
  const ink = inkOn(fill);
  const radio = drawRadio(step, { team: team.name, slotMain, slotSub, forced, kicker });
  // the pot keeps the last scrambled order once the ball is out (the drawn row is never given away)
  const rows = reduced ? pot : scramble(pot, frame);
  const potRows = rows.slice(0, phone ? 0 : 10);

  const sector = (k: string, name: string, on: string | undefined, value: React.ReactNode, i: number, scrambling = false) => (
    <div className="pwr-cell pwr-sec pwt-sec" data-on={on} data-scramble={scrambling ? '' : undefined} style={{ '--i': i } as React.CSSProperties}>
      <div className="pwr-in">
        <span className="pwr-sec-k">{k}</span>
        <div className="pwr-sec-txt">
          <span className="pw-label">{name}</span>
          <span className="pwr-r">
            <span className="pwr-r-in pwr-sec-val">{value}</span>
          </span>
        </div>
        <i className="pwr-sec-bar" />
      </div>
    </div>
  );

  return (
    <motion.div
      className="pwt-show"
      data-variant={variant}
      data-step={step}
      data-lights={at('shake')}
      data-held={at('pick')}
      data-open={at('open')}
      data-slot={at('slot')}
      data-fly={flying ? '' : undefined}
      data-forced={forced ? '' : undefined}
      data-mine={mine ? '' : undefined}
      data-reduced={reduced ? '' : undefined}
      data-draw-reveal=""
      style={{ '--pwt-light-step': forced ? '60ms' : '170ms' } as React.CSSProperties}
      initial={{ opacity: 0 }}
      animate={{ opacity: leaving ? 0 : 1 }}
      exit={{ opacity: 0, transition: { duration: 0.2 } }}
      transition={{ duration: reduced ? 0.2 : 0.15, ease: 'linear' }}
      role="dialog"
      aria-label={`${tag}: ${team.name} to ${slotMain}, ${slotSub}`}
      aria-live="polite"
    >
      <div className="pwt-show-grid">
        {/* header strip */}
        <div className="pwr-cell pwr-head pwt-head" style={{ '--i': 0 } as React.CSSProperties}>
          <div className="pwr-in">
            <span className="pwr-wordmark">{tag}</span>
            <span className="pw-live">
              <span className="pw-live-dot" data-on="" />
              <span className="pw-label" style={{ color: 'var(--ink)' }}>
                Draw live
              </span>
            </span>
            {mine && <span className="pwt-mine">Your team</span>}
            <span className="pwr-sp" />
            <span className="pwr-head-stat">
              <span className="pw-label">Pick</span>
              <b>
                {two(number)}
                <small>/{two(total)}</small>
              </b>
            </span>
          </div>
        </div>

        {/* left: the pot as a timing tower, then the sectors */}
        <div className="pwt-show-tower">
          {!phone && (
            <div className="pwr-cell pwt-pot" style={{ '--i': 1 } as React.CSSProperties}>
              <div className="pwr-in">
                <span className="pw-label">
                  In the pot <b>{two(pot.length)}</b>
                </span>
                <div className="pwt-pot-rows" style={{ '--n': Math.max(4, potRows.length) } as React.CSSProperties}>
                  {potRows.map((id, i) => {
                    const t = teamsById[id];
                    const drawn = id === team.id;
                    return (
                      <div key={id} className="pwt-prow" data-drawn={drawn && opened ? '' : undefined} data-out={drawn && drawAtLeast(step, 'slot') ? '' : undefined}>
                        <span className="pwr-trow-slot">{two(i + 1)}</span>
                        <div className="pwr-trow-in">
                          <span className="pw-tick" style={{ background: t ? t.primary_color || fillT(t) : 'var(--line)' }} />
                          {/* the pot hides who's who until the ball opens */}
                          <span className="pwr-trow-name">{opened || step === 'shake' ? glue(t?.name ?? 'Team') : '— — —'}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
          {sector('S1', 'Team', at('open'), <b style={{ '--k': nameK(team.name, 11, 15) } as React.CSSProperties}>{glue(team.name)}</b>, 2)}
          {sector('S2', s2.name, at('slot'), <b>{s2.value}</b>, 3)}
          {sector('S3', s3.name, at('slot'), <b>{s3.value}</b>, 4)}
        </div>

        {/* the box: start gantry, then the team panel and the crest dock */}
        <div className="pwr-cell pwt-main" style={{ '--i': 2 } as React.CSSProperties}>
          <div className="pwr-in">
            <span className="pwt-boxword" aria-hidden>
              {forced ? 'Last ball' : 'Lights'}
            </span>
            <div className="pwt-gantry" aria-hidden>
              {[0, 1, 2, 3, 4].map(k => (
                <span key={k} className="pwr-pod">
                  <i className="pwr-light pwt-light" style={{ '--k': k } as React.CSSProperties} />
                  <i className="pwr-light pwt-light" style={{ '--k': k } as React.CSSProperties} />
                </span>
              ))}
            </div>
            <div className="pwt-team" style={{ background: fill, color: ink }}>
              <span className="pwr-r">
                <span className="pwr-r-in pw-label" style={{ color: ink, letterSpacing: '0.3em' }}>
                  Drawn
                </span>
              </span>
              <span className="pwr-r">
                <span className="pwr-r-in pwt-team-name" style={{ '--k': nameK(team.name, 10, 14) } as React.CSSProperties}>
                  {team.name}
                </span>
              </span>
              {sub && (
                <span className="pwr-r">
                  <span className="pwr-r-in pwt-team-sub">{sub}</span>
                </span>
              )}
            </div>
            <div className="pwt-call" data-forced={kicker ? '' : undefined}>
              <span className="pwt-call-k">{kicker ?? 'Box box'}</span>
              <span className="pwt-call-main">
                <b>{slotMain}</b>
                <i aria-hidden />
                <b>{slotSub}</b>
              </span>
              <div className="pw-rule pwt-rule">
                <i />
              </div>
            </div>
          </div>
        </div>

        {/* the crest, above the cells so it can fly out of them */}
        <div className="pwt-dock" aria-hidden>
          <motion.div
            ref={crestRef}
            className="pwt-hero"
            initial={false}
            animate={
              fly
                ? { x: fly.x, y: fly.y, scale: fly.scale, opacity: 1 }
                : opened
                  ? { x: 0, y: 0, scale: 1, opacity: 1 }
                  : { x: 0, y: reduced ? 0 : '40%', scale: 1, opacity: 0 }
            }
            transition={fly ? { duration: 0.5, ease: [0.55, 0, 0.25, 1] } : { duration: reduced ? 0.2 : 0.3, ease: [0.3, 0, 0.1, 1] }}
          >
            <TChip team={team} className="pwt-hero-chip" />
          </motion.div>
        </div>

        {/* team radio */}
        <div className="pwr-cell pwr-radio pwt-radio" style={{ '--i': 5 } as React.CSSProperties}>
          <div className="pwr-in">
            <span className="pw-tick" style={{ background: opened ? team.primary_color || fill : 'var(--accent)' }} />
            <span className="pwr-radio-from">
              <span className="pw-label">Team radio</span>
              <b>{radio.from}</b>
            </span>
            <RollSwap k={radio.text} reduced={reduced} className="pwr-radio-text">
              <span>“{radio.text}”</span>
            </RollSwap>
            <span className="pwr-wave" aria-hidden>
              {Array.from({ length: 9 }, (_, k) => (
                <i key={`${radio.text}-${k}`} style={{ '--k': k } as React.CSSProperties} />
              ))}
            </span>
          </div>
        </div>
      </div>

      {fly?.hit && step === 'land' && (
        <div className="pwt-hit" style={{ left: fly.hit.left, top: fly.hit.top, width: fly.hit.width, height: fly.hit.height }} aria-hidden />
      )}
    </motion.div>
  );
};

/* ------------------------------------------------------------------ the two draws */

/** Group draw pick: S2 GROUP B, S3 POSITION P4; call "BOX BOX · GROUP B · POSITION 4". */
export const PitWallGroupDrawReveal: React.FC<DrawVisualProps> = ({ variant, pick, state, teamsById, myTeamId, reducedMotion, onDone }) => {
  const team = pick ? teamsById[pick.team_id] : undefined;
  const playable = Boolean(pick && team && isGroupDraw(state) && isGroupPick(pick));
  useEffect(() => {
    if (!playable) onDone?.();
  }, [playable]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!playable || !pick || !team || !isGroupDraw(state)) return null;
  const p = pick as GroupDrawPick;
  const info = groupPickInfo(state, p);
  const pot = potBefore(
    state.pots[potIndexOf(p.pot)] ?? [],
    state.picks.filter(x => x.pot === p.pot),
    p.seq,
  );
  return (
    <PitWallDrawCore
      variant={variant}
      reducedMotion={reducedMotion}
      onDone={onDone}
      pickKey={drawPickKey(state, p)}
      team={team}
      teamsById={teamsById}
      mine={Boolean(myTeamId && myTeamId === p.team_id)}
      tag="Group draw"
      number={info.number}
      total={info.total}
      pot={pot}
      s2={{ name: 'Group', value: p.group_name }}
      s3={{ name: 'Position', value: `P${p.position}` }}
      slotMain={`Group ${p.group_name}`}
      slotSub={`Position ${p.position}`}
      kicker={info.forced ? `Automatically to Group ${p.group_name}` : info.forcedPosition ? `Last place in Group ${p.group_name}` : null}
      sub={info.pots > 1 ? `Pot ${info.pot}` : null}
      target={`${p.group_name}-${p.position}`}
      forced={info.forced}
    />
  );
};

/** Knockout draw pick: S2 TIE SF1, S3 SIDE HOME; call "BOX BOX · SEMI-FINAL 1 · HOME". */
export const PitWallKnockoutDrawReveal: React.FC<DrawVisualProps> = ({ variant, pick, state, teamsById, myTeamId, reducedMotion, onDone }) => {
  const team = pick ? teamsById[pick.team_id] : undefined;
  const playable = Boolean(pick && team && isKnockoutDraw(state) && !isGroupPick(pick));
  useEffect(() => {
    if (!playable) onDone?.();
  }, [playable]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!playable || !pick || !team || !isKnockoutDraw(state)) return null;
  const p = pick as KnockoutDrawPick;
  const info = knockoutPickInfo(state, p);
  const side = p.side === 'home' ? 'Home' : 'Away';
  // The pot this ball came from: winners for a home side, runners-up for an away side.
  const potSlots = p.side === 'home' ? state.winnersPot : state.runnersPot;
  const samePot = state.picks.filter(x => x.side === p.side);
  const pot = potBefore(
    potSlots.map(s => state.qualifiers[s]).filter(Boolean),
    samePot,
    p.seq,
  );
  return (
    <PitWallDrawCore
      variant={variant}
      reducedMotion={reducedMotion}
      onDone={onDone}
      pickKey={drawPickKey(state, p)}
      team={team}
      teamsById={teamsById}
      mine={Boolean(myTeamId && myTeamId === p.team_id)}
      tag="Knockout draw"
      number={info.number}
      total={info.total}
      pot={pot}
      s2={{ name: 'Tie', value: p.tie }}
      s3={{ name: 'Side', value: side }}
      slotMain={tieName(p.tie)}
      slotSub={side}
      kicker={info.fixed ? 'Fixed bracket' : info.forced ? `Automatically to ${tieName(p.tie)}` : null}
      sub={slotText(p.slot)}
      target={`${p.tie}-${p.side}`}
      forced={info.forced || info.fixed}
    />
  );
};
