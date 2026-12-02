import React from 'react';
import { useCountdown } from '../live';

export interface BidClockProps {
  endsAt: number | null;
  totalSeconds: number;
  /** Freeze the display (auction paused). */
  paused?: boolean;
  className?: string;
  /** Seconds text size class. */
  textClass?: string;
  /** Bar thickness class. */
  barClass?: string;
}

/**
 * rAF-smooth bid clock leaf (spec 0.3): seconds + a draining bar (scaleX, no layout work).
 * Last 10s turns `--warn`, last 5s `--bad`.
 */
export const BidClock: React.FC<BidClockProps> = ({
  endsAt,
  totalSeconds,
  paused,
  className = '',
  textClass = 'text-2xl',
  barClass = 'h-1.5',
}) => {
  const left = useCountdown(paused ? null : endsAt);
  const has = left != null && totalSeconds > 0;
  const frac = has ? Math.min(1, left / totalSeconds) : 0;
  const tone = !has ? 'text-muted' : left <= 5 ? 'text-bad' : left <= 10 ? 'text-warn' : 'text-ink';
  const barTone = !has ? 'bg-line' : left <= 5 ? 'bg-bad' : left <= 10 ? 'bg-warn' : 'bg-ink';
  const label = paused ? 'HOLD' : !has ? '--' : left <= 0 ? '0.0' : left < 10 ? left.toFixed(1) : String(Math.ceil(left));
  return (
    <div className={`flex min-w-0 items-center gap-3 ${className}`} role="timer" aria-label="Bid clock">
      <div className={`relative min-w-0 flex-1 overflow-hidden rounded-full bg-surface-2 ${barClass}`}>
        <div
          className={`absolute inset-0 origin-left ${barTone}`}
          style={{ transform: `scaleX(${frac})` }}
        />
      </div>
      <span className={`shrink-0 font-mono font-bold tabular-nums leading-none ${tone} ${textClass}`} style={{ minWidth: '2.6em', textAlign: 'right' }}>
        {label}
      </span>
    </div>
  );
};
