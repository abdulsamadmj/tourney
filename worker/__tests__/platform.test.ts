import { describe, expect, it } from 'vitest';
import { decideWinner, generateFixtures, scoreDelta } from '../matches/rules';
import { encodeWrite, decodeRow } from '../schema';
import {
  LEGACY_NO_PASSWORD,
  NO_PASSWORD,
  NO_PASSWORD_ACCOUNT,
  dummyHash,
  generateTempPassword,
  hashIterations,
  hashPassword,
  isPasswordlessHash,
  iterationsFrom,
  needsRehash,
  passwordProblem,
  verifyPassword,
} from '../auth/password';
import { validateUpload, MAX_UPLOAD_BYTES, mediaKey } from '../routes/media';
import { resolveBackend } from '../../src/lib/backend';

describe('finalize_match winner', () => {
  const m = { home_team_id: 'h', away_team_id: 'a' };
  it('higher score wins, draw has no winner, explicit winner (penalties) overrides', () => {
    expect(decideWinner(m, 2, 1)).toBe('h');
    expect(decideWinner(m, 0, 3)).toBe('a');
    expect(decideWinner(m, 1, 1)).toBeNull();
    expect(decideWinner(m, 1, 1, 'a')).toBe('a');
  });
});

describe('match event score effects', () => {
  const m = { home_team_id: 'h', away_team_id: 'a' };
  it('goals count for the scoring side, own goals for the other, cards for nobody', () => {
    expect(scoreDelta(m, 'goal', 'h')).toEqual({ home: 1, away: 0 });
    expect(scoreDelta(m, 'penalty_goal', 'a')).toEqual({ home: 0, away: 1 });
    expect(scoreDelta(m, 'own_goal', 'h')).toEqual({ home: 0, away: 1 });
    expect(scoreDelta(m, 'yellow_card', 'h')).toEqual({ home: 0, away: 0 });
    expect(scoreDelta(m, 'goal', 'someone-else')).toEqual({ home: 0, away: 0 });
  });
});

