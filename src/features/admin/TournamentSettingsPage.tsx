import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import type { Tournament, TournamentSettings } from '@/types/database.types';
import { Button } from '@/components/ui/Button';
import { Save } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';


const Field: React.FC<{ label: string; hint?: string; className?: string; tall?: boolean; children: React.ReactNode }> = ({
  label,
  hint,
  className = '',
  tall = false,
  children,
}) => (
  <label className={`block ${className}`}>
    <span
      className={`flex items-end text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5 leading-[1.15] ${
        tall ? 'min-h-[2.3em]' : ''
      }`}
    >
      {label}
    </span>
    {children}
    {hint && <span className="text-[11px] text-muted mt-1 block">{hint}</span>}
  </label>
);

const NumField: React.FC<{
  label: string;
  value: number;
  onChange: (v: string) => void;
  min?: string;
  max?: string;
  step?: string;
  hint?: string;
  className?: string;
  tall?: boolean;
}> = ({ label, value, onChange, min, max, step, hint, className, tall = true }) => (
  <Field label={label} hint={hint} className={className} tall={tall}>
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="tf-input w-full font-mono tabular-nums"
    />
  </Field>
);

const Panel: React.FC<{ index: string; title: string; delay: number; reduce: boolean | null; children: React.ReactNode }> = ({
  index,
  title,
  delay,
  reduce,
  children,
}) => (
  <motion.section
    className="tf-panel"
    initial={reduce ? false : { opacity: 0, y: 8 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.2, delay, ease: [0.2, 0.9, 0.1, 1] }}
  >
    <header className="tf-panel-head flex items-center justify-between gap-3">
      <h2 className="font-display text-sm font-bold uppercase tracking-wider">{title}</h2>
      <span className="font-mono text-[11px] text-muted">{index}</span>
    </header>
    <div className="p-4 sm:p-5">{children}</div>
  </motion.section>
);

