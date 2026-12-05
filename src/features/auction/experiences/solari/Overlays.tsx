import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import type { OverlayProps, UnsoldEvent } from '../types';
import { FlapRow, ReducedCtx, tilesEm, useBox } from './Flap';
import { stageClearTimeout, stageTimeout } from '../../live/stageClock';

/**
 * UNSOLD: no overlay on the projector; the board itself flips the hero bid to UNSOLD (see Stage).
 * This keeps the host's timing and, inside the consoles (compact), shows the name and UNSOLD.
 */
export const SolariUnsoldStamp: React.FC<OverlayProps<UnsoldEvent>> = ({ event, onDone, reducedMotion, compact }) => {
  useEffect(() => {
    const t = stageTimeout(onDone, 2200);
    return () => stageClearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [ref, B] = useBox<HTMLDivElement>();
  if (!compact) return <span className="sr-only" aria-live="assertive">{event.player.full_name} unsold</span>;
  return (
    <ReducedCtx.Provider value={reducedMotion}>
      <motion.div
        ref={ref}
        className="sf-ov sf-root sf-board flex flex-col items-center justify-center"
        style={{ gap: B.h * 0.04 }}
        initial={{ opacity: reducedMotion ? 0 : 1 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: 0.12 } }}
        transition={{ duration: 0.15 }}
      >
        <span className="sf-plain" style={{ fontSize: Math.max(14, B.h * 0.08), color: 'var(--muted)' }}>
          {event.player.full_name}
        </span>
        <span style={{ fontSize: Math.min(B.h * 0.2, (B.w * 0.85) / tilesEm(6)) }}>
          <FlapRow text="UNSOLD" length={6} weight={7} />
        </span>
      </motion.div>
    </ReducedCtx.Provider>
  );
};
