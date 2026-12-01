import React from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/features/authentication/AuthContext';
import { Trophy, Gavel, Calendar, Users, Coins, Globe, LogOut } from 'lucide-react';

export const CaptainLayout: React.FC = () => {
  const { profile, captainTeam, signOut } = useAuth();
  const location = useLocation();

  const navItems = [
    { label: 'Captain Overview', path: '/captain', icon: Trophy },
    { label: 'My Squad', path: '/captain/squad', icon: Users },
    { label: 'Live Auction Bidding', path: '/captain/auction', icon: Gavel, badge: 'Live' },
    { label: 'Token Wallet & Ledger', path: '/captain/wallet', icon: Coins },
    { label: 'Team Matches', path: '/captain/fixtures', icon: Calendar },
  ];

  const isActive = (path: string) => {
    if (path === '/captain' && location.pathname !== '/captain') return false;
    return location.pathname.startsWith(path);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col md:flex-row">
      {/* Desktop Captain Sidebar */}
      <aside className="w-full md:w-64 bg-white border-r border-slate-200 flex flex-col flex-shrink-0 shadow-xs">
        {/* Brand Header */}
        <div className="p-5 border-b border-slate-200 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-cyan-600 flex items-center justify-center text-white font-bold">
              <Trophy className="w-4 h-4" />
            </div>
            <div>
              <span className="font-display font-bold text-slate-900 text-sm tracking-wider">CAPTAIN HUB</span>
              <span className="block text-[10px] text-cyan-700 font-mono tracking-widest uppercase">
                {captainTeam?.name || 'Captain Portal'}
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

        {/* Navigation */}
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
                    ? 'bg-cyan-50 text-cyan-800 border border-cyan-200'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center gap-3">
                  <Icon className={`w-4 h-4 ${active ? 'text-cyan-700' : 'text-slate-400'}`} />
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

        {/* Captain Profile & Sign Out Footer */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
          <div className="min-w-0 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-cyan-100 border border-cyan-200 flex items-center justify-center text-xs font-bold font-display text-cyan-800">
              CP
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 truncate">{profile?.display_name || 'Captain'}</p>
              <p className="text-[10px] text-cyan-700 font-mono">Team Captain</p>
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
