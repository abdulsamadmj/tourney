import { describe, expect, it } from 'vitest';
import { checkLineupInput, coord, isLineupLocked, lineupForSquad, lineupKey, LINEUP_SHAPE_MAX } from '../lineup';

const squad = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'];
const rules = { squad, maxStarters: 5 };
const spot = (player_id: string, x = 0.5, y = 0.5) => ({ player_id, x, y });

describe('checkLineupInput', () => {
  it('accepts any placement, fewer starters than players on the field, and normalises', () => {
    const r = checkLineupInput({ starters: [spot('p1', -1, 7), spot('p2', 0.123456, 0.5)], bench: ['p3'], captain_player_id: 'p3', shape: '  2   1 ' }, rules);
    expect(r).toEqual({
      ok: true,
      value: { starters: [spot('p1', 0, 1), spot('p2', 0.1235, 0.5)], bench: ['p3'], captain_player_id: 'p3', shape: '2 1' },
    });
  });

  it('treats missing lists and fields as empty, and "" as no captain / shape', () => {
    expect(checkLineupInput({}, rules)).toEqual({ ok: true, value: { starters: [], bench: [], captain_player_id: null, shape: null } });
    expect(checkLineupInput({ captain_player_id: '', shape: '   ' }, rules)).toMatchObject({ ok: true, value: { captain_player_id: null, shape: null } });
  });

  it('allows exactly players_on_field starters, refuses one more', () => {
    expect(checkLineupInput({ starters: squad.slice(0, 5).map(p => spot(p)) }, rules).ok).toBe(true);
    expect(checkLineupInput({ starters: squad.slice(0, 6).map(p => spot(p)) }, rules)).toMatchObject({ ok: false, error: { status: 422, code: 'too_many_starters' } });
  });

  it('refuses duplicates across starters and bench', () => {
    expect(checkLineupInput({ starters: [spot('p1')], bench: ['p1'] }, rules)).toMatchObject({ ok: false, error: { status: 400, code: 'duplicate_player', field: 'p1' } });
    expect(checkLineupInput({ bench: ['p2', 'p2'] }, rules)).toMatchObject({ ok: false, error: { code: 'duplicate_player' } });
  });

  it('refuses players outside the squad', () => {
    expect(checkLineupInput({ bench: ['stranger'] }, rules)).toMatchObject({ ok: false, error: { status: 422, code: 'not_in_squad', field: 'stranger' } });
  });

  it('needs the captain in the lineup', () => {
    expect(checkLineupInput({ starters: [spot('p1')], captain_player_id: 'p2' }, rules)).toMatchObject({ ok: false, error: { code: 'captain_not_in_lineup' } });
  });

  it('refuses malformed bodies with 400', () => {
    for (const body of [null, [], 'x', { starters: {} }, { bench: 'p1' }, { starters: [null] }, { starters: [{ player_id: 'p1', x: '1', y: 0 }] }, { starters: [{ player_id: 'p1', x: NaN, y: 0 }] }, { starters: [{ player_id: 'bad id!', x: 0, y: 0 }] }, { bench: [3] }, { captain_player_id: 5 }, { shape: 7 }, { shape: 'x'.repeat(LINEUP_SHAPE_MAX + 1) }]) {
      const r = checkLineupInput(body, rules);
      expect(r.ok, JSON.stringify(body)).toBe(false);
      if (!r.ok) expect(r.error.status, JSON.stringify(body)).toBe(400);
    }
  });
});

describe('helpers', () => {
  it('coord clamps and rounds', () => {
    expect([coord(-0.2), coord(1.5), coord(0.33333)]).toEqual([0, 1, 0.3333]);
  });

  it('lineupForSquad drops players who left and a captain who left', () => {
    const l = { starters: [spot('p1'), spot('gone')], bench: ['p2', 'gone2'], captain_player_id: 'gone', shape: null };
    expect(lineupForSquad(l, ['p1', 'p2'])).toEqual({ starters: [spot('p1')], bench: ['p2'], captain_player_id: null, shape: null });
  });

  it('lineupKey ignores float noise and blank shapes', () => {
    const a = { starters: [spot('p1', 0.1, 0.2)], bench: [], captain_player_id: null, shape: '' };
    const b = { starters: [spot('p1', 0.100001, 0.2)], bench: [], captain_player_id: null, shape: null };
    expect(lineupKey(a)).toBe(lineupKey(b));
    expect(lineupKey(a)).not.toBe(lineupKey({ ...b, bench: ['p2'] }));
  });

  it('locks completed and cancelled matches only', () => {
    expect(['scheduled', 'live', 'postponed', 'completed', 'cancelled', null].map(s => isLineupLocked(s))).toEqual([false, false, false, true, true, false]);
  });
});
