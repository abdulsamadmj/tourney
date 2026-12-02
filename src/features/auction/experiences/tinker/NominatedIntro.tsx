import React from 'react';
import type { NominatedEvent, OverlayProps } from '../types';
import { useAutoDone } from './shared';

/**
 * Nominate (spec 8, 900ms): the photo drops from 1.06 at -6deg to 1 at -3deg, the tape draws
 * across, the name reveals line by line, then the tag and lot. The Stage plays it on its own
 * player island while this event is active (it keys the entry on the event id); this overlay
 * only holds the beat, so a nomination that waited behind a sold ceremony plays in view.
 */
export const TinkerNominatedIntro: React.FC<OverlayProps<NominatedEvent>> = ({ event, onDone, compact }) => {
  useAutoDone(onDone, compact ? 10 : 900);
  return <div className="tk-ov" aria-live="polite" aria-label={`Next lot: ${event.player.full_name}`} />;
};
