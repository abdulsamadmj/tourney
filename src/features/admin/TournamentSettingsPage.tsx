import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { dataService } from '@/lib/supabase/dataService';
import { useToast } from '@/components/ui/Toast';
import { Modal } from '@/components/ui/Modal';
import type { Tournament, TournamentSettings } from '@/types/database.types';
import type { Member, SlugCheck } from '@/types/tenancy';
import { Button, buttonClass } from '@/components/ui/Button';
import { Save } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useTournament } from '@/features/tournament/TournamentContext';
import { useAuth } from '@/features/authentication/AuthContext';
import { NotSupported } from '@/lib/tournament/errors';
import {
  BID_RESET_SECONDS_DEFAULT,
  BID_RESET_SECONDS_MAX,
  BID_RESET_SECONDS_MIN,
  TIMER_SECONDS_DEFAULT,
  TIMER_SECONDS_MAX,
  TIMER_SECONDS_MIN,
} from '@/lib/tournament/limits';
import { slugProblem } from '@/lib/tournament/slug';
import { tPath } from '@/lib/tournament/paths';
import { featuresOf } from '@/lib/sport/sport';
import { MalayalamCommentaryPanel } from './MalayalamCommentaryPanel';
import { WrappedSettingsPanel } from '@/features/auction/wrapped/WrappedSettingsPanel';
import { OgPreviewsPanel } from '@/features/og/OgPreviewsPanel';
import { ThemeSwitcher } from '@/theme/ThemeSwitcher';
import { DuplicateTournamentDialog } from '@/features/dashboard/DuplicateTournamentDialog';
import { FormatSection } from '@/features/tournament/admin/FormatSection';
import { useTournamentLive } from '@/features/tournament/live/useTournamentLive';
import { resolveFormat } from '@/features/tournament/bracket/labels';
import type { Team } from '@/types/database.types';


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

const Panel: React.FC<{
  index: string;
  title: string;
  delay: number;
  reduce: boolean | null;
  danger?: boolean;
  testId?: string;
  children: React.ReactNode;
}> = ({ index, title, delay, reduce, danger = false, testId, children }) => (
  <motion.section
    className="tf-panel"
    data-testid={testId}
    style={danger ? ({ '--tf-slab': 'var(--bad)', '--tf-panel-slab': '4px' } as React.CSSProperties) : undefined}
    initial={reduce ? false : { opacity: 0, y: 8 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.2, delay, ease: [0.2, 0.9, 0.1, 1] }}
  >
    <header className="tf-panel-head flex items-center justify-between gap-3">
      <h2 className={`font-display text-sm font-bold uppercase tracking-wider ${danger ? 'text-bad' : ''}`}>{title}</h2>
      <span className="font-mono text-[11px] text-muted">{index}</span>
    </header>
    <div className="p-4 sm:p-5">{children}</div>
  </motion.section>
);

/** Toast for a failed call: a NotSupported (offline demo) is a note, anything else an error. */
function useReport() {
  const { info, error } = useToast();
  return (title: string, err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof NotSupported) info(message);
    else error(title, message);
  };
}

// Not sent with the form: meta columns, and extra_settings (the stage theme lives there and is
// saved on its own by the theme picker; a stale copy here would put back an older theme).
const META_KEYS = ['id', 'tournament_id', 'created_at', 'updated_at', 'extra_settings'] as const;
// Saved by the Format section (saveFormat keeps these columns in sync): never sent with the form,
// so a stale copy here cannot undo a format change.
const FORMAT_KEYS = [
  'format',
  'num_groups',
  'teams_advancing_per_group',
  'points_win',
  'points_draw',
  'points_loss',
  'tie_breaker_rules',
  'match_duration_minutes',
  'default_time_between_matches_minutes',
] as const;

