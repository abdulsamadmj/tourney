/**
 * Player phone numbers: normalisation (src/lib/phone.ts, shared by the browser and the Worker),
 * the WhatsApp link, the players.csv `phone` column, and the offline demo store.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_COUNTRY_CODE, formatPhone, normalizePhone, whatsappUrl } from '../lib/phone';
import { checkPlayers } from '../lib/import/rules';
import { WhatsAppButton } from '../components/ui/WhatsAppButton';
import { dataService, setLegacySessionAccount, type LegacyAccount } from '../lib/supabase/dataService';
import { resetActiveSlugForTests } from '../lib/tournament/active';
import type { Player } from '../types/database.types';

const ok = (raw: unknown) => {
  const r = normalizePhone(raw);
  if (!r.ok) throw new Error(`${String(raw)}: ${r.error}`);
  return r.value;
};
const bad = (raw: unknown) => normalizePhone(raw).ok === false;

describe('normalizePhone', () => {
  it('defaults to India for 10-digit numbers (one constant)', () => {
    expect(DEFAULT_COUNTRY_CODE).toBe('91');
    expect(ok('9876543210')).toBe('+919876543210');
    expect(ok('98765 43210')).toBe('+919876543210');
    expect(ok('98765-43210')).toBe('+919876543210');
    expect(ok('(98765) 43210')).toBe('+919876543210');
    expect(ok('098765 43210')).toBe('+919876543210'); // trunk 0
  });

  it('keeps an explicit country code; 00 means +; other digit runs carry their own code', () => {
    expect(ok('+91 98765 43210')).toBe('+919876543210');
    expect(ok('+44 7700 900123')).toBe('+447700900123');
    expect(ok('+1 (415) 555-0100')).toBe('+14155550100');
    expect(ok('0044 7700 900123')).toBe('+447700900123');
    expect(ok('919876543210')).toBe('+919876543210');
    expect(ok('+65 6123 4567')).toBe('+6561234567'); // 10 digits WITH a +: not re-prefixed
    expect(ok('12345678')).toBe('+12345678'); // 8 digits, the minimum
    expect(ok('+123456789012345')).toBe('+123456789012345'); // 15, the maximum
  });

  it('is optional: empty input is no number', () => {
    expect(ok(undefined)).toBeNull();
    expect(ok(null)).toBeNull();
    expect(ok('')).toBeNull();
    expect(ok('   ')).toBeNull();
  });

  it('rejects anything that is not 8-15 digits, letters, stray symbols and non-strings', () => {
    for (const raw of ['1234567', '+1234567', '+1234567890123456', '12345678901234567', 'abc', '98765abc10', '+91 98765 4321x', '++919876543210', '+0 98765 43210', '98765/43210', '9876543210 ext 2', 9876543210, {}, true]) {
      expect(bad(raw), String(raw)).toBe(true);
    }
    const r = normalizePhone('123');
    expect(r.ok === false && r.error).toMatch(/8 to 15 digits/);
  });
});

describe('whatsappUrl / formatPhone / WhatsAppButton', () => {
  it('builds wa.me links from stored numbers, or nothing', () => {
    expect(whatsappUrl('+919876543210')).toBe('https://wa.me/919876543210');
    expect(whatsappUrl('+14155550100')).toBe('https://wa.me/14155550100');
    expect(whatsappUrl(null)).toBeNull();
    expect(whatsappUrl(undefined)).toBeNull();
    expect(whatsappUrl('')).toBeNull();
    expect(formatPhone('+919876543210')).toBe('+91 98765 43210');
    expect(formatPhone('+447700900123')).toBe('+447700900123');
    expect(formatPhone(null)).toBe('');
  });

  it('renders an accessible new-tab link for a player with a phone, nothing without', () => {
    const html = renderToStaticMarkup(<WhatsAppButton phone="+919876543210" name="Asha Kumar" />);
    expect(html).toContain('href="https://wa.me/919876543210"');
    expect(html).toContain('target="_blank"');
    expect(html).toMatch(/rel="[^"]*noopener[^"]*"/);
    expect(html).toContain('aria-label="WhatsApp Asha Kumar"');
    expect(html).toContain('<svg');
    expect(renderToStaticMarkup(<WhatsAppButton phone={null} name="Nobody" />)).toBe('');
    expect(renderToStaticMarkup(<WhatsAppButton phone={undefined} name="Nobody" />)).toBe('');
  });
});

describe('players.csv phone column', () => {
  const headers = ['full_name', 'position', 'phone'];
  const rec = (line: number, values: Record<string, string>) => ({ line, values });

  it('is optional, normalised, and a bad number is an error on its line', () => {
    const good = checkPlayers(
      headers,
      [rec(2, { full_name: 'A', position: 'MID', phone: '98765 43210' }), rec(3, { full_name: 'B', position: 'MID', phone: '' }), rec(4, { full_name: 'C', position: 'MID' })],
      { teams: [], existingNames: [] },
    );
    expect(good.errors).toEqual([]);
    expect(good.warnings).toEqual([]);
    expect(good.rows.map(r => r.phone)).toEqual(['+919876543210', null, null]);
    // Files without the column still import.
    expect(checkPlayers(['full_name', 'position'], [rec(2, { full_name: 'D', position: 'GK' })], { teams: [], existingNames: [] }).rows[0].phone).toBeNull();

    const r = checkPlayers(headers, [rec(2, { full_name: 'A', position: 'MID', phone: '12-34' })], { teams: [], existingNames: [] });
    expect(r.rows).toEqual([]);
    expect(r.errors).toEqual([expect.objectContaining({ line: 2, field: 'phone' })]);
  });
});

describe('demo store: player phone', () => {
  const ADMIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000099', role: 'admin', displayName: 'Demo Admin' };
  const base = (tournament_id: string, full_name: string): Omit<Player, 'id' | 'created_at' | 'updated_at'> => ({
    tournament_id,
    full_name,
    nickname: null,
    photo_url: null,
    position: 'MID',
    player_number: null,
    rating: 70,
    stats: {},
    notes: null,
    registration_status: 'auction_pool',
  });

  beforeEach(() => {
    resetActiveSlugForTests();
    setLegacySessionAccount(ADMIN);
    dataService.resetDemoData();
  });
  afterEach(() => {
    resetActiveSlugForTests();
    setLegacySessionAccount(null);
  });

  it('normalises on create, update and CSV import, and refuses a bad number', async () => {
    const T = (await dataService.createTournament({ name: 'Phone Demo', slug: 'phone-demo' })).tournament.id;
    const p = await dataService.createPlayer({ ...base(T, 'Asha'), phone: '98765 43210' });
    expect(p.phone).toBe('+919876543210');
    expect((await dataService.getPlayers(T)).find(x => x.id === p.id)?.phone).toBe('+919876543210');

    expect((await dataService.updatePlayer(p.id, { phone: '+44 7700 900123' })).phone).toBe('+447700900123');
    expect((await dataService.updatePlayer(p.id, { nickname: 'A' })).phone).toBe('+447700900123');
    expect((await dataService.updatePlayer(p.id, { phone: '' })).phone).toBeNull();

    await expect(dataService.updatePlayer(p.id, { phone: '123' })).rejects.toThrow(/Phone must be a phone number/);
    await expect(dataService.createPlayer({ ...base(T, 'Bad'), phone: 'call me' })).rejects.toThrow(/Phone/);
    expect((await dataService.getPlayers(T)).some(x => x.full_name === 'Bad')).toBe(false);

    const res = await dataService.importPlayers(T, ['full_name', 'position', 'phone'], [{ line: 2, values: { full_name: 'Imported', position: 'GK', phone: '(98765) 00001' } }]);
    expect(res.created).toBe(1);
    expect((await dataService.getPlayers(T)).find(x => x.full_name === 'Imported')?.phone).toBe('+919876500001');
  });
});
