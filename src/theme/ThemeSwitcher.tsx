import React, { useEffect, useRef, useState } from 'react';
import { useTheme } from './ThemeProvider';
import { canPickTournamentTheme } from './resolveTheme';
import { useOptionalTournament } from '@/features/tournament/TournamentContext';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import { THEME_SETTINGS_KEY, tournamentThemeOf } from '@/lib/tournament/theme';
import type { TournamentSettings } from '@/types/database.types';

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

/** Whether the viewer may pick the stage theme here: inside a tournament they own or co-admin. */
export function useCanPickTheme(): boolean {
  const t = useOptionalTournament();
  return Boolean(t && canPickTournamentTheme(t.viewer.role));
}

const withTheme = (settings: TournamentSettings, id: string): TournamentSettings => ({
  ...settings,
  extra_settings: { ...(settings.extra_settings ?? {}), [THEME_SETTINGS_KEY]: id },
});

/**
 * The tournament's stage theme picker, for its owner and co-admins only (renders nothing for
 * captains, the public, signed-out viewers, or outside a tournament). A pick is saved to the
 * tournament's settings on the server, applied here at once, and reaches every other open screen
 * of the tournament live. Semantic tokens only, safe in any navbar or stage.
 */
export const ThemeSwitcher: React.FC<ThemeSwitcherProps> = ({ layout = 'popover', placement = 'down', className = '' }) => {
  const { experience, experiences, previewing } = useTheme();
  const t = useOptionalTournament();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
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

  if (!t || !canPickTournamentTheme(t.viewer.role)) return null;

  // The tournament's saved theme (what everyone sees), which a ?theme= tab preview may be hiding here.
  const savedId = tournamentThemeOf(t.settings) ?? (previewing ? null : experience.meta.id);

  const pick = async (id: string) => {
    setOpen(false);
    if (saving || id === tournamentThemeOf(t.settings)) return;
    const before = t.settings;
    t.syncSettings(withTheme(before, id)); // optimistic: this screen switches now
    setSaving(true);
    try {
      t.syncSettings(await dataService.updateTournamentSettings(t.tournament.id, { theme: id }));
    } catch (err) {
      t.syncSettings(before);
      toast.error('Could not change the theme', err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const list = (
    <ul role="listbox" aria-label="Tournament theme" className="flex flex-col gap-0.5" aria-busy={saving || undefined}>
      {experiences.map(exp => {
        const active = exp.meta.id === savedId;
        return (
          <li key={exp.meta.id}>
            <button
              type="button"
              role="option"
              aria-selected={active}
              disabled={saving}
              onClick={() => void pick(exp.meta.id)}
              className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-card-sm text-left text-xs font-body cursor-pointer transition-colors disabled:cursor-wait ${
                active ? 'bg-accent text-accent-ink' : 'text-ink hover:bg-surface-2'
              }`}
              title={exp.meta.tagline}
              data-theme-option={exp.meta.id}
            >
              <Swatches colors={exp.meta.swatches} />
              <span className="truncate font-semibold">{exp.meta.name}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );

  if (layout === 'list') return <div className={className} data-testid="theme-picker">{list}</div>;

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`} data-testid="theme-picker">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className="flex items-center gap-2 px-2 py-1 rounded-card-sm border border-line bg-surface text-ink text-xs font-body cursor-pointer hover:bg-surface-2"
        title={`Theme for everyone in this tournament: ${experience.meta.name}`}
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
          <p className="px-2 pt-1 pb-1.5 text-[10.5px] text-muted leading-snug max-w-56">Everyone in this tournament sees this theme.</p>
          {list}
        </div>
      )}
    </div>
  );
};
