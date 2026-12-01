import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './AuthContext';
import { Shield, Trophy, ArrowRight, Lock, AlertCircle, Info } from 'lucide-react';

export const LoginPage: React.FC = () => {
  const { signIn, profile, role, isLoading, isConfigured, isDemoMode, authError, switchDemoRole } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // If user is already logged in, redirect to their dashboard
  useEffect(() => {
    if (!isLoading && profile) {
      if (role === 'admin') navigate('/admin', { replace: true });
      else if (role === 'captain') navigate('/captain', { replace: true });
    }
  }, [isLoading, profile, role, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) {
      setError('Please enter your password.');
      return;
    }
    setLoading(true);
    setError(null);

    const { error: signInError } = await signIn(email, password);
    setLoading(false);

    if (signInError) {
      setError(signInError.message || 'Sign in failed. Check your credentials and try again.');
      return;
    }
    // Navigation handled by the useEffect above once profile loads
  };

  // Demo mode quick buttons (only rendered when DEMO_ACTIVE)
  const handleQuickDemo = (demoRole: 'admin' | 'captain') => {
    switchDemoRole(demoRole);
    if (demoRole === 'admin') navigate('/admin');
    else navigate('/captain');
  };

  if (isLoading) {
    return (
      <div className="min-h-[85vh] flex items-center justify-center">
        <div className="w-10 h-10 rounded-full border-4 border-emerald-600/20 border-t-emerald-600 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-[85vh] flex items-center justify-center px-4 py-12">
      <div className="max-w-md w-full">
        {/* Header */}
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 mb-4 shadow-sm">
            <Trophy className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-bold font-display tracking-tight text-slate-900 sm:text-3xl">
            TinkerFootball Access
          </h1>
          <p className="mt-2 text-sm text-slate-500">
            Sign in to access the Admin Management Suite or Captain Dashboard
          </p>
        </div>

        {/* Supabase not configured banner */}
        {!isConfigured && !isDemoMode && (
          <div className="mb-6 p-4 rounded-2xl bg-amber-50 border border-amber-200 flex items-start gap-3 text-amber-800 text-sm">
            <Info className="w-5 h-5 flex-shrink-0 mt-0.5 text-amber-600" />
            <div>
              <p className="font-semibold">Supabase not configured</p>
              <p className="text-xs mt-1 text-amber-700">
                Set <code className="bg-amber-100 px-1 rounded">VITE_SUPABASE_URL</code> and{' '}
                <code className="bg-amber-100 px-1 rounded">VITE_SUPABASE_ANON_KEY</code> in your{' '}
                <code className="bg-amber-100 px-1 rounded">.env.local</code> file, then restart the
                dev server.
              </p>
            </div>
          </div>
        )}

        {/* Demo mode quick login — only shown when VITE_DEMO_MODE=true in dev */}
        {isDemoMode && (
          <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 mb-6">
            <div className="flex items-center gap-2 mb-3">
              <Info className="w-4 h-4 text-amber-600" />
              <span className="text-xs font-semibold tracking-wider uppercase text-amber-800">
                Development Demo Mode
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3 mb-2">
              <button
                type="button"
                onClick={() => handleQuickDemo('admin')}
                className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-800 text-sm font-semibold transition-all shadow-xs group cursor-pointer"
              >
                <Shield className="w-4 h-4 text-emerald-600 group-hover:scale-110 transition-transform" />
                Demo Admin
              </button>
              <button
                type="button"
                onClick={() => handleQuickDemo('captain')}
                className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-800 text-sm font-semibold transition-all shadow-xs group cursor-pointer"
              >
                <Trophy className="w-4 h-4 text-cyan-600 group-hover:scale-110 transition-transform" />
                Demo Captain
              </button>
            </div>
            <p className="text-[11px] text-amber-700">
              Demo mode is only active because{' '}
              <code className="bg-amber-100 px-1 rounded">VITE_DEMO_MODE=true</code> is set in your
              local .env. This cannot appear in production builds.
            </p>
          </div>
        )}

        {/* Credentials Form */}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xl">
          <form onSubmit={handleSubmit} className="space-y-4">
            {(error || authError) && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex items-center gap-3 text-rose-700 text-xs">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{error || authError}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 uppercase tracking-wider mb-1.5">
                Email Address
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="your@email.com"
                className="w-full px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 placeholder-slate-400 text-sm focus:outline-none focus:border-emerald-600 focus:bg-white transition-colors"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 uppercase tracking-wider mb-1.5">
                Password
              </label>
              <div className="relative">
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-slate-900 placeholder-slate-400 text-sm focus:outline-none focus:border-emerald-600 focus:bg-white transition-colors"
                />
                <Lock className="w-4 h-4 text-slate-400 absolute right-3.5 top-3" />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || !isConfigured}
              className="w-full mt-2 py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm tracking-wide transition-all shadow-md shadow-emerald-600/20 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {loading ? (
                <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : (
                <>
                  <span>Sign In</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          <p className="mt-4 text-center text-xs text-slate-400">
            Contact your tournament administrator if you need an account.
          </p>
        </div>
      </div>
    </div>
  );
};
