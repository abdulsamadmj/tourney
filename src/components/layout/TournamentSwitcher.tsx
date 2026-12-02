/**
 * Tournament switcher (docs/design/MULTI_TENANT.md section 4.4, "Switcher").
 *
 * Managers get a compact menu: their tournaments (current one ticked), "My tournaments"
 * (/dashboard) and "New tournament" (/new). Captains and other viewers see the plain name.
 * Keyboard: Enter / Space / ArrowDown open, ArrowUp / ArrowDown move, Esc closes.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, ChevronsUpDown, LayoutGrid, Plus } from 'lucide-react';
import { useAuth } from '@/features/authentication/AuthContext';
import { useOptionalTournament } from '@/features/tournament/TournamentContext';
import { tPath } from '@/lib/tournament/paths';

export interface TournamentSwitcherProps {
  className?: string;
  /** Icon-only trigger (collapsed rail); the menu then opens beside it. */
  collapsed?: boolean;
}

interface Entry {
  slug: string;
  name: string;
  role: string;
}

const ROLE_LABEL: Record<string, string> = { owner: 'Owner', admin: 'Co-admin' };

export const TournamentSwitcher: React.FC<TournamentSwitcherProps> = ({ className = '', collapsed = false }) => {
  const t = useOptionalTournament();
  const { memberships } = useAuth();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const entries = useMemo<Entry[]>(() => {
    if (!t) return [];
    const list: Entry[] = memberships.map(m => ({ slug: m.slug, name: m.name, role: m.role }));
    // A platform admin (or the demo viewer) can manage a tournament they are not a member of.
    if (!list.some(e => e.slug === t.slug)) list.unshift({ slug: t.slug, name: t.tournament.name, role: t.viewer.role ?? 'admin' });
    return list;
  }, [memberships, t]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  if (!t) return null;

  if (!t.isManager) {
    if (collapsed) return null;
    return (
      <span className={`block truncate px-1 text-[13px] font-semibold text-ink ${className}`} data-testid="tournament-switcher">
        {t.tournament.name}
      </span>
    );
  }

  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  };

  const onMenuKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close(true);
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[next].focus();
  };

  const itemClass =
    'flex items-center gap-2 px-2 py-1.5 rounded-card-sm text-left text-xs font-body text-ink hover:bg-surface-2 focus-visible:bg-surface-2 outline-none';

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        data-testid="tournament-switcher"
        title={collapsed ? t.tournament.name : 'Switch tournament'}
        aria-label={collapsed ? `Switch tournament, current: ${t.tournament.name}` : undefined}
        onClick={() => setOpen(o => !o)}
        onKeyDown={e => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={`flex items-center gap-2 w-full min-w-0 h-9 rounded-card-sm border border-line bg-surface text-ink text-[13px] font-semibold cursor-pointer hover:bg-surface-2 ${
          collapsed ? 'justify-center px-0' : 'px-2.5'
        }`}
      >
        {!collapsed && <span className="truncate flex-1 text-left">{t.tournament.name}</span>}
        <ChevronsUpDown className="w-4 h-4 shrink-0 text-muted" aria-hidden />
      </button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Tournaments"
          onKeyDown={onMenuKey}
          className={`absolute z-[90] w-60 max-w-[80vw] p-1 rounded-card-sm border border-line bg-surface shadow-card ${
            collapsed ? 'left-full top-0 ml-2' : 'left-0 top-full mt-1'
          }`}
        >
          <p className="tf-label !text-[9.5px] px-2 pt-1 pb-1">Your tournaments</p>
          <div className="max-h-64 overflow-y-auto flex flex-col gap-0.5">
            {entries.map(e => {
              const current = e.slug === t.slug;
              return (
                <Link
                  key={e.slug}
                  to={tPath(e.slug, '/admin')}
                  role="menuitem"
                  aria-current={current ? 'true' : undefined}
                  data-testid="switcher-item"
                  data-slug={e.slug}
                  onClick={() => close(false)}
                  className={itemClass}
                >
                  <Check className={`w-3.5 h-3.5 shrink-0 ${current ? '' : 'invisible'}`} aria-hidden />
                  <span className="truncate flex-1 font-semibold">{e.name}</span>
                  <span className="tf-label !text-[9px] shrink-0">{ROLE_LABEL[e.role] ?? e.role}</span>
                </Link>
              );
            })}
          </div>
          <div className="my-1 border-t border-line" role="separator" />
          <Link to="/dashboard" role="menuitem" data-testid="switcher-all" onClick={() => close(false)} className={itemClass}>
            <LayoutGrid className="w-3.5 h-3.5 shrink-0" aria-hidden />
            My tournaments
          </Link>
          <Link to="/new" role="menuitem" data-testid="switcher-new" onClick={() => close(false)} className={itemClass}>
            <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden />
            New tournament
          </Link>
        </div>
      )}
    </div>
  );
};

export default TournamentSwitcher;
