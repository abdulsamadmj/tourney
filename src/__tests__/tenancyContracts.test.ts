/** WP0 contracts: slug rules, active slug, tPath and the legacy URL redirect rule. */
import { afterEach, describe, expect, it } from 'vitest';
import { RESERVED_SLUGS, isReadableSlug, isValidSlug, slugFromName, slugProblem, suggestSlug } from '@/lib/tournament/slug';
import { getActiveSlug, getLastActiveSlug, resetActiveSlugForTests, setActiveSlug } from '@/lib/tournament/active';
import { isLegacyPath, legacyTarget, tPath, type LegacySession } from '@/lib/tournament/paths';
import { NotSupported, TournamentNotFound, isNotFoundError } from '@/lib/tournament/errors';
import { APP_LIMITS } from '@/lib/tournament/limits';

describe('slug rules', () => {
  it('accepts 3-40 chars of [a-z0-9-], starting and ending with a letter or digit', () => {
    for (const ok of ['abc', 'cup-2026', 'a1b', 'x'.repeat(40), 'super-7s-champions-cup-2026', '123']) {
      expect(slugProblem(ok), ok).toBeNull();
    }
    for (const bad of ['', 'ab', 'x'.repeat(41), '-cup', 'cup-', 'Cup', 'cup 1', 'cup_1', 'cup--2', 'café', null, 42]) {
      expect(slugProblem(bad), String(bad)).toBe('invalid');
    }
  });

  it('rejects every reserved word', () => {
    const expected = 'admin api new dashboard login signup invite join media assets t demo account settings auction captain teams fixtures standings matches platform www samples'.split(' ');
    expect([...RESERVED_SLUGS].sort()).toEqual([...expected].sort());
    for (const word of expected.filter(w => w.length >= 3)) expect(slugProblem(word), word).toBe('reserved');
    expect(slugProblem('t')).toBe('invalid'); // too short before it is reserved
    expect(isValidSlug('admin-cup')).toBe(true);
  });

  it('reads keep the older, looser pattern', () => {
    expect(isReadableSlug('ab')).toBe(true);
    expect(isReadableSlug('cup--2')).toBe(true);
    expect(isReadableSlug('Cup')).toBe(false);
    expect(isReadableSlug('x'.repeat(121))).toBe(false);
  });

  it('slugFromName folds accents and punctuation', () => {
    expect(slugFromName('Sunday League 2027!')).toBe('sunday-league-2027');
    expect(slugFromName('  Coupe de Évry -- Été ')).toBe('coupe-de-evry-ete');
    expect(slugFromName('x'.repeat(39) + ' yz').length).toBeLessThanOrEqual(40);
    expect(slugFromName('x'.repeat(39) + ' yz').endsWith('-')).toBe(false);
  });

  it('suggestSlug picks the first free valid variant', () => {
    expect(suggestSlug('Cup 2026', [])).toBe('cup-2026');
    expect(suggestSlug('cup-2026', ['cup-2026'])).toBe('cup-2026-2');
    expect(suggestSlug('cup-2026', ['cup-2026', 'cup-2026-2'])).toBe('cup-2026-3');
    expect(suggestSlug('admin', [])).toBe('admin-2');
    const long = 'y'.repeat(40);
    const s = suggestSlug(long, [long]);
    expect(s).toHaveLength(40);
    expect(slugProblem(s)).toBeNull();
  });
});

describe('active slug', () => {
  afterEach(() => resetActiveSlugForTests());

  it('is set and cleared, and remembers the last one', () => {
    expect(getActiveSlug()).toBeNull();
    setActiveSlug('cup');
    expect(getActiveSlug()).toBe('cup');
    setActiveSlug(null);
    expect(getActiveSlug()).toBeNull();
    expect(getLastActiveSlug()).toBe('cup');
  });
});

