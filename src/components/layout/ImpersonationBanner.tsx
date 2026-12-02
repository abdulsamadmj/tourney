import React, { useEffect, useRef, useState } from 'react';
import { Eye } from 'lucide-react';
import { useAuth } from '@/features/authentication/AuthContext';
import { useToast } from '@/components/ui/Toast';
import { platformApi } from '@/lib/cloudflare/platform';

/** Bar height in px; the page is pushed down by this much while the bar shows. */
const BAR_H = 40;

/**
 * Fixed top bar while a platform admin views the app as someone else (AUTH_PLATFORM_PLAN.md 4.1):
 * "Viewing as <name> - read-only - Stop". Stop -> platformApi.stopImpersonating() -> /platform/users.
 * Mounted once in App.tsx, on every route. The bar is fixed so it cannot be scrolled away; while it
 * shows, the document is padded (sticky headers stick below the padding, so nothing is hidden; the <style> below
 * also trims the full-height admin rail by the bar height).
 */
export const ImpersonationBanner: React.FC = () => {
  const { impersonation, profile, user, refresh } = useAuth();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const active = Boolean(impersonation);

  // Keep the live state for the async handler without re-binding.
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  useEffect(() => {
    if (!active) return;
    document.documentElement.style.setProperty('--tf-banner-h', `${BAR_H}px`);
    return () => {
      document.documentElement.style.removeProperty('--tf-banner-h');
    };
  }, [active]);

  if (!impersonation) return null;

  const who = profile?.display_name || (user as { email?: string | null } | null)?.email || 'this account';

  const stop = async () => {
    setBusy(true);
    try {
      await platformApi.stopImpersonating();
      await refreshRef.current();
      // Full navigation: drops every cached per-account view and lands on the admin's console.
      window.location.assign('/platform/users');
    } catch (e) {
      setBusy(false);
      toast.error('Could not stop viewing', e instanceof Error ? e.message : 'Try again.');
    }
  };

  return (
    <>
      <style>{`
        html { padding-top: var(--tf-banner-h, 0px); }
        div.sticky.top-0.h-dvh { height: calc(100dvh - var(--tf-banner-h, 0px)); }
      `}</style>
      <div
        role="status"
        data-testid="impersonation-banner"
        className="fixed inset-x-0 top-0 z-[1000] flex items-center justify-center gap-3 px-3 text-[13px] font-semibold bg-[#f59e0b] text-[#1f1f1f]"
        style={{ height: BAR_H }}
      >
        <Eye className="w-4 h-4 shrink-0" aria-hidden />
        <span className="min-w-0 truncate">
          Viewing as <span className="font-bold">{who}</span>
          <span className="hidden sm:inline"> &middot; read-only</span>
        </span>
        <span className="sm:hidden text-[11px] uppercase tracking-[0.07em] opacity-90">read-only</span>
        <button
          type="button"
          onClick={stop}
          disabled={busy}
          aria-busy={busy || undefined}
          data-testid="impersonation-stop"
          className="shrink-0 h-7 px-3 rounded-[var(--radius-sm)] bg-[#1f1f1f] text-white text-[11px] font-bold uppercase tracking-[0.07em] cursor-pointer hover:bg-black disabled:opacity-60"
        >
          {busy ? 'Stopping' : 'Stop'}
        </button>
      </div>
    </>
  );
};

export default ImpersonationBanner;
