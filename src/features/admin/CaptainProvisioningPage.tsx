import React, { useEffect, useState } from 'react';
import { dataService } from '@/lib/supabase/dataService';
import { supabase } from '@/lib/supabase/client';
import { useAuth } from '@/features/authentication/AuthContext';
import type { Team } from '@/types/database.types';
import { UserPlus, Shield, CheckCircle2, AlertCircle, Eye, EyeOff, Copy } from 'lucide-react';
import { Button } from '@/components/ui/Button';

interface ProvisionResult {
  success: boolean;
  email?: string;
  team_name?: string;
  temporary_password?: string;
  message?: string;
  error?: string;
}

export const CaptainProvisioningPage: React.FC = () => {
  const { isConfigured } = useAuth();
  const [teams, setTeams] = useState<Team[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<ProvisionResult | null>(null);
  const [showPassword, setShowPassword] = useState(false);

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
        setTeams(allTeams.filter((t) => !t.captain_user_id));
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
      const { data, error } = await supabase.functions.invoke('provision-captain', {
        body: {
          email: form.email,
          display_name: form.display_name || form.email,
          team_id: form.team_id,
          temporary_password: form.temporary_password || undefined,
        },
      });

      if (error) throw error;
      setResult(data as ProvisionResult);

      if (data?.success) {
        // Reload teams to remove the now-assigned one
        const { tournament } = await dataService.getTournament();
        const allTeams = await dataService.getTeams(tournament.id);
        setTeams(allTeams.filter((t) => !t.captain_user_id));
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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-black font-display text-slate-900 tracking-tight flex items-center gap-2.5">
          <UserPlus className="w-6 h-6 text-emerald-600" />
          Provision Captain Accounts
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 mt-1">
          Create a Supabase Auth account for a captain and assign them to their team. The service key
          never leaves the server — this operation runs via a secure Edge Function.
        </p>
      </div>

      {!isConfigured && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-amber-800 font-semibold text-sm">Supabase not configured</p>
            <p className="text-amber-700 text-xs mt-1">
              Captain provisioning requires a live Supabase connection. Configure{' '}
              <code className="bg-amber-100 px-1 rounded">VITE_SUPABASE_URL</code> and{' '}
              <code className="bg-amber-100 px-1 rounded">VITE_SUPABASE_ANON_KEY</code> to use this
              feature.
            </p>
          </div>
        </div>
      )}

      {/* Success result */}
      {result?.success && (
        <div className="p-5 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-3">
          <div className="flex items-center gap-2 text-emerald-800 font-semibold">
            <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            Captain account created successfully
          </div>
          <div className="text-sm text-emerald-700 space-y-1">
            <p><strong>Email:</strong> {result.email}</p>
            <p><strong>Team:</strong> {result.team_name}</p>
          </div>
          {result.temporary_password && (
            <div className="bg-white border border-emerald-300 rounded-xl p-3">
              <p className="text-xs font-semibold text-slate-700 uppercase tracking-wider mb-2">
                Temporary Password — share this securely with the captain:
              </p>
              <div className="flex items-center gap-2">
                <code className="flex-1 font-mono text-sm text-slate-900 bg-slate-100 px-3 py-2 rounded-lg">
                  {showPassword ? result.temporary_password : '••••••••••••••••'}
                </code>
                <button
                  onClick={() => setShowPassword(!showPassword)}
                  className="p-2 rounded-lg hover:bg-emerald-100 text-emerald-700"
                  title="Toggle visibility"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
                <button
                  onClick={() => copyToClipboard(result.temporary_password!)}
                  className="p-2 rounded-lg hover:bg-emerald-100 text-emerald-700"
                  title="Copy to clipboard"
                >
                  <Copy className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-emerald-600 mt-2">
                ⚠️ The captain should change this password after first login.
              </p>
            </div>
          )}
        </div>
      )}

      {/* Error result */}
      {result && !result.success && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-rose-600 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-rose-800 font-semibold text-sm">Provisioning failed</p>
            <p className="text-rose-700 text-xs mt-1">{result.error}</p>
          </div>
        </div>
      )}

      {/* Form */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-xs">
        <div className="flex items-center gap-2 mb-5 pb-4 border-b border-slate-100">
          <Shield className="w-4 h-4 text-emerald-600" />
          <h2 className="text-sm font-bold font-display text-slate-800 uppercase tracking-wider">
            New Captain Account
          </h2>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 uppercase tracking-wider mb-1.5">
                Captain Email <span className="text-rose-500">*</span>
              </label>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="captain@example.com"
                className="w-full px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 placeholder-slate-400 text-sm focus:outline-none focus:border-emerald-600 focus:bg-white transition-colors"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 uppercase tracking-wider mb-1.5">
                Display Name
              </label>
              <input
                type="text"
                value={form.display_name}
                onChange={(e) => setForm({ ...form, display_name: e.target.value })}
                placeholder="Captain's full name"
                className="w-full px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 placeholder-slate-400 text-sm focus:outline-none focus:border-emerald-600 focus:bg-white transition-colors"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 uppercase tracking-wider mb-1.5">
              Assign to Team <span className="text-rose-500">*</span>
            </label>
            {loading ? (
              <div className="text-xs text-slate-400">Loading teams...</div>
            ) : teams.length === 0 ? (
              <div className="text-xs text-amber-600">
                All teams already have captains assigned. No unassigned teams available.
              </div>
            ) : (
              <select
                required
                value={form.team_id}
                onChange={(e) => setForm({ ...form, team_id: e.target.value })}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 text-sm focus:outline-none focus:border-emerald-600 focus:bg-white transition-colors"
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

          <div>
            <label className="block text-xs font-medium text-slate-700 uppercase tracking-wider mb-1.5">
              Temporary Password{' '}
              <span className="text-slate-400 font-normal normal-case">(leave blank to auto-generate)</span>
            </label>
            <input
              type="text"
              value={form.temporary_password}
              onChange={(e) => setForm({ ...form, temporary_password: e.target.value })}
              placeholder="Auto-generated if left blank"
              className="w-full px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 placeholder-slate-400 text-sm focus:outline-none focus:border-emerald-600 focus:bg-white transition-colors font-mono"
            />
          </div>

          <div className="flex justify-end pt-2">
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
      </div>

      {/* Instructions */}
      <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 text-xs text-slate-600 space-y-2">
        <p className="font-semibold text-slate-700 text-sm">How this works:</p>
        <ol className="list-decimal list-inside space-y-1">
          <li>An Edge Function running on Supabase's servers creates the auth account.</li>
          <li>The service role key (admin API access) only exists in the Edge Function environment — it is never in your browser.</li>
          <li>The captain receives a temporary password which you share with them out-of-band.</li>
          <li>The captain should change their password after their first login.</li>
          <li>Once assigned, the captain can only see their own team's data.</li>
        </ol>
      </div>
    </div>
  );
};
