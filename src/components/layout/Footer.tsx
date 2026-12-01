import React from 'react';
import { Trophy } from 'lucide-react';

export const Footer: React.FC = () => {
  return (
    <footer className="border-t border-slate-200 bg-white text-slate-500 py-10 mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col md:flex-row items-center justify-between gap-6 text-center md:text-left">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
              <Trophy className="w-4 h-4" />
            </div>
            <div>
              <p className="font-display font-bold text-slate-900 tracking-wide text-sm">
                TinkerFootball Platform
              </p>
              <p className="text-xs text-slate-500">Configurable 7s Football Tournament & Live Player Auction</p>
            </div>
          </div>

          <div className="flex items-center gap-6 text-xs text-slate-500 font-medium">
            <span>Metropolis Arena Turf 1</span>
            <span>•</span>
            <span>PostgreSQL & Supabase Powered</span>
            <span>•</span>
            <span>Real-time Bidding Engine</span>
          </div>

          <div className="text-xs text-slate-500 flex items-center gap-1 font-mono">
            <span>Single Turf Sequential Scheduler</span>
            <span className="text-emerald-600">●</span>
            <span>Ready</span>
          </div>
        </div>
      </div>
    </footer>
  );
};