export const TournamentSettingsPage: React.FC = () => {
  const { success } = useToast();
  const report = useReport();
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const { tournament: ctxTournament, settings: ctxSettings, isOwner, slug, path, reload } = useTournament();
  // Badminton (src/lib/sport): no squads, auction, halves, football format or commentary here.
  const football = !featuresOf(ctxTournament).categories;
  const [tournament, setTournament] = useState<Tournament>(ctxTournament);
  const [settings, setSettings] = useState<TournamentSettings>(ctxSettings);
  const [timer, setTimer] = useState(TIMER_SECONDS_DEFAULT);
  const [reset, setReset] = useState(BID_RESET_SECONDS_DEFAULT);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const reduce = useReducedMotion();
  const tLive = useTournamentLive(ctxTournament.id);
  const [teams, setTeams] = useState<Team[]>([]);
  useEffect(() => {
    let live = true;
    dataService
      .getTeams(ctxTournament.id)
      .then((t) => live && setTeams(t))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [ctxTournament.id]);

  useEffect(() => {
    let live = true;
    dataService
      .getAuctionSession(ctxTournament.id)
      .then((a) => {
        if (!live || !a) return;
        setTimer(a.timer_seconds || TIMER_SECONDS_DEFAULT);
        setReset(a.bid_reset_seconds || BID_RESET_SECONDS_DEFAULT);
      })
      .catch(() => undefined)
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [ctxTournament.id]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setSaving(true);
      const clamped = Math.min(TIMER_SECONDS_MAX, Math.max(TIMER_SECONDS_MIN, Math.round(timer) || TIMER_SECONDS_DEFAULT));
      const resetClamped = Math.min(BID_RESET_SECONDS_MAX, Math.max(BID_RESET_SECONDS_MIN, Math.round(reset) || BID_RESET_SECONDS_DEFAULT));
      const rules: Record<string, unknown> = { ...settings };
      for (const k of META_KEYS) delete rules[k];
      for (const k of FORMAT_KEYS) delete rules[k];
      // Slug and visibility are owner-only and saved from their own panels.
      const details = {
        name: tournament.name,
        venue_name: tournament.venue_name,
        venue_address: tournament.venue_address,
        tournament_date: tournament.tournament_date,
        start_time: tournament.start_time,
        end_time: tournament.end_time,
      };
      await Promise.all([
        dataService.updateTournament(tournament.id, details),
        dataService.updateTournamentSettings(tournament.id, { ...(rules as Partial<TournamentSettings>), timer_seconds: clamped, bid_reset_seconds: resetClamped }),
      ]);
      setTimer(clamped);
      setReset(resetClamped);
      await reload();
      success('Rules and settings updated', 'Changes have been applied to tournament configuration.');
    } catch (err) {
      report('Failed to save settings', err);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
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
    <div className="space-y-5" data-testid="settings-page">
    <form onSubmit={handleSave} className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="tf-page-title">Tournament Configuration</h1>
          <p className="text-xs sm:text-sm text-muted mt-1 max-w-2xl">
            Configure flexible tournament rules, squad sizes, live auction parameters, and sequential match rules.
          </p>
        </div>

        <Button type="submit" variant="primary" isLoading={saving} className="font-display" data-testid="settings-save">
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

          {/* 2. Team & Squad Configuration (football: badminton entries are one or two players) */}
          {football && <Panel index="02" title="Team & Squad Rules" delay={0.04} reduce={reduce}>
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
          </Panel>}
        </div>

        {football && <div className="space-y-4">
          {/* 3. Live Auction Configuration */}
          <Panel index="03" title="Auction Rules & Token Economy" delay={0.02} reduce={reduce}>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-3.5">
              <NumField label="Token Budget Per Team" min="100" step="50" value={settings.token_budget_per_team} onChange={num('token_budget_per_team', 1000)} />
              <NumField label="Starting Bid Minimum" min="10" step="10" value={settings.min_starting_bid} onChange={num('min_starting_bid', 50)} />
              <NumField label="Bid Increment" min="5" step="5" value={settings.bid_increment} onChange={num('bid_increment', 10)} />
              <NumField
                label="Bid Timer (Seconds)"
                min={String(TIMER_SECONDS_MIN)}
                max={String(TIMER_SECONDS_MAX)}
                value={timer}
                onChange={(v) => setTimer(parseInt(v) || 0)}
                hint={`${TIMER_SECONDS_MIN} to ${TIMER_SECONDS_MAX}. On the clock when a player enters the ring.`}
              />
              <NumField
                label="After Each Bid (Seconds)"
                min={String(BID_RESET_SECONDS_MIN)}
                max={String(BID_RESET_SECONDS_MAX)}
                value={reset}
                onChange={(v) => setReset(parseInt(v) || 0)}
                hint={`${BID_RESET_SECONDS_MIN} to ${BID_RESET_SECONDS_MAX}. Every new bid resets the clock to this.`}
              />
            </div>
          </Panel>

          {/* 4. Match halves (format, points and the schedule: the Format section below) */}
          <Panel index="04" title="Match Halves" delay={0.06} reduce={reduce}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3.5">
              <NumField label="Half Duration (Minutes)" min="5" max="45" value={settings.half_duration_minutes} onChange={num('half_duration_minutes', 10)} />
              <NumField label="Half-time Break (Minutes)" min="1" max="15" value={settings.break_duration_minutes} onChange={num('break_duration_minutes', 3)} />
            </div>
            <p className="mt-3 text-[11px] text-muted">Format, points, match length and kick-off times: Format & schedule below.</p>
          </Panel>
        </div>}
        {!football && (
          <p className="text-xs text-muted self-center" data-testid="settings-badminton-note">
            Badminton: the categories, their scoring and the courts are on the{' '}
            <Link to={path('/admin/categories')} className="text-ink underline underline-offset-4">
              Categories
            </Link>{' '}
            page.
          </p>
        )}
      </div>
    </form>

    {football && <FormatSection
      tournamentId={ctxTournament.id}
      initial={resolveFormat(tLive, ctxSettings)}
      stage={tLive.flow?.stage ?? 'setup'}
      teams={teams}
      settings={ctxSettings}
      tournament={ctxTournament}
      onSaved={reload}
    />}

    <section className="tf-panel" data-testid="settings-theme">
      <header className="tf-panel-head flex items-center justify-between gap-3">
        <h2 className="font-display text-sm font-bold uppercase tracking-wider">Stage theme</h2>
        <span className="font-mono text-[11px] text-muted">08</span>
      </header>
      <div className="p-4 sm:p-5 space-y-3">
        <p className="text-xs text-muted max-w-2xl">
          The look of this tournament for everyone: the big screen, captains' phones, the public pages and the other admins. Only the
          owner and co-admins can change it; open screens switch as soon as you pick one.
        </p>
        <ThemeSwitcher layout="list" className="max-w-sm" />
      </div>
    </section>

    {football && <MalayalamCommentaryPanel />}

    {football && <WrappedSettingsPanel />}

    <OgPreviewsPanel />

    {isOwner && (
      <OwnerSections
        tournament={tournament}
        slug={slug}
        reduce={reduce}
        onChanged={async (patch) => {
          setTournament((t) => ({ ...t, ...patch }));
          await Promise.all([reload(), refresh()]);
        }}
        onSlugChanged={async (next) => {
          await refresh();
          navigate(tPath(next, '/admin/settings'), { replace: true });
        }}
        onGone={async () => {
          await refresh();
          navigate('/dashboard', { replace: true });
        }}
        membersPath={path('/admin/members')}
        report={report}
      />
    )}
    </div>
  );
};

const SLUG_STATUS: Record<NonNullable<SlugCheck['reason']>, string> = {
  invalid: 'Use 3 to 40 letters, digits or single hyphens.',
  reserved: 'That word is reserved.',
  taken: 'Already taken.',
};

interface OwnerProps {
  tournament: Tournament;
  slug: string;
  reduce: boolean | null;
  membersPath: string;
  report: (title: string, err: unknown) => void;
  onChanged: (patch: Partial<Tournament>) => Promise<void>;
  onSlugChanged: (slug: string) => Promise<void>;
  onGone: () => Promise<void>;
}

/** Link, visibility and danger zone: owner only. */
const OwnerSections: React.FC<OwnerProps> = ({ tournament, slug, reduce, membersPath, report, onChanged, onSlugChanged, onGone }) => {
  const { success } = useToast();

  // ---- Link
  const [slugInput, setSlugInput] = useState(slug);
  const [check, setCheck] = useState<SlugCheck | null>(null);
  const [slugBusy, setSlugBusy] = useState(false);
  const seq = useRef(0);
  const dirty = slugInput !== slug;

  useEffect(() => {
    if (!dirty) {
      setCheck(null);
      return;
    }
    if (slugProblem(slugInput)) {
      setCheck({ slug: slugInput, available: false, reason: slugProblem(slugInput) as 'invalid' | 'reserved' });
      return;
    }
    setCheck(null);
    const id = ++seq.current;
    const t = setTimeout(() => {
      dataService
        .checkSlug(slugInput)
        .then((c) => id === seq.current && setCheck(c))
        .catch(() => id === seq.current && setCheck(null));
    }, 300);
    return () => clearTimeout(t);
  }, [slugInput, dirty]);

  const saveSlug = async () => {
    setSlugBusy(true);
    try {
      await dataService.updateTournament(tournament.id, { slug: slugInput });
      success('Link changed', 'Printed links and QR codes with the old link no longer work.');
      await onSlugChanged(slugInput);
    } catch (err) {
      report('Could not change the link', err);
    } finally {
      setSlugBusy(false);
    }
  };

  // ---- Visibility
  const [visBusy, setVisBusy] = useState(false);
  const toggleVisibility = async (next: boolean) => {
    setVisBusy(true);
    try {
      await dataService.updateTournament(tournament.id, { is_public: next });
      await onChanged({ is_public: next });
      success(next ? 'Tournament is public' : 'Tournament is private');
    } catch (err) {
      report('Could not change visibility', err);
    } finally {
      setVisBusy(false);
    }
  };

  // ---- Transfer
  const [transferOpen, setTransferOpen] = useState(false);
  const [admins, setAdmins] = useState<Member[] | null>(null);
  const [newOwner, setNewOwner] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);

  const openTransfer = async () => {
    setTransferOpen(true);
    setAdmins(null);
    setNewOwner('');
    try {
      const { members } = await dataService.listMembers(tournament.id);
      const list = members.filter((m) => m.role === 'admin');
      setAdmins(list);
      setNewOwner(list[0]?.user_id ?? '');
    } catch (err) {
      setTransferOpen(false);
      report('Could not load co-admins', err);
    }
  };

  const transfer = async () => {
    const target = admins?.find((m) => m.user_id === newOwner);
    if (!target) return;
    setTransferBusy(true);
    try {
      await dataService.transferOwnership(tournament.id, target.user_id);
      setTransferOpen(false);
      success('Ownership transferred', `${target.display_name} now owns ${tournament.name}. You are a co-admin.`);
      await onChanged({});
    } catch (err) {
      report('Could not transfer ownership', err);
    } finally {
      setTransferBusy(false);
    }
  };

  // ---- Duplicate
  const [duplicateOpen, setDuplicateOpen] = useState(false);

  // ---- Delete
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [typed, setTyped] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);

  const remove = async () => {
    setDeleteBusy(true);
    try {
      await dataService.deleteTournament(tournament.id, typed);
      success('Tournament deleted', `${tournament.name} and its data are gone.`);
      await onGone();
    } catch (err) {
      report('Could not delete the tournament', err);
    } finally {
      setDeleteBusy(false);
    }
  };

  const linkOk = dirty && check?.available === true;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
      <Panel index="05" title="Link & Visibility" delay={0.08} reduce={reduce}>
        <div className="space-y-5">
          <div>
            <label htmlFor="settings-slug" className="block text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5">
              Tournament link
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="flex items-stretch flex-1 min-w-0">
                <span className="tf-input !w-auto flex items-center font-mono text-xs text-muted border-r-0 shrink-0">/t/</span>
                <input
                  id="settings-slug"
                  data-testid="settings-slug"
                  value={slugInput}
                  onChange={(e) => setSlugInput(e.target.value.toLowerCase().trim())}
                  maxLength={40}
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  className="tf-input w-full min-w-0 font-mono"
                />
              </div>
              <Button type="button" variant="secondary" onClick={saveSlug} isLoading={slugBusy} disabled={!linkOk} data-testid="settings-slug-save">
                Change link
              </Button>
            </div>
            <p className="text-[11px] mt-1.5 min-h-4" data-testid="settings-slug-status" aria-live="polite">
              {dirty && check && (
                <span className={check.available ? 'text-good' : 'text-bad'}>
                  {check.available ? 'Available.' : SLUG_STATUS[check.reason ?? 'taken']}
                  {!check.available && check.suggestion && (
                    <>
                      {' '}
                      <button type="button" className="underline text-ink" onClick={() => setSlugInput(check.suggestion!)}>
                        Try {check.suggestion}
                      </button>
                    </>
                  )}
                </span>
              )}
              {!dirty && <span className="text-muted">Changing the link breaks printed links and QR codes.</span>}
            </p>
          </div>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              data-testid="settings-visibility"
              checked={tournament.is_public}
              disabled={visBusy}
              onChange={(e) => toggleVisibility(e.target.checked)}
              className="mt-1 w-4 h-4 accent-[var(--accent)]"
            />
            <span>
              <span className="block text-sm font-semibold text-ink">Public tournament</span>
              <span className="block text-xs text-muted mt-0.5">
                {tournament.is_public
                  ? 'Anyone with the link can see fixtures, standings and the live auction.'
                  : 'Private: only you and co-admins can open it. Captains still reach their own screens.'}
              </span>
            </span>
          </label>
        </div>
      </Panel>

      <Panel index="06" title="Danger Zone" delay={0.1} reduce={reduce} danger testId="settings-danger">
        <div className="divide-y divide-line -my-3">
          <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-ink">Duplicate tournament</h3>
              <p className="text-xs text-muted mt-0.5">A new tournament with the same settings, teams, players and fixtures. You own the copy.</p>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={() => setDuplicateOpen(true)} data-testid="settings-duplicate">
              Duplicate
            </Button>
          </div>
          <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-ink">Transfer ownership</h3>
              <p className="text-xs text-muted mt-0.5">Hand this tournament to a co-admin. You stay on as a co-admin.</p>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={openTransfer} data-testid="settings-transfer">
              Transfer
            </Button>
          </div>
          <div className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-sm font-semibold text-ink">Delete tournament</h3>
              <p className="text-xs text-muted mt-0.5">Removes teams, players, captains, fixtures and uploads. This cannot be undone.</p>
            </div>
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => {
                setTyped('');
                setDeleteOpen(true);
              }}
              data-testid="settings-delete"
            >
              Delete
            </Button>
          </div>
        </div>
      </Panel>

      <DuplicateTournamentDialog isOpen={duplicateOpen} onClose={() => setDuplicateOpen(false)} tournament={tournament} />

      <Modal
        isOpen={transferOpen}
        onClose={() => setTransferOpen(false)}
        title="Transfer ownership"
        description="The new owner can invite and remove co-admins, change the link and delete the tournament."
      >
        <div className="space-y-4" data-testid="settings-transfer-modal">
          {admins === null ? (
            <p className="text-sm text-muted">Loading co-admins...</p>
          ) : admins.length === 0 ? (
            <>
              <p className="text-sm text-muted">There is no co-admin to hand this to yet. Invite one first.</p>
              <Link to={membersPath} className={buttonClass('primary', 'sm')} onClick={() => setTransferOpen(false)}>
                Go to members
              </Link>
            </>
          ) : (
            <>
              <label className="block">
                <span className="block text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5">New owner</span>
                <select value={newOwner} onChange={(e) => setNewOwner(e.target.value)} className="tf-input w-full" data-testid="settings-transfer-select">
                  {admins.map((m) => (
                    <option key={m.user_id} value={m.user_id}>
                      {m.display_name}
                      {m.email ? ` (${m.email})` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setTransferOpen(false)}>
                  Cancel
                </Button>
                <Button type="button" variant="primary" size="sm" onClick={transfer} isLoading={transferBusy} disabled={!newOwner} data-testid="settings-transfer-submit">
                  Transfer ownership
                </Button>
              </div>
            </>
          )}
        </div>
      </Modal>

      <Modal
        isOpen={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Delete tournament"
        description="This removes everything in it, for everyone, and cannot be undone."
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed === tournament.name) void remove();
          }}
        >
          <label className="block">
            <span className="block text-xs text-muted mb-1.5">
              Type <strong className="text-ink font-semibold">{tournament.name}</strong> to confirm.
            </span>
            <input
              data-testid="settings-delete-confirm"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              className="tf-input w-full"
            />
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" size="sm" isLoading={deleteBusy} disabled={typed !== tournament.name} data-testid="settings-delete-submit">
              Delete forever
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
