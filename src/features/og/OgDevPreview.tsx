/**
 * Dev / demo-build preview of the link preview cards: `/dev/og?kind=<kind>&theme=<id>`.
 * Renders one 1200x630 card at 1:1 from sample data (no chrome). The root gets `data-og-ready`
 * once fonts and images have loaded. Options:
 *   &auction=before|live|after   auction state (default after)
 *   &logo=0                      no tournament / team logos (monogram fallbacks)
 *   &long=1                      a very long tournament name
 *   &export=1                    also run the real export (render.ts) and show the encoded image;
 *                                the root then carries data-og-export="<type>:<bytes>" and
 *                                window.__ogExport holds the image as a data URL.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useTheme } from '@/theme/ThemeProvider';
import { SAMPLE_WRAPPED } from '@/features/auction/wrapped/sample';
import { waitForAssets } from '@/features/auction/wrapped/assets';
import { OG_H, OG_KINDS, OG_W, isOgKind, type OgKind } from '@/lib/og/contract';
import type { OgAuctionState, OgCardData } from '@/lib/og/inputs';
import { OgCard } from './OgCard';
import { renderOgImage } from './render';

const BADGES = ['red-titans', 'blue-thunder', 'golden-hawks', 'neon-strikers'].map(b => `/samples/badges/${b}.svg`);

export function sampleOgData(theme: string, o: { auction?: OgAuctionState; logos?: boolean; long?: boolean } = {}): OgCardData {
  const logos = o.logos !== false;
  const teams = SAMPLE_WRAPPED.squads.map((s, i) => ({
    id: s.team.id,
    name: s.team.name,
    logoUrl: logos && i < BADGES.length ? BADGES[i] : null,
    primary: s.team.primary,
    secondary: s.team.secondary,
  }));
  const withLogo = <T extends { id: string; logoUrl: string | null }>(t: T): T => ({ ...t, logoUrl: teams.find(x => x.id === t.id)?.logoUrl ?? null });
  const w = SAMPLE_WRAPPED;
  return {
    theme,
    tournament: {
      name: o.long ? 'Malabar Sevens Champions Cup Invitational 2026 Floodlit Edition' : w.tournament.name,
      slug: w.tournament.slug,
      logoUrl: logos ? '/samples/badges/golden-hawks.svg' : null,
      date: '2026-12-05',
      venue: 'Kozhikode Turf Arena',
    },
    teams,
    auction: o.auction ?? 'after',
    wrapped: {
      ...w,
      topSigning: w.topSigning && { ...w.topSigning, team: withLogo(w.topSigning.team) },
      biggestSpender: w.biggestSpender && { ...w.biggestSpender, team: withLogo(w.biggestSpender.team) },
      finished: (o.auction ?? 'after') === 'after',
    },
  };
}

declare global {
  interface Window {
    __ogExport?: string;
  }
}

export const OgDevPreview: React.FC = () => {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('kind');
  const kind: OgKind = isOgKind(raw) ? raw : OG_KINDS[0];
  const auctionRaw = params.get('auction');
  const auction: OgAuctionState = auctionRaw === 'before' || auctionRaw === 'live' ? auctionRaw : 'after';
  const { themeId } = useTheme();
  const data = sampleOgData(themeId, { auction, logos: params.get('logo') !== '0', long: params.get('long') === '1' });
  const doExport = params.get('export') === '1';
  const ref = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [exported, setExported] = useState<{ url: string; type: string; bytes: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const prev = { margin: document.body.style.margin, bg: document.body.style.background };
    document.body.style.margin = '0';
    document.body.style.background = '#000';
    return () => {
      document.body.style.margin = prev.margin;
      document.body.style.background = prev.bg;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    setReady(false);
    (async () => {
      if (ref.current) await waitForAssets(ref.current);
      if (!alive) return;
      if (doExport) {
        try {
          const img = await renderOgImage(kind, data, themeId);
          const url = await new Promise<string>(r => {
            const fr = new FileReader();
            fr.onload = () => r(String(fr.result));
            fr.readAsDataURL(img.blob);
          });
          if (!alive) return;
          window.__ogExport = url;
          setExported({ url, type: img.type, bytes: img.blob.size });
        } catch (e) {
          if (alive) setError(e instanceof Error ? e.message : String(e));
        }
      }
      if (alive) setReady(true);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, themeId, doExport]);

  return (
    <div data-og-ready={ready ? '' : undefined} data-og-export={exported ? `${exported.type}:${exported.bytes}` : undefined} data-og-error={error ?? undefined}>
      <div style={{ width: OG_W, height: OG_H, overflow: 'hidden', position: 'relative' }}>
        <OgCard ref={ref} kind={kind} data={data} theme={themeId} />
      </div>
      {exported && <img src={exported.url} alt="Exported card" width={OG_W} height={OG_H} style={{ display: 'block', marginTop: 8 }} />}
    </div>
  );
};

export default OgDevPreview;
