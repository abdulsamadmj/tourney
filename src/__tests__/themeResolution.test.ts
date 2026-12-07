/**
 * The tournament's stage theme: chosen by its admins, stored in the tournament settings, rendered
 * for every viewer (src/lib/tournament/theme.ts, src/theme/resolveTheme.ts).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { canPickTournamentTheme, previewThemeFromSearch, resolveThemeId, resolveWrappedThemeId } from '../theme/resolveTheme';
import {
  applyMergePatch,
  extraSettingsPatch,
  isTournamentThemeId,
  tournamentThemeOf,
  TOURNAMENT_THEME_IDS,
} from '../lib/tournament/theme';
import { dataService, setLegacySessionAccount, type LegacyAccount } from '../lib/supabase/dataService';
import { DEFAULT_TOURNAMENT_ID, INITIAL_TOURNAMENT } from '../lib/demo/seed';
import { resetActiveSlugForTests } from '../lib/tournament/active';

const known = new Set(['deadline-day', 'solari', 'baseline']);
const isKnown = (id: string) => known.has(id);

describe('resolveThemeId: which theme a page renders', () => {
  it('inside a tournament: the tournament theme', () => {
    expect(resolveThemeId({ tournament: 'solari' }, isKnown, 'deadline-day')).toBe('solari');
  });

  it('outside a tournament, or none stored: the default', () => {
    expect(resolveThemeId({}, isKnown, 'deadline-day')).toBe('deadline-day');
    expect(resolveThemeId({ tournament: null }, isKnown, 'deadline-day')).toBe('deadline-day');
  });

  it('an unknown stored theme falls back to the default', () => {
    expect(resolveThemeId({ tournament: 'vapourwave' }, isKnown, 'deadline-day')).toBe('deadline-day');
  });

  it('a ?theme= tab preview wins over the tournament theme; an unknown one is ignored', () => {
    expect(resolveThemeId({ preview: 'baseline', tournament: 'solari' }, isKnown, 'deadline-day')).toBe('baseline');
    expect(resolveThemeId({ preview: 'nope', tournament: 'solari' }, isKnown, 'deadline-day')).toBe('solari');
  });

  it('reads the preview from the query string only', () => {
    expect(previewThemeFromSearch('?theme=solari&narrate=0')).toBe('solari');
    expect(previewThemeFromSearch('?narrate=0')).toBeNull();
    expect(previewThemeFromSearch('?theme=')).toBeNull();
    expect(previewThemeFromSearch('')).toBeNull();
  });
});

describe('who may pick the theme', () => {
  it('owner and co-admins (platform admins come back as owner); nobody else', () => {
    expect(canPickTournamentTheme('owner')).toBe(true);
    expect(canPickTournamentTheme('admin')).toBe(true);
    expect(canPickTournamentTheme('captain')).toBe(false);
    expect(canPickTournamentTheme(null)).toBe(false);
    expect(canPickTournamentTheme(undefined)).toBe(false);
  });
});

describe('stored theme (tournament_settings.extra_settings.theme)', () => {
  it('reads a known theme, else null', () => {
    expect(tournamentThemeOf({ extra_settings: { theme: 'solari' } })).toBe('solari');
    expect(tournamentThemeOf({ extra_settings: { theme: 'baseline' } })).toBeNull(); // hidden, not selectable
    expect(tournamentThemeOf({ extra_settings: { theme: 42 } })).toBeNull();
    expect(tournamentThemeOf({ extra_settings: {} })).toBeNull();
    expect(tournamentThemeOf({ extra_settings: [] })).toBeNull();
    expect(tournamentThemeOf({})).toBeNull();
    expect(tournamentThemeOf(null)).toBeNull();
  });

  it('a settings update becomes an extra_settings merge patch, validated', () => {
    expect(extraSettingsPatch({})).toBeNull();
    expect(extraSettingsPatch({ theme: 'hammer' })).toEqual({ patch: { theme: 'hammer' } });
    expect(extraSettingsPatch({ theme: null })).toEqual({ patch: { theme: null } });
    expect(extraSettingsPatch({ extra_settings: { note: 'x' } })).toEqual({ patch: { note: 'x' } });
    expect(extraSettingsPatch({ extra_settings: { theme: 'tinker' }, theme: 'solari' })).toEqual({ patch: { theme: 'solari' } });
    expect(extraSettingsPatch({ theme: 'vapourwave' })).toHaveProperty('error');
    expect(extraSettingsPatch({ theme: 'baseline' })).toHaveProperty('error');
    expect(extraSettingsPatch({ theme: 7 })).toHaveProperty('error');
    expect(extraSettingsPatch({ extra_settings: { theme: 'nope' } })).toHaveProperty('error');
    expect(extraSettingsPatch({ extra_settings: [] })).toHaveProperty('error');
    expect(extraSettingsPatch({ extra_settings: 'theme=solari' })).toHaveProperty('error');
  });

  it('merges like SQLite json_patch: other keys kept, null removes', () => {
    expect(applyMergePatch({ note: 'x', theme: 'solari' }, { theme: 'hammer' })).toEqual({ note: 'x', theme: 'hammer' });
    expect(applyMergePatch({ note: 'x', theme: 'solari' }, { theme: null })).toEqual({ note: 'x' });
    expect(applyMergePatch(undefined, { theme: 'tinker' })).toEqual({ theme: 'tinker' });
    expect(applyMergePatch({ a: { b: 1, c: 2 } }, { a: { c: null, d: 3 } })).toEqual({ a: { b: 1, d: 3 } });
  });
});

describe('TOURNAMENT_THEME_IDS matches the experience folders', () => {
  const root = join(import.meta.dirname, '../features/auction/experiences');
  const folders = readdirSync(root).filter(f => statSync(join(root, f)).isDirectory());

  it('every selectable experience (not _-prefixed) is listed, and nothing else', () => {
    const selectable = folders.filter(f => !f.startsWith('_')).sort();
    expect([...TOURNAMENT_THEME_IDS].sort()).toEqual(selectable);
  });

  it('each folder registers the id of its name', () => {
    for (const id of TOURNAMENT_THEME_IDS) {
      const src = readFileSync(join(root, id, 'index.tsx'), 'utf8');
      expect(src, id).toMatch(new RegExp(`id:\\s*'${id}'`));
      expect(isTournamentThemeId(id)).toBe(true);
    }
  });
});

describe('offline demo store: the theme lives in the demo tournament settings', () => {
  const ADMIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000099', role: 'admin' };
  const COADMIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000098', role: 'admin', tournamentRole: 'admin' };
  const CAPTAIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000001', role: 'captain' };
  const slug = INITIAL_TOURNAMENT.slug;

  beforeEach(() => {
    resetActiveSlugForTests();
    setLegacySessionAccount(ADMIN);
    dataService.resetDemoData();
  });
  afterEach(() => {
    resetActiveSlugForTests();
    setLegacySessionAccount(null);
  });

  async function errorOf(p: Promise<unknown>): Promise<{ status?: number; code?: string }> {
    try {
      await p;
    } catch (e) {
      return e as { status?: number; code?: string };
    }
    throw new Error('expected a rejection');
  }

  it('the admin sets it; every viewer reads it from the settings; other settings writes keep it', async () => {
    const s = await dataService.updateTournamentSettings(DEFAULT_TOURNAMENT_ID, { theme: 'solari' });
    expect(tournamentThemeOf(s)).toBe('solari');
    expect(s).not.toHaveProperty('theme');

    setLegacySessionAccount(CAPTAIN);
    expect(tournamentThemeOf((await dataService.getTournament(slug)).settings)).toBe('solari');
    setLegacySessionAccount(null);
    expect(tournamentThemeOf((await dataService.getTournament(slug)).settings)).toBe('solari');

    setLegacySessionAccount(COADMIN);
    await dataService.updateTournamentSettings(DEFAULT_TOURNAMENT_ID, { bid_increment: 20, extra_settings: { note: 'x' } });
    const after = (await dataService.getTournament(slug)).settings;
    expect(after.extra_settings).toMatchObject({ theme: 'solari', note: 'x' });
    // The seeded format (the owner's match day) is kept too.
    expect(Object.keys(after.extra_settings ?? {}).sort()).toEqual(['format', 'note', 'theme']);
    await dataService.updateTournamentSettings(DEFAULT_TOURNAMENT_ID, { theme: 'hammer' });
    expect(tournamentThemeOf((await dataService.getTournament(slug)).settings)).toBe('hammer');
    await dataService.updateTournamentSettings(DEFAULT_TOURNAMENT_ID, { theme: null });
    expect(tournamentThemeOf((await dataService.getTournament(slug)).settings)).toBeNull();
  });

  it('captains and signed-out viewers cannot change it; an unknown theme is refused', async () => {
    setLegacySessionAccount(CAPTAIN);
    expect(await errorOf(dataService.updateTournamentSettings(DEFAULT_TOURNAMENT_ID, { theme: 'solari' }))).toMatchObject({ status: 403, code: 'forbidden' });
    setLegacySessionAccount(null);
    expect(await errorOf(dataService.updateTournamentSettings(DEFAULT_TOURNAMENT_ID, { theme: 'solari' }))).toMatchObject({ status: 403 });
    setLegacySessionAccount(ADMIN);
    expect(await errorOf(dataService.updateTournamentSettings(DEFAULT_TOURNAMENT_ID, { theme: 'vapourwave' }))).toMatchObject({ status: 400 });
    expect(tournamentThemeOf((await dataService.getTournament(slug)).settings)).toBeNull();
  });
});

describe('Auction Wrapped page: always the tournament theme; ?theme= previews for its admins only', () => {
  const anonymous = { search: '?theme=solari', role: null, tournament: 'deadline-day' };

  it('an anonymous viewer gets the stored theme, whatever the shared link says', () => {
    expect(resolveWrappedThemeId(anonymous, isKnown, 'baseline')).toBe('deadline-day');
    expect(resolveWrappedThemeId({ ...anonymous, search: '' }, isKnown, 'baseline')).toBe('deadline-day');
    for (const role of ['captain', 'viewer', undefined, '']) {
      expect(resolveWrappedThemeId({ ...anonymous, role }, isKnown, 'baseline'), String(role)).toBe('deadline-day');
    }
  });

  it("the tournament's owner and co-admins can preview another theme", () => {
    expect(resolveWrappedThemeId({ ...anonymous, role: 'owner' }, isKnown, 'baseline')).toBe('solari');
    expect(resolveWrappedThemeId({ ...anonymous, role: 'admin' }, isKnown, 'baseline')).toBe('solari');
    expect(resolveWrappedThemeId({ ...anonymous, role: 'admin', search: '?theme=nope' }, isKnown, 'baseline')).toBe('deadline-day');
  });

  it('no stored theme: the default (never a preview for non-admins)', () => {
    expect(resolveWrappedThemeId({ ...anonymous, tournament: null }, isKnown, 'baseline')).toBe('baseline');
  });

  it('offline demo: a signed-out viewer of the tournament reads the stored theme from its settings', async () => {
    resetActiveSlugForTests();
    setLegacySessionAccount({ userId: '00000000-0000-0000-0000-000000000099', role: 'admin' });
    dataService.resetDemoData();
    try {
      await dataService.updateTournamentSettings(DEFAULT_TOURNAMENT_ID, { theme: 'solari' });
      setLegacySessionAccount(null);
      const bundle = await dataService.getTournament(INITIAL_TOURNAMENT.slug);
      expect(bundle.viewer.role).toBeNull();
      const id = resolveWrappedThemeId(
        { search: '?theme=hammer', role: bundle.viewer.role, tournament: tournamentThemeOf(bundle.settings) },
        id => (TOURNAMENT_THEME_IDS as readonly string[]).includes(id),
        'deadline-day',
      );
      expect(id).toBe('solari');
    } finally {
      resetActiveSlugForTests();
      setLegacySessionAccount(null);
    }
  });
});
