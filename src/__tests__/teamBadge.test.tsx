import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Team } from '@/types/database.types';
import {
  badgeTone,
  badgeUrl,
  markBadgeFailed,
  markBadgeLoaded,
  resetBadgeStore,
  resolveBadge,
} from '@/features/auction/live/teamBadge';
import { BadgeOr, badgeAttrs } from '@/features/auction/console/TeamBadge';
import { TeamCrest } from '@/features/auction/console/TeamCrest';
import { ShowCrest, paintOf } from '@/features/auction/rounds/shared';

// The crests read the active theme's ink; no theme provider in a unit test.
vi.mock('@/theme/ThemeProvider', () => ({ useTheme: () => ({ themeId: 'deadline-day' }) }));

const team = (logo_url: string | null, name = 'Kerala Tuskers FC') =>
  ({ id: 't1', name, primary_color: '#d11', secondary_color: '#fff', logo_url }) as Team;

const LOGO = '/media/team-logos/t/1796362526420-da03da37.webp';

afterEach(() => resetBadgeStore());

describe('club badge fallback', () => {
  it('no logo: monogram', () => {
    expect(resolveBadge(team(null))).toEqual({ kind: 'monogram', text: 'KT', reason: 'none' });
    expect(resolveBadge(team('   '))).toMatchObject({ kind: 'monogram', reason: 'none' });
    expect(resolveBadge(team('null'))).toMatchObject({ kind: 'monogram', reason: 'none' });
    expect(resolveBadge(null)).toMatchObject({ kind: 'monogram', text: '–' });
    expect(badgeUrl({ logo_url: undefined })).toBeNull();
  });

  it('logo present: the badge (also while it is still loading)', () => {
    expect(resolveBadge(team(` ${LOGO} `))).toEqual({ kind: 'logo', src: LOGO, tone: 'dark', aspect: 1 });
    markBadgeLoaded(LOGO, { tone: 'light', aspect: 2.5 });
    expect(resolveBadge(team(LOGO))).toEqual({ kind: 'logo', src: LOGO, tone: 'light', aspect: 2.5 });
  });

  it('broken logo: monogram again, for every crest showing that URL', () => {
    markBadgeFailed(LOGO);
    expect(resolveBadge(team(LOGO))).toEqual({ kind: 'monogram', text: 'KT', reason: 'broken' });
    expect(resolveBadge(team(LOGO, 'Malabar Strikers'))).toMatchObject({ kind: 'monogram', text: 'MS', reason: 'broken' });
    // A later load of the same URL does not resurrect it within the session.
    markBadgeLoaded(LOGO);
    expect(resolveBadge(team(LOGO))).toMatchObject({ kind: 'monogram' });
  });

  it('badgeAttrs marks the holder with tone and shape', () => {
    expect(badgeAttrs(resolveBadge(team(null)))).toEqual({});
    markBadgeLoaded(LOGO, { tone: 'opaque', aspect: 2 });
    expect(badgeAttrs(resolveBadge(team(LOGO)))).toEqual({ 'data-badge': '', 'data-badge-tone': 'opaque', 'data-badge-shape': 'wide' });
    markBadgeLoaded('/tall.png', { aspect: 0.5 });
    expect(badgeAttrs(resolveBadge(team('/tall.png')))['data-badge-shape']).toBe('tall');
  });
});

