/**
 * Owner rule: a team logo is shown as it is, everywhere. No circle, ring, plate, shield, chip,
 * tile, sticker or shadow box around it; only a max width / max height, natural aspect ratio,
 * never cropped. Without a logo (or when it fails) the theme's monogram crest stays.
 */
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Team } from '@/types/database.types';
import { markBadgeFailed, markBadgeLoaded, resetBadgeStore } from '@/features/auction/live/teamBadge';
import { logoViewBox } from '@/features/auction/console/TeamBadge';
import { TeamCrest } from '@/features/auction/console/TeamCrest';
import { ShowCrest, paintOf } from '@/features/auction/rounds/shared';
import { Chip as DdChip, Shield as DdShield } from '@/features/auction/experiences/deadline-day/shared';
import { Crest as MpCrest } from '@/features/auction/experiences/matchday-press/shared';
import { Chip as HmChip, Crest as HmCrest } from '@/features/auction/experiences/hammer/shared';
import { PaddleArt } from '@/features/auction/experiences/hammer/Paddle';
import { Crest as KlCrest } from '@/features/auction/experiences/kit-launch/shared';
import { Shirt } from '@/features/auction/experiences/kit-launch/rounds/Shirt';
import { Crest as SfCrest } from '@/features/auction/experiences/solari/parts';
import { Chip as PwChip } from '@/features/auction/experiences/pit-wall/shared';
import { Crest as TkCrest } from '@/features/auction/experiences/tinker/shared';
import { Roundel } from '@/features/auction/experiences/home-colours/shared';
import { TeamBadge as WrTeamBadge, WrappedLogo } from '@/features/auction/wrapped/parts';
import type { WrappedTeam } from '@/features/auction/wrapped/contract';
import { Badge as DdwBadge } from '@/features/auction/experiences/deadline-day/wrapped/parts';
import { Crest as MpwCrest } from '@/features/auction/experiences/matchday-press/wrapped/parts';
import { Badge as HmwBadge } from '@/features/auction/experiences/hammer/wrapped/parts';
import { Badge as KlwBadge } from '@/features/auction/experiences/kit-launch/wrapped/parts';
import { Badge as SfwBadge } from '@/features/auction/experiences/solari/wrapped/parts';
import { Chip as PwwChip } from '@/features/auction/experiences/pit-wall/wrapped/parts';
import { BadgeCard as TkwBadgeCard, Crest as TkwCrest } from '@/features/auction/experiences/tinker/wrapped/bits';
import { Crest as HcwCrest } from '@/features/auction/experiences/home-colours/wrapped/bits';

vi.mock('@/theme/ThemeProvider', () => ({ useTheme: () => ({ themeId: 'deadline-day' }) }));

const LOGO = '/media/team-logos/t/1796362526420-da03da37.webp';
const team = (logo_url: string | null) =>
  ({ id: 't1', name: 'Kerala Tuskers FC', primary_color: '#d11', secondary_color: '#ffffff', logo_url }) as Team;
const wteam = (logoUrl: string | null): WrappedTeam => ({ id: 't1', name: 'Kerala Tuskers FC', logoUrl, primary: '#d11', secondary: '#ffffff' });

afterEach(() => resetBadgeStore());

/** Shapes an SVG crest draws: none may be drawn around a logo. */
const SHAPES = /<(path|circle|rect|polygon|ellipse|text)\b/;
/** Inline fills / rings / boxes on a logo's slot. */
const BOX = /(background|box-shadow|border(-color)?|--crest-ring|--mp-ring|--hm-chip-ring|--kl-crest-frame|--sf-stripe|--tk-team|--dd-chip-team)\s*:/;

/** Static markup without React's leading <link rel="preload"> hints for images. */
const markup = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/^(<link [^>]*\/>)+/, '');

/** The slot element (first tag) of a rendered crest. */
const slot = (html: string) => html.slice(0, html.indexOf('>') + 1);

