import React from 'react';
import { motion } from 'motion/react';
import type { NominatedEvent, OverlayProps } from '../types';
import { nameLines, pad2, useAutoDone, useBox, useLiveAnchor } from './shared';

/* ---------------------------------------------------------------------------
   NOMINATED: a print head wipes the info column left → right (300ms); the new
   name, position and stats are already in place behind it.
   --------------------------------------------------------------------------- */
export const PressNominatedIntro: React.FC<OverlayProps<NominatedEvent>> = ({ event, live, onDone, reducedMotion: reduced, compact }) => {
  const [ref, box] = useBox<HTMLDivElement>();
  const info = useLiveAnchor('info', ref, compact);
  const ok = info !== undefined && box.w > 0;
  useAutoDone(onDone, info ? 760 : 1500);
  const lotIdx = live.auctionPlayers.findIndex(ap => ap.player_id === event.player.id);

  if (!ok) return <div ref={ref} className="mp-ov" style={{ pointerEvents: 'none' }} />;

  if (info) {
    const r = info;
    const headW = Math.max(6, box.h * 0.008);
    return (
      <div ref={ref} className="mp-ov" style={{ pointerEvents: 'none' }}>
        {/* the unprinted sheet, peeled back by the head */}
        <motion.div
          className="absolute"
          style={{ left: r.x - 4, top: r.y - 4, width: r.w + 8, height: r.h + 8, background: 'var(--bg)', backgroundImage: 'var(--mp-paper-grain)', backgroundBlendMode: 'multiply' }}
          initial={reduced ? { opacity: 1 } : { clipPath: 'inset(0 0 0 0%)' }}
          animate={reduced ? { opacity: 0 } : { clipPath: 'inset(0 0 0 100%)' }}
          transition={reduced ? { duration: 0.15, delay: 0.05 } : { delay: 0.06, duration: 0.3, ease: [0.4, 0, 0.6, 1] }}
        />
        {!reduced && (
          <motion.div
            className="absolute"
            style={{ left: r.x - 4, top: r.y - 10, height: r.h + 20, width: headW }}
            initial={{ x: 0, opacity: 1 }}
            animate={{ x: r.w + 8, opacity: [1, 1, 0] }}
            transition={{ delay: 0.06, duration: 0.3, ease: [0.4, 0, 0.6, 1], opacity: { delay: 0.06, duration: 0.36, times: [0, 0.83, 1] } }}
          >
            <span className="absolute inset-0" style={{ background: 'var(--mp-verm)', transform: 'translate(-3px, 2px)', mixBlendMode: 'multiply' }} />
            <span className="absolute inset-0" style={{ background: 'var(--ink)' }} />
          </motion.div>
        )}
      </div>
    );
  }

  // Console / no stage: a lot slip slides across.
  const W = box.w;
  const H = box.h;
  const sw = Math.min(W * 0.86, 520);
  return (
    <div ref={ref} className="mp-ov" style={{ pointerEvents: 'none' }}>
      <motion.div
        className="absolute"
        style={{ left: W / 2 - sw / 2, top: H * 0.38, width: sw, background: 'var(--surface)', border: '1.5px solid var(--ink)', boxShadow: '4px 4px 0 var(--ink)', padding: '12px 16px', rotate: -2 }}
        initial={reduced ? { opacity: 0 } : { x: -W, opacity: 1 }}
        animate={reduced ? { opacity: 1 } : { x: [-W, 0, 0, W], opacity: 1 }}
        exit={{ opacity: 0, transition: { duration: 0.1 } }}
        transition={reduced ? { duration: 0.15 } : { duration: 1.5, times: [0, 0.16, 0.82, 1], ease: [[0.2, 0.9, 0.25, 1], 'linear', [0.5, 0, 0.9, 0.4]] }}
      >
        <div className="flex justify-between mp-mono" style={{ fontSize: 12 }}>
          <span>Lot {pad2(lotIdx + 1)}</span>
          <span style={{ color: 'var(--mp-verm)' }}>Into the ring</span>
        </div>
        <div className="font-display mp-x" style={{ fontWeight: 900, fontSize: Math.min(40, sw * 0.08), lineHeight: 0.9, textTransform: 'uppercase', letterSpacing: '-0.03em', marginTop: 6 }}>
          {nameLines(event.player.full_name).join(' ')}
        </div>
        <div className="mp-mono" style={{ fontSize: 12, marginTop: 6 }}>
          {event.player.position} · Ovr {event.player.rating} · opens at {event.startingBid}
        </div>
      </motion.div>
    </div>
  );
};
