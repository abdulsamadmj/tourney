/**
 * Match-day narration (src/lib/announcer/matchScript.ts + matchNarration.ts): score phrasing (the
 * leader first, "nil", "all"), own goals, the scorer's tally, names, kick-off with the lineups,
 * half time / full time summaries, the shoot-out, tournament moments, variety (no line repeats
 * within a few events) and priority (big moments are major lines, small ones never cut them).
 */
import { describe, expect, it } from 'vitest';
import type { LiveMatch, MatchEventRecord } from '@/lib/matchday/contract';
import {
  RecentPicker,
  defaultMatchScript,
  matchLine,
  resolveMatchScript,
  scoreCtx,
  scoreWords,
  spellDigits,
  type GoalCtx,
} from '@/lib/announcer/matchScript';
import { cleanNote, eventMoment, narrationFor, pensAfter, statusMoment, type NarrationNames } from '@/lib/announcer/matchNarration';
import { MOCK_LIVE_PLAYERS, mockMatchA, mockShootout, MATCH_A_SCRIPT, SHOOTOUT_STEPS } from '@/features/matchday/live/mock';
import { mockTeamsById } from '@/features/tournament/live/mock';

const NOW = Date.parse('2026-12-12T10:00:00Z');
const names: NarrationNames = { teams: mockTeamsById, players: MOCK_LIVE_PLAYERS };
const seq = (rng = 0.37) => {
  let x = rng;
  return () => {
    x = (x * 9301 + 49297) % 233280 / 233280;
    return x;
  };
};
/** The line for event #n (1-based) of the scripted match. */
const lineFor = (n: number, picker = new RecentPicker(seq())) => {
  const m = mockMatchA(n, NOW);
  const e = m.events[n - 1];
  return narrationFor({ kind: 'match_event', match: m, event: e }, defaultMatchScript, picker, names);
};
const idxOf = (kind: string, nth = 1) => {
  let k = 0;
  return MATCH_A_SCRIPT.findIndex(s => s[0] === kind && ++k === nth) + 1;
};

describe('score words', () => {
  it('says the higher number first, nil for zero, all for level', () => {
    expect(scoreWords(2, 1)).toBe('two-one');
    expect(scoreWords(1, 2)).toBe('two-one');
    expect(scoreWords(1, 0)).toBe('one-nil');
    expect(scoreWords(0, 3)).toBe('three-nil');
    expect(scoreWords(1, 1)).toBe('one-all');
    expect(scoreWords(0, 0)).toBe('nil-nil');
    expect(spellDigits('Semi-final 1')).toBe('Semi-final one');
  });

  it('scoreCtx: the leader is the team ahead whichever side it is', () => {
    const s = scoreCtx('Neon Strikers', 'Blue Thunder', 1, 2);
    expect(s.leader).toBe('Blue Thunder');
    expect(s.trailer).toBe('Neon Strikers');
    expect(s.score).toBe('two-one');
    expect(scoreCtx('A', 'B', 2, 2).level).toBe(true);
  });
});