describe('tPath', () => {
  it('builds tournament paths', () => {
    expect(tPath('cup')).toBe('/t/cup');
    expect(tPath('cup', '/')).toBe('/t/cup');
    expect(tPath('cup', '/admin/teams')).toBe('/t/cup/admin/teams');
    expect(tPath('cup', 'admin/teams')).toBe('/t/cup/admin/teams');
    expect(tPath('cup', '/auction?kiosk=1')).toBe('/t/cup/auction?kiosk=1');
    expect(tPath('cup', '?theme=solari')).toBe('/t/cup?theme=solari');
    expect(tPath('cup', '/?theme=solari')).toBe('/t/cup?theme=solari');
  });
});

describe('legacyTarget', () => {
  const anon: LegacySession = { signedIn: false, captainSlug: null, membershipSlugs: [], defaultSlug: 'default-cup' };

  it('keeps sub-path, query and hash', () => {
    expect(legacyTarget('/auction', '?autopilot=1&theme=solari', '', anon)).toBe('/t/default-cup/auction?autopilot=1&theme=solari');
    expect(legacyTarget('/teams/abc', '', '#squad', anon)).toBe('/t/default-cup/teams/abc#squad');
    expect(legacyTarget('/captain/auction', '?team=neon&as=captain', '', anon)).toBe('/t/default-cup/captain/auction?team=neon&as=captain');
    expect(legacyTarget('/admin/', '', '', anon)).toBe('/t/default-cup/admin');
  });

  it('1. a captain goes to their own tournament', () => {
    const s: LegacySession = { signedIn: true, captainSlug: 'cap-cup', membershipSlugs: ['other'], defaultSlug: 'default-cup', lastSlug: 'last-cup' };
    expect(legacyTarget('/captain', '', '', s)).toBe('/t/cap-cup/captain');
  });

  it('2. the tournament this tab was showing wins over memberships and the default', () => {
    const s: LegacySession = { signedIn: true, captainSlug: null, membershipSlugs: ['mine'], defaultSlug: 'default-cup', lastSlug: 'last-cup' };
    expect(legacyTarget('/admin/teams', '', '', s)).toBe('/t/last-cup/admin/teams');
  });

  it('3. exactly one membership', () => {
    const s: LegacySession = { signedIn: true, captainSlug: null, membershipSlugs: ['mine'], defaultSlug: 'default-cup' };
    expect(legacyTarget('/admin', '', '', s)).toBe('/t/mine/admin');
  });

  it('4. the default tournament when there are several memberships or none', () => {
    const s: LegacySession = { signedIn: true, captainSlug: null, membershipSlugs: ['one', 'two'], defaultSlug: 'default-cup' };
    expect(legacyTarget('/admin', '', '', s)).toBe('/t/default-cup/admin');
    expect(legacyTarget('/fixtures', '', '', anon)).toBe('/t/default-cup/fixtures');
  });

  it('5. no slug at all: /dashboard when signed in, else /', () => {
    expect(legacyTarget('/admin', '', '', { signedIn: true, captainSlug: null, membershipSlugs: ['a', 'b'], defaultSlug: null })).toBe('/dashboard');
    expect(legacyTarget('/auction', '', '', { ...anon, defaultSlug: null })).toBe('/');
  });

  it('recognises the old flat sections only', () => {
    for (const p of ['/auction', '/fixtures', '/standings', '/teams', '/teams/x', '/matches/m1', '/admin', '/admin/players', '/captain/wallet']) {
      expect(isLegacyPath(p), p).toBe(true);
    }
    for (const p of ['/', '/login', '/t/cup/admin', '/dashboard', '/invite']) expect(isLegacyPath(p), p).toBe(false);
  });
});

describe('errors and limits', () => {
  it('classifies not-found errors from every backend', () => {
    expect(isNotFoundError(new TournamentNotFound())).toBe(true);
    expect(isNotFoundError({ status: 404 })).toBe(true);
    expect(isNotFoundError({ code: 'PGRST116' })).toBe(true);
    expect(isNotFoundError(new NotSupported())).toBe(false);
    expect(isNotFoundError(null)).toBe(false);
    expect(new NotSupported('x')).toBeInstanceOf(Error);
  });

  it('exposes the documented caps', () => {
    expect(APP_LIMITS).toEqual({ tournaments_per_account: 3, teams_per_tournament: 32, players_per_tournament: 400, co_admins_per_tournament: 5 });
  });
});
