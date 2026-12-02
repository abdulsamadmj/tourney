import React from 'react';

/** Inline loading line: a short bar sweeping a hairline, plus a caps label. */
export const Loader: React.FC<{ label?: string; className?: string }> = ({ label = 'Loading', className = '' }) => (
  <div className={`flex flex-col items-center gap-3 ${className}`} role="status" aria-live="polite">
    <span className="relative block w-40 h-[3px] overflow-hidden bg-line">
      <span className="tf-loader-bar absolute inset-y-0 left-0 w-1/3 bg-accent" />
    </span>
    <span className="tf-label">{label}</span>
  </div>
);

/** Page-level loading state (centred in the content area). */
export const PageLoader: React.FC<{ label?: string }> = ({ label }) => (
  <div className="py-28 flex items-center justify-center">
    <Loader label={label} />
  </div>
);
