/**
 * Dev / demo-build preview of the in-app link preview card: `/dev/og?kind=<kind>&theme=<id>`.
 * Renders one 1200x630 card at 1:1 from sample data (no chrome). The root gets `data-og-ready`
 * once fonts and images have loaded. The images links show are drawn on the server from the same
 * design (src/lib/og/cardHtml.ts; a live tournament's card page is /og/card/<slug>/<kind>). Options:
 *   &auction=before|live|after   auction state (default after)
 *   &logo=0                      no tournament / team logos (monogram fallbacks)
 *   &long=1                      a very long tournament name
 *   &sport=badminton             a badminton tournament (kicker, chips; no auction cards)
 */
import React, { useEffect, useRef, useState } from 'react';
import { useTheme } from '@/theme/ThemeProvider';
import { SAMPLE_WRAPPED } from '@/features/auction/wrapped/sample';
import { waitForAssets } from '@/features/auction/wrapped/assets';
import { OG_H, OG_KINDS, OG_W, isOgKind, type OgKind } from '@/lib/og/contract';
import type { OgAuctionState, OgCardData } from '@/lib/og/inputs';
import { sportOf, type Sport } from '@/lib/sport/sport';
import { OgCard } from './OgCard';

const BADGES = ['red-titans', 'blue-thunder', 'golden-hawks', 'neon-strikers'].map(b => `/samples/badges/${b}.svg`);

export function sampleOgData(theme: string, o: { auction?: OgAuctionState; logos?: boolean; long?: boolean; sport?: Sport } = {}): OgCardData {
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
    sport: o.sport ?? 'football',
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
    fund: { raisedPaise: 1_25_000_00, goalRupees: 3_00_000, donors: 47 },
  };
}

export const OgDevPreview: React.FC = () => {
  const params = new URLSearchParams(window.location.search);
  const raw = params.get('kind');
  const kind: OgKind = isOgKind(raw) ? raw : OG_KINDS[0];
  const auctionRaw = params.get('auction');
  const auction: OgAuctionState = auctionRaw === 'before' || auctionRaw === 'live' ? auctionRaw : 'after';
  const { themeId } = useTheme();
  const data = sampleOgData(themeId, { auction, logos: params.get('logo') !== '0', long: params.get('long') === '1', sport: sportOf({ sport: params.get('sport') }) });
  const ref = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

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
      if (alive) setReady(true);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, themeId]);

  return (
    <div data-og-ready={ready ? '' : undefined}>
      <div style={{ width: OG_W, height: OG_H, overflow: 'hidden', position: 'relative' }}>
        <OgCard ref={ref} kind={kind} data={data} theme={themeId} />
      </div>
    </div>
  );
};

export default OgDevPreview;
