/**
 * worker/pages.ts pure parts: the tournament facts (worker/og/facts.ts) -> resolver input mapping
 * (private and disabled tournaments keep nothing but the slug; the image `?v=` is the server's input
 * hash of the card). The HTTP behaviour is in worker/__tests__/http/pages.api.ts.
 */
import { describe, expect, it } from 'vitest';
import { renderHeadTags, resolveMeta, type SeoTournament } from '../../src/lib/seo/meta';
import { ogCardDataOf, ogInputsHash } from '../../src/lib/og/inputs';
import type { OgMap } from '../../src/lib/og/contract';
import { SAMPLE_WRAPPED } from '../../src/features/auction/wrapped/sample';
import type { OgFacts, OgTournamentRow } from '../og/facts';
import { toSeoTournament } from '../pages';

const row: OgTournamentRow = {
  id: 't1', name: 'Secret Cup', slug: 's', is_public: 0, disabled_at: null, description: 'x', logo_url: '/media/x.png', venue_name: 'V',
  venue_address: 'A', tournament_date: '2026-01-01', sport: null, start_time: null, end_time: null, status: 'draft', extra_settings: null,
  auction_status: null, auction_phase: null, team_count: 2, sold_count: 0, bid_count: 0,
  fund_enabled: null, fund_goal_rupees: null, fund_sponsored_paise: null, fund_raised_paise: null, fund_donors: null,
};

function facts(over: Partial<OgTournamentRow> = {}, o: { theme?: string | null; wrapped?: boolean; stored?: OgMap } = {}): OgFacts {
  const r = { ...row, ...over };
  const wrapped = o.wrapped ? { ...SAMPLE_WRAPPED, finished: true } : null;
  return {
    row: r,
    visible: !!r.is_public && !r.disabled_at,
    data: ogCardDataOf({
      tournament: r,
      theme: o.theme ?? null,
      teams: [{ id: 'a', name: 'A FC', logo_url: null }, { id: 'b', name: 'B FC', logo_url: null }],
      auction: r.auction_status ? { status: r.auction_status, phase: r.auction_phase } : null,
      wrapped,
    }),
    wrappedLoaded: !!o.wrapped,
    stored: o.stored ?? {},
  };
}

describe('toSeoTournament', () => {
  it('private or disabled tournaments keep only the slug', () => {
    expect(toSeoTournament(facts(), 's')).toEqual({ slug: 's', visible: false });
    expect(toSeoTournament(facts({ is_public: 1, disabled_at: '2026-01-02' }), 's')).toEqual({ slug: 's', visible: false });
    expect(toSeoTournament(null, 's')).toEqual({ slug: 's', visible: false });
  });

  it('public: the fields, and per kind the input hash as `?v=` (auction, wrapped and replay only with the Wrapped stats)', () => {
    const f = facts({ is_public: 1 }, { theme: 'solari' });
    const pub = toSeoTournament(f, 's');
    expect(pub).toMatchObject({ visible: true, name: 'Secret Cup', theme: 'solari', teamCount: 2 });
    const og = (pub as { og: Record<string, { hash: string; type: string }> }).og;
    expect(og.tournament).toEqual({ hash: ogInputsHash('tournament', f.data), type: 'png' });
    // fund needs no Wrapped stats (without an open fund it serves the tournament card)
    expect(Object.keys(og)).toEqual(['tournament', 'fund']);
    expect(og.fund.hash).toBe(og.tournament.hash);

    const done = facts({ is_public: 1, auction_status: 'completed', sold_count: 3, bid_count: 9 }, { wrapped: true });
    const d = toSeoTournament(done, 's') as { og: Record<string, { hash: string; type: string; summary?: string }> };
    expect(Object.keys(d.og)).toEqual(['tournament', 'auction', 'wrapped', 'replay', 'fund']);
    expect(d.og.wrapped.hash).toBe(ogInputsHash('wrapped', done.data));
    expect(d.og.wrapped.summary).toMatch(/ to .* for /);
  });

  it('the stored type counts only when the stored image has the current hash', () => {
    const base = facts({ is_public: 1 });
    const h = ogInputsHash('tournament', base.data);
    const entry = (inputs: string) => ({ hash: 'a'.repeat(40), inputs, at: '', type: 'jpeg' as const });
    const fresh = toSeoTournament({ ...base, stored: { tournament: entry(h) } }, 's') as { og: Record<string, { type: string }> };
    expect(fresh.og.tournament.type).toBe('jpeg');
    const old = toSeoTournament({ ...base, stored: { tournament: entry('ffffffffffffffff') } }, 's') as { og: Record<string, { type: string }> };
    expect(old.og.tournament.type).toBe('png');
  });

  it('badminton: the sport reaches the resolver; /live shows the tournament card (no auction)', () => {
    const f = facts({ is_public: 1, sport: 'badminton' });
    expect(f.data.sport).toBe('badminton');
    const pub = toSeoTournament(f, 's') as SeoTournament;
    expect(pub.sport).toBe('badminton');
    const html = renderHeadTags(resolveMeta('/t/s/live', pub), 'https://x.example');
    expect(html).toContain(`/og/t/s/tournament.png?v=${ogInputsHash('tournament', f.data)}`);
    expect(html).toContain('"sport":"Badminton"');
    expect(html).not.toMatch(/auction/i);
  });

  it('a private tournament renders the generic page', () => {
    const cached = toSeoTournament(facts({}, { theme: 'solari' }), 's');
    const html = renderHeadTags(resolveMeta('/t/s', cached.visible ? (cached as never) : null), 'https://x.example');
    expect(html).not.toMatch(/Secret|x\.png|0C0B09/);
  });
});
