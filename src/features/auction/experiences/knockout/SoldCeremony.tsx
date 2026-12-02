import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type { OverlayProps, SoldEvent } from '../types';
import { walletLeft } from '../../live';
import {
  BOWLBY_CAP,
  BOWLBY_DIGIT,
  Crest,
  Halftone,
  Starburst,
  ZigBox,
  nameLines,
  shake,
  teamColor,
  teamInk,
  teamShort,
  useAutoDone,
} from './shared';

/** Sold timeline (ms). One loud thing per beat; the complete frame holds >= 1.5s. */
const T = {
  slam: 300, // SOLD! inside a team-colour burst, white rays to the screen edges
  dock: 1100, // SOLD! docks into the top letterbox, seam cuts the screen
  split: 1300, // portrait in from the left, team panel in from the right, collide
  price: 1600, // price lands digit by digit under the team name
  hit: 2100, // budget hit: spent chunk flashes white, turns pink
  drain: 3000, // chunk collapses, budget ticks down
  close: 5000, // letterbox closes (complete frame held 3240..5000)
  done: 5400,
};

/** Counts from `from` to `to` in a few hard steps starting at `delay` (budget tick). */
function useTick(from: number, to: number, delay: number, steps: number, stepMs: number, off: boolean) {
  const [v, setV] = useState(off ? to : from);
  useEffect(() => {
    if (off) return;
    const ids: number[] = [];
    for (let i = 1; i <= steps; i++) {
      ids.push(window.setTimeout(() => setV(Math.round(from + ((to - from) * i) / steps)), delay + i * stepMs));
    }
    return () => ids.forEach(id => window.clearTimeout(id));
  }, [from, to, delay, steps, stepMs, off]);
  return v;
}

/**
 * The K.O. card (spec 5, rebuilt after critique):
 *    0  hit-stop, 2 white frames (the stage inverts for 2 frames underneath)
 *  120  letterbox bars slam in; the stage shakes
 *  300  SOLD! slams (steps 5) inside a burst in the winning team's colour; hard white rays run to the edges
 * 1100  SOLD! docks into the top bar; a white seam cuts along the slash
 * 1300  portrait punches in from the left, the team panel (black crest, big name) from the right; they collide
 * 1600  the price lands digit by digit, white on a hard black shadow
 * 2100  budget hit: the spent chunk of the team's health bar flashes white, turns pink
 * 3000  the chunk collapses and the budget ticks down; complete frame holds to 5000
 * 5000  bars close, hold black 80ms, open on the stage (5400)
 */
