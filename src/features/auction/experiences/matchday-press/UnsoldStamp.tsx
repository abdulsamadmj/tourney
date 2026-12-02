import React from 'react';
import { motion } from 'motion/react';
import type { OverlayProps, UnsoldEvent } from '../types';
import { EASE, Fit, HalftonePhoto, InkStamp, useAutoDone, useBox, useLiveAnchor } from './shared';

/* ---------------------------------------------------------------------------
   UNSOLD: petrol NO SALE stamp hits the photo frame's corner and the bid is
   struck through in petrol (Stage). 1600ms.
   --------------------------------------------------------------------------- */
export const PressUnsoldStamp: React.FC<OverlayProps<UnsoldEvent>> = ({ event, onDone, reducedMotion: reduced, compact }) => {
  const [ref, box] = useBox<HTMLDivElement>();
  const anchor = useLiveAnchor('photo', ref, compact);
  useAutoDone(onDone, 1600);
  const W = box.w;
  const H = box.h;

  if (anchor === undefined || !W) return <div ref={ref} className="mp-ov" />;

  if (anchor) {
    // Bottom-left corner of the photo frame, 15% hanging off the edge, eyes clear.
    const sw = Math.max(200, anchor.w * 0.78);
    return (
      <div ref={ref} className="mp-ov">
        <motion.div
          className="absolute"
          style={{ left: anchor.x - sw * 0.15, top: anchor.y + anchor.h * 0.86, width: sw, rotate: -6 }}
          initial={reduced ? { opacity: 0 } : { scale: 1.3, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={reduced ? { duration: 0.15 } : { delay: 0.08, duration: 0.08, ease: [0.55, 0, 0.9, 0.5], opacity: { delay: 0.08, duration: 0.01 } }}
        >
          <InkStamp text="NO SALE" color="var(--mp-petrol)" plate="var(--surface)" style={{ width: '100%' }} seed={event.seq + 2} />
        </motion.div>
      </div>
    );
  }

  // Self-contained (consoles, or no stage photo): sticker + stamp, then out to the right.
  const ph = Math.min(H * (compact ? 0.62 : 0.4), W * 0.5);
  const pw = ph * 0.78;
  return (
    <div ref={ref} className="mp-ov">
      <motion.div className="absolute inset-0" style={{ background: 'var(--bg)' }} initial={{ opacity: 0 }} animate={{ opacity: 0.6 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }} />
      <motion.div
        className="absolute"
        style={{ left: W / 2 - pw / 2, top: H / 2 - ph / 2, width: pw, height: ph }}
        initial={reduced ? { opacity: 0 } : { x: -W * 0.2, opacity: 0, rotate: -2 }}
        animate={reduced ? { opacity: 1 } : { x: [-W * 0.2, 0, 0, W * 0.9], opacity: [0, 1, 1, 1], rotate: -2 }}
        exit={{ opacity: 0, transition: { duration: 0.1 } }}
        transition={reduced ? { duration: 0.15 } : { duration: 1.3, times: [0, 0.15, 0.7, 1], ease: [EASE, 'linear', [0.5, 0, 0.9, 0.4]] }}
      >
        <div className="mp-hero-sticker" style={{ width: '100%', height: '100%', padding: ph * 0.035, boxShadow: '5px 5px 0 var(--ink)' }}>
          <HalftonePhoto player={event.player} pitch={4} />
          <div className="mp-hs-strip" style={{ height: ph * 0.13 }}>
            <Fit className="mp-strip-name" max={ph * 0.065} style={{ display: 'flex', justifyContent: 'center' }}>{event.player.full_name}</Fit>
          </div>
        </div>
        <motion.div
          className="absolute"
          style={{ left: -pw * 0.1, width: pw * 1.2, top: ph * 0.5, rotate: 8 }}
          initial={reduced ? false : { scale: 2.2, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={reduced ? { duration: 0 } : { delay: 0.28, duration: 0.12, ease: [0.55, 0, 0.9, 0.5], opacity: { delay: 0.28, duration: 0.02 } }}
        >
          <InkStamp text="NO SALE" color="var(--mp-petrol)" plate="var(--surface)" style={{ width: '100%', display: 'block' }} seed={event.seq + 2} />
        </motion.div>
      </motion.div>
    </div>
  );
};
