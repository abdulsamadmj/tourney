import React from 'react';
import { motion } from 'motion/react';

/** The rubber-stamp / sticker-press ease (SoldCeremony). */
export const SLAM: [number, number, number, number] = [0.55, 0, 0.9, 0.5];

const HIDDEN = 'inset(-30% -6% 130% -6%)';
const SHOWN = 'inset(-30% -6% -30% -6%)';

/**
 * Type that prints: hidden until `on`, then revealed top to bottom, in 100 ms (a quick print) or
 * over `roll` ms in step with the press roller. Reduced motion: a fade.
 */
export const Print: React.FC<{
  on: boolean;
  reduced: boolean;
  delay?: number;
  roll?: number;
  className?: string;
  style?: React.CSSProperties;
  children: React.ReactNode;
}> = ({ on, reduced, delay = 0, roll, className = '', style, children }) =>
  reduced ? (
    <motion.div className={className} style={style} initial={false} animate={{ opacity: on ? 1 : 0 }} transition={{ duration: 0.25, delay: on ? delay * 0.5 : 0 }}>
      {children}
    </motion.div>
  ) : (
    <motion.div
      className={className}
      style={style}
      initial={{ clipPath: HIDDEN }}
      animate={{ clipPath: on ? SHOWN : HIDDEN }}
      transition={on ? { duration: (roll ?? 100) / 1000, ease: 'linear', delay } : { duration: 0 }}
    >
      {children}
    </motion.div>
  );

/** The press roller: an inked drum running down the sheet from `from` (0..1 of its height) in `ms`. */
export const Roller: React.FC<{ ms: number; from?: number }> = ({ ms, from = 0 }) => (
  <motion.div
    className="mpr-roller"
    aria-hidden
    initial={{ top: `${from * 100}%` }}
    animate={{ top: ['' + from * 100 + '%', '100%'] }}
    transition={{ duration: ms / 1000, ease: 'linear' }}
  >
    <i />
  </motion.div>
);

/** Greeked body copy: ruled grey lines in columns (the story still to be set). */
export const Greek: React.FC<{ lines: number; cols: number }> = ({ lines, cols }) => (
  <div className="mpr-greek" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} aria-hidden>
    {Array.from({ length: cols }, (_, c) => (
      <div key={c}>
        {Array.from({ length: lines }, (_, i) => {
          const w = i === lines - 1 ? 46 : 78 + ((i * 37 + c * 11) % 22);
          return <i key={i} style={{ width: `${w}%` }} />;
        })}
      </div>
    ))}
  </div>
);
