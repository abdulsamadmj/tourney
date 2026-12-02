import React, { useEffect, useRef, useState } from 'react';
import { useTheme } from './ThemeProvider';

export interface ThemeSwitcherProps {
  /** `popover` (default): compact button that opens a menu. `list`: always-visible vertical list. */
  layout?: 'popover' | 'list';
  /** Which way the popover opens. */
  placement?: 'down' | 'up';
  className?: string;
}

const Swatches: React.FC<{ colors: string[]; size?: number }> = ({ colors, size = 10 }) => (
  <span className="inline-flex shrink-0" aria-hidden>
    {colors.slice(0, 4).map((c, i) => (
      <span
        key={i}
        className="rounded-full border border-line"
        style={{ width: size, height: size, background: c, marginLeft: i ? -size / 3 : 0 }}
      />
    ))}
  </span>
);

/** Theme picker driven by the experience registry. Semantic tokens only, safe in any navbar or stage. */
export const ThemeSwitcher: React.FC<ThemeSwitcherProps> = ({ layout = 'popover', placement = 'down', className = '' }) => {
  const { experience, experiences, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const list = (
    <ul role="listbox" aria-label="Theme" className="flex flex-col gap-0.5">
      {experiences.map(exp => {
        const active = exp.meta.id === experience.meta.id;
        return (
          <li key={exp.meta.id}>
            <button
              type="button"
              role="option"
              aria-selected={active}
              onClick={() => {
                setTheme(exp.meta.id);
                setOpen(false);
              }}
              className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-card-sm text-left text-xs font-body cursor-pointer transition-colors ${
                active ? 'bg-accent text-accent-ink' : 'text-ink hover:bg-surface-2'
              }`}
              title={exp.meta.tagline}
            >
              <Swatches colors={exp.meta.swatches} />
              <span className="truncate font-semibold">{exp.meta.name}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );

  if (layout === 'list') return <div className={className}>{list}</div>;

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className="flex items-center gap-2 px-2 py-1 rounded-card-sm border border-line bg-surface text-ink text-xs font-body cursor-pointer hover:bg-surface-2"
        title={`Theme: ${experience.meta.name}`}
      >
        <Swatches colors={experience.meta.swatches} />
        <span className="font-semibold">{experience.meta.name}</span>
      </button>
      {open && (
        <div
          className={`absolute right-0 z-[90] min-w-48 p-1 rounded-card-sm border border-line bg-surface shadow-card ${
            placement === 'up' ? 'bottom-full mb-1' : 'top-full mt-1'
          }`}
        >
          {list}
        </div>
      )}
    </div>
  );
};
