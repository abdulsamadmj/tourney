import React, { useCallback, useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Globe, LogOut, Menu, PanelLeftClose, PanelLeftOpen, X, type LucideIcon } from 'lucide-react';
import { useAuth } from '@/features/authentication/AuthContext';
import { ThemeSwitcher, useCanPickTheme } from '@/theme/ThemeSwitcher';
import { Crest } from '@/components/ui/Crest';
import { Tag, LiveIndicator } from '@/components/ui/Badge';
import { useTournamentPath } from '@/features/tournament/TournamentContext';
import { TournamentSwitcher } from './TournamentSwitcher';
import { useTournamentState } from './useTournamentState';
import type { Team, TournamentStatus } from '@/types/database.types';

export interface RailItem {
  /** Short rail label. */
  label: string;
  /** Top-bar page title (defaults to label). */
  title?: string;
  /** Sub-path inside the tournament ('/admin/teams'); resolved with the tournament path builder. */
  path: string;
  icon: LucideIcon;
  /** Exact match only (index routes). */
  end?: boolean;
  /** Show the LIVE marker when the auction is active. */
  auction?: boolean;
  /** Route is a no-scroll console: content fills the viewport under the top bar, no padding. */
  fill?: boolean;
}

export interface RailLayoutProps {
  items: RailItem[];
  /** Caps line under the wordmark ("Admin", "Captain"). */
  area: string;
  /** Identity shown in the rail footer. */
  identity: { name: string; role: string; team?: Pick<Team, 'name' | 'primary_color' | 'secondary_color'> | null };
}

const STORAGE_KEY = 'tf_rail_collapsed';

const PHASE: Record<TournamentStatus, string> = {
  draft: 'Draft',
  registration: 'Registration',
  auction: 'Auction phase',
  ready: 'Ready',
  in_progress: 'In progress',
  completed: 'Completed',
};

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Admin / captain shell: left rail (64px collapsed, 216px expanded, persisted) and a top bar
 * with the page title and tournament state. On phones the rail becomes a drawer.
 */
