/**
 * Dev / demo-build preview for skin authors: `/dev/wrapped?theme=<id>&slide=<kind>&still=1`.
 * Renders exactly one 1080x1920 slide at 1:1 (no chrome, no scaling) from sample.ts, in the theme
 * from `?theme`. `still=1` turns animation off (what the PNG export renders). The root gets
 * `data-wrapped-ready` once fonts and images have loaded, so screenshot scripts can wait for it:
 *   await page.waitForSelector('[data-wrapped-ready]')
 * Optional `&data=minimal` uses a sparse sample (most stats null) to check fallbacks,
 * `&data=badges` gives clubs and the tournament the demo badges (public/samples/badges: wide
 * wordmark, tall white-on-transparent, square shield, opaque square) to check logos, and
 * `&skin=shared` forces the shared skin in any theme (to compare against a theme's own).
 * `&viewer=1` mounts the whole story viewer on the sample instead (toolbar, music, PNG and video
 * export), starting at `slide`; `&music=off` silences it.
 */
import React, { useEffect, useRef, useState } from 'react';
import { WRAPPED_SLIDES, STORY_H, STORY_W, type WrappedSlideKind, type WrappedStats } from './contract';
import { SAMPLE_WRAPPED } from './sample';
import { slidesFor } from './slides';
import { useWrappedSkin } from './useWrappedSkin';
import { sharedWrappedSkin } from './SharedSkin';
import { waitForAssets } from './assets';
import { StoryViewer } from './WrappedPage';

const MINIMAL: WrappedStats = {
  ...SAMPLE_WRAPPED,
  totals: { playersSold: 1, randomised: 0, unsold: 0, bids: 0, spent: 50, durationMin: null, averagePrice: 50 },
  topSigning: { ...SAMPLE_WRAPPED.topSigning!, price: 50, bids: 0 },
  mostCompetitive: null,
  biggestSpender: { ...SAMPLE_WRAPPED.biggestSpender!, spent: 50, signings: 1, share: 1 },
  mostActive: null,
  rivalry: null,
  bargain: null,
  biggestJump: null,
  longestLot: null,
  quickestSale: null,
  squads: SAMPLE_WRAPPED.squads.slice(0, 1).map(s => ({ ...s, spent: 50, signings: 1 })),
};

/** Demo badge per sample club (by id); the rest keep the sample's own (mostly none). */
const BADGES: Record<string, string> = {
  'sample-tournament': '/samples/badges/golden-hawks.svg',
  't-kochi': '/samples/badges/red-titans.svg',
  't-trivandrum': '/samples/badges/blue-thunder.svg',
  't-malabar': '/samples/badges/neon-strikers.svg',
  't-palakkad': '/samples/badges/golden-hawks.svg',
  't-thrissur': '/samples/badges/red-titans.svg',
  't-alleppey': '/samples/badges/blue-thunder.svg',
  't-calicut': '/samples/badges/blue-thunder.svg',
};
const WITH_BADGES: WrappedStats = JSON.parse(JSON.stringify(SAMPLE_WRAPPED), (_k, v) =>
  v && typeof v === 'object' && typeof v.id === 'string' && v.id in BADGES && 'logoUrl' in v ? { ...v, logoUrl: BADGES[v.id] } : v
);

export const WrappedDevPreview: React.FC = () => {
  const params = new URLSearchParams(window.location.search);
  if (params.get('viewer') === '1') {
    const stats = params.get('data') === 'minimal' ? MINIMAL : SAMPLE_WRAPPED;
    return (
      <StoryViewer
        stats={stats}
        shareUrl={`${window.location.origin}/t/${stats.tournament.slug}/wrapped`}
        homePath="/"
        replayPath="/"
        music={params.get('music') === 'off' ? 'off' : 'builtin'}
        settingsPath={null}
        allowSkinPreview
      />
    );
  }
  return <SlidePreview params={params} />;
};

const SlidePreview: React.FC<{ params: URLSearchParams }> = ({ params }) => {
  const raw = params.get('slide') as WrappedSlideKind | null;
  const kind: WrappedSlideKind = raw && WRAPPED_SLIDES.includes(raw) ? raw : 'intro';
  const still = params.get('still') === '1';
  const data = params.get('data');
  const stats = data === 'minimal' ? MINIMAL : data === 'badges' ? WITH_BADGES : SAMPLE_WRAPPED;
  const themed = useWrappedSkin();
  const { Slide } = params.get('skin') === 'shared' ? sharedWrappedSkin : themed;
  const shown = slidesFor(stats);
  const index = Math.max(0, shown.indexOf(kind));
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
    if (ref.current) void waitForAssets(ref.current).then(() => alive && setReady(true));
    return () => {
      alive = false;
    };
  }, [kind, still]);

  return (
    <div
      ref={ref}
      data-wrapped-ready={ready ? '' : undefined}
      style={{ width: STORY_W, height: STORY_H, overflow: 'hidden', position: 'relative' }}
    >
      <Slide
        kind={kind}
        stats={stats}
        index={index}
        count={shown.length}
        still={still}
        shareUrl={`${window.location.origin}/t/${stats.tournament.slug}/wrapped`}
      />
    </div>
  );
};

export default WrappedDevPreview;
