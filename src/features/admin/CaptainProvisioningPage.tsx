import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { useAuth } from '@/features/authentication/AuthContext';
import type { Team } from '@/types/database.types';
import { UserPlus, CheckCircle2, AlertCircle, Eye, EyeOff, Copy } from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { Button } from '@/components/ui/Button';
import { BACKEND } from '@/lib/backend';
import { CaptainsInvitePage } from './CaptainsInvitePage';
import { teamHasCaptain } from '@/lib/teamCaptain';

interface ProvisionResult {
  success: boolean;
  email?: string;
  team_name?: string;
  temporary_password?: string;
  message?: string;
  error?: string;
}

const Field: React.FC<{ label: React.ReactNode; children: React.ReactNode }> = ({ label, children }) => (
  <label className="block">
    <span className="block text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5">{label}</span>
    {children}
  </label>
);

/**
 * Admin → Captains. On the Cloudflare backend captains sign in with invite links
 * (CaptainsInvitePage); the Supabase backend keeps the edge-function password flow below.
 */
export const CaptainProvisioningPage: React.FC = () =>
  BACKEND === 'cloudflare' ? <CaptainsInvitePage /> : <SupabaseCaptainProvisioning />;

const SupabaseCaptainProvisioning: React.FC = () => {
  const { isConfigured } = useAuth();
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ProvisionResult | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const reduce = useReducedMotion();

  const [form, setForm] = useState({
    email: '',
    display_name: '',
    team_id: '',
    temporary_password: '',
  });

  useEffect(() => {
    const load = async () => {
      try {
        const { tournament } = await dataService.getTournament();
        const allTeams = await dataService.getTeams(tournament.id);
        // Only show teams that have no captain yet
        setTeams(allTeams.filter((t) => !teamHasCaptain(t)));
      } catch (err) {
        console.error('Failed to load teams:', err);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.email || !form.team_id) return;

    setSubmitting(true);
    setResult(null);

    try {
      const data: ProvisionResult = await dataService.provisionCaptain({
        email: form.email,
        display_name: form.display_name || form.email,
        team_id: form.team_id,
        temporary_password: form.temporary_password || undefined,
      });
      setResult(data);

      if (data?.success) {
        // Reload teams to remove the now-assigned one
        const { tournament } = await dataService.getTournament();
        const allTeams = await dataService.getTeams(tournament.id);
        setTeams(allTeams.filter((t) => !teamHasCaptain(t)));
        setForm({ email: '', display_name: '', team_id: '', temporary_password: '' });
      }
    } catch (err: any) {
      setResult({ success: false, error: err?.message ?? 'Failed to provision captain account.' });
    } finally {
      setSubmitting(false);
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
  };

  const banner = {
    initial: reduce ? false : { opacity: 0, y: -6 },
    animate: { opacity: 1, y: 0 },
    exit: { opacity: 0 },
    transition: { duration: 0.2, ease: [0.2, 0.9, 0.1, 1] as const },
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="tf-page-title">Provision Captain Accounts</h1>
        <p className="text-xs sm:text-sm text-muted mt-1 max-w-3xl">
          Create a Supabase Auth account for a captain and assign them to their team. The service key
          never leaves the server — this operation runs via a secure Edge Function.
        </p>
      </div>

      {!isConfigured && (
        <div className="p-4 rounded-card-sm bg-surface border border-line border-l-4 border-l-warn flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-warn flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-ink font-semibold text-sm">Supabase not configured</p>
            <p className="text-muted text-xs mt-1">
              Captain provisioning requires a live Supabase connection. Configure{' '}
              <code className="bg-surface-2 text-ink font-mono px-1 rounded-card-sm">VITE_SUPABASE_URL</code> and{' '}
              <code className="bg-surface-2 text-ink font-mono px-1 rounded-card-sm">VITE_SUPABASE_ANON_KEY</code> to use this
              feature.
            </p>
          </div>
        </div>
      )}

      <AnimatePresence initial={false}>
        {/* Success result */}
        {result?.success && (
          <motion.div
            key="ok"
            {...banner}
            className="p-5 rounded-card-sm bg-surface border border-line border-l-4 border-l-good space-y-3"
          >
            <div className="flex items-center gap-2 text-ink font-semibold">
              <CheckCircle2 className="w-5 h-5 text-good" />
              Captain account created successfully
            </div>
            <div className="text-sm text-muted space-y-1">
              <p><strong className="text-ink">Email:</strong> <span className="font-mono">{result.email}</span></p>
              <p><strong className="text-ink">Team:</strong> {result.team_name}</p>
            </div>
            {result.temporary_password && (
              <div className="bg-surface-2 border border-line rounded-card-sm p-3">
                <p className="text-[11px] font-semibold text-muted uppercase tracking-wider mb-2">
                  Temporary Password — share this securely with the captain:
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 font-mono text-sm text-ink bg-surface border border-line px-3 py-2 rounded-card-sm">
                    {showPassword ? result.temporary_password : '••••••••••••••••'}
                  </code>
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="tf-btn tf-btn-quiet p-2 cursor-pointer"
                    title="Toggle visibility"
                    aria-label="Toggle visibility"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(result.temporary_password!)}
                    className="tf-btn tf-btn-quiet p-2 cursor-pointer"
                    title="Copy to clipboard"
                    aria-label="Copy to clipboard"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-xs text-warn mt-2">
                  The captain should change this password after first login.
                </p>
              </div>
            )}
          </motion.div>
        )}

        {/* Error result */}
        {result && !result.success && (
          <motion.div
            key="err"
            {...banner}
            className="p-4 rounded-card-sm bg-surface border border-line border-l-4 border-l-bad flex items-start gap-3"
          >
            <AlertCircle className="w-5 h-5 text-bad flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-ink font-semibold text-sm">Provisioning failed</p>
              <p className="text-muted text-xs mt-1">{result.error}</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-4 items-start">
        {/* Form */}
        <section className="tf-panel">
          <header className="tf-panel-head">
            <h2 className="font-display text-sm font-bold uppercase tracking-wider">New Captain Account</h2>
          </header>

          <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3.5">
              <Field
                label={
                  <>
                    Captain Email <span className="text-bad">*</span>
                  </>
                }
              >
                <input
                  type="email"
                  required
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="captain@example.com"
                  className="tf-input w-full"
                />
              </Field>

              <Field label="Display Name">
                <input
                  type="text"
                  value={form.display_name}
                  onChange={(e) => setForm({ ...form, display_name: e.target.value })}
                  placeholder="Captain's full name"
                  className="tf-input w-full"
                />
              </Field>
            </div>

            <div>
              <span className="block text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5">
                Assign to Team <span className="text-bad">*</span>
              </span>
              {loading ? (
                <div className="text-xs text-muted">Loading teams...</div>
              ) : teams.length === 0 ? (
                <div className="text-xs text-warn">
                  All teams already have captains assigned. No unassigned teams available.
                </div>
              ) : (
                <select
                  required
                  value={form.team_id}
                  onChange={(e) => setForm({ ...form, team_id: e.target.value })}
                  className="tf-input w-full"
                >
                  <option value="">— Select a team —</option>
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <Field
              label={
                <>
                  Temporary Password{' '}
                  <span className="text-muted font-normal normal-case tracking-normal">(leave blank to auto-generate)</span>
                </>
              }
            >
              <input
                type="text"
                value={form.temporary_password}
                onChange={(e) => setForm({ ...form, temporary_password: e.target.value })}
                placeholder="Auto-generated if left blank"
                className="tf-input w-full font-mono"
              />
            </Field>

            <div className="flex justify-end pt-1">
              <Button
                type="submit"
                variant="primary"
                disabled={submitting || !isConfigured || teams.length === 0}
                isLoading={submitting}
              >
                <UserPlus className="w-4 h-4" />
                Create Captain Account
              </Button>
            </div>
          </form>
        </section>

        {/* Instructions */}
        <aside className="tf-panel">
          <header className="tf-panel-head">
            <h2 className="font-display text-sm font-bold uppercase tracking-wider">How this works</h2>
          </header>
          <ol className="p-4 sm:p-5 space-y-3 text-xs text-muted">
            {[
              "An Edge Function running on Supabase's servers creates the auth account.",
              'The service role key (admin API access) only exists in the Edge Function environment — it is never in your browser.',
              'The captain receives a temporary password which you share with them out-of-band.',
              'The captain should change their password after their first login.',
              "Once assigned, the captain can only see their own team's data.",
            ].map((step, n) => (
              <li key={n} className="flex gap-3">
                <span className="font-mono text-ink tabular-nums flex-shrink-0">{String(n + 1).padStart(2, '0')}</span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </aside>
      </div>
    </div>
  );
};