export const KnockoutSoldCeremony: React.FC<OverlayProps<SoldEvent>> = ({ event, live, onDone, reducedMotion: rm, compact }) => {
  useAutoDone(onDone, rm ? 4200 : T.done);
  const shakeRef = useRef<HTMLDivElement>(null);

  const team = event.team ? live.teamsById[event.team.id] ?? event.team : null;
  const color = teamColor(team);
  const ink = teamInk(team);
  const tname = teamShort(team?.name ?? 'Unknown team');
  const player = event.player;
  const price = String(event.price);
  const after = walletLeft(team);
  const before = after + event.price;
  const alloc = team?.wallet?.allocated_tokens || Math.max(before, 1);
  const lines = nameLines(player.full_name);
  const longest = Math.max(...lines.map(l => l.length));
  const budget = useTick(before, after, T.drain, 6, 40, rm);

  useEffect(() => {
    if (rm) return;
    shake(shakeRef.current, compact ? 3 : 6, 120, T.split + 160, 4);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event.id, rm]);

  const priceFit = `min(var(--ko-sprice), calc(var(--ko-sprice-room) / ${(price.length * BOWLBY_DIGIT + 1.2).toFixed(2)}))`;
  const nameFit = `min(var(--ko-sname), calc(var(--ko-sname-room) / ${(longest * BOWLBY_CAP + 0.9).toFixed(2)}))`;
  const teamFit = `min(var(--ko-steam), calc(var(--ko-steam-room) / ${(tname.length * BOWLBY_CAP + 0.2).toFixed(2)}))`;
  const a = after / alloc;
  const b = before / alloc;

  return (
    <motion.div
      className={`ko-ov ko-sold ${rm ? 'ko-rm' : ''} ${compact ? 'is-compact' : ''}`}
      style={{ ['--team' as string]: color, ['--team-ink' as string]: ink, ['--a' as string]: a, ['--b' as string]: b }}
      initial={rm ? { opacity: 0 } : false}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.1, ease: (t: number) => (t < 0.5 ? 0 : 1) } }}
      transition={{ duration: rm ? 0.15 : 0 }}
      aria-live="assertive"
      aria-label={`Sold: ${player.full_name} to ${team?.name ?? 'a team'} for ${event.price}`}
    >
      <div className="ko-sd-content">
        <div ref={shakeRef} className="ko-sd-world">
          <div className="ko-sd-bg" />

          {/* Left of the seam: the player */}
          <div className="ko-sd-left">
            <div className="ko-sd-left-move">
              {player.photo_url ? (
                <img src={player.photo_url} alt="" className="ko-sd-photo" draggable={false} />
              ) : (
                <div className="ko-sd-photo ko-photo-none">{player.full_name.charAt(0)}</div>
              )}
              <div className="ko-sd-crush" />
              <div className="ko-sd-pname" style={{ fontSize: nameFit }}>
                {lines.map((l, i) => (
                  <ZigBox key={i} fill="#FF2E9D" edges="x" tooth={14} depth={8} className="ko-name-slab">
                    <span className="ko-name-text">{l}</span>
                  </ZigBox>
                ))}
              </div>
            </div>
          </div>

          {/* Right of the seam: the team, the price, the budget hit */}
          <div className="ko-sd-right">
            <div className="ko-sd-right-move">
              <Halftone color="rgb(0 0 0 / 0.2)" at="100% 0%" />
              <div className="ko-sd-team">
                <Crest team={team} size="var(--ko-screst)" stroke={4} knockout />
                <span className="ko-sd-tname" style={{ color: ink, fontSize: teamFit }}>
                  {tname}
                </span>
                <div className="ko-sd-price" style={{ fontSize: priceFit }}>
                  {price.split('').map((d, i) => (
                    <span key={i} className="ko-sd-digit" style={{ ['--d' as string]: `${T.price + i * 70}ms` }}>
                      {d}
                    </span>
                  ))}
                  <span className="ko-sd-tkn" style={{ ['--d' as string]: `${T.price + price.length * 70}ms` }}>
                    TKN
                  </span>
                </div>
                <div className="ko-sd-budget">
                  <span className="ko-sd-budget-label" style={{ color: ink }}>
                    BUDGET
                  </span>
                  <div className="ko-sd-budget-row">
                    <span className="ko-sd-bar">
                      <i className="ko-sd-bar-fill" />
                      <i className="ko-sd-bar-chunk">
                        <i className="ko-sd-bar-flash" />
                      </i>
                    </span>
                    <span className="ko-sd-budget-num" style={{ color: ink }}>
                      {budget}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="ko-sd-seam" />
          {!rm && <div className="ko-sd-seamflash" />}
          {!rm && (
            <div className="ko-sd-sparks" aria-hidden="true">
              {Array.from({ length: 8 }).map((_, i) => (
                <i key={i} style={{ ['--a' as string]: `${i * 45 + 22}deg` }} />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Letterbox */}
      <div className="ko-lb ko-lb-top" />
      <div className="ko-lb ko-lb-bot" />
      <div className="ko-sd-lbtext">
        <div className="ko-sd-wins">
          {tname} WINS THE ROUND
          <span className="ko-sd-wins-extra">
            {' · '}
            {player.full_name.toUpperCase()} · {event.bidCount} {event.bidCount === 1 ? 'HIT' : 'HITS'}
          </span>
        </div>
      </div>

      {/* Beat 1: rays to the screen edges and the team-colour burst behind SOLD! */}
      {!rm && <div className="ko-sd-rays" />}
      <div className="ko-sd-word">
        {!rm && <Starburst points={16} inner={0.72} fill={color} stroke="#0A0A0C" strokeWidth={5} stretch className="ko-sd-star" />}
        <span className="ko-sd-word-text">SOLD!</span>
      </div>

      {!rm && <div className="ko-sd-flash" />}
    </motion.div>
  );
};
