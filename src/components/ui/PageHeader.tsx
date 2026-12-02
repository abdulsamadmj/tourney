import React from 'react';
import { motion, useReducedMotion } from 'motion/react';

export interface PageHeaderProps {
  title: React.ReactNode;
  /** Caps line above the title. */
  eyebrow?: React.ReactNode;
  /** Short line under the title. */
  description?: React.ReactNode;
  /** Right side: filters, actions, meta. */
  actions?: React.ReactNode;
  className?: string;
}

/**
 * Page heading for public pages: display title on the page ground with a rule below.
 * Not a card. Admin/captain pages already get their title in the top bar.
 */
export const PageHeader: React.FC<PageHeaderProps> = ({ title, eyebrow, description, actions, className = '' }) => {
  const reduce = useReducedMotion();
  return (
    <header className={`flex flex-col gap-4 md:flex-row md:items-end md:justify-between pb-5 border-b border-line ${className}`}>
      <motion.div
        className="min-w-0"
        initial={{ opacity: 0, x: reduce ? 0 : -10 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
      >
        {eyebrow && <div className="tf-label mb-3">{eyebrow}</div>}
        <h1 className="tf-display text-[40px] sm:text-[56px]">{title}</h1>
        {description && <p className="mt-3 max-w-2xl text-sm text-muted leading-relaxed">{description}</p>}
      </motion.div>
      {actions && <div className="flex flex-wrap items-center gap-3 md:justify-end">{actions}</div>}
    </header>
  );
};
