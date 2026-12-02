import { describe, expect, it } from 'vitest';
import { parseCsv, parseCsvRecords, toCsv } from '../lib/import/csv';
import { checkPlayers, checkTeams, normalizeColor, normalizePosition } from '../lib/import/rules';

describe('parseCsv (RFC 4180)', () => {
  it('handles BOM, quoted commas, doubled quotes, CRLF and embedded line breaks', () => {
    const text = '﻿name,notes\r\n"Smith, John","He said ""hi"""\r\n"Multi\nline",x\r\n';
    const { rows, lines, errors } = parseCsv(text);
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      ['name', 'notes'],
      ['Smith, John', 'He said "hi"'],
      ['Multi\nline', 'x'],
    ]);
    expect(lines).toEqual([1, 2, 3]);
  });

  it('skips blank lines, trims unquoted cells, keeps quoted spaces, handles no trailing newline and CR-only files', () => {
    expect(parseCsv('a,b\n\n 1 , " 2 "').rows).toEqual([['a', 'b'], ['1', ' 2 ']]);
    expect(parseCsv('a,b\r1,2\r').rows).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsv('a,b\n1,\n').rows).toEqual([['a', 'b'], ['1', '']]);
  });

  it('reports broken quoting with line numbers', () => {
    expect(parseCsv('a\nab"c\n').errors[0]).toMatch(/Line 2: unexpected quote/);
    expect(parseCsv('a\n"open\n').errors[0]).toMatch(/Line 2: a quoted field is never closed/);
    expect(parseCsv('a\n"x"y\n').errors[0]).toMatch(/Line 2: text after a closing quote/);
  });

  it('records are keyed by normalised headers', () => {
    const { headers, records } = parseCsvRecords('Full Name,Position\nAsha,mid\n');
    expect(headers).toEqual(['full_name', 'position']);
    expect(records).toEqual([{ line: 2, values: { full_name: 'Asha', position: 'mid' } }]);
  });

  it('toCsv quotes what needs quoting, neutralises formulas, and round-trips', () => {
    const csv = toCsv(['a', 'b'], [{ a: 'x, y', b: 'say "hi"' }, { a: '=SUM(A1)', b: -5 }]);
    expect(csv).toBe('a,b\r\n"x, y","say ""hi"""\r\n\'=SUM(A1),-5\r\n');
    expect(parseCsv(csv).rows[1]).toEqual(['x, y', 'say "hi"']);
  });
});

describe('teams.csv rules', () => {
  const headers = ['name', 'short_code', 'primary_color', 'secondary_color', 'captain_name', 'captain_email'];
  const rec = (line: number, v: Record<string, string>) => ({ line, values: v });

  it('accepts valid rows, normalises colours and derives slugs', () => {
    const r = checkTeams(
      headers,
      [
        rec(2, { name: 'Red Lions', short_code: 'RL', primary_color: '#E11', secondary_color: '000000', captain_name: 'Asha', captain_email: 'Asha@Club.com' }),
        rec(3, { name: 'Blue Sharks', short_code: '', primary_color: '#1d4ed8', secondary_color: '#ffffff', captain_name: '', captain_email: '' }),
      ],
      { existing: [] },
    );
    expect(r.errors).toEqual([]);
    expect(r.rows.map(x => [x.slug, x.primary_color, x.secondary_color, x.captain_email])).toEqual([
      ['rl', '#ee1111', '#000000', 'asha@club.com'],
      ['blue-sharks', '#1d4ed8', '#ffffff', null],
    ]);
  });

  it('rejects missing columns, duplicates, bad colours and orphan emails; imports nothing', () => {
    expect(checkTeams(['name'], [rec(2, { name: 'X' })], { existing: [] }).errors.map(e => e.field)).toEqual(['primary_color', 'secondary_color']);
    const r = checkTeams(
      headers,
      [
        rec(2, { name: 'Red Lions', primary_color: '#e11', secondary_color: '#000' }),
        rec(3, { name: 'red lions', primary_color: '#e11', secondary_color: '#000' }),
        rec(4, { name: 'Old Boys', primary_color: 'red', secondary_color: '#000' }),
        rec(5, { name: 'Emailers', primary_color: '#e11', secondary_color: '#000', captain_email: 'a@b.co' }),
        rec(6, { name: 'Taken', primary_color: '#e11', secondary_color: '#000', short_code: 'old' }),
      ],
      { existing: [{ name: 'Existing', slug: 'old' }] },
    );
    expect(r.rows).toEqual([]);
    expect(r.errors.map(e => [e.line, e.field])).toEqual([
      [3, 'name'],
      [4, 'primary_color'],
      [5, 'captain_email'],
      [6, 'short_code'],
    ]);
  });

  it('warns past max_teams and about unknown columns', () => {
    const r = checkTeams([...headers, 'logo'], [rec(2, { name: 'A', primary_color: '#111', secondary_color: '#222' })], {
      existing: [{ name: 'B', slug: 'b' }],
      maxTeams: 1,
    });
    expect(r.errors).toEqual([]);
    expect(r.warnings.map(w => w.message).join(' ')).toMatch(/Unknown column "logo".*max_teams/);
  });
});

