/**
 * Settings > "Link previews" (owner / co-admins): small thumbnails of the four images that links to
 * this tournament show on WhatsApp, Instagram, X, Slack and the rest, their state, and a manual
 * "Refresh link previews" (redraws and uploads all four now). The images also refresh on their own
 * (refresh.ts); this panel is for checking them.
 *
 * A thumbnail is the stored image when the tournament is public and one is stored, else the card
 * drawn live (exactly what would be uploaded).
 */
import React, { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useTournament } from '@/features/tournament/TournamentContext';
import { OG_H, OG_KINDS, OG_W, ogImagePath, type OgKind } from '@/lib/og/contract';
import { ogInputsHash, ogKindApplies } from '@/lib/og/inputs';
import { OgCard } from './OgCard';
import { loadOgSource, ogStatus, ogUploadsAvailable, requestOgRefresh, subscribeOgStatus, type OgSource, type OgStatus } from './refresh';

const LABEL: Record<OgKind, string> = {
  tournament: 'Tournament pages',
  auction: 'Auction',
  wrapped: 'Auction Wrapped',
  replay: 'Replay',
};

const THUMB_W = 264;
const SCALE = THUMB_W / OG_W;

function ago(iso: string | undefined): string {
  if (!iso) return '';
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}

export const OgPreviewsPanel: React.FC<{ index?: string }> = ({ index = '10' }) => {
  const { slug, tournament, settings } = useTournament();
  const [status, setStatus] = useState<OgStatus>(() => ogStatus(slug));
  const [source, setSource] = useState<OgSource | null>(status.source ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => subscribeOgStatus(slug, s => {
    setStatus(s);
    if (s.source) setSource(s.source);
  }), [slug]);

  // Fresh data for the live thumbnails whenever the tournament or its settings change.
  useEffect(() => {
    let alive = true;
    loadOgSource(slug)
      .then(s => alive && (setSource(s), setLoadError(null)))
      .catch(e => alive && setLoadError(e instanceof Error ? e.message : String(e)));
    return () => {
      alive = false;
    };
  }, [slug, tournament, settings]);

  const busy = status.state === 'checking' || status.state === 'rendering';
  const og = { ...(source?.stored ?? {}), ...status.og };

  return (
    <section className="tf-panel" data-testid="settings-og">
      <header className="tf-panel-head flex items-center justify-between gap-3">
        <h2 className="font-display text-sm font-bold uppercase tracking-wider">Link previews</h2>
        <span className="font-mono text-[11px] text-muted">{index}</span>
      </header>
      <div className="p-4 sm:p-5 space-y-4">
        <p className="text-xs text-muted max-w-2xl">
          The picture people see when a link to this tournament is shared on WhatsApp, Instagram, X, Slack and the rest. It is drawn in this
          tournament's theme and updates on its own when the name, logo, date, theme, teams or the auction change.
          {!tournament.is_public && ' The tournament is private, so shared links show a generic Tourney picture until you make it public.'}
        </p>

        <div className="grid gap-4 grid-cols-1 sm:grid-cols-2 max-w-[600px]">
          {OG_KINDS.map(kind => {
            const entry = og[kind];
            const applies = source ? ogKindApplies(kind, source.data) : true;
            const upToDate = !!(entry && source && entry.inputs === ogInputsHash(kind, source.data));
            const drawing = status.state === 'rendering' && status.kind === kind;
            const state = !applies
              ? 'After the auction'
              : drawing
                ? 'Updating…'
                : entry
                  ? upToDate
                    ? `Up to date · ${ago(entry.at)}`
                    : 'Out of date'
                  : 'Not made yet';
            const showStored = tournament.is_public && entry && upToDate;
            return (
              <figure key={kind} className="m-0 space-y-1.5" data-og-thumb={kind}>
                <div
                  className="relative overflow-hidden border border-line bg-surface-2"
                  style={{ width: THUMB_W, height: Math.round(OG_H * SCALE) }}
                >
                  {showStored ? (
                    <img src={ogImagePath(slug, kind, entry)} alt={`${LABEL[kind]} link preview`} width={THUMB_W} height={Math.round(OG_H * SCALE)} className="block" />
                  ) : source && applies ? (
                    <div aria-hidden="true" style={{ width: OG_W, height: OG_H, transform: `scale(${SCALE})`, transformOrigin: '0 0', pointerEvents: 'none' }}>
                      <OgCard kind={kind} data={source.data} theme={source.theme} />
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
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={!ogUploadsAvailable || busy}
            onClick={() => requestOgRefresh(slug, { force: true, delayMs: 0 })}
            data-testid="og-refresh"
          >
            <RefreshCw size={14} className={busy ? 'animate-spin' : undefined} />
            {busy ? 'Refreshing…' : 'Refresh link previews'}
          </Button>
          {!ogUploadsAvailable && <span className="text-xs text-muted">Link previews are made on the live site.</span>}
          {status.state === 'error' && status.error && <span className="text-xs text-bad" role="status">Last update failed: {status.error}</span>}
          {loadError && <span className="text-xs text-bad">{loadError}</span>}
        </div>
      </div>
    </section>
  );
};
