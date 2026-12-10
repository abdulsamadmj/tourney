import { describe, expect, it } from 'vitest';
import { addRally, gameWinner, gamesLine, gamesWon, newScore, parseScore, pressure, rulesOf, server, undoRally, type BadmintonScore } from '../badminton';
import { nextRound, roundDone, stageForRound, type RoundMatch } from '../luckyLoser';

const play = (s: BadmintonScore, seq: string) => [...seq].reduce((x, c) => addRally(x, c === 'h' ? 'home' : 'away').score, s);

describe('badminton scoring', () => {
  it('wins a game at 21 by two, else at the cap', () => {
    const r = rulesOf({ best_of: 3, points_to_win: 21 });
    expect(r.cap).toBe(30);
    expect(gameWinner(21, 19, r)).toBe('home');
    expect(gameWinner(21, 20, r)).toBeNull();
    expect(gameWinner(29, 30, r)).toBe('away');
    expect(rulesOf({ best_of: 1, points_to_win: 11 }).cap).toBe(15);
  });

  it('plays a best of one to 11 with the server following the rally', () => {
    let s = newScore({ best_of: 1, points_to_win: 11 }, 'away');
    expect(server(s)).toBe('away');
    s = play(s, 'h');
    expect(server(s)).toBe('home');
    s = play(s, 'hhhhhhhhh');
    expect(pressure(s)).toEqual({ side: 'home', kind: 'match_point' });
    const r = addRally(s, 'home');
    expect(r.game_won).toMatchObject({ game: 1, side: 'home', home: 11, away: 0 });
    expect(r.match_won).toBe('home');
    expect(addRally(r.score, 'away').score).toBe(r.score);
  });

  it('moves to the next game and counts games', () => {
    let s = newScore({ best_of: 3, points_to_win: 11 }, 'home');
    s = play(s, 'a'.repeat(11));
    expect(gamesWon(s)).toEqual({ home: 0, away: 1 });
    expect(s.games).toHaveLength(2);
    expect(server(s)).toBe('away');
    expect(pressure(play(s, 'a'.repeat(10)))).toEqual({ side: 'away', kind: 'match_point' });
    expect(pressure(play(s, 'h'.repeat(10)))).toEqual({ side: 'home', kind: 'game_point' });
    s = play(s, 'h'.repeat(11) + 'a'.repeat(11));
    expect(s.winner).toBe('away');
    expect(gamesLine(s)).toBe('0-11, 11-0, 0-11');
  });

  it('undo takes a rally back across a game end and the replay is the truth', () => {
    let s = newScore({ best_of: 3, points_to_win: 11 }, 'home');
    s = play(s, 'h'.repeat(11));
    expect(s.games).toHaveLength(2);
    const back = undoRally(s);
    expect(back.games).toHaveLength(1);
    expect(back.games[0]).toEqual({ home: 10, away: 0, winner: null });
    expect(undoRally(newScore(null))).toMatchObject({ games: [{ home: 0, away: 0 }] });
    expect(parseScore(JSON.stringify(s))).toEqual(s);
  });
});

const M = (position: number, home: string | null, away: string | null, winner: string | null, hp = 0, ap = 0): RoundMatch => ({ id: `m${position}`, position, home, away, winner, home_points: hp, away_points: ap });

describe('lucky loser rounds', () => {
  it('a bye goes through and an even round takes no lucky loser', () => {
    const round = [M(0, 'a', 'b', 'a', 11, 3), M(1, 'c', 'd', 'd', 9, 11), M(2, 'e', 'f', 'e', 11, 5), M(3, 'g', null, null)];
    expect(roundDone(round)).toBe(true);
    expect(roundDone([M(0, 'a', 'b', null)])).toBe(false);
    const n = nextRound(round);
    expect(n.lucky).toEqual([]);
    expect(n.pairs).toEqual([['a', 'd'], ['e', 'g']]);
  });

  it('the closest defeat is the lucky loser, then the most points', () => {
    const n = nextRound([M(0, 'a', 'b', 'a', 11, 9), M(1, 'c', 'd', 'c', 11, 9), M(2, 'e', 'f', 'e', 11, 2), M(3, 'g', 'h', 'h', 8, 11), M(4, 'i', 'j', 'i', 11, 4)]);
    expect(n.lucky).toEqual(['b']);
    expect(n.pairs).toHaveLength(3);
  });

  it('pairs even winners straight and names the champion', () => {
    expect(nextRound([M(0, 'a', 'b', 'a'), M(1, 'c', 'd', 'c')]).pairs).toEqual([['a', 'c']]);
    expect(nextRound([M(0, 'a', 'b', 'b')]).champion).toBe('b');
    expect(stageForRound(1)).toBe('final');
    expect(stageForRound(2)).toBe('semi_final');
  });

  it('a lucky loser is not paired with the entry that beat them', () => {
    // winners a, d, e -> lucky c (lost 9-11 to d); d is last-but-one so it swaps.
    const n = nextRound([M(0, 'a', 'b', 'a', 11, 3), M(1, 'e', 'f', 'e', 11, 2), M(2, 'c', 'd', 'd', 9, 11)]);
    expect(n.entrants).toEqual(['a', 'd', 'e', 'c']);
    expect(n.pairs).toEqual([['a', 'd'], ['e', 'c']]);
  });
});
