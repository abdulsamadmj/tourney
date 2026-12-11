import React, { useEffect, useRef, useState } from 'react';
import { Download, ImageDown, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import type { Team } from '@/types/database.types';
import type { FormatMatch } from '@/features/tournament/bracket/labels';
import { fixturePages, renderFixtureImages, themeOf, type ExportRows, type PageItem } from './exportImages';

/**
 * Admin Fixtures: "Export images" draws the fixtures as Instagram portrait images (1080 x 1350) in
 * the tournament's theme, previews them, and shares them (phone share sheet, e.g. straight to
 * Instagram) or downloads them as PNGs. Badminton passes its own pages (category and round sections)
 * and rows (player names, court).
 */
export const FixturesExport: React.FC<{
  matches: FormatMatch[];
  teams: Team[];
  league?: boolean;
  tournament: { name: string; slug: string; logo_url?: string | null };
  /** Venue minutes east of UTC. */
  offset: number;
  /** The pages, when not the fixture list's sections of `matches`. */
  pages?: () => PageItem[][];
  rows?: ExportRows;
}> = ({ matches, teams, league, tournament, offset, pages, rows }) => {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [urls, setUrls] = useState<string[]>([]);
  const anchor = useRef<HTMLSpanElement>(null);

  useEffect(() => () => urls.forEach(u => URL.revokeObjectURL(u)), [urls]);

  const make = async () => {
    setOpen(true);
    setBusy(true);
    setProblem(null);
    try {
      const blobs = await renderFixtureImages({
        pages: pages ? pages() : fixturePages(matches, league),
        tournamentName: tournament.name,
        tournamentLogo: tournament.logo_url,
        offset,
        teamsById: Object.fromEntries(teams.map(t => [t.id, t])),
        theme: themeOf(anchor.current ?? document.body),
        rows,
      });
      const named = blobs.map((b, i) => new File([b], `${tournament.slug}-fixtures${blobs.length > 1 ? `-${i + 1}` : ''}.png`, { type: 'image/png' }));
      setFiles(named);
      setUrls(named.map(f => URL.createObjectURL(f)));
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'Could not make the images.');
    } finally {
      setBusy(false);
    }
  };

  const canShare = files.length > 0 && typeof navigator !== 'undefined' && !!navigator.canShare?.({ files });
  const share = async () => {
    try {
      await navigator.share({ files, title: `${tournament.name} fixtures` });
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') setProblem('Sharing failed: download the images instead.');
    }
  };
  const download = () =>
    files.forEach((f, i) =>
      window.setTimeout(() => {
        const a = document.createElement('a');
        a.href = urls[i];
        a.download = f.name;
        a.click();
      }, i * 300),
    );

  return (
    <>
      <span ref={anchor} hidden />
      <Button variant="quiet" onClick={make} disabled={!matches.length} className="text-xs font-display" data-testid="fixtures-export">
        <ImageDown className="w-4 h-4" />
        Export images
      </Button>
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Fixtures for Instagram" description="Portrait 1080 × 1350, in the tournament's theme." maxWidth="lg">
        {busy ? (
          <p className="py-10 text-center text-sm text-muted">Drawing the images…</p>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3" data-testid="fixtures-export-previews">
              {urls.map((u, i) => (
                <img key={u} src={u} alt={`Fixtures image ${i + 1}`} className="w-full border border-line" style={{ aspectRatio: '4 / 5' }} />
              ))}
            </div>
            {problem && <p className="text-sm text-bad">{problem}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              {canShare && (
                <Button variant="secondary" onClick={share} className="text-xs font-display">
                  <Share2 className="w-4 h-4" />
                  Share
                </Button>
              )}
              <Button onClick={download} disabled={!files.length} className="text-xs font-display">
                <Download className="w-4 h-4" />
                Download {files.length > 1 ? `${files.length} images` : 'image'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
};
