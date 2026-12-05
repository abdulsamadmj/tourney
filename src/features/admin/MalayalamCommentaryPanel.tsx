import React, { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { useTournament } from '@/features/tournament/TournamentContext';
import { getNarrationManifest, narrationAvailable, patchNarration, uploadClipBundle } from '@/lib/cloudflare/narration';
import type { ClipManifest } from '@/lib/commentary/types';

const CREDIT_MAX = 200;
const DEFAULT_CREDIT = 'Commentary voice: Shaiju Damodaran · AI-generated with permission';

/** The command an owner runs to render and upload missing clips (scripts/narration/README.md). */
export function syncCommand(tournamentId: string, origin: string): string {
  return [
    `TOURNEY_COOKIE='<Cookie header of your signed-in session>' \\`,
    `node scripts/narration/sync.ts --api ${origin} --tournament ${tournamentId} \\`,
    `  --lines lines.json --refs .narration/refs.json --renderer space`,
  ].join('\n');
}

const when = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
};

const REF_LABEL: Record<string, string> = { calm: 'calm', rising: 'rising', peak: 'peak' };

/**
 * Settings > "Malayalam commentary" (owner / co-admins; docs/design/MALAYALAM_COMMENTARY.md section 4):
 * the stored clip library (count, voice, render date), the on / off switch for the big screen, the
 * stage credit, and the sync command that renders and uploads missing clips.
 */
