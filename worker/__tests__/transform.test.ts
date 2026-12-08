import { describe, expect, it } from 'vitest';
import { buildSql, dropLegacyCaptains, encodeRow, rewriteMediaUrls, rewriteStorageUrl, sanitizeForeignKeys, sqlLiteral, type Tables, type Warning } from '../../scripts/lib/transform';
import { demoSeedTables } from '../../src/lib/demo/seed';

const SUPA = 'https://abcd.supabase.co';

describe('Supabase export -> D1 rows', () => {
  it('escapes SQL literals', () => {
    expect(sqlLiteral("O'Neil")).toBe("'O''Neil'");
    expect(sqlLiteral(null)).toBe('NULL');
    expect(sqlLiteral(7)).toBe('7');
  });

  it('encodes Postgres values for SQLite columns', () => {
    const row = encodeRow('matches', {
      id: 'm1',
      is_knockout: true,
      scheduled_at: '2026-01-01T10:00:00+05:30',
      home_score: '2',
      home_team: { id: 'embedded relation, dropped' },
    });
    expect(row).toEqual({ id: 'm1', is_knockout: 1, scheduled_at: '2026-01-01T04:30:00.000Z', home_score: 2 });
    expect(encodeRow('tournaments', { tournament_date: '2026-03-04', start_time: '09:00:00+00' })).toEqual({
      tournament_date: '2026-03-04',
      start_time: '09:00:00',
    });
    expect(encodeRow('players', { stats: { pace: 90 } })).toEqual({ stats: '{"pace":90}' });
  });

  it('nulls dangling optional references and drops rows missing a required parent', () => {
    const warnings: Warning[] = [];
    const tables: Tables = {
      tournaments: [{ id: 't1' }],
      teams: [
        { id: 'a', tournament_id: 't1' },
        { id: 'b', tournament_id: 'gone' },
      ],
      team_wallets: [{ id: 'w', tournament_id: 't1', team_id: 'b' }],
      matches: [{ id: 'm', tournament_id: 't1', home_team_id: 'ghost' }],
    };
    const out = sanitizeForeignKeys(tables, warnings);
    expect(out.teams).toEqual([{ id: 'a', tournament_id: 't1' }]);
    expect(out.team_wallets).toEqual([]); // its team was dropped
    expect(out.matches).toEqual([{ id: 'm', tournament_id: 't1', home_team_id: null }]);
    expect(warnings).toHaveLength(3);
  });

  it('drops the old captain profiles and teams.captain_user_id (0021: a captain is only a player)', () => {
    const warnings: Warning[] = [];
    const out = dropLegacyCaptains(
      {
        profiles: [
          { id: 'org', display_name: 'Organiser', role: 'admin' },
          { id: 'cap', display_name: 'Captain', role: 'captain', tournament_id: 't1' },
        ],
        teams: [{ id: 'a', tournament_id: 't1', captain_user_id: 'cap' }, { id: 'b', tournament_id: 't1', captain_user_id: null }],
        players: [{ id: 'p', tournament_id: 't1', user_id: 'cap', is_captain: true }],
      },
      warnings,
    );
    expect(out.profiles).toEqual([{ id: 'org', display_name: 'Organiser', role: 'admin' }]);
    expect(out.teams).toEqual([{ id: 'a', tournament_id: 't1' }, { id: 'b', tournament_id: 't1' }]);
    expect(out.players).toEqual([{ id: 'p', tournament_id: 't1', is_captain: false }]);
    expect(warnings.map(w => w.table)).toEqual(['profiles', 'teams']);
    expect(buildSql(out)).not.toMatch(/captain_user_id|'captain'/);
  });

  it('keeps self references between matches', () => {
    const out = sanitizeForeignKeys(
      { tournaments: [{ id: 't' }], matches: [{ id: 'semi', tournament_id: 't', next_match_id: 'final' }, { id: 'final', tournament_id: 't' }] },
      [],
    );
    expect(out.matches?.[0].next_match_id).toBe('final');
  });

  it('rewrites Supabase Storage URLs to R2 media URLs', () => {
    expect(rewriteStorageUrl(`${SUPA}/storage/v1/object/public/player-photos/t1/123-ab.webp`, SUPA, '/media')).toEqual({
      url: '/media/player-photos/t1/123-ab.webp',
      ref: { bucket: 'player-photos', path: 't1/123-ab.webp', key: 'player-photos/t1/123-ab.webp' },
    });
    expect(rewriteStorageUrl(`${SUPA}/storage/v1/render/image/public/team-logos/a%20b.png?width=100`, SUPA, 'https://media.example.com/')?.url).toBe(
      'https://media.example.com/team-logos/a%20b.png',
    );
    expect(rewriteStorageUrl('https://images.unsplash.com/photo-1?w=9', SUPA, '/media')).toBeNull();
    expect(rewriteStorageUrl('https://other.supabase.co/storage/v1/object/public/x/y.png', SUPA, '/media')).toBeNull();

    const tables: Tables = { players: [{ id: 'p', photo_url: `${SUPA}/storage/v1/object/public/player-photos/t/x.webp` }] };
    const { refs, rewritten } = rewriteMediaUrls(tables, SUPA, '/media');
    expect(rewritten).toBe(1);
    expect(refs[0].key).toBe('player-photos/t/x.webp');
    expect(tables.players?.[0].photo_url).toBe('/media/player-photos/t/x.webp');
  });

  it('renders the whole demo seed as a D1 import without transactions', () => {
    const warnings: Warning[] = [];
    const sql = buildSql(sanitizeForeignKeys(demoSeedTables(), warnings), { wipe: true });
    expect(sql).toContain('PRAGMA defer_foreign_keys = true;');
    expect(sql).not.toMatch(/BEGIN|COMMIT/);
    expect(sql.indexOf('DELETE FROM match_events')).toBeLessThan(sql.indexOf('DELETE FROM tournaments'));
    expect((sql.match(/INSERT INTO players /g) ?? []).length).toBe(28); // 16 pool + 12 squad players (8 teams)
    // A captain is only a player (0021): no team captain column, no sign-in account, no flag in the seed.
    expect(warnings).toEqual([]);
    expect(sql).not.toMatch(/captain_user_id/);
    expect(sql).not.toMatch(/INSERT INTO players \([^)]*user_id/);
  });
});
