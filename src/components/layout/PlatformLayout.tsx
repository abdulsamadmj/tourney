import React, { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowLeft, Building2, LayoutDashboard, LogOut, Menu, ScrollText, SlidersHorizontal, Trophy, Users, X, type LucideIcon } from 'lucide-react';
import { useAuth } from '@/features/authentication/AuthContext';
import { ThemeSwitcher } from '@/theme/ThemeSwitcher';
import { Avatar } from '@/features/platform/ui';

interface PlatformItem {
  label: string;
  /** Top-bar title (defaults to label). */
  title?: string;
  to: string;
  icon: LucideIcon;
  end?: boolean;
}

const ITEMS: PlatformItem[] = [
  { label: 'Overview', title: 'Platform overview', to: '/platform', icon: LayoutDashboard, end: true },
  { label: 'Users', to: '/platform/users', icon: Users },
  { label: 'Tournaments', to: '/platform/tournaments', icon: Trophy },
  { label: 'Settings', title: 'Platform settings', to: '/platform/settings', icon: SlidersHorizontal },
  { label: 'Audit log', to: '/platform/audit', icon: ScrollText },
];

function isActive(item: PlatformItem, pathname: string): boolean {
  const p = pathname.replace(/\/+$/, '') || '/';
  return item.end ? p === item.to : p === item.to || p.startsWith(`${item.to}/`);
}

/**
 * /platform console shell (AUTH_PLATFORM_PLAN.md 4.2): a fixed 216px rail on desktop (drawer on phones)
 * with the five sections, "Back to app", the theme switcher and the signed-in admin. Same `tf-rail`
 * look as the tournament admin, without the tournament switcher (the console sits above tournaments).
 */
export const PlatformLayout: React.FC = () => {
  const { profile, user, signOut } = useAuth();
  const location = useLocation();
  const reduce = useReducedMotion();
  const [drawer, setDrawer] = useState(false);

  useEffect(() => setDrawer(false), [location.pathname]);

  const current = ITEMS.find(i => isActive(i, location.pathname)) ?? ITEMS[0];
  const onUser = /^\/platform\/users\/[^/]+/.test(location.pathname);
  const title = onUser ? 'User' : current.title ?? current.label;

  useEffect(() => {
    const prev = document.title;
    document.title = `${title} · Tourney Platform`;
    return () => {
      document.title = prev;
    };
  }, [title]);

  const name = profile?.display_name || (user as { email?: string } | null)?.email || 'Platform admin';

  const rail = (inDrawer: boolean) => (
    <aside className="tf-rail relative" style={{ '--tf-rail-w': '216px' } as React.CSSProperties} aria-label="Platform navigation" data-testid="platform-rail">
      <div className="h-[var(--tf-topbar-h)] shrink-0 flex items-center border-b border-line pl-[22px] pr-3 gap-2">
        <Link to="/platform" className="flex items-baseline gap-1.5 min-w-0 whitespace-nowrap" title="Platform overview" data-testid="platform-identity">
          <span className="tf-wordmark !text-[16px] [[data-theme=matchday-press]_&]:!text-[13px] [[data-theme=tinker]_&]:!text-[12px]">
            <span>Tourney</span>
          </span>
          <span className="tf-label !text-[10px] !tracking-[0.06em] text-muted">· Platform</span>
        </Link>
        {inDrawer && (
          <button type="button" onClick={() => setDrawer(false)} className="tf-btn tf-btn-quiet tf-btn-sm !px-2 ml-auto" aria-label="Close menu">
            <X />
          </button>
        )}
      </div>

      <nav className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden py-3 flex flex-col gap-0.5">
        {ITEMS.map(item => {
          const Icon = item.icon;
          const active = isActive(item, location.pathname);
          return (
            <Link key={item.to} to={item.to} className="tf-rail-link" aria-current={active ? 'page' : undefined} data-testid={`platform-nav-${item.label.toLowerCase().replace(/\s+/g, '-')}`}>
              <Icon aria-hidden />
              <span className="truncate flex-1">{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="shrink-0 border-t border-line py-3 flex flex-col gap-1">
        <div className="px-[18px] pb-1">
          <ThemeSwitcher placement="up" className="tf-theme-slot" />
        </div>
        <Link to="/dashboard" className="tf-rail-link !h-9" data-testid="platform-back-to-app">
          <ArrowLeft aria-hidden />
          <span>Back to app</span>
        </Link>
        <div className="flex items-center gap-2.5 pt-2 mt-1 border-t border-line px-[18px]">
          <Avatar name={name} size={28} />
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-semibold text-ink truncate leading-tight">{name}</p>
            <p className="tf-label !text-[9.5px] truncate mt-0.5">Platform admin</p>
          </div>
          <button type="button" onClick={() => signOut()} className="tf-btn tf-btn-quiet tf-btn-sm !px-2" title="Sign out" aria-label="Sign out">
            <LogOut />
          </button>
        </div>
      </div>
    </aside>
  );

  return (
    <div className="tf-shell flex" data-testid="platform-console">
      <div className="hidden md:block sticky top-0 h-dvh shrink-0 z-40">{rail(false)}</div>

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
              {rail(true)}
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="tf-topbar">
          <button type="button" className="md:hidden tf-btn tf-btn-quiet tf-btn-sm !px-2 -ml-2" onClick={() => setDrawer(true)} aria-label="Open navigation">
            <Menu />
          </button>
          <h1 className="tf-page-title flex-1 min-w-0 truncate max-sm:!text-[17px]">{title}</h1>
          <span className="hidden sm:inline-flex items-center gap-1.5 tf-label !text-[10px] shrink-0">
            <Building2 className="w-3.5 h-3.5" aria-hidden /> Platform console
          </span>
        </header>
        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8">
          <div className="w-full max-w-[1280px] mx-auto">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
};

export default PlatformLayout;