export const MalayalamCommentaryPanel: React.FC<{ index?: string }> = ({ index = '07' }) => {
  const { tournament, isManager } = useTournament();
  const { success, error } = useToast();
  const [manifest, setManifest] = useState<ClipManifest | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [credit, setCredit] = useState('');
  const [busy, setBusy] = useState<'switch' | 'credit' | null>(null);
  const [upload, setUpload] = useState<{ done: number; total: number } | null>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Folder picking: not in React's input typings.
    folderInput.current?.setAttribute('webkitdirectory', '');
    folderInput.current?.setAttribute('directory', '');
  }, []);

  useEffect(() => {
    if (!isManager || !narrationAvailable) return;
    let live = true;
    getNarrationManifest(tournament.id)
      .then(m => {
        if (!live) return;
        setManifest(m);
        setCredit(m?.credit ?? '');
      })
      .catch(e => live && setLoadError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [tournament.id, isManager]);

  if (!isManager) return null;

  const save = async (body: { enabled?: boolean; credit?: string }, what: 'switch' | 'credit') => {
    setBusy(what);
    try {
      const s = await patchNarration(tournament.id, body);
      setManifest(m => (m ? { ...m, enabled: s.enabled, credit: s.credit } : m));
      setCredit(s.credit);
      success(what === 'switch' ? (s.enabled ? 'Malayalam commentary is on' : 'Malayalam commentary is off') : 'Credit saved');
    } catch (e) {
      error('Could not save', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const onFolder = async (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const files = Array.from(list).map(f => ({ name: f.name, path: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, blob: f as Blob }));
    try {
      setUpload({ done: 0, total: 0 });
      const r = await uploadClipBundle(tournament.id, files, (done, total) => setUpload({ done, total }));
      success('Clip library uploaded', `${r.clips} clips in the library (${r.uploaded} new, ${r.skipped} already stored). Switch it on above when you are ready.`);
      setManifest(await getNarrationManifest(tournament.id));
    } catch (e) {
      error('Upload stopped', e instanceof Error ? e.message : String(e));
    } finally {
      setUpload(null);
      if (folderInput.current) folderInput.current.value = '';
    }
  };

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://<your site>';
  const byRef = manifest ? manifest.clips.reduce<Record<string, number>>((acc, c) => ({ ...acc, [c.ref]: (acc[c.ref] ?? 0) + 1 }), {}) : {};
  const seconds = manifest ? Math.round(manifest.clips.reduce((n, c) => n + c.ms, 0) / 1000) : 0;

  return (
    <section className="tf-panel" data-testid="settings-commentary">
      <header className="tf-panel-head flex items-center justify-between gap-3">
        <h2 className="font-display text-sm font-bold uppercase tracking-wider">Malayalam commentary</h2>
        <span className="font-mono text-[11px] text-muted">{index}</span>
      </header>
      <div className="p-4 sm:p-5 space-y-4">
        <p className="text-xs text-muted">
          Pre-rendered commentary in Malayalam for the big screen, in the approved voice. Only reviewed phrasebook lines are rendered;
          a line without a clip is skipped. Off until you switch it on; the screen also needs <span className="font-mono">?commentary=ml</span>.
        </p>

        {!narrationAvailable ? (
          <p className="text-sm text-muted" data-testid="commentary-unavailable">Available on the live site only.</p>
        ) : loadError ? (
          <p className="text-sm text-bad" data-testid="commentary-error">{loadError}</p>
        ) : manifest === undefined ? (
          <p className="text-sm text-muted">Loading…</p>
        ) : manifest === null ? (
          <p className="text-sm text-ink" data-testid="commentary-empty">
            No clips yet. Render and upload them with the command below.
          </p>
        ) : (
          <>
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm" data-testid="commentary-status">
              <div>
                <dt className="text-[11px] font-semibold text-muted uppercase tracking-wider">Clips</dt>
                <dd className="font-mono tabular-nums text-ink">{manifest.clips.length}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold text-muted uppercase tracking-wider">Audio</dt>
                <dd className="font-mono tabular-nums text-ink">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold text-muted uppercase tracking-wider">Voice</dt>
                <dd className="font-mono text-xs text-ink break-all">{manifest.voice}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-semibold text-muted uppercase tracking-wider">Rendered</dt>
                <dd className="text-xs text-ink">{when(manifest.generatedAt)}</dd>
              </div>
            </dl>
            <p className="text-[11px] text-muted font-mono">
              {Object.entries(byRef)
                .map(([r, n]) => `${REF_LABEL[r] ?? r} ${n}`)
                .join(' · ')}
            </p>

            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                data-testid="commentary-enabled"
                checked={manifest.enabled}
                disabled={busy !== null || manifest.clips.length === 0}
                onChange={e => save({ enabled: e.target.checked }, 'switch')}
                className="mt-1 w-4 h-4 accent-[var(--accent)]"
              />
              <span>
                <span className="block text-sm font-semibold text-ink">Use Malayalam commentary on the big screen</span>
                <span className="block text-xs text-muted mt-0.5">
                  {manifest.enabled ? 'On: screens opened with ?commentary=ml speak Malayalam and show the credit.' : 'Off: the English narrator is used everywhere.'}
                </span>
              </span>
            </label>

            <div>
              <label htmlFor="commentary-credit" className="block text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5">
                Stage credit
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  id="commentary-credit"
                  data-testid="commentary-credit"
                  value={credit}
                  maxLength={CREDIT_MAX}
                  placeholder={DEFAULT_CREDIT}
                  onChange={e => setCredit(e.target.value)}
                  className="tf-input w-full min-w-0"
                />
                <Button
                  type="button"
                  variant="secondary"
                  isLoading={busy === 'credit'}
                  disabled={busy !== null || credit.trim() === manifest.credit}
                  onClick={() => save({ credit: credit.trim() }, 'credit')}
                  data-testid="commentary-credit-save"
                >
                  Save credit
                </Button>
              </div>
              <p className="text-[11px] text-muted mt-1">Shown small on the auction screen while the commentary speaks. Empty restores the default.</p>
            </div>
          </>
        )}

        {narrationAvailable && (
          <div>
            <span className="block text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5">Upload clip library</span>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="button" variant="secondary" onClick={() => folderInput.current?.click()} isLoading={!!upload} data-testid="commentary-upload">
                {upload ? `Uploading ${upload.done}/${upload.total || '…'}` : 'Choose the clip folder'}
              </Button>
              <input
                ref={folderInput}
                type="file"
                multiple
                className="hidden"
                onChange={e => void onFolder(e.target.files)}
                data-testid="commentary-upload-input"
              />
              <p className="text-[11px] text-muted">The folder made by <code>sync.ts --bundle</code> (manifest.json and the ml clips). Uploaded with your own sign-in.</p>
            </div>
          </div>
        )}

        {narrationAvailable && (
          <div>
            <span className="block text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5">Render and upload missing clips</span>
            <pre className="tf-input !h-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed select-all" data-testid="commentary-command">
              {syncCommand(tournament.id, origin)}
            </pre>
            <p className="text-[11px] text-muted mt-1">
              Run from the project folder; only new lines are rendered (see scripts/narration/README.md for the reference recordings and Colab).
            </p>
          </div>
        )}
      </div>
    </section>
  );
};

export default MalayalamCommentaryPanel;
