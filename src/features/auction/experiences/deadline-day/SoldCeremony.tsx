import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { animate as animateValue, motion, useAnimate } from 'motion/react';
import type { AnimationSequence } from 'motion/react';
import type { OverlayProps, SoldEvent } from '../types';
import { memberCount, walletLeft } from '../../live';
import { EASE_IN, EASE_OVER, EASE_SNAP, Plate, Shield, fillOf, fmt, inkOn, nameScale, pad2, posShort, splitName, useAutoDone } from './shared';

const CLIP_HIDDEN = 'inset(-10% 100% -10% 0%)';
const CLIP_SHOWN = 'inset(-10% -2% -10% 0%)';
const TOTAL_MS = 4500;

/**
 * DONE DEAL, a television full-screen graphic (4.5s, skippable by the host).
 * 0     three sheared wipes cover the frame (volt, white, navy)
 * 300   player photo full-bleed on the left; DONE DEAL slams across the top
 * 700   the team floods the right half: crest + team name
 * Content is only player, team, price and that team's purse left.
 * 950   name plate under the chin
 * 1950  DONE DEAL compresses into a full-width header strap
 * 2000  volt fee bar; the fee counts up across the join of the two halves
 * 2720  fee lands: snap + a sting of sheared team-colour plates
 * 4000  reverse wipes reveal the (already correct) stage
 */
