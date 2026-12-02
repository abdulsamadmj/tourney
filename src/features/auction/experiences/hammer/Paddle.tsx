import React, { useEffect, useId, useRef } from 'react';
import { useAnimate } from 'motion/react';
import type { Team } from '@/types/database.types';
import { monogram } from '../../live';
import { EASE_IO, fillOf, inkOn } from './shared';

type TeamLike = Pick<Team, 'name' | 'primary_color' | 'secondary_color'>;

/**
 * A classic auction bidding paddle: a round head in the club's primary colour with its
 * monogram in readable ink, a secondary-colour rim, and a short turned wooden handle.
 * viewBox 60 x 100 (head r 27 at the top, handle below).
 */
export const PaddleArt: React.FC<{ team: TeamLike | null | undefined; className?: string; style?: React.CSSProperties }> = ({ team, className, style }) => {
  const id = useId().replace(/:/g, '');
  const face = team ? fillOf(team) : 'var(--surface-2)';
  const rim = team?.secondary_color || 'var(--line)';
  const ink = team ? inkOn(face) : 'var(--muted)';
  const mono = team ? monogram(team.name) : '–';
  return (
    <svg viewBox="0 0 60 100" className={className} style={style} aria-hidden="true">
      <defs>
        <clipPath id={`pd${id}`}>
          <circle cx="30" cy="29" r="24.5" />
        </clipPath>
      </defs>
      {/* handle */}
      <rect x="25.5" y="50" width="9" height="47" rx="4.5" fill="var(--hm-mahogany)" />
      <rect x="27" y="52" width="2.4" height="43" rx="1.2" fill="var(--hm-wood-hi)" />
      <rect x="24.5" y="56" width="11" height="4" rx="2" fill="var(--hm-wood-hi)" />
      {/* head: rim, face, monogram */}
      <circle cx="30" cy="29" r="28" fill={rim} />
      <circle cx="30" cy="29" r="24.5" fill={face} />
      <rect x="0" y="40" width="60" height="20" fill="rgba(0,0,0,0.12)" clipPath={`url(#pd${id})`} />
      <text
        x="30"
        y="37.5"
        textAnchor="middle"
        fontFamily="var(--font-display)"
        fontWeight={800}
        fontSize={mono.length > 1 ? 24 : 28}
        letterSpacing="0.5"
        fill={ink}
      >
        {mono}
      </text>
    </svg>
  );
};

/**
 * Resting paddle that raises when its club bids (snappy lift with a little overshoot), stays up
 * while the club leads, and settles back down when outbid. `popKey` changes on every bid by
 * this club, so a burst gives quick successive raises.
 */
export const Paddle: React.FC<{
  team: TeamLike;
  raised: boolean;
  popKey: string | null;
  reduced: boolean;
  /** Lift as a fraction of the paddle height. */
  lift?: number;
  className?: string;
}> = ({ team, raised, popKey, reduced, lift = 0.4, className = '' }) => {
  const [scope, animate] = useAnimate();
  const first = useRef(true);
  useEffect(() => {
    const el = scope.current as HTMLElement | null;
    if (!el) return;
    const up = `${-lift * 100}%`;
    if (first.current) {
      first.current = false;
      void animate(el, { y: raised ? up : '0%', rotate: 0 }, { duration: 0 });
      return;
    }
    if (reduced) {
      void animate(el, { y: raised ? up : '0%', rotate: 0 }, { duration: 0.15 });
      return;
    }
    if (raised) {
      void animate(
        el,
        { y: [null, `${-lift * 132}%`, up], rotate: [null, -7, 0] },
        { duration: 0.24, times: [0, 0.46, 1], ease: ['easeOut', [0.34, 1.4, 0.64, 1]] }
      );
    } else {
      void animate(el, { y: '0%', rotate: 0 }, { duration: 0.28, ease: EASE_IO });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [raised, popKey, reduced]);
  return (
    <span ref={scope} className={`hm-paddle ${className}`} data-raised={raised ? '' : undefined}>
      <PaddleArt team={team} />
    </span>
  );
};

export default Paddle;
