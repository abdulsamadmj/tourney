import React from 'react';

/** Three sheared bars (volt, white, navy) that cross the frame once on mount: the broadcast cut. */
export const Wipes: React.FC<{ delay?: number }> = ({ delay = 0 }) => (
  <div className="ddr-wipes" aria-hidden style={{ ['--d' as string]: `${delay}ms` }}>
    <i />
    <i />
    <i />
  </div>
);

/**
 * News ticker: a hot tag plate and the text scrolling right to left (static with reduced motion).
 * The text is repeated so the loop never shows a gap.
 */
export const NewsTicker: React.FC<{ text: string; tag: string; reduced: boolean; className?: string }> = ({ text, tag, reduced, className = '' }) => {
  const item = (
    <span className="ddr-ticker-item">
      {text}
      <i className="ddr-ticker-sep" />
    </span>
  );
  return (
    <div className={`ddr-ticker ${className}`} aria-hidden>
      <span className="dd-plate dd-plate--hot ddr-ticker-tag">
        <span className="dd-in dd-label">{tag}</span>
      </span>
      <div className="ddr-ticker-run">
        <div className="ddr-ticker-track" data-static={reduced ? '' : undefined} key={text}>
          {item}
          {item}
          {item}
          {item}
        </div>
      </div>
    </div>
  );
};
