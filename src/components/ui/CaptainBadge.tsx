import React from 'react';

/**
 * The captain's armband mark everywhere a player is shown: a small yellow "C" (the same as on the
 * lineup pitch, `.lu-cap`). `inline` sits after a name; `overlay` on a face's corner (the parent
 * must be positioned).
 */
export const CaptainBadge: React.FC<{ variant?: 'inline' | 'overlay'; size?: number; className?: string }> = ({ variant = 'inline', size = 16, className = '' }) => (
  <span
    className={`inline-grid place-items-center rounded-full font-display font-extrabold leading-none shrink-0 ${variant === 'overlay' ? 'absolute -top-0.5 -right-0.5 z-[1]' : 'align-middle'} ${className}`}
    style={{ width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.6)), background: '#facc15', color: '#1a1400', boxShadow: '0 0 0 2px rgb(0 0 0 / 0.3)' }}
    aria-label="Captain"
    title="Captain"
    data-captain-badge=""
  >
    C
  </span>
);

export default CaptainBadge;