export const DeadlineSoldCeremony: React.FC<OverlayProps<SoldEvent>> = ({
  event,
  live,
  onDone,
  reducedMotion: reduced,
  compact,
}) => {
  useAutoDone(onDone, TOTAL_MS);
  const [scope, animate] = useAnimate();
  const feeRef = useRef<HTMLSpanElement>(null);

  const team = event.team ? live.teamsById[event.team.id] ?? event.team : null;
  const fill = fillOf(team);
  const ink = inkOn(fill);
  const secondary = team?.secondary_color || fill;
  const player = event.player;
  const { first, last } = splitName(player.full_name);
  const max = live.settings?.max_squad_size ?? 10;
  const lot = live.auctionPlayers.find(a => a.player_id === player.id)?.order_index ?? null;
  const n = memberCount(team);
  const left = walletLeft(team, live.settings?.token_budget_per_team ?? 0);
  const sentence = team
    ? `${team.name} now have ${n} of ${max} players and ${fmt(left)} tkn remaining`
    : `${player.full_name} signs for ${fmt(event.price)} tkn`;

  useLayoutEffect(() => {
    if (reduced || compact) return;
    const seq: AnimationSequence = [
      ['.dd-w1', { x: ['-130%', '0%'] }, { duration: 0.22, ease: EASE_SNAP, at: 0 }],
      ['.dd-w2', { x: ['-130%', '0%'] }, { duration: 0.22, ease: EASE_SNAP, at: 0.06 }],
      ['.dd-w3', { x: ['-130%', '0%'] }, { duration: 0.22, ease: EASE_SNAP, at: 0.12 }],
      ['.dd-sold-stage', { opacity: [0, 1] }, { duration: 0.01, at: 0.3 }],
      // player, full bleed
      ['.dd-sold-photo', { clipPath: ['inset(0% 100% 0% 0%)', 'inset(0% 0% 0% 0%)'] }, { duration: 0.3, ease: EASE_SNAP, at: 0.3 }],
      ['.dd-sold-photo img', { scale: [1.14, 1] }, { duration: 0.9, ease: EASE_SNAP, at: 0.3 }],
      ['.dd-dd-big', { x: ['60cqw', '0cqw'], scaleX: [1.3, 1], opacity: [0, 1] }, { duration: 0.28, ease: EASE_SNAP, at: 0.38 }],
      // team flood
      ['.dd-sold-flood', { x: ['70cqw', '0cqw'] }, { duration: 0.28, ease: EASE_SNAP, at: 0.7 }],
      ['.dd-sold-crest', { scale: [0.7, 1], opacity: [0, 1] }, { duration: 0.34, ease: EASE_OVER, at: 0.84 }],
      ['.dd-sold-teamname', { clipPath: [CLIP_HIDDEN, CLIP_SHOWN] }, { duration: 0.26, ease: EASE_SNAP, at: 0.98 }],
      ['.dd-sold-nameplate', { clipPath: [CLIP_HIDDEN, CLIP_SHOWN] }, { duration: 0.24, ease: EASE_SNAP, at: 2.04 }],
      // DONE DEAL compresses into the header strap
      ['.dd-dd-big', { clipPath: ['inset(-10% -5% -10% 0%)', 'inset(-10% -5% 110% 0%)'], y: ['0cqh', '-6cqh'] }, { duration: 0.18, ease: EASE_IN, at: 1.92 }],
      ['.dd-dd-head', { clipPath: [CLIP_HIDDEN, CLIP_SHOWN] }, { duration: 0.22, ease: EASE_SNAP, at: 1.98 }],
      // fee
      ['.dd-fee-plate', { clipPath: ['inset(0% 100% 0% 0%)', 'inset(0% 0% 0% 0%)'] }, { duration: 0.22, ease: EASE_SNAP, at: 2.0 }],
      ['.dd-fee-numwrap', { opacity: [0, 1] }, { duration: 0.06, at: 2.04 }],
      ['.dd-fee-stats > *', { y: ['30%', '0%'], opacity: [0, 1] }, { duration: 0.2, ease: EASE_SNAP, at: 2.3 }],
      ['.dd-fee-num', { scale: [1, 1.12, 1] }, { duration: 0.22, ease: 'easeOut', at: 2.72 }],
      // the sting
      ['.dd-sting > i', { x: ['-40cqw', '140cqw'] }, { duration: 0.46, ease: [0.5, 0, 0.2, 1], at: 2.68 }],
      // reverse wipes
      ['.dd-sold-stage', { x: ['0cqw', '-135cqw'] }, { duration: 0.3, ease: EASE_IN, at: 4.0 }],
      ['.dd-w3', { x: ['0%', '-130%'] }, { duration: 0.3, ease: EASE_IN, at: 4.0 }],
      ['.dd-w2', { x: ['0%', '-130%'] }, { duration: 0.3, ease: EASE_IN, at: 4.07 }],
      ['.dd-w1', { x: ['0%', '-130%'] }, { duration: 0.3, ease: EASE_IN, at: 4.14 }],
    ];
    const ctrl = animate(seq);

    // Fee totaliser: 0 → price in 600ms (ease-out). Counting is allowed here only.
    const el = feeRef.current;
    const count = animateValue(0, event.price, {
      duration: 0.6,
      delay: 2.12,
      ease: [0.22, 1, 0.36, 1],
      onUpdate: v => {
        if (el) el.textContent = fmt(Math.round(v));
      },
    });
    return () => {
      ctrl.stop();
      count.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if ((reduced || compact) && feeRef.current) feeRef.current.textContent = fmt(event.price);
  }, [reduced, compact, event.price]);

  const rootExit = { opacity: 0, transition: { duration: 0.15 } };

  if (compact) {
    return (
      <motion.div className="dd-ov" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: reduced ? 0.15 : 0.2 } }} exit={rootExit}>
        <div className="dd-compact-card">
          <div className="dd-compact-col">
            <div className="dd-compact-big">Done deal</div>
            <div className="dd-compact-name">{player.full_name}</div>
            <div className="dd-compact-row">
              <span className="dd-plate" style={{ background: fill, color: ink, padding: '0.3em 0.7em' }}>
                <span className="dd-in" style={{ gap: '0.5em' }}>
                  <Shield team={team} keyline style={{ height: '1.4em', width: 'auto' }} />
                  <span className="dd-display" style={{ fontSize: '1.2em', lineHeight: 1 }}>
                    {team?.name ?? 'Team'}
                  </span>
                </span>
              </span>
              <Plate tone="volt" className="dd-display">
                <span ref={feeRef}>{fmt(event.price)}</span>&nbsp;tkn
              </Plate>
            </div>
            {team && <div className="dd-label" style={{ color: 'var(--muted)' }}>{fmt(left)} tkn left</div>}
          </div>
        </div>
      </motion.div>
    );
  }

  const hide = (style: React.CSSProperties) => (reduced ? undefined : style);
  const off = { transform: 'translateX(-130%)' };

  return (
    <motion.div
      ref={scope}
      className="dd-ov dd-sold"
      initial={reduced ? { opacity: 0 } : false}
      animate={{ opacity: 1, transition: { duration: 0.15 } }}
      exit={rootExit}
      aria-live="assertive"
    >
      <div className="dd-wipe dd-w1" style={hide(off)}>
        <i style={{ background: 'var(--accent)' }} />
      </div>
      <div className="dd-wipe dd-w2" style={hide(off)}>
        <i style={{ background: 'var(--plate)' }} />
      </div>
      <div className="dd-wipe dd-w3" style={hide(off)}>
        <i style={{ background: 'var(--bg)' }} />
      </div>

      <div className="dd-sold-stage" style={hide({ opacity: 0 })}>
        {/* player, full bleed left */}
        <div className="dd-sold-photo" style={hide({ clipPath: 'inset(0% 100% 0% 0%)' })}>
          {player.photo_url ? (
            <img src={player.photo_url} alt={player.full_name} draggable={false} />
          ) : (
            <div className="dd-photo-fallback dd-display">{(player.full_name || '?').charAt(0)}</div>
          )}
          <span className="dd-sold-wash" />
        </div>

        {/* team floods the right */}
        <div className="dd-sold-flood" style={hide({ transform: 'translateX(70cqw)' })}>
          <i style={{ background: fill }} />
        </div>
        <div className="dd-sting" aria-hidden="true">
          <i style={{ background: fill, width: '9cqw', ...hide({ transform: 'translateX(-40cqw)' }) }} />
          <i style={{ background: 'var(--plate)', width: '1.6cqw', ...hide({ transform: 'translateX(-40cqw)' }) }} />
          <i style={{ background: secondary, width: '5cqw', ...hide({ transform: 'translateX(-40cqw)' }) }} />
        </div>
        <div className="dd-sold-team" style={{ color: ink }}>
          <Shield team={team} keyline className="dd-sold-crest" style={hide({ opacity: 0 })} />
          <div className="dd-sold-team-txt">
            <div className="dd-sold-teamname" style={hide({ clipPath: CLIP_HIDDEN })}>
              {team?.name ?? 'Unknown team'}
            </div>
          </div>
        </div>


        {/* headline: big slam, then the header strap */}
        <div className="dd-dd-big" style={hide({ opacity: 0, transformOrigin: '0 50%' })} hidden={reduced}>
          Done deal
        </div>
        <div className="dd-dd-head" style={hide({ clipPath: CLIP_HIDDEN })}>
          <div className="dd-dd-head-in">
            <span className="dd-dd-head-word">Done deal</span>
          </div>
        </div>

        {/* fee bar */}
        <div className="dd-fee">
          <div className="dd-fee-plate" style={hide({ clipPath: 'inset(0% 100% 0% 0%)' })} />
          {/* the player's name plate sits under the chin, on the fee bar */}
          <div className="dd-sold-nameplate" style={hide({ clipPath: CLIP_HIDDEN })}>
            {first && <span className="dd-sold-first">{first}</span>}
            <span className="dd-sold-sur" style={{ ['--dd-name-k' as string]: nameScale(last) }}>
              {last}
            </span>
          </div>
          <div className="dd-fee-numwrap" style={hide({ opacity: 0 })}>
            <span className="dd-label dd-fee-lbl">Fee</span>
            <span ref={feeRef} className="dd-fee-num" style={{ minWidth: `${fmt(event.price).length * 0.5}em` }}>
              {reduced ? fmt(event.price) : '0'}
            </span>
            <span className="dd-fee-unit">TKN</span>
          </div>
          <div className="dd-fee-stats">
            {team && (
              <div>
                <span className="dd-label">Purse left</span>
                <b>
                  {fmt(left)}
                  <small>tkn</small>
                </b>
              </div>
            )}
          </div>
        </div>

      </div>
    </motion.div>
  );
};

export default DeadlineSoldCeremony;