export const RailLayout: React.FC<RailLayoutProps> = ({ items, area, identity }) => {
  const { signOut } = useAuth();
  const location = useLocation();
  const path = useTournamentPath();
  const reduce = useReducedMotion();
  const { tournament, auctionStatus } = useTournamentState();
  const canPickTheme = useCanPickTheme();
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsed);
  const [drawer, setDrawer] = useState(false);

  const toggle = useCallback(() => {
    setCollapsed(c => {
      const next = !c;
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
      } catch {
        // storage unavailable
      }
      return next;
    });
  }, []);

  useEffect(() => setDrawer(false), [location.pathname]);

  const isActive = (item: RailItem) => {
    const to = path(item.path);
    return item.end ? location.pathname === to || location.pathname === `${to}/` : location.pathname.startsWith(to);
  };
  const current = items.find(isActive) ?? items[0];
  const fill = !!current?.fill;
  const auctionLive = auctionStatus === 'active';

  const rail = (isCollapsed: boolean, inDrawer: boolean) => (
    <aside
      className="tf-rail relative"
      data-collapsed={isCollapsed ? '' : undefined}
      style={{ '--tf-rail-w': isCollapsed ? '64px' : '216px' } as React.CSSProperties}
      aria-label={`${area} navigation`}
    >
      {/* Head: aligned with the top bar */}
      <div className="h-[var(--tf-topbar-h)] shrink-0 flex items-center border-b border-line px-[22px] gap-2">
        {isCollapsed ? (
          <Link to={path()} className="tf-wordmark !text-[16px] -ml-1" aria-label="Tourney public site" title="Tourney">
            <span>T</span>
          </Link>
        ) : (
          <Link to={path()} className="flex flex-col gap-1 min-w-0" title="View public site">
            <span className="tf-wordmark !text-[16px] [[data-theme=matchday-press]_&]:!text-[13px] [[data-theme=tinker]_&]:!text-[12px]">
              <span>Tourney</span>
            </span>
            <span className="tf-label !text-[9.5px] pl-[18px]">{area}</span>
          </Link>
        )}
        {inDrawer && (
          <button type="button" onClick={() => setDrawer(false)} className="tf-btn tf-btn-quiet tf-btn-sm !px-2 ml-auto" aria-label="Close menu">
            <X />
          </button>
        )}
      </div>

      <div className={`shrink-0 pt-3 ${isCollapsed ? 'px-[10px]' : 'px-[14px]'}`}>
        <TournamentSwitcher collapsed={isCollapsed} />
      </div>

      <nav className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden py-3 flex flex-col gap-0.5">
        {items.map(item => {
          const Icon = item.icon;
          const active = isActive(item);
          const live = item.auction && auctionLive;
          return (
            <Link
              key={item.path}
              to={path(item.path)}
              className="tf-rail-link"
              aria-current={active ? 'page' : undefined}
              title={isCollapsed ? `${item.label}${live ? ' (live)' : ''}` : undefined}
              aria-label={isCollapsed ? item.label : undefined}
            >
              <Icon aria-hidden />
              {!isCollapsed && <span className="truncate flex-1">{item.label}</span>}
              {live &&
                (isCollapsed ? (
                  <span className="tf-live absolute left-[38px] top-[9px] !gap-0" aria-hidden />
                ) : (
                  <LiveIndicator className={active ? '!text-inherit' : ''} />
                ))}
            </Link>
          );
        })}
      </nav>

      <div className="shrink-0 border-t border-line py-3 flex flex-col gap-1">
        {/* The tournament's theme: its admins pick it for everyone; captains just see it. */}
        {canPickTheme && (
          <div className={`${isCollapsed ? 'px-[13px]' : 'px-[18px]'} pb-1`}>
            <ThemeSwitcher placement="up" className="tf-theme-slot" />
          </div>
        )}
        <Link to={path()} className="tf-rail-link !h-9" title={isCollapsed ? 'Public site' : undefined} aria-label={isCollapsed ? 'Public site' : undefined}>
          <Globe aria-hidden />
          {!isCollapsed && <span>Public site</span>}
        </Link>
        <div className={`flex items-center gap-2.5 pt-2 mt-1 border-t border-line ${isCollapsed ? 'flex-col px-0' : 'px-[18px]'}`}>
          <Crest team={identity.team ?? null} name={identity.team?.name ?? identity.name} size={28} title={identity.name} />
          {!isCollapsed && (
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-semibold text-ink truncate leading-tight">{identity.name}</p>
              <p className="tf-label !text-[9.5px] truncate mt-0.5">{identity.role}</p>
            </div>
          )}
          <button
            type="button"
            onClick={() => signOut()}
            className="tf-btn tf-btn-quiet tf-btn-sm !px-2"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut />
          </button>
        </div>
        {!inDrawer && (
          <button
            type="button"
            onClick={toggle}
            className="tf-rail-link !h-9 w-full text-left cursor-pointer"
            aria-label={isCollapsed ? 'Expand navigation' : 'Collapse navigation'}
            aria-expanded={!isCollapsed}
            title={isCollapsed ? 'Expand' : undefined}
          >
            {isCollapsed ? <PanelLeftOpen aria-hidden /> : <PanelLeftClose aria-hidden />}
            {!isCollapsed && <span>Collapse</span>}
          </button>
        )}
      </div>
    </aside>
  );

  return (
    <div className="tf-shell flex">
      {/* Desktop rail */}
      <div className="hidden md:block sticky top-0 h-dvh shrink-0 z-40">{rail(collapsed, false)}</div>

      {/* Phone drawer */}
      <AnimatePresence>
        {drawer && (
          <div className="md:hidden fixed inset-0 z-[60]">
            <motion.div
              className="absolute inset-0 bg-bg/80"
              onClick={() => setDrawer(false)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
            />
            <motion.div
              className="absolute inset-y-0 left-0"
              initial={{ x: reduce ? 0 : -216, opacity: reduce ? 0 : 1 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: reduce ? 0 : -216, opacity: reduce ? 0 : 1, transition: { duration: 0.14 } }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            >
              {rail(false, true)}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <div className={`flex-1 min-w-0 flex flex-col ${fill ? 'h-dvh overflow-hidden' : ''}`}>
        <header className="tf-topbar">
          <button
            type="button"
            className="md:hidden tf-btn tf-btn-quiet tf-btn-sm !px-2 -ml-2"
            onClick={() => setDrawer(true)}
            aria-label="Open navigation"
          >
            <Menu />
          </button>
          <h1 className="tf-page-title flex-1 min-w-0 truncate max-sm:!text-[17px]">{current?.title ?? current?.label ?? area}</h1>
          <div className="flex items-center gap-4 shrink-0">
            {tournament && (
              <span className="hidden xl:inline text-[13px] text-muted truncate max-w-[260px]">{tournament.name}</span>
            )}
            {tournament && (
              <span className="hidden sm:inline-flex">
                <Tag tone="ink">{PHASE[tournament.status] ?? tournament.status}</Tag>
              </span>
            )}
            {auctionStatus === 'active' && (
              <Link to={path(items.find(i => i.auction)?.path ?? '/auction')} aria-label="Auction live">
                <LiveIndicator
                  label={
                    <>
                      <span className="sm:hidden">Live</span>
                      <span className="hidden sm:inline">Auction live</span>
                    </>
                  }
                />
              </Link>
            )}
            {auctionStatus === 'paused' && <Tag tone="warn">Auction paused</Tag>}
            {auctionStatus === 'completed' && (
              <span className="hidden sm:inline-flex">
                <Tag tone="good">Auction closed</Tag>
              </span>
            )}
          </div>
        </header>
        <main
          className={
            fill
              ? 'flex-1 min-h-0 overflow-auto flex flex-col'
              : 'flex-1 min-w-0 p-4 sm:p-6 lg:p-8'
          }
        >
          {fill ? (
            <Outlet />
          ) : (
            <div className="w-full max-w-[1280px] mx-auto">
              <Outlet />
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
