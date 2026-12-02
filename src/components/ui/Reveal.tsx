import React from 'react';
import { motion, useReducedMotion, type Variants } from 'motion/react';

const EASE = [0.16, 1, 0.3, 1] as const;

/**
 * Entrance stagger. Wrap blocks in <Stagger> and each block in <Reveal>.
 * Defaults keep the whole sequence under 400ms for up to ~5 blocks
 * (220ms per block, 35ms stagger). Transform + opacity only; reduced motion = opacity only.
 */
export const Stagger: React.FC<{
  children: React.ReactNode;
  className?: string;
  stagger?: number;
  delay?: number;
  as?: 'div' | 'section' | 'ul' | 'main';
}> = ({ children, className, stagger = 0.035, delay = 0, as = 'div' }) => {
  const Comp = motion[as];
  const variants: Variants = { hidden: {}, show: { transition: { staggerChildren: stagger, delayChildren: delay } } };
  return (
    <Comp className={className} variants={variants} initial="hidden" animate="show">
      {children}
    </Comp>
  );
};

export const Reveal: React.FC<{
  children: React.ReactNode;
  className?: string;
  /** Travel in px (default 10). */
  y?: number;
  x?: number;
  as?: 'div' | 'section' | 'li' | 'article' | 'aside';
  style?: React.CSSProperties;
}> = ({ children, className, y = 10, x = 0, as = 'div', style }) => {
  const reduce = useReducedMotion();
  const Comp = motion[as];
  const variants: Variants = {
    hidden: { opacity: 0, y: reduce ? 0 : y, x: reduce ? 0 : x },
    show: { opacity: 1, y: 0, x: 0, transition: { duration: reduce ? 0.15 : 0.22, ease: EASE } },
  };
  return (
    <Comp className={className} variants={variants} style={style}>
      {children}
    </Comp>
  );
};