describe('stage crests with a logo: the logo alone', () => {
  const htmlCrests: [string, (t: Team) => React.ReactElement][] = [
    ['TeamCrest', t => <TeamCrest team={t} size={40} />],
    ['rounds ShowCrest', t => <ShowCrest team={t} paint={paintOf(t, '#0a0a0a')} monogram="KT" />],
    ['Deadline Day chip', t => <DdChip team={t} />],
    ['Matchday Press sticker', t => <MpCrest team={t} size="2em" style={{ borderColor: '#000' }} />],
    ['Hammer chip', t => <HmChip team={t} />],
    ['Kit Launch crest', t => <KlCrest team={t} size="40px" />],
    ['Solari crest tile', t => <SfCrest team={t} />],
    ['Pit Wall chip', t => <PwChip team={t} style={{ boxShadow: '0 0 0 2px #fff', background: '#000' }} />],
    ['Tinker crest', t => <TkCrest team={t} />],
  ];
  it.each(htmlCrests)('%s: bare <img> in an unpainted slot, monogram when broken', (_name, render) => {
    const html = markup(render(team(LOGO)));
    expect(html).toContain(`<img class="tf-badge-img`);
    expect(html).toContain(`src="${LOGO}"`);
    expect(slot(html)).toContain('data-badge=""');
    expect(slot(html)).not.toMatch(BOX);
    expect(html).not.toContain('>KT<');

    markBadgeFailed(LOGO);
    const broken = markup(render(team(LOGO)));
    expect(broken).not.toContain('<img');
    expect(broken).not.toContain('data-badge');
    expect(broken).toMatch(/KT/);
  });

  const svgCrests: [string, (t: Team) => React.ReactElement][] = [
    ['Deadline Day shield', t => <DdShield team={t} keyline className="x" />],
    ['Hammer shield', t => <HmCrest team={t} keyline className="x" />],
    ['Home Colours roundel', t => <Roundel team={t} ring className="x" />],
    ['Hammer 2D paddle head', t => <PaddleArt team={t} />],
  ];
  it.each(svgCrests)('%s: only the logo <image>, contained (meet), no shape around it', (name, render) => {
    const html = markup(render(team(LOGO)));
    expect(html).toContain(`href="${LOGO}"`);
    expect(html).toMatch(/preserveAspectRatio="x\w+Y\w+ meet"/);
    expect(html).not.toContain('clip-path');
    // The paddle keeps its wooden handle (the object), but no head disc / rim / plate.
    const shapes = html.replace(/<rect x="2[4-7](\.5)?"[^>]*\/>/g, '');
    expect(shapes).not.toMatch(name.includes('paddle') ? /<(circle|path|polygon|text)\b/ : SHAPES);

    markBadgeFailed(LOGO);
    expect(markup(render(team(LOGO)))).not.toContain('<image');
  });

  it('Kit Launch shirt: the logo printed on the chest, no patch', () => {
    const html = markup(<Shirt team={team(LOGO)} face="front" name="Menon" number={9} />);
    const chest = html.slice(html.indexOf('data-badge'));
    expect(chest.slice(0, chest.indexOf('</g>'))).not.toMatch(/<rect\b/);
    expect(html).toContain(`href="${LOGO}"`);
  });

  it('a wide wordmark widens an SVG slot (sized by height) instead of shrinking', () => {
    expect(logoViewBox([0, 0, 100, 100], 1)).toEqual([0, 0, 100, 100]);
    expect(logoViewBox([0, 0, 100, 100], 0.5)).toEqual([0, 0, 100, 100]);
    expect(logoViewBox([0, 0, 100, 100], 1.4)).toEqual([-20, 0, 140, 100]);
    expect(logoViewBox([0, 0, 100, 100], 4)[2]).toBeCloseTo(160); // capped
    markBadgeLoaded(LOGO, { aspect: 2.5 });
    expect(markup(<DdShield team={team(LOGO)} />)).toMatch(/data-badge-shape="wide"/);
  });
});