describe('badge rendering', () => {
  it('TeamCrest: monogram without a logo, the badge image with one, monogram once it breaks', () => {
    const none = renderToStaticMarkup(<TeamCrest team={team(null)} size={40} />);
    expect(none).toContain('>KT</span>');
    expect(none).not.toContain('<img');

    const withLogo = renderToStaticMarkup(<TeamCrest team={team(LOGO)} size={40} />);
    expect(withLogo).toContain(`src="${LOGO}"`);
    expect(withLogo).toContain('class="tf-badge-img ');
    expect(withLogo).toContain('data-badge=""');
    expect(withLogo).not.toContain('>KT<');

    markBadgeFailed(LOGO);
    const broken = renderToStaticMarkup(<TeamCrest team={team(LOGO)} size={40} />);
    expect(broken).toContain('>KT</span>');
    expect(broken).not.toContain('<img');
  });

  it('BadgeOr: theme fallback content unless there is a working badge', () => {
    const fb = <b>KT</b>;
    expect(renderToStaticMarkup(<BadgeOr team={team(null)} fallback={fb} />)).toBe('<b>KT</b>');
    expect(renderToStaticMarkup(<BadgeOr team={team(LOGO)} fallback={fb} />)).toContain(`src="${LOGO}"`);
    markBadgeFailed(LOGO);
    expect(renderToStaticMarkup(<BadgeOr team={team(LOGO)} fallback={fb} />)).toBe('<b>KT</b>');
  });

  it('ShowCrest (rounds): bare badge, monogram when broken', () => {
    const t = team(LOGO);
    const paint = paintOf(t, '#0a0a0a');
    expect(renderToStaticMarkup(<ShowCrest team={t} paint={paint} monogram="KT" />)).toContain('data-badge=""');
    markBadgeFailed(LOGO);
    const html = renderToStaticMarkup(<ShowCrest team={t} paint={paint} monogram="KT" />);
    expect(html).toContain('<span>KT</span>');
    expect(html).not.toContain('data-badge');
  });
});

describe('badgeTone', () => {
  const px = (n: number, rgba: [number, number, number, number]) => Array.from({ length: n }, () => rgba).flat();
  it('opaque image', () => expect(badgeTone(px(100, [200, 30, 30, 255]))).toBe('opaque'));
  it('white artwork on transparent', () => expect(badgeTone([...px(30, [255, 255, 255, 255]), ...px(70, [0, 0, 0, 0])])).toBe('light'));
  it('dark artwork on transparent', () => expect(badgeTone([...px(30, [20, 20, 60, 255]), ...px(70, [255, 255, 255, 0])])).toBe('dark'));
  it('empty image', () => expect(badgeTone([])).toBe('dark'));
});

describe('tone of a badge loaded on screen (no preloader)', () => {
  /** A fake 2D canvas whose pixels are `fill` (RGBA) on `cover` of the area, transparent elsewhere. */
  function fakeCanvas(fill: [number, number, number, number], cover: number) {
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage: () => {},
        getImageData: (_x: number, _y: number, w: number, h: number) => {
          const data = new Uint8ClampedArray(w * h * 4);
          const n = Math.floor(w * h * cover);
          for (let i = 0; i < n; i++) data.set(fill, i * 4);
          return { data };
        },
      }),
    };
    vi.stubGlobal('document', { createElement: () => canvas });
    return { mockRestore: () => vi.unstubAllGlobals() };
  }
  const img = { naturalWidth: 420, naturalHeight: 720 } as HTMLImageElement;

  it('white artwork on a transparent ground is light (the white SVG outline badge)', async () => {
    const { noteBadgeImageLoaded } = await import('@/features/auction/live/teamBadge');
    const spy = fakeCanvas([255, 255, 255, 255], 0.1);
    noteBadgeImageLoaded('/samples/badges/blue-thunder.svg', img);
    spy.mockRestore();
    expect(resolveBadge(team('/samples/badges/blue-thunder.svg'))).toMatchObject({ kind: 'logo', tone: 'light', aspect: 420 / 720 });
  });

  it('nothing drawn yet: tone unknown (default dark), a later load can still decide; a known tone is kept', async () => {
    const { noteBadgeImageLoaded } = await import('@/features/auction/live/teamBadge');
    let spy = fakeCanvas([0, 0, 0, 0], 1);
    noteBadgeImageLoaded('/x.svg', img);
    spy.mockRestore();
    expect(resolveBadge(team('/x.svg'))).toMatchObject({ tone: 'dark' });
    spy = fakeCanvas([250, 250, 250, 255], 0.2);
    noteBadgeImageLoaded('/x.svg', img);
    spy.mockRestore();
    expect(resolveBadge(team('/x.svg'))).toMatchObject({ tone: 'light' });
    spy = fakeCanvas([10, 10, 10, 255], 0.2);
    noteBadgeImageLoaded('/x.svg', img);
    spy.mockRestore();
    expect(resolveBadge(team('/x.svg'))).toMatchObject({ tone: 'light' });
  });
});
