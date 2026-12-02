import React from 'react';

export interface StatProps {
  value: React.ReactNode;
  label: React.ReactNode;
  /** Small unit after the value (e.g. "TKN", "/ 10"). */
  unit?: React.ReactNode;
  tone?: 'ink' | 'accent' | 'good' | 'bad';
  /** Value font size in px (default 28). */
  size?: number;
  className?: string;
}

/** `tf-stat`: big tabular number over a caps label. */
export const Stat: React.FC<StatProps> = ({ value, label, unit, tone = 'ink', size, className = '' }) => (
  <div className={`tf-stat ${className}`} data-tone={tone}>
    <span className="tf-stat-value" style={size ? { fontSize: size } : undefined}>
      {value}
      {unit != null && <small>{unit}</small>}
    </span>
    <span className="tf-stat-label">{label}</span>
  </div>
);