describe('match events', () => {
  it('the opener names the scorer and the lead; the assist is credited', () => {
    const p = lineFor(idxOf('goal', 1))!;
    expect(p.kind).toBe('major');
    expect(p.line.text).toMatch(/Arjun/);
    expect(p.line.text).toMatch(/Neon Strikers (lead one-nil|strike first|break the deadlock)|first goal goes to Neon Strikers/);
    const ctx = eventMoment(names, mockMatchA(idxOf('goal', 1), NOW), mockMatchA(idxOf('goal', 1), NOW).events[idxOf('goal', 1) - 1])!.ctx as GoalCtx;
    expect(ctx.situation).toBe('opener');
    expect(ctx.assist).toBe('Rahul');
    expect(ctx.score).toBe('one-nil');
  });

  it('an equaliser is said as level, the away side credited', () => {
    const n = idxOf('goal', 2);
    const m = mockMatchA(n, NOW);
    const ctx = eventMoment(names, m, m.events[n - 1])!.ctx as GoalCtx;
    expect(ctx.team).toBe('Blue Thunder');
    expect(ctx.situation).toBe('level');
    expect(ctx.score).toBe('one-all');
    expect(lineFor(n)!.line.text).toMatch(/one-all/);
  });

  it('own goal: the unlucky player and the team that benefits, never a gendered pronoun', () => {
    const n = idxOf('own_goal');
    const m = mockMatchA(n, NOW);
    const x = eventMoment(names, m, m.events[n - 1])!;
    expect(x.moment).toBe('ownGoal');
    const ctx = x.ctx as GoalCtx;
    expect(ctx.team).toBe('Neon Strikers');
    expect(ctx.opponent).toBe('Blue Thunder');
    expect(ctx.scorer).toBe('Shafeeq');
    expect(ctx.tally).toBe(0);
    expect(ctx.score).toBe('two-one');
    for (const v of defaultMatchScript.ownGoal(ctx)) {
      expect(v).toMatch(/own goal|own net|own keeper|gift/i);
      expect(v).not.toMatch(/\b(his|her|he|she)\b/i);
      expect(v).toMatch(/Neon Strikers|two-one/);
    }
  });

  it("a second goal is the scorer's second of the day; the lead is extended, leader first", () => {
    const n = idxOf('goal', 3);
    const m = mockMatchA(n, NOW);
    const ctx = eventMoment(names, m, m.events[n - 1])!.ctx as GoalCtx;
    expect(ctx.tally).toBe(2);
    expect(ctx.situation).toBe('extend');
    expect(ctx.score).toBe('three-one');
    const all = defaultMatchScript.goal(ctx).join(' / ');
    expect(all).toMatch(/Arjun's second of the day|Arjun again|Arjun with a second|Two for Arjun/);
    expect(all).toMatch(/three-one/);
  });

  it('a reply keeps the leader first: "Neon Strikers still lead three-two"', () => {
    const n = idxOf('penalty_goal');
    const m = mockMatchA(n, NOW);
    const x = eventMoment(names, m, m.events[n - 1])!;
    expect(x.moment).toBe('penaltyGoal');
    const ctx = x.ctx as GoalCtx;
    expect(ctx.situation).toBe('reply');
    expect(ctx.leader).toBe('Neon Strikers');
    expect(ctx.score).toBe('three-two');
    expect(ctx.tally).toBe(2);
  });

  it('hat-tricks and later goals', () => {
    const base = scoreCtx('Neon Strikers', 'Blue Thunder', 4, 0);
    const g = (tally: number): GoalCtx => ({ ...base, team: 'Neon Strikers', opponent: 'Blue Thunder', scorer: 'Arjun', assist: null, tally, situation: 'extend', minute: 30, late: false });
    expect(defaultMatchScript.goal(g(3)).every(v => /hat-trick/i.test(v))).toBe(true);
    expect(defaultMatchScript.goal(g(4)).every(v => /four for Arjun/.test(v))).toBe(true);
  });

  it('cards, subs and small events: names, team, and minor lines are timer lines', () => {
    const y = lineFor(idxOf('yellow_card'))!;
    expect(y.kind).toBe('timer');
    expect(y.line.text).toMatch(/Kiran/);
    const sub = lineFor(idxOf('substitution'))!;
    expect(sub.line.text).toMatch(/Aswin/);
    expect(sub.line.text).toMatch(/Nikhil/);
    const second = lineFor(idxOf('second_yellow'))!;
    expect(second.kind).toBe('major');
    expect(second.line.text).toMatch(/Kiran/);
    for (const k of ['save', 'chance', 'woodwork', 'corner', 'foul', 'offside', 'injury'] as const) expect(lineFor(idxOf(k))!.kind).toBe('timer');
    expect(lineFor(idxOf('penalty_miss'))!.kind).toBe('major');
  });

  it('custom notes are read as written (cleaned)', () => {
    const p = lineFor(idxOf('custom'))!;
    expect(p.line.text).toBe('Drinks break: it is hot out there on Turf 1');
    expect(cleanNote('  a | b  ')).toBe('a b');
    expect(cleanNote('x'.repeat(300))!.length).toBeLessThanOrEqual(160);
  });

  it('kick-off mentions the lineups (captains); half time and full time summarise', () => {
    const k = lineFor(1, new RecentPicker(() => 0))!;
    expect(k.kind).toBe('major');
    expect(k.line.text).toMatch(/Neon Strikers/);
    expect(k.line.text).toMatch(/Blue Thunder/);
    const m1 = mockMatchA(1, NOW);
    const ctx = eventMoment(names, m1, m1.events[0])!.ctx as { homeCaptain: string; awayCaptain: string; lineups: boolean; stage: string };
    expect(ctx).toMatchObject({ homeCaptain: 'Arjun', awayCaptain: 'Adil', lineups: true, stage: 'Group B' });
    expect(defaultMatchScript.kickoff(ctx as never).some(v => /Arjun captains Neon Strikers/.test(v))).toBe(true);

    const ht = lineFor(idxOf('half_time'))!;
    expect(ht.line.text).toMatch(/one-all|Level|All square/i);
    const second = lineFor(idxOf('kickoff', 2))!;
    expect(second.line.moment).toBe('secondHalf');

    const ft = lineFor(idxOf('full_time'))!;
    expect(ft.line.moment).toBe('fullTime');
    expect(ft.line.text).toMatch(/Neon Strikers/);
    expect(ft.line.text).toMatch(/three-two/);
  });

  it('status changes without an event narrate too', () => {
    const m = { ...mockMatchA(idxOf('half_time'), NOW) };
    expect(statusMoment(names, m, 'half_time')!.moment).toBe('halfTime');
    expect(statusMoment(names, m, 'live', 'half_time')!.moment).toBe('secondHalf');
    expect(statusMoment(names, mockMatchA(MATCH_A_SCRIPT.length, NOW), 'completed')!.moment).toBe('fullTime');
  });

  it('shoot-out: kick by kick with the running pens; full time names the winner on penalties', () => {
    const picker = new RecentPicker(seq());
    for (let n = 2; n < SHOOTOUT_STEPS; n++) {
      const m = mockShootout(n, NOW);
      const e = m.events[n - 1];
      const p = narrationFor({ kind: 'match_event', match: m, event: e }, defaultMatchScript, picker, names)!;
      expect(p.line.moment).toBe('shootoutKick');
      const pens = pensAfter(m, e);
      expect(p.line.text.toLowerCase()).toContain(scoreWords(pens.home, pens.away));
    }
    const end = mockShootout(SHOOTOUT_STEPS, NOW);
    const ft = narrationFor({ kind: 'match_event', match: end, event: end.events[SHOOTOUT_STEPS - 1] }, defaultMatchScript, picker, names)!;
    expect(ft.line.text).toMatch(/Neon Strikers/);
    expect(ft.line.text).toMatch(/penalties|shoot-out|from the spot/);
    expect(ft.line.text).toMatch(/three-two/);
  });
});

describe('tournament moments', () => {
  const picker = new RecentPicker(seq());
  it('draw picks, fixtures, the knockout stage, champions', () => {
    const d = narrationFor({ kind: 'draw_pick', team_id: 'tm-red', slot: 'Group A' }, defaultMatchScript, picker, names)!;
    expect(d.line.text).toMatch(/Red Titans/);
    expect(d.line.text).toMatch(/Group A/);
    const k = narrationFor({ kind: 'draw_pick', team_id: 'tm-red', slot: 'Semi-final 1' }, defaultMatchScript, picker, names)!;
    expect(k.line.text).toMatch(/Semi-final one/i);
    const f = narrationFor({ kind: 'fixtures_list', count: 12, knockout: false, first: { home_team_id: 'tm-red', away_team_id: 'tm-cal' } }, defaultMatchScript, picker, names)!;
    expect(f.line.text).toMatch(/fixture/i);
    const ko = narrationFor({ kind: 'knockout_start', round: 'semi-finals', ties: [{ home_team_id: 'tm-red', away_team_id: 'tm-neon' }] }, defaultMatchScript, picker, names)!;
    expect(ko.line.text).toMatch(/knockout|semi-finals|Win or go home/i);
    const c = narrationFor({ kind: 'champions', team_id: 'tm-neon' }, defaultMatchScript, picker, names)!;
    expect(c.line.text).toMatch(/Neon Strikers/);
    expect(c.line.text).toMatch(/[Cc]hampions/);
    expect(c.kind).toBe('major');
  });
});

describe('variety and safety', () => {
  it('no goal line repeats within the last three goals', () => {
    const picker = new RecentPicker(seq(0.11));
    const base = scoreCtx('Neon Strikers', 'Blue Thunder', 1, 0);
    const ctx: GoalCtx = { ...base, team: 'Neon Strikers', opponent: 'Blue Thunder', scorer: 'Arjun', assist: null, tally: 1, situation: 'opener', minute: 5, late: false };
    const said: string[] = [];
    for (let i = 0; i < 24; i++) said.push(matchLine(defaultMatchScript, picker, 'goal', ctx)!.text);
    for (let i = 3; i < said.length; i++) expect(said.slice(i - 3, i)).not.toContain(said[i]);
  });

  it('the whole scripted match never says the same line twice in a row of eight', () => {
    const picker = new RecentPicker(seq(0.5));
    const lines: string[] = [];
    for (let n = 1; n <= MATCH_A_SCRIPT.length; n++) lines.push(lineFor(n, picker)!.line.text);
    for (let i = 1; i < lines.length; i++) expect(lines.slice(Math.max(0, i - 8), i)).not.toContain(lines[i]);
  });

  it('every line: one "!" per part at most, no gendered pronouns, no digits', () => {
    const picker = new RecentPicker(seq(0.7));
    for (let n = 1; n <= MATCH_A_SCRIPT.length; n++) {
      for (let r = 0; r < 4; r++) {
        const p = lineFor(n, picker)!;
        if (p.line.moment === 'custom') continue;
        for (const part of p.line.parts) expect((part.match(/!/g) ?? []).length).toBeLessThanOrEqual(1);
        expect(p.line.text).not.toMatch(/\b(he|she|his|her|him)\b/i);
        expect(p.line.text).not.toMatch(/\d/);
      }
    }
  });

  it('a theme override replaces a moment; a throwing override falls back', () => {
    const s = resolveMatchScript({ champions: c => [`${c.team}, champions of the turf!`], goal: () => { throw new Error('x'); } });
    const picker = new RecentPicker(seq());
    expect(matchLine(s, picker, 'champions', { team: 'Neon Strikers' })!.text).toBe('Neon Strikers, champions of the turf!');
    const base = scoreCtx('A', 'B', 1, 0);
    expect(matchLine(s, picker, 'goal', { ...base, team: 'A', opponent: 'B', scorer: null, assist: null, tally: 0, situation: 'opener', minute: 3, late: false })!.text).toMatch(/A/);
  });

  it('unknown players fall back to the team', () => {
    const m: LiveMatch = mockMatchA(idxOf('goal', 1), NOW);
    const e: MatchEventRecord = { ...m.events[idxOf('goal', 1) - 1], player_id: 'p-nobody', assist_player_id: null };
    const p = narrationFor({ kind: 'match_event', match: { ...m, events: m.events.map(x => (x.id === e.id ? e : x)) }, event: e }, defaultMatchScript, new RecentPicker(seq()), names)!;
    expect(p.line.text).toMatch(/Neon Strikers/);
    expect(p.line.text).not.toMatch(/undefined|null/);
  });
});
