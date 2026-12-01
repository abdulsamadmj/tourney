import React, { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '@/features/authentication/AuthContext';
import { Trophy, Gavel, Calendar, Users, BarChart3, Shield, LogIn, LogOut, Menu, X } from 'lucide-react';

export const Navbar: React.FC = () => {
  const { profile, role, isAdmin, isCaptain, signOut } = useAuth();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navLinks = [
    { label: 'Overview', path: '/' },
    { label: 'Live Auction', path: '/auction', badge: 'LIVE' },
    { label: 'Fixtures & Scores', path: '/fixtures' },
    { label: 'Standings', path: '/standings' },
    { label: 'Teams', path: '/teams' },
  ];

  const isActive = (path: string) => {
    if (path === '/' && location.pathname !== '/') return false;
    return location.pathname.startsWith(path);
  };

  return (
    <header className="sticky top-0 z-40 w-full border-b border-slate-200 bg-white/95 backdrop-blur-md text-slate-900 shadow-xs">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          {/* Logo & Brand */}
          <Link to="/" className="flex items-center gap-3 group">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-600 to-emerald-500 flex items-center justify-center text-white shadow-md shadow-emerald-600/20 group-hover:scale-105 transition-transform">
              <Trophy className="w-5 h-5 font-bold" />
            </div>
            <div>
              <span className="font-display font-extrabold text-lg text-slate-900 tracking-wider flex items-center gap-1.5">
                TINKER<span className="text-emerald-600">FOOTBALL</span>
              </span>
              <span className="block text-[10px] text-slate-500 tracking-widest font-mono uppercase -mt-1">
                SEVENS CHAMPIONS CUP
              </span>
            </div>
          </Link>

          {/* Desktop Nav Links */}
          <nav className="hidden md:flex items-center gap-1">
            {navLinks.map((link) => (
              <Link
                key={link.path}
                to={link.path}
                className={`relative px-3.5 py-2 rounded-xl text-xs font-bold font-display uppercase tracking-wider transition-colors ${
                  isActive(link.path)
                    ? 'text-emerald-700 bg-emerald-50 border border-emerald-200'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                }`}
              >
                {link.label}
                {link.badge && (
                  <span className="ml-1.5 px-1.5 py-0.5 rounded text-[9px] font-sans font-bold bg-rose-600 text-white animate-pulse">
                    {link.badge}
                  </span>
                )}
              </Link>
            ))}
          </nav>

          {/* User Controls */}
          <div className="hidden sm:flex items-center gap-3">
            {/* Role indicator (read-only, no switching) */}
            {profile && (
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-xs font-medium text-slate-700">
                <span className="text-slate-500">Signed in as </span>
                <strong className="text-slate-900 capitalize">{role || 'user'}</strong>
              </span>
            )}

            {/* Portal Navigation */}
            {isAdmin && (
              <Link
                to="/admin"
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs tracking-wide transition-all shadow-sm flex items-center gap-1.5 font-display"
              >
                <Shield className="w-3.5 h-3.5" />
                Admin Panel
              </Link>
            )}

            {isCaptain && (
              <Link
                to="/captain"
                className="px-3.5 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs tracking-wide transition-all shadow-sm flex items-center gap-1.5 font-display"
              >
                <Trophy className="w-3.5 h-3.5" />
                Captain Hub
              </Link>
            )}

            {!profile ? (
              <Link
                to="/login"
                className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-xs tracking-wide transition-all border border-slate-200 flex items-center gap-1.5 font-display"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign In
              </Link>
            ) : (
              <button
                onClick={() => signOut()}
                className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                title="Sign out"
              >
                <LogOut className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Mobile hamburger */}
          <div className="flex md:hidden items-center gap-2">
            <button
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              className="p-2 rounded-xl bg-slate-100 border border-slate-200 text-slate-700 hover:text-slate-900"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile Menu Dropdown */}
      {mobileMenuOpen && (
        <div className="md:hidden border-t border-slate-200 bg-white p-4 space-y-2">
          {navLinks.map((link) => (
            <Link
              key={link.path}
              to={link.path}
              onClick={() => setMobileMenuOpen(false)}
              className={`block px-4 py-2.5 rounded-xl text-sm font-display uppercase tracking-wider font-bold ${
                isActive(link.path)
                  ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <div className="flex items-center justify-between">
                <span>{link.label}</span>
                {link.badge && (
                  <span className="px-2 py-0.5 rounded text-[10px] bg-rose-600 text-white font-sans font-bold">
                    {link.badge}
                  </span>
                )}
              </div>
            </Link>
          ))}

          <div className="pt-3 border-t border-slate-200 flex flex-col gap-2">
            {isAdmin && (
              <Link
                to="/admin"
                onClick={() => setMobileMenuOpen(false)}
                className="w-full text-center py-2.5 rounded-xl bg-emerald-600 text-white font-bold text-sm font-display uppercase tracking-wider"
              >
                Admin Panel
              </Link>
            )}
            {isCaptain && (
              <Link
                to="/captain"
                onClick={() => setMobileMenuOpen(false)}
                className="w-full text-center py-2.5 rounded-xl bg-cyan-600 text-white font-bold text-sm font-display uppercase tracking-wider"
              >
                Captain Hub
              </Link>
            )}
            {!profile ? (
              <Link
                to="/login"
                onClick={() => setMobileMenuOpen(false)}
                className="w-full text-center py-2.5 rounded-xl bg-slate-100 text-slate-800 font-bold text-sm font-display uppercase tracking-wider border border-slate-200"
              >
                Sign In
              </Link>
            ) : (
              <button
                onClick={() => {
                  signOut();
                  setMobileMenuOpen(false);
                }}
                className="w-full text-center py-2.5 rounded-xl bg-slate-100 text-rose-600 font-bold text-sm font-display uppercase tracking-wider border border-slate-200 cursor-pointer"
              >
                Sign Out ({profile.display_name})
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
};
