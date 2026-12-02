import React, { useMemo } from 'react';
import { motion } from 'motion/react';
import type { BidEvent, OverlayProps } from '../types';
import { BOWLBY_CAP, BOWLBY_DIGIT, Crest, bidRhythm, teamColor, teamShort, useAutoDone } from './shared';

/**
 * Knockout bid hit (spec 5, 1100ms). After a 70ms hit-stop and a 1-frame white flash, one black band
 * with team-colour edges slams along the -9deg axis inside the right stage panel, carrying a single
 * lockup: crest, team name, and the new value on a plate (with the increment chip). Everything in the
 * lockup is present from the band's first frame. It retracts toward the top-right in steps(4).
 * The stage does the numeral slam, timer refill and health-bar knock on the same cues.
 *
 * Burst (>= 3 bids in 2s): no entry beat and no extra effects; the band simply hard-cuts to the latest
 * bid and leaves at 600ms. Compact (consoles): the same lockup centred in the panel.
 */
export const KnockoutBidFlash: React.FC<OverlayProps<BidEvent>> = ({ event, live, onDone, reducedMotion: rm, compact, burst = 1 }) => {
  const isBurst = burst >= 3;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const { rapid } = useMemo(() => bidRhythm(live.events, event), [event.id]);
  useAutoDone(onDone, isBurst ? 600 : 1100);

  const team = event.team;
  const color = teamColor(team);
  const name = teamShort(team?.name ?? 'Bid');
  const amount = String(event.amount);
  const t0 = rapid || isBurst || rm ? 0 : 70;

  // One font size for the whole wide lockup: crest 1.45em + name + plate, fitted to the panel.
  const wideK = (3.6 + name.length * BOWLBY_CAP + amount.length * BOWLBY_DIGIT).toFixed(2);
  // Tall (phone): name on line one, value at double size on line two.
  const tallK = (2.2 + name.length * BOWLBY_CAP).toFixed(2);

  return (
    <motion.div
      className={`ko-ov ko-bf ${rm ? 'ko-rm' : ''} ${compact ? 'is-compact' : ''} ${isBurst ? 'is-burst' : ''}`}
      style={{
        ['--t0' as string]: `${t0}ms`,
        ['--team' as string]: color,
        ['--fw' as string]: `min(var(--ko-bf-max), calc(var(--ko-bf-room) / ${wideK}))`,
        ['--ft' as string]: `min(5.4cqh, calc(84cqw / ${tallK}))`,
      }}
      initial={rm ? { opacity: 0 } : false}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.08 } }}
      transition={{ duration: rm ? 0.15 : 0 }}
      aria-live="polite"
      aria-label={`${team?.name ?? 'A team'} bids ${event.amount}`}
    >
      {!rm && !rapid && !isBurst && !compact && <div className="ko-bf-flash" />}

      <div className="ko-bf-panel">
        <div className="ko-band-pos">
          <div className="ko-band">
            <div className="ko-lockup">
              <span className="ko-lock-team">
                <Crest team={team} size="1.45em" stroke={3} />
                <span className="ko-lock-name">{name}</span>
              </span>
              <span className="ko-lock-plate">
                <span className="ko-lock-amt">{amount}</span>
                {event.delta != null && event.delta > 0 && <span className="ko-lock-delta">+{event.delta}</span>}
              </span>
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
};
