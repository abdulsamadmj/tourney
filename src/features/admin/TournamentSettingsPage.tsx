import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import type { Tournament, TournamentSettings } from '@/types/database.types';
import { Button } from '@/components/ui/Button';
import { Sliders, Save, CheckCircle, ShieldAlert, Users, Gavel, Clock, Trophy } from 'lucide-react';

export const TournamentSettingsPage: React.FC = () => {
  const { success, error } = useToast();
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [settings, setSettings] = useState<TournamentSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const fetchSettings = async () => {
      try {
        setLoading(true);
        const { tournament: t, settings: s } = await dataService.getTournament();
        setTournament(t);
        setSettings(s);
      } catch (err: any) {
        error('Failed to load settings', err.message);
      } finally {
        setLoading(false);
      }
    };
    fetchSettings();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tournament || !settings) return;
    try {
      setSaving(true);
      await Promise.all([
        dataService.updateTournament(tournament.id, tournament),
        dataService.updateTournamentSettings(tournament.id, settings),
      ]);
      success('Rules and settings updated', 'Changes have been applied to tournament configuration.');
    } catch (err: any) {
      error('Failed to save settings', err.message);
    } finally {
      setSaving(false);
    }
  };

  if (loading || !tournament || !settings) {
    return (
      <div className="py-20 flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-full border-4 border-emerald-500/20 border-t-emerald-600 animate-spin mb-4" />
        <p className="text-slate-500 font-mono text-xs uppercase tracking-widest">Loading Settings...</p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black font-display text-slate-900 tracking-tight flex items-center gap-2.5">
            <Sliders className="w-6 h-6 text-emerald-600" />
            Tournament Configuration
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 mt-1">
            Configure flexible tournament rules, squad sizes, live auction parameters, and sequential match rules.
          </p>
        </div>

        <Button type="submit" variant="primary" isLoading={saving} className="font-display">
          <Save className="w-4 h-4" />
          Save Configurations
        </Button>
      </div>

      {/* 1. General Tournament Details */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
        <h3 className="text-sm font-bold font-display uppercase tracking-wider text-slate-900 border-b border-slate-200 pb-3 flex items-center gap-2">
          <Trophy className="w-4 h-4 text-emerald-600" />
          Tournament Details & Venue
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Tournament Name
            </label>
            <input
              type="text"
              required
              value={tournament.name}
              onChange={(e) => setTournament({ ...tournament, name: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Venue / Turf Name
            </label>
            <input
              type="text"
              required
              value={tournament.venue_name}
              onChange={(e) => setTournament({ ...tournament, venue_name: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Venue Address
            </label>
            <input
              type="text"
              value={tournament.venue_address}
              onChange={(e) => setTournament({ ...tournament, venue_address: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Date
            </label>
            <input
              type="date"
              value={tournament.tournament_date}
              onChange={(e) => setTournament({ ...tournament, tournament_date: e.target.value })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                Start Time
              </label>
              <input
                type="time"
                value={tournament.start_time}
                onChange={(e) => setTournament({ ...tournament, start_time: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
                End Time
              </label>
              <input
                type="time"
                value={tournament.end_time}
                onChange={(e) => setTournament({ ...tournament, end_time: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>
        </div>
      </div>

      {/* 2. Team & Squad Configuration */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
        <h3 className="text-sm font-bold font-display uppercase tracking-wider text-slate-900 border-b border-slate-200 pb-3 flex items-center gap-2">
          <Users className="w-4 h-4 text-cyan-600" />
          Team & Squad Rules
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Max Number of Teams
            </label>
            <input
              type="number"
              min="2"
              max="32"
              value={settings.max_teams}
              onChange={(e) => setSettings({ ...settings, max_teams: parseInt(e.target.value) || 6 })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Players on Field
            </label>
            <input
              type="number"
              min="5"
              max="11"
              value={settings.players_on_field}
              onChange={(e) => setSettings({ ...settings, players_on_field: parseInt(e.target.value) || 7 })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
            <span className="text-[11px] text-slate-500 mt-1 block">Default: 7 (Sevens format)</span>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Pre-Registered per Team
            </label>
            <input
              type="number"
              min="0"
              max="10"
              value={settings.initial_registered_players_per_team}
              onChange={(e) => setSettings({ ...settings, initial_registered_players_per_team: parseInt(e.target.value) || 4 })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Min Squad Size
            </label>
            <input
              type="number"
              min="5"
              max="15"
              value={settings.min_squad_size}
              onChange={(e) => setSettings({ ...settings, min_squad_size: parseInt(e.target.value) || 7 })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Max Squad Size
            </label>
            <input
              type="number"
              min="7"
              max="20"
              value={settings.max_squad_size}
              onChange={(e) => setSettings({ ...settings, max_squad_size: parseInt(e.target.value) || 10 })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Max Auction Acquisitions
            </label>
            <input
              type="number"
              min="1"
              max="10"
              value={settings.max_players_per_team_auction}
              onChange={(e) => setSettings({ ...settings, max_players_per_team_auction: parseInt(e.target.value) || 6 })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* 3. Live Auction Configuration */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
        <h3 className="text-sm font-bold font-display uppercase tracking-wider text-slate-900 border-b border-slate-200 pb-3 flex items-center gap-2">
          <Gavel className="w-4 h-4 text-amber-600" />
          Auction Rules & Token Economy
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Token Budget Per Team
            </label>
            <input
              type="number"
              min="100"
              step="50"
              value={settings.token_budget_per_team}
              onChange={(e) => setSettings({ ...settings, token_budget_per_team: parseInt(e.target.value) || 1000 })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Starting Bid Minimum
            </label>
            <input
              type="number"
              min="10"
              step="10"
              value={settings.min_starting_bid}
              onChange={(e) => setSettings({ ...settings, min_starting_bid: parseInt(e.target.value) || 50 })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Bid Increment
            </label>
            <input
              type="number"
              min="5"
              step="5"
              value={settings.bid_increment}
              onChange={(e) => setSettings({ ...settings, bid_increment: parseInt(e.target.value) || 10 })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* 4. Match Duration & Sequential Turf Scheduling */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
        <h3 className="text-sm font-bold font-display uppercase tracking-wider text-slate-900 border-b border-slate-200 pb-3 flex items-center gap-2">
          <Clock className="w-4 h-4 text-purple-600" />
          Single-Turf Match Timings & Format
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Match Duration (Minutes)
            </label>
            <input
              type="number"
              min="10"
              max="90"
              value={settings.match_duration_minutes}
              onChange={(e) => setSettings({ ...settings, match_duration_minutes: parseInt(e.target.value) || 20 })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Half Duration (Minutes)
            </label>
            <input
              type="number"
              min="5"
              max="45"
              value={settings.half_duration_minutes}
              onChange={(e) => setSettings({ ...settings, half_duration_minutes: parseInt(e.target.value) || 10 })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Break / Interval (Minutes)
            </label>
            <input
              type="number"
              min="1"
              max="15"
              value={settings.break_duration_minutes}
              onChange={(e) => setSettings({ ...settings, break_duration_minutes: parseInt(e.target.value) || 3 })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Gap Between Matches (Min)
            </label>
            <input
              type="number"
              min="0"
              max="30"
              value={settings.default_time_between_matches_minutes}
              onChange={(e) => setSettings({ ...settings, default_time_between_matches_minutes: parseInt(e.target.value) || 10 })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider mb-1.5">
              Tournament Structure
            </label>
            <select
              value={settings.format}
              onChange={(e) => setSettings({ ...settings, format: e.target.value as any })}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:bg-white focus:border-emerald-500 focus:outline-none"
            >
              <option value="group_knockout">Group Stage (2 Groups) followed by Semis & Final</option>
              <option value="round_robin">Single Round Robin (All teams play each other)</option>
              <option value="straight_knockout">Straight Knockout Tournament Bracket</option>
            </select>
          </div>

          <div className="grid grid-cols-3 gap-2 sm:col-span-2">
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Win Pts
              </label>
              <input
                type="number"
                value={settings.points_win}
                onChange={(e) => setSettings({ ...settings, points_win: parseInt(e.target.value) || 3 })}
                className="w-full px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm text-center focus:bg-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Draw Pts
              </label>
              <input
                type="number"
                value={settings.points_draw}
                onChange={(e) => setSettings({ ...settings, points_draw: parseInt(e.target.value) || 1 })}
                className="w-full px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm text-center focus:bg-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 uppercase tracking-wider mb-1">
                Loss Pts
              </label>
              <input
                type="number"
                value={settings.points_loss}
                onChange={(e) => setSettings({ ...settings, points_loss: parseInt(e.target.value) || 0 })}
                className="w-full px-2.5 py-2 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm text-center focus:bg-white focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>
        </div>
      </div>

      <div className="flex justify-end">
        <Button type="submit" variant="primary" size="lg" isLoading={saving} className="w-full sm:w-auto">
          <Save className="w-4 h-4" />
          Apply All Changes
        </Button>
      </div>
    </form>
  );
};
