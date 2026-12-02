import React from 'react';

/** 2D fallback for the rostrum's position prop: one flat SVG icon per position. */
export const PropIcon: React.FC<{ position: string | null | undefined; className?: string }> = ({ position, className }) => {
  const p = (position ?? '').toUpperCase();
  const ivory = 'var(--hm-plate)';
  const dark = '#2A2E2C';
  const accent = '#9E2246';
  const ball = (cx: number, cy: number, r: number) => (
    <g>
      <circle cx={cx} cy={cy} r={r} fill={ivory} />
      <polygon
        points={[0, 1, 2, 3, 4].map(i => `${cx + Math.sin((i * 2 * Math.PI) / 5) * r * 0.36},${cy - Math.cos((i * 2 * Math.PI) / 5) * r * 0.36}`).join(' ')}
        fill={dark}
      />
      {[0, 1, 2, 3, 4].map(i => (
        <line
          key={i}
          x1={cx + Math.sin((i * 2 * Math.PI) / 5) * r * 0.36}
          y1={cy - Math.cos((i * 2 * Math.PI) / 5) * r * 0.36}
          x2={cx + Math.sin((i * 2 * Math.PI) / 5) * r}
          y2={cy - Math.cos((i * 2 * Math.PI) / 5) * r}
          stroke={dark}
          strokeWidth={r * 0.08}
        />
      ))}
    </g>
  );
  const boot = (
    <g>
      <path d="M8 66 C8 44 14 36 24 34 L30 34 C34 44 44 48 60 50 C78 52 90 56 90 64 L90 68 L8 68 Z" fill="#161817" />
      <rect x="6" y="66" width="86" height="7" rx="3" fill={ivory} />
      {[18, 30, 62, 74, 84].map(x => (
        <rect key={x} x={x} y="73" width="5" height="5" rx="1" fill="#C9A44E" />
      ))}
      {[40, 47, 54].map(x => (
        <line key={x} x1={x} y1="44" x2={x + 4} y2="50" stroke={ivory} strokeWidth="2.4" />
      ))}
      <rect x="16" y="30" width="16" height="5" rx="2.5" fill={accent} />
    </g>
  );
  let body: React.ReactNode;
  if (p === 'GK') {
    const glove = (dx: number, flip: boolean) => (
      <g transform={`translate(${dx} 0) ${flip ? 'translate(40 0) scale(-1 1)' : ''}`}>
        <rect x="4" y="36" width="32" height="32" rx="7" fill={ivory} />
        {[6, 13, 20, 27].map((x, i) => (
          <rect key={x} x={x} y={14 + Math.abs(1.5 - i) * 3} width="7" height="28" rx="3.5" fill={ivory} />
        ))}
        <rect x="30" y="36" width="9" height="20" rx="4.5" transform="rotate(35 34 46)" fill={ivory} />
        <rect x="2" y="64" width="36" height="14" rx="4" fill={dark} />
        <rect x="2" y="66" width="36" height="5" fill={accent} />
      </g>
    );
    body = (
      <>
        {glove(6, false)}
        {glove(52, true)}
      </>
    );
  } else if (p === 'DEF') {
    const pad = (dx: number) => (
      <g transform={`translate(${dx} 0)`}>
        <path d="M4 14 Q20 6 36 14 L34 66 Q20 74 6 66 Z" fill="#ECE6D9" />
        <rect x="0" y="22" width="40" height="7" rx="2" fill={dark} />
        <path d="M6 62 Q20 70 34 62 L34 66 Q20 74 6 66 Z" fill={dark} />
      </g>
    );
    body = (
      <>
        {pad(8)}
        {pad(52)}
      </>
    );
  } else if (p === 'FWD') body = boot;
  else if (p === 'ALL_ROUNDER')
    body = (
      <>
        <g transform="translate(-4 4) scale(0.8)">{boot}</g>
        {ball(80, 62, 15)}
      </>
    );
  else body = ball(50, 46, 32);
  return (
    <svg viewBox="0 0 100 80" className={className} aria-hidden="true">
      {body}
    </svg>
  );
};

export default PropIcon;
