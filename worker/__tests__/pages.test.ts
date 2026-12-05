/**
 * worker/pages.ts pure parts: the D1 row -> resolver input mapping (private and disabled rows keep
 * nothing but the slug). The HTTP behaviour is in worker/__tests__/http/pages.api.ts.
 */
import { describe, expect, it } from 'vitest';
import { renderHeadTags, resolveMeta } from '../../src/lib/seo/meta';
import { toSeoTournament } from '../pages';

describe('toSeoTournament', () => {
  it('private or disabled rows keep only the slug', () => {
    const row = {
      name: 'Secret Cup', slug: 's', is_public: 0, disabled_at: null, description: 'x', logo_url: '/media/x.png', venue_name: 'V',
      venue_address: 'A', tournament_date: '2026-01-01', start_time: null, end_time: null, status: 'draft', theme: null, og: null,
      auction_status: null, auction_phase: null, team_count: 2, sold_count: 0,
    };
    expect(toSeoTournament(row, 's')).toEqual({ slug: 's', visible: false });
    expect(toSeoTournament({ ...row, is_public: 1, disabled_at: '2026-01-02' }, 's')).toEqual({ slug: 's', visible: false });
    expect(toSeoTournament(null, 's')).toEqual({ slug: 's', visible: false });
    const pub = toSeoTournament({ ...row, is_public: 1, og: '{"auction":{"hash":"h1"}}', theme: 'solari' }, 's');
    expect(pub).toMatchObject({ visible: true, name: 'Secret Cup', theme: 'solari', og: { auction: { hash: 'h1' } }, teamCount: 2 });
    expect(toSeoTournament({ ...row, is_public: 1, og: '{bad' }, 's')).toMatchObject({ og: null });
  });

  it('a private row renders the generic page', () => {
    const row = {
      name: 'Secret Cup', slug: 's', is_public: 0, disabled_at: null, description: null, logo_url: '/media/x.png', venue_name: 'V',
      venue_address: null, tournament_date: null, start_time: null, end_time: null, status: null, theme: 'solari', og: null,
      auction_status: null, auction_phase: null, team_count: 0, sold_count: 0,
    };
    const cached = toSeoTournament(row, 's');
    const html = renderHeadTags(resolveMeta('/t/s', cached.visible ? (cached as never) : null), 'https://x.example');
    expect(html).not.toMatch(/Secret|x\.png|0C0B09/);
  });
});
