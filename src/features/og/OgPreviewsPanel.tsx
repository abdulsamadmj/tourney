/**
 * Settings > "Link previews" (owner / co-admins): small thumbnails of the four images that links to
 * this tournament show on WhatsApp, Instagram, X, Slack and the rest, their state, and a manual
 * "Refresh link previews" (the server draws them again now: POST /api/tournaments/:id/og/refresh,
 * rate-limited). The images are drawn on the server on their own (worker/og/renderer.ts: when first
 * requested, after edits, and every 30 minutes); this panel is for checking them.
 *
 * A thumbnail is the served image (/og/t/<slug>/<kind>.png?v=<hash>, which the server draws if it
 * is not up to date) for a public tournament, else the card drawn live in the page (private
 * tournaments never get an image; the demo build has no server).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useTournament } from '@/features/tournament/TournamentContext';
import { OG_H, OG_KINDS, OG_W, type OgKind } from '@/lib/og/contract';
import { ogKindApplies } from '@/lib/og/inputs';
import { OgCard } from './OgCard';
import { fetchOgStatus, loadOgSource, ogServerAvailable, refreshOgImages, type OgServerStatus, type OgSource } from './refresh';

const LABEL: Record<OgKind, string> = {
  tournament: 'Tournament pages',
  auction: 'Auction',
  wrapped: 'Auction Wrapped',
  replay: 'Replay',
  fund: 'Fund',
};

const THUMB_W = 264;
const SCALE = THUMB_W / OG_W;

function ago(iso: string | null | undefined): string {
  if (!iso) return '';
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}

export const OgPreviewsPanel: React.FC<{ index?: string }> = ({ index = '10' }) => {
  const { slug, tournament, settings } = useTournament();
  const [source, setSource] = useState<OgSource | null>(null);
  const [status, setStatus] = useState<OgServerStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    if (!ogServerAvailable) return;
    try {
      setStatus(await fetchOgStatus(tournament.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [tournament.id]);

  // Fresh data whenever the tournament or its settings change (a save re-draws on the server).
  useEffect(() => {
    let alive = true;
    loadOgSource(slug)
      .then(s => alive && (setSource(s), setError(null)))
      .catch(e => alive && setError(e instanceof Error ? e.message : String(e)));
    void loadStatus();
    return () => {
      alive = false;
    };
  }, [slug, tournament, settings, loadStatus]);

  const refresh = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const s = await refreshOgImages(tournament.id, true);
      setStatus(s);
      const failed = (s.results ?? []).filter(r => !r.ok);
      if (!s.done) setMessage('Still drawing: the images update in a minute.');
      else if (failed.length) setMessage(failed.some(f => f.reason === 'quota' || f.reason === 'budget') ? "Today's drawing allowance is used up; the images update tomorrow." : 'Some images could not be drawn; they are retried automatically.');
      else setMessage('Link previews updated.');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const serverImages = ogServerAvailable && tournament.is_public && status?.visible;

  return (
    <section className="tf-panel" data-testid="settings-og">
      <header className="tf-panel-head flex items-center justify-between gap-3">
        <h2 className="font-display text-sm font-bold uppercase tracking-wider">Link previews</h2>
        <span className="font-mono text-[11px] text-muted">{index}</span>
      </header>
      <div className="p-4 sm:p-5 space-y-4">
        <p className="text-xs text-muted max-w-2xl">
          The picture people see when a link to this tournament is shared on WhatsApp, Instagram, X, Slack and the rest. It is drawn in this
          tournament's theme on our server and updates on its own when the name, logo, date, theme, teams or the auction change.
          {!tournament.is_public && ' The tournament is private, so shared links show a generic Tourney picture until you make it public.'}
        </p>

        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 max-w-[600px]">
          {OG_KINDS.map(kind => {
            const k = status?.kinds.find(x => x.kind === kind);
            const applies = source ? ogKindApplies(kind, source.data) : true;
            const state = !applies
              ? 'Shows the tournament card until the auction'
              : !serverImages
                ? 'Preview'
                : k?.upToDate
                  ? `Up to date · ${ago(k.at)}`
                  : busy
                    ? 'Updating…'
                    : 'Drawn when first shared';
            return (
              <figure key={kind} className="m-0 space-y-1.5" data-og-thumb={kind} data-og-state={k?.upToDate ? 'up-to-date' : 'stale'}>
                <div className="relative overflow-hidden border border-line bg-surface-2" style={{ width: THUMB_W, height: Math.round(OG_H * SCALE) }}>
                  {serverImages && k ? (
                    <img
                      key={`${k.path}:${k.at ?? ''}`}
                      src={k.path}
                      alt={`${LABEL[kind]} link preview`}
                      width={THUMB_W}
                      height={Math.round(OG_H * SCALE)}
                      className="block"
                      loading="lazy"
                    />
                  ) : source ? (
                    <div aria-hidden="true" style={{ width: OG_W, height: OG_H, transform: `scale(${SCALE})`, transformOrigin: '0 0', pointerEvents: 'none' }}>
                      <OgCard kind={applies ? kind : 'tournament'} data={source.data} theme={source.theme} />
                    </div>
                  ) : null}
                </div>
                <figcaption className="flex items-baseline justify-between gap-2 text-xs" style={{ width: THUMB_W }}>
                  <span className="font-semibold">{LABEL[kind]}</span>
                  <span className="text-muted">{state}</span>
                </figcaption>
              </figure>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="secondary" size="sm" disabled={!serverImages || busy} onClick={() => void refresh()} data-testid="og-refresh">
            <RefreshCw size={14} className={busy ? 'animate-spin' : undefined} />
            {busy ? 'Refreshing…' : 'Refresh link previews'}
          </Button>
          {!ogServerAvailable && <span className="text-xs text-muted">Link previews are made on the live site.</span>}
          {message && (
            <span className="text-xs text-muted" role="status">
              {message}
            </span>
          )}
          {error && <span className="text-xs text-bad">{error}</span>}
        </div>
      </div>
    </section>
  );
};