describe('players.csv rules', () => {
  const headers = ['full_name', 'nickname', 'position', 'player_number', 'rating', 'registration_status', 'team', 'photo_url', 'notes', 'starting_bid'];
  const teams = [{ id: 't1', name: 'Red Lions', slug: 'rl', members: 9 }];
  const rec = (line: number, v: Record<string, string>) => ({ line, values: v });

  it('parses pool and pre-registered players; team by name or short code', () => {
    const r = checkPlayers(
      headers,
      [
        rec(2, { full_name: 'Asha K', position: 'mid', rating: '88', starting_bid: '120' }),
        rec(3, { full_name: 'Ben O', position: 'All Rounder', registration_status: 'pre_registered', team: 'RL', player_number: '7' }),
        rec(4, { full_name: 'Cy D', position: 'GK', registration_status: 'pre_registered', team: 'red lions' }),
      ],
      { teams: [{ ...teams[0], members: 0 }], existingNames: [], maxSquadSize: 10 },
    );
    expect(r.errors).toEqual([]);
    expect(r.rows.map(p => [p.position, p.rating, p.registration_status, p.team_id, p.starting_bid])).toEqual([
      ['MID', 88, 'auction_pool', null, 120],
      ['ALL_ROUNDER', 75, 'pre_registered', 't1', null],
      ['GK', 75, 'pre_registered', 't1', null],
    ]);
  });

  it('rejects bad enums, ranges, teams on pool players, unknown teams, full squads and bad photo URLs', () => {
    const r = checkPlayers(
      headers,
      [
        rec(2, { full_name: 'A', position: 'STRIKER' }),
        rec(3, { full_name: 'B', position: 'FWD', rating: '120' }),
        rec(4, { full_name: 'C', position: 'FWD', team: 'Red Lions' }),
        rec(5, { full_name: 'D', position: 'FWD', registration_status: 'pre_registered', team: 'Nobody' }),
        rec(6, { full_name: 'E', position: 'FWD', registration_status: 'pre_registered', team: 'rl' }),
        rec(7, { full_name: 'F', position: 'FWD', registration_status: 'pre_registered', team: 'rl' }),
        rec(8, { full_name: 'G', position: 'FWD', photo_url: 'javascript:alert(1)' }),
        rec(9, { full_name: 'H', position: 'FWD', registration_status: 'pre_registered', starting_bid: '50' }),
        rec(10, { full_name: '', position: 'FWD', registration_status: 'sold' }),
      ],
      { teams, existingNames: [], maxSquadSize: 10 },
    );
    expect(r.rows).toEqual([]);
    expect(r.errors.map(e => [e.line, e.field])).toEqual([
      [2, 'position'],
      [3, 'rating'],
      [4, 'team'],
      [5, 'team'],
      [7, 'team'],
      [8, 'photo_url'],
      [9, 'starting_bid'],
      [10, 'full_name'],
      [10, 'registration_status'],
    ]);
  });

  it('warns on duplicate names', () => {
    const r = checkPlayers(headers, [rec(2, { full_name: 'Asha K', position: 'MID' })], { teams, existingNames: ['asha k'] });
    expect(r.errors).toEqual([]);
    expect(r.warnings[0].message).toMatch(/more than once/);
  });

  it('normalisers', () => {
    expect(normalizeColor('#ABC')).toBe('#aabbcc');
    expect(normalizeColor('zzz')).toBeNull();
    expect(normalizePosition('all-rounder')).toBe('ALL_ROUNDER');
    expect(normalizePosition('keeper')).toBeNull();
  });
});

describe('sample templates in public/samples', () => {
  it('teams.csv then players.csv import cleanly into an empty tournament', async () => {
    const { readFileSync } = await import('node:fs');
    const read = (f: string) => readFileSync(new URL(`../../public/samples/${f}`, import.meta.url), 'utf8');
    const t = parseCsvRecords(read('teams.csv'));
    const teams = checkTeams(t.headers, t.records, { existing: [], maxTeams: 6 });
    expect(t.errors).toEqual([]);
    expect(teams.errors).toEqual([]);
    expect(teams.warnings).toEqual([]);
    expect(teams.rows.map(r => r.name)).toContain('Gold Coast, United');
    expect(teams.rows.filter(r => r.captain_name)).toHaveLength(3);

    const p = parseCsvRecords(read('players.csv'));
    const players = checkPlayers(p.headers, p.records, {
      teams: teams.rows.map((r, i) => ({ id: `t${i}`, name: r.name, slug: r.slug, members: 0 })),
      existingNames: [],
      maxSquadSize: 10,
    });
    expect(p.errors).toEqual([]);
    expect(players.errors).toEqual([]);
    expect(players.rows.filter(r => r.registration_status === 'auction_pool')).toHaveLength(6);
    expect(players.rows.filter(r => r.team_id)).toHaveLength(4);
  });
});