export const TournamentSettingsPage: React.FC = () => {
  const { success, error } = useToast();
  const [tournament, setTournament] = useState<Tournament | null>(null);
  const [settings, setSettings] = useState<TournamentSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const reduce = useReducedMotion();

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
        <div className="w-10 h-10 rounded-full border-2 border-line border-t-accent animate-spin mb-4" />
        <p className="text-muted font-mono text-xs uppercase tracking-widest">Loading Settings...</p>
      </div>
    );
  }

  const num = (key: keyof TournamentSettings, fallback: number) => (v: string) =>
    setSettings({ ...settings, [key]: parseInt(v) || fallback });

  return (
    <form onSubmit={handleSave} className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="tf-page-title">Tournament Configuration</h1>
          <p className="text-xs sm:text-sm text-muted mt-1 max-w-2xl">
            Configure flexible tournament rules, squad sizes, live auction parameters, and sequential match rules.
          </p>
        </div>

        <Button type="submit" variant="primary" isLoading={saving} className="font-display">
          <Save className="w-4 h-4" />
          Save Configurations
        </Button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
        <div className="space-y-4">
          {/* 1. General Tournament Details */}
          <Panel index="01" title="Tournament Details & Venue" delay={0} reduce={reduce}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3.5">
              <Field label="Tournament Name">
                <input
                  type="text"
                  required
                  value={tournament.name}
                  onChange={(e) => setTournament({ ...tournament, name: e.target.value })}
                  className="tf-input w-full"
                />
              </Field>

              <Field label="Venue / Turf Name">
                <input
                  type="text"
                  required
                  value={tournament.venue_name}
                  onChange={(e) => setTournament({ ...tournament, venue_name: e.target.value })}
                  className="tf-input w-full"
                />
              </Field>

              <Field label="Venue Address" className="sm:col-span-2">
                <input
                  type="text"
                  value={tournament.venue_address}
                  onChange={(e) => setTournament({ ...tournament, venue_address: e.target.value })}
                  className="tf-input w-full"
                />
              </Field>

              <div className="grid grid-cols-3 gap-3 sm:col-span-2">
                <Field label="Date">
                  <input
                    type="date"
                    value={tournament.tournament_date}
                    onChange={(e) => setTournament({ ...tournament, tournament_date: e.target.value })}
                    className="tf-input w-full font-mono"
                  />
                </Field>
                <Field label="Start Time">
                  <input
                    type="time"
                    value={tournament.start_time}
                    onChange={(e) => setTournament({ ...tournament, start_time: e.target.value })}
                    className="tf-input w-full font-mono"
                  />
                </Field>
                <Field label="End Time">
                  <input
                    type="time"
                    value={tournament.end_time}
                    onChange={(e) => setTournament({ ...tournament, end_time: e.target.value })}
                    className="tf-input w-full font-mono"
                  />
                </Field>
              </div>
            </div>
          </Panel>

          {/* 2. Team & Squad Configuration */}
          <Panel index="02" title="Team & Squad Rules" delay={0.04} reduce={reduce}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-3.5">
              <NumField label="Max Number of Teams" min="2" max="32" value={settings.max_teams} onChange={num('max_teams', 6)} />
              <NumField
                label="Players on Field"
                min="5"
                max="11"
                value={settings.players_on_field}
                onChange={num('players_on_field', 7)}
                hint="Default: 7 (Sevens format)"
              />
              <NumField
                label="Pre-Registered per Team"
                min="0"
                max="10"
                value={settings.initial_registered_players_per_team}
                onChange={num('initial_registered_players_per_team', 4)}
              />
              <NumField label="Min Squad Size" min="5" max="15" value={settings.min_squad_size} onChange={num('min_squad_size', 7)} />
              <NumField label="Max Squad Size" min="7" max="20" value={settings.max_squad_size} onChange={num('max_squad_size', 10)} />
              <NumField
                label="Max Auction Acquisitions"
                min="1"
                max="10"
                value={settings.max_players_per_team_auction}
                onChange={num('max_players_per_team_auction', 6)}
              />
            </div>
          </Panel>
        </div>

        <div className="space-y-4">
          {/* 3. Live Auction Configuration */}
          <Panel index="03" title="Auction Rules & Token Economy" delay={0.02} reduce={reduce}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-3.5">
              <NumField label="Token Budget Per Team" min="100" step="50" value={settings.token_budget_per_team} onChange={num('token_budget_per_team', 1000)} />
              <NumField label="Starting Bid Minimum" min="10" step="10" value={settings.min_starting_bid} onChange={num('min_starting_bid', 50)} />
              <NumField label="Bid Increment" min="5" step="5" value={settings.bid_increment} onChange={num('bid_increment', 10)} />
            </div>
          </Panel>

          {/* 4. Match Duration & Sequential Turf Scheduling */}
          <Panel index="04" title="Single-Turf Match Timings & Format" delay={0.06} reduce={reduce}>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-x-4 gap-y-3.5">
              <NumField label="Match Duration (Minutes)" min="10" max="90" value={settings.match_duration_minutes} onChange={num('match_duration_minutes', 20)} />
              <NumField label="Half Duration (Minutes)" min="5" max="45" value={settings.half_duration_minutes} onChange={num('half_duration_minutes', 10)} />
              <NumField label="Break / Interval (Minutes)" min="1" max="15" value={settings.break_duration_minutes} onChange={num('break_duration_minutes', 3)} />
              <NumField
                label="Gap Between Matches (Min)"
                min="0"
                max="30"
                value={settings.default_time_between_matches_minutes}
                onChange={num('default_time_between_matches_minutes', 10)}
              />

              <Field label="Tournament Structure" className="sm:col-span-4">
                <select
                  value={settings.format}
                  onChange={(e) => setSettings({ ...settings, format: e.target.value as any })}
                  className="tf-input w-full"
                >
                  <option value="group_knockout">Group Stage (2 Groups) followed by Semis & Final</option>
                  <option value="round_robin">Single Round Robin (All teams play each other)</option>
                  <option value="straight_knockout">Straight Knockout Tournament Bracket</option>
                </select>
              </Field>

              <div className="grid grid-cols-3 gap-3 sm:col-span-4">
                <NumField tall={false} label="Win Pts" value={settings.points_win} onChange={num('points_win', 3)} />
                <NumField tall={false} label="Draw Pts" value={settings.points_draw} onChange={num('points_draw', 1)} />
                <NumField tall={false} label="Loss Pts" value={settings.points_loss} onChange={num('points_loss', 0)} />
              </div>
            </div>
          </Panel>
        </div>
      </div>
    </form>
  );
};