describe('stage CSS: max width / height, nothing around the slot', () => {
  const css = fs.readFileSync(new URL('../styles/components.css', import.meta.url), 'utf8');
  const rule = (sel: string) => {
    const i = css.indexOf(`${sel} {`);
    expect(i, sel).toBeGreaterThan(-1);
    return css.slice(i, css.indexOf('}', i));
  };
  it('the logo keeps its natural aspect ratio inside the slot max', () => {
    const img = rule('  .tf-badge-img');
    expect(img).toMatch(/width: auto/);
    expect(img).toMatch(/height: auto/);
    expect(img).toMatch(/max-width: var\(--badge-max-w, 100%\)/);
    expect(img).toMatch(/max-height: var\(--badge-max-h, 100%\)/);
    expect(img).not.toMatch(/object-fit: cover/);
  });
  it('the slot of a logo draws no shape', () => {
    const s = rule('  [data-badge]');
    for (const p of ['background: none', 'border: 0', 'border-radius: 0', 'box-shadow: none', 'clip-path: none', 'padding: 0']) expect(s).toContain(p);
    expect(css).not.toMatch(/--badge-plate/);
  });
  it('no theme still paints a badge plate', () => {
    const dir = new URL('../features/auction/', import.meta.url);
    const files = fs.readdirSync(dir, { recursive: true }).map(String).filter(f => /\.(css|tsx?)$/.test(f) && !f.includes('__tests__'));
    for (const f of files) expect(fs.readFileSync(new URL(f, dir), 'utf8'), f).not.toMatch(/badge-plate|plateFor\(/);
  });
});

describe('Wrapped: the logo as it is (export-safe), the crest without one', () => {
  it('WrappedLogo: inline max width / height, auto size, no box, no filter', () => {
    const html = markup(<WrappedLogo src={LOGO} size={100} />);
    expect(html).toMatch(/<img src="[^"]+"[^>]*style="display:block;width:auto;height:auto;max-width:160px;max-height:100px;object-fit:contain"/);
    expect(slot(html)).toMatch(/background:none;border:0;border-radius:0;box-shadow:none/);
    expect(html).not.toContain('filter');
  });

  const skins: [string, (t: WrappedTeam) => React.ReactElement][] = [
    ['shared', t => <WrTeamBadge team={t} size={80} />],
    ['deadline-day', t => <DdwBadge team={t} size={80} />],
    ['matchday-press', t => <MpwCrest team={t} size={80} />],
    ['hammer', t => <HmwBadge team={t} size={80} />],
    ['kit-launch', t => <KlwBadge team={t} size={80} />],
    ['solari', t => <SfwBadge team={t} size={80} style={{ boxShadow: '0 0 0 4px #000' }} />],
    ['pit-wall', t => <PwwChip team={t} size={80} style={{ boxShadow: '0 0 0 6px #000' }} />],
    ['tinker', t => <TkwCrest team={t} size={80} />],
    ['tinker card', t => <TkwBadgeCard team={t} size={80} />],
  ];
  it.each(skins)('%s', (_name, render) => {
    const html = markup(render(wteam(LOGO)));
    expect(html.startsWith('<span class="wr-logo')).toBe(true);
    expect(html).toContain('max-height:80px');
    expect(html).not.toMatch(/box-shadow:(?!none)|background:(?!none)|border-radius:(?!0)/);
    const none = markup(render(wteam(null)));
    expect(none).not.toContain('<img');
    expect(none).not.toContain('wr-logo');
  });

  it('home-colours (its own bare logo rendering)', () => {
    const html = markup(<HcwCrest team={wteam(LOGO)} size={80} ring />);
    expect(html).toMatch(/^<span class="hcw-crest hcw-logo[^"]*"[^>]*data-logo=""><img src="[^"]+"[^>]*style="max-width:80px;max-height:80px"/);
    expect(html).not.toMatch(/<(svg|circle)\b|box-shadow|background|border-radius/);
    const none = markup(<HcwCrest team={wteam(null)} size={80} />);
    expect(none).not.toContain('<img');
  });
});
