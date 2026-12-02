import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import type { NominatedEvent, OverlayProps, UnsoldEvent } from '../types';
import { FlapRow, ReducedCtx, Silk, tilesEm, useBox } from './Flap';
import { AMBER, INK_DIM, nameLines, posLabel, two, useIsPhone } from './parts';

/**
 * UNSOLD (spec 2): no overlay, no colour. On the projector the board itself does it: the name
 * stays, UNSOLD flips onto the bid tiles in paper white, the photo loses its amber, hold, then
 * everything blanks (see Stage). This keeps the host's timing and, inside the consoles
 * (compact), draws the same rows in a contained panel.
 */
export const SolariUnsoldStamp: React.FC<OverlayProps<UnsoldEvent>> = ({ event, onDone, reducedMotion, compact }) => {
  useEffect(() => {
    const t = window.setTimeout(onDone, 2500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [ref, B] = useBox<HTMLDivElement>();
  if (!compact) return <span className="sr-only" aria-live="assertive">{event.player.full_name} unsold</span>;
  const { lines, cols } = nameLines(event.player.full_name, 8);
  return (
    <ReducedCtx.Provider value={reducedMotion}>
      <motion.div
        ref={ref}
        className="sf-ov sf-root sf-board flex flex-col items-center justify-center"
        style={{ gap: B.h * 0.03 }}
        initial={{ opacity: reducedMotion ? 0 : 1 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: 0.12 } }}
        transition={{ duration: 0.15 }}
      >
        <div className="flex flex-col" style={{ gap: '0.07em', fontSize: Math.min(B.h * 0.1, (B.w * 0.9) / tilesEm(cols)) }}>
          {lines.map((l, i) => (
            <FlapRow key={i} text={l} length={cols} delay={i * 60} weight={6} ink={INK_DIM} />
          ))}
        </div>
        <div style={{ fontSize: Math.min(B.h * 0.16, (B.w * 0.9) / tilesEm(6)) }}>
          <FlapRow text="UNSOLD" length={6} delay={200} weight={7} />
        </div>
      </motion.div>
    </ReducedCtx.Provider>
  );
};

/**
 * Nomination: a line-by-line lot card on the board (LOT / NAME / position / opening price)
 * over the stage's main area for ~1.5s while the board resolves the new lot beneath it.
 * Registering an intro also makes the host hold a nomination until a running ceremony ends.
 */
export const SolariNominatedIntro: React.FC<OverlayProps<NominatedEvent>> = ({ event, live, onDone, reducedMotion, compact }) => {
  const phone = useIsPhone() || Boolean(compact);
  useEffect(() => {
    const t = window.setTimeout(onDone, compact ? 1600 : 1500);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const lotIdx = live.auctionPlayers.findIndex(ap => ap.player_id === event.player.id) + 1;
  const [ref, B] = useBox<HTMLDivElement>();
  const [region, setRegion] = useState<{ top: number; bottom: number } | null>(null);
  useEffect(() => {
    if (compact) return;
    const m = document.querySelector<HTMLElement>('[data-sf-main]');
    if (m) {
      const r = m.getBoundingClientRect();
      setRegion({ top: r.top, bottom: window.innerHeight - r.bottom });
    }
  }, [compact]);

  const p = event.player;
  const rows = [
    `LOT ${two(lotIdx)}`,
    ...(phone ? nameLines(p.full_name, 0).lines : [p.full_name.toUpperCase()]),
    [posLabel(p.position), `OVR ${p.rating}`, !phone && p.nickname ? `"${p.nickname.toUpperCase()}"` : ''].filter(Boolean).join('  '),
    `OPENS AT ${event.startingBid} TKN`,
  ];
  const longest = Math.max(...rows.map(r => Array.from(r).length));
  const padX = phone ? 16 : B.w * 0.025;
  const W = Math.max(0, B.w - padX * 2);
  const f = Math.min(B.h * (phone ? 0.075 : 0.11), W / tilesEm(longest + 1));
  const cols = Math.max(longest + 1, Math.floor((W + 0.07 * f) / (0.71 * f)));

  return (
    <ReducedCtx.Provider value={reducedMotion}>
      <motion.div
        className="sf-ov sf-root"
        initial={{ opacity: reducedMotion ? 0 : 1 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: 0.1 } }}
        transition={{ duration: 0.15 }}
      >
        <div
          ref={ref}
          className="absolute left-0 right-0 sf-board flex flex-col justify-center"
          style={{ top: region?.top ?? 0, bottom: region?.bottom ?? 0, padding: `0 ${padX}px`, gap: B.h * 0.03 }}
        >
          {B.w > 0 && (
            <>
              <Silk>Now on the board</Silk>
              <div className="flex flex-col" style={{ fontSize: f, gap: '0.16em' }}>
                {rows.map((r, i) => (
                  <FlapRow
                    key={i}
                    text={r}
                    length={cols}
                    delay={i * 70}
                    stagger={22}
                    steps={4}
                    weight={i === 1 ? 7 : 6}
                    ink={i === 0 ? AMBER : i >= rows.length - 2 ? INK_DIM : undefined}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </motion.div>
    </ReducedCtx.Provider>
  );
};