describe('fixture generator', () => {
  let n = 0;
  const id = () => `m${++n}`;
  const teams = ['t1', 't2', 't3', 't4', 't5', 't6'].map(x => ({ id: x }));
  const start = new Date('2026-06-01T10:00:00Z');

  it('round robin: every pair once, one slot apart', () => {
    const { matches, groups } = generateFixtures(teams.slice(0, 4), 'round_robin', start, 20, 10, 'Turf 1', id);
    expect(groups).toEqual([]);
    expect(matches).toHaveLength(6);
    expect(matches.map(m => m.match_number)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(new Date(matches[1].scheduled_at).getTime() - new Date(matches[0].scheduled_at).getTime()).toBe(30 * 60_000);
  });

  it('group + knockout: two groups, semis feed the final', () => {
    const { matches, groups } = generateFixtures(teams, 'group_knockout', start, 20, 10, 'Turf 1', id);
    expect(groups.map(g => g.teamIds)).toEqual([['t1', 't3', 't5'], ['t2', 't4', 't6']]);
    const group = matches.filter(m => m.stage === 'group');
    expect(group).toHaveLength(6);
    const final = matches.find(m => m.stage === 'final')!;
    const semis = matches.filter(m => m.stage === 'semi_final');
    expect(semis.map(s => [s.home_team_id, s.away_team_id, s.next_match_id, s.next_match_slot])).toEqual([
      ['t1', 't4', final.id, 'home'],
      ['t2', 't3', final.id, 'away'],
    ]);
    // The final is listed before the semis that reference it (FK-safe insert order).
    expect(matches.indexOf(final)).toBeLessThan(matches.indexOf(semis[0]));
    expect(final.match_number).toBe(9);
  });

  it('straight knockout is not generated', () => {
    expect(generateFixtures(teams, 'straight_knockout', start, 20, 10, 'Turf 1', id).matches).toEqual([]);
  });
});

describe('schema encode/decode', () => {
  it('encodes allowed columns, drops read-only ones, rejects unknown keys and bad types', () => {
    const { values, errors } = encodeWrite(
      'tournament_settings',
      { id: 'x', created_at: 'y', can_pass: false, bid_increment: 20, tie_breaker_rules: ['points'], format: 'round_robin' },
      ['can_pass', 'bid_increment', 'tie_breaker_rules', 'format'],
    );
    expect(errors).toEqual([]);
    expect(values).toEqual({ can_pass: 0, bid_increment: 20, tie_breaker_rules: '["points"]', format: 'round_robin' });

    const bad = encodeWrite('players', { rating: 120, position: 'STRIKER', bogus: 1, nickname: 5 }, ['rating', 'position', 'nickname']);
    expect(bad.errors.map(e => e.field).sort()).toEqual(['bogus', 'nickname', 'position', 'rating']);
  });

  it('decodes 0/1 booleans and JSON text to the frontend types', () => {
    const row = decodeRow<{ is_knockout: boolean; current_minute: number }>('matches', { is_knockout: 1, current_minute: 3 });
    expect(row).toEqual({ is_knockout: true, current_minute: 3 });
    expect(decodeRow('players', { stats: '{"pace":90}' })).toEqual({ stats: { pace: 90 } });
  });
});

describe('passwords', () => {
  it('hashes with PBKDF2 and verifies only the right password', async () => {
    const hash = await hashPassword('correct horse', 1000);
    expect(hash).toMatch(/^pbkdf2_sha256\$1000\$/);
    expect(await verifyPassword('correct horse', hash)).toBe(true);
    expect(await verifyPassword('wrong horse', hash)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });

  it('refuses iteration counts above the Workers limit and malformed hashes', async () => {
    expect(await verifyPassword('a', 'pbkdf2_sha256$200000$AAAA$AAAA')).toBe(false);
    expect(await verifyPassword('a', 'pbkdf2_sha256$1000$***$***')).toBe(false);
  });

  it('reads the iteration count from config: free-tier default 20k, Workers max 100k', () => {
    expect(iterationsFrom(undefined)).toBe(20_000);
    expect(iterationsFrom('50000')).toBe(50_000);
    expect(iterationsFrom('100000')).toBe(100_000);
    expect(iterationsFrom('500')).toBe(20_000);
    expect(iterationsFrom('250000')).toBe(20_000);
  });

  it('new hashes use 20k iterations by default; the count is stored, so it can be raised later', async () => {
    const hash = await hashPassword('correct horse');
    expect(hashIterations(hash)).toBe(20_000);
    expect(needsRehash(hash, 20_000)).toBe(false);
    expect(needsRehash(hash, 50_000)).toBe(true);
    const old = await hashPassword('correct horse', 100_000);
    expect(await verifyPassword('correct horse', old)).toBe(true);
    expect(needsRehash(old, 20_000)).toBe(true);
  });

  it('dummy and invite-only hashes never verify', async () => {
    expect(hashIterations(dummyHash(20_000))).toBe(20_000);
    expect(await verifyPassword('', dummyHash(1000))).toBe(false);
    expect(await verifyPassword('anything', NO_PASSWORD)).toBe(false);
    expect(hashIterations(NO_PASSWORD)).toBeNull();
  });

  it('PBKDF2 at the default cost stays well inside the Workers Free 10 ms CPU budget', async () => {
    await hashPassword('warm up', 1000);
    const runs: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t = process.cpuUsage();
      await hashPassword('correct horse battery staple');
      const used = process.cpuUsage(t);
      runs.push((used.user + used.system) / 1000);
    }
    runs.sort((a, b) => a - b);
    // ~4 ms on a laptop; generous bound so slow CI machines do not flake.
    expect(runs[2]).toBeLessThan(8);
  });

  it('generates strong temporary passwords and validates length', () => {
    const p = generateTempPassword();
    expect(p).toHaveLength(20);
    expect(passwordProblem(p)).toBeNull();
    expect(passwordProblem('short')).toMatch(/at least 8/);
  });
});

describe('media upload validation', () => {
  const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56]);
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]);
  it('accepts WebP/JPEG whose bytes match the declared type', () => {
    expect(validateUpload('image/webp', webp)).toEqual({ ext: 'webp' });
    expect(validateUpload('image/jpeg', jpeg)).toEqual({ ext: 'jpg' });
  });
  it('rejects other types, mismatched content, empty and oversized files', () => {
    expect(validateUpload('image/svg+xml', webp)).toMatchObject({ status: 415 });
    expect(validateUpload('image/webp', jpeg)).toMatchObject({ status: 415 });
    expect(validateUpload('image/jpeg', new Uint8Array())).toMatchObject({ status: 400 });
    const big = new Uint8Array(MAX_UPLOAD_BYTES + 1);
    big.set(jpeg);
    expect(validateUpload('image/jpeg', big)).toMatchObject({ status: 413 });
  });
});

describe('media keys', () => {
  it('accepts uploaded and migrated keys, refuses traversal and control characters', () => {
    expect(mediaKey('/media/player-photos/t1/123-ab.webp')).toBe('player-photos/t1/123-ab.webp');
    expect(mediaKey('/media/player-photos/t1/marcus%20vance.png')).toBe('player-photos/t1/marcus vance.png');
    expect(mediaKey('/media/player-photos/../secret')).toBeNull();
    expect(mediaKey('/media/a//b')).toBeNull();
    expect(mediaKey('/media/a%00b')).toBeNull();
    expect(mediaKey('/media/%E0%A4%A')).toBeNull();
    expect(mediaKey('/media/')).toBeNull();
  });
});

describe('VITE_BACKEND selection', () => {
  it('keeps the old default and honours explicit choices', () => {
    expect(resolveBackend(undefined, false)).toBe('demo');
    expect(resolveBackend(undefined, true)).toBe('supabase');
    expect(resolveBackend('cloudflare', true)).toBe('cloudflare');
    expect(resolveBackend(' Demo ', true)).toBe('demo');
    expect(resolveBackend('bogus', false)).toBe('demo');
  });
});

describe('passwordless placeholders', () => {
  it('the engine-neutral value and the old better-auth one both mean "no password" and never verify', async () => {
    expect(NO_PASSWORD_ACCOUNT).toBe('!no-password');
    for (const h of [NO_PASSWORD, NO_PASSWORD_ACCOUNT, ...LEGACY_NO_PASSWORD]) {
      expect(isPasswordlessHash(h)).toBe(true);
      expect(hashIterations(h)).toBeNull();
      expect(await verifyPassword('anything-at-all', h)).toBe(false);
    }
    expect(isPasswordlessHash(await hashPassword('a-real-password', 1000))).toBe(false);
  });
});
