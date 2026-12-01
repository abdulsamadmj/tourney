import React from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/features/authentication/AuthContext';
import {
  LayoutDashboard,
  Settings,
  Users,
  UserPlus,
  Gavel,
  Calendar,
  PlaySquare,
  BarChart3,
  Globe,
  LogOut,
  Shield,
} from 'lucide-react';

export const AdminLayout: React.FC = () => {
  const { profile, signOut } = useAuth();
  const location = useLocation();

  const navItems = [
    { label: 'Overview', path: '/admin', icon: LayoutDashboard },
    { label: 'Tournament Settings', path: '/admin/settings', icon: Settings },
    { label: 'Teams Management', path: '/admin/teams', icon: Users },
    { label: 'Players Roster', path: '/admin/players', icon: UserPlus },
    { label: 'Live Auction Controller', path: '/admin/auction', icon: Gavel, badge: 'Live' },
    { label: 'Fixtures & Scheduler', path: '/admin/fixtures', icon: Calendar },
    { label: 'Live Match Scorer', path: '/admin/matches', icon: PlaySquare },
    { label: 'Standings & Table', path: '/admin/standings', icon: BarChart3 },
    { label: 'Provision Captains', path: '/admin/captains', icon: Shield },
  ];

  const isActive = (path: string) => {
    if (path === '/admin' && location.pathname !== '/admin') return false;
    return location.pathname.startsWith(path);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col md:flex-row">
      {/* Desktop Admin Sidebar */}
      <aside className="w-full md:w-64 bg-white border-r border-slate-200 flex flex-col flex-shrink-0 shadow-xs">
        {/* Brand Header */}
        <div className="p-5 border-b border-slate-200 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-emerald-600 flex items-center justify-center text-white font-bold">
              <Shield className="w-4 h-4" />
            </div>
            <div>
              <span className="font-display font-bold text-slate-900 text-sm tracking-wider">ADMIN SUITE</span>
              <span className="block text-[10px] text-emerald-700 font-mono tracking-widest uppercase">
                TinkerFootball
              </span>
            </div>
          </Link>
          <Link
            to="/"
            title="View Public Tournament Website"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
          >
            <Globe className="w-4 h-4" />
          </Link>
        </div>

        {/* Admin Navigation */}
        <nav className="p-3 space-y-1 flex-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = isActive(item.path);
            return (
              <Link
                key={item.path}
                to={item.path}
                className={`flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-display uppercase tracking-wider font-bold transition-all ${
                  active
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center gap-3">
                  <Icon className={`w-4 h-4 ${active ? 'text-emerald-700' : 'text-slate-400'}`} />
                  <span>{item.label}</span>
                </div>
                {item.badge && (
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-sans font-bold bg-rose-600 text-white animate-pulse">
                    {item.badge}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        {/* User Profile & Sign Out Footer */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
          <div className="min-w-0 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-emerald-100 border border-emerald-200 flex items-center justify-center text-xs font-bold font-display text-emerald-800">
              AD
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 truncate">{profile?.display_name || 'Admin'}</p>
              <p className="text-[10px] text-emerald-700 font-mono">Super Administrator</p>
            </div>
          </div>
          <button
            onClick={() => signOut()}
            title="Sign out"
            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-200 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 overflow-y-auto">
        <div className="p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto">
          <Outlet />
        </div>
      </main>
    </div>
  );
};
