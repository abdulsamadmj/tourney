/**
 * Match days (src/lib/tournament/format/schedule.ts): the whole tournament planned into the
 * windows the admin allots. Owner: 13 Dec, 18:00-22:00 IST, 2 x 4 -> semis -> losers' final +
 * final, 10-minute matches, 1 pitch, breaks fitted to the time.
 */
import { describe, expect, it } from 'vitest';
import { OWNER_FORMAT, planTournament, planSummary, venueTime, type FormatConfig, type PlannedMatch } from '@/lib/tournament/format';

const IST = 330;
const owner = (schedule: Partial<FormatConfig['schedule']> = {}): FormatConfig => ({
  ...OWNER_FORMAT,
  schedule: { ...OWNER_FORMAT.schedule, matchMinutes: 10, pitches: 1, utcOffsetMinutes: IST, breakMode: 'fit', days: [{ date: '2026-12-13', start: '18:00', end: '22:00' }], ...schedule },
});
// The schedule in 24-hour terms (venueTime shows the 12-hour clock: "6:00 PM").
const to24 = (t: string) => {
  const m = /^(\d{1,2}):(\d{2}) (AM|PM)$/.exec(t);
  if (!m) return t;
  const h = (Number(m[1]) % 12) + (m[3] === 'PM' ? 12 : 0);
  return `${String(h).padStart(2, '0')}:${m[2]}`;
};
const local = (iso: string) => to24(venueTime(iso, IST).time);
const min = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 60_000;
const teamsOf = (m: PlannedMatch) => [m.home_team_id, m.away_team_id];

describe('match days: the owner plan', () => {
  const f = owner();
  const plan = planTournament({ format: f, teamCount: 8 });
  const all = [...plan.group, ...plan.knockout];

  it('16 matches from 18:00, the final ends by 22:00, losers’ final before the final', () => {
    expect(plan.ok).toBe(true);
    expect(plan.problem).toBeNull();
    expect(plan.group).toHaveLength(12);
    expect(plan.knockout.map(m => m.code)).toEqual(['SF1', 'SF2', '3P', 'F']);
    expect(local(plan.group[0].scheduled_at)).toBe('18:00');
    const final = plan.knockout.find(m => m.code === 'F')!;
    expect(Date.parse(final.scheduled_at) + 10 * 60_000).toBeLessThanOrEqual(Date.parse('2026-12-13T22:00:00+05:30'));
    expect(Date.parse(plan.knockout.find(m => m.code === '3P')!.scheduled_at)).toBeLessThan(Date.parse(final.scheduled_at));
    // fit: the largest whole-minute break; one more would not fit.
    expect(plan.breakMinutes).toBe(3);
    expect(planTournament({ format: owner({ breakMode: 'fixed', breakMinutes: 4 }), teamCount: 8 }).ok).toBe(false);
    expect(all.map(m => local(m.scheduled_at))).toEqual([
      '18:00', '18:13', '18:26', '18:39', '18:52', '19:05', '19:18', '19:31', '19:44', '19:57', '20:10', '20:23',
      '20:48', '21:01', '21:27', '21:40',
    ]);
    expect(planSummary(plan, f)).toBe('16 matches · 10 min · 3 min breaks · Sun 13 Dec 6:00 PM–9:50 PM');
  });

  it('the knockout gap is kept after the last group match', () => {
    const lastGroupEnd = new Date(Date.parse(plan.group[plan.group.length - 1].scheduled_at) + 10 * 60_000).toISOString();
    expect(min(lastGroupEnd, plan.knockout[0].scheduled_at)).toBeGreaterThanOrEqual(15);
    const wide = planTournament({ format: owner({ knockoutGapMinutes: 30 }), teamCount: 8 });
    const end = new Date(Date.parse(wide.group[11].scheduled_at) + 10 * 60_000).toISOString();
    expect(min(end, wide.knockout[0].scheduled_at)).toBeGreaterThanOrEqual(30);
    expect(wide.ok).toBe(true);
  });

  it('nobody plays back to back (group stage alternates the groups; a rest slot before the losers’ final)', () => {
    const slotsOf = new Map<string, number[]>();
    plan.group.forEach((m, i) => teamsOf(m).forEach(t => slotsOf.set(t!, [...(slotsOf.get(t!) ?? []), i])));
    for (const s of slotsOf.values()) for (let i = 1; i < s.length; i++) expect(s[i] - s[i - 1]).toBeGreaterThan(1);
    // SF2's loser plays the losers' final: more than one match length + break apart.
    expect(min(plan.knockout[1].scheduled_at, plan.knockout[2].scheduled_at)).toBeGreaterThan(10 + plan.breakMinutes);
  });

  it('the same plan whatever the team ids (group fixtures at the group draw, knockout at the knockout draw)', () => {
    const groups = ['A', 'B'].map((n, gi) => ({ id: `grp${gi}`, name: `Group ${n}`, teams: [1, 2, 3, 4].map(p => ({ team_id: `t-${n}-${p}`, position: p })) }));
    const real = planTournament({ format: f, groups, teamCount: 8 });
    expect(real.group.map(m => [m.code, m.scheduled_at])).toEqual(plan.group.map(m => [m.code, m.scheduled_at]));
    expect(real.knockout.map(m => [m.code, m.scheduled_at])).toEqual(plan.knockout.map(m => [m.code, m.scheduled_at]));
  });
});

describe('match days: other plans', () => {
  it('fixed breaks', () => {
    const plan = planTournament({ format: owner({ breakMode: 'fixed', breakMinutes: 2 }), teamCount: 8 });
    expect(plan.ok).toBe(true);
    expect(plan.breakMinutes).toBe(2);
    expect(plan.group.slice(0, 3).map(m => local(m.scheduled_at))).toEqual(['18:00', '18:12', '18:24']);
  });

  it('two pitches: two matches a slot, still nobody back to back', () => {
    const plan = planTournament({ format: owner({ pitches: 2, pitchNames: ['North', 'South'] }), teamCount: 8 });
    expect(plan.ok).toBe(true);
    const kicks = plan.group.map(m => m.scheduled_at);
    expect(new Set(kicks).size).toBe(6);
    expect(new Set(plan.group.map(m => m.venue))).toEqual(new Set(['North', 'South']));
    expect(plan.breakMinutes).toBeGreaterThan(3);
    const end = Date.parse(plan.knockout.find(m => m.code === 'F')!.scheduled_at) + 10 * 60_000;
    expect(end).toBeLessThanOrEqual(Date.parse('2026-12-13T22:00:00+05:30'));
  });

  it('several days: day 1 fills first, no match runs past a day’s end', () => {
    const days = [
      { date: '2026-12-13', start: '18:00', end: '19:00' },
      { date: '2026-12-14', start: '18:00', end: '22:00' },
    ];
    const plan = planTournament({ format: owner({ days, breakMode: 'fixed', breakMinutes: 5 }), teamCount: 8 });
    expect(plan.ok).toBe(true);
    const all = [...plan.group, ...plan.knockout];
    const day1 = all.filter(m => venueTime(m.scheduled_at, IST).day === 'Sun 13 Dec');
    expect(day1.map(m => local(m.scheduled_at))).toEqual(['18:00', '18:15', '18:30', '18:45']);
    expect(local(all[4].scheduled_at)).toBe('18:00');
    expect(venueTime(all[4].scheduled_at, IST).day).toBe('Mon 14 Dec');
    for (const m of all) {
      const end = Date.parse(m.scheduled_at) + 10 * 60_000;
      const w = days.find(d => venueTime(m.scheduled_at, IST).day.includes(String(Number(d.date.slice(8)))))!;
      expect(end).toBeLessThanOrEqual(Date.parse(`${w.date}T${w.end}:00+05:30`));
    }
    expect(plan.used).toHaveLength(2);
    expect(planSummary(plan, owner({ days, breakMode: 'fixed', breakMinutes: 5 }))).toMatch(/^16 matches · 10 min · 5 min breaks · Sun 13 Dec 6:00 PM–6:55 PM · Mon 14 Dec 6:00 PM–/);
  });

  it('does not fit: a clear problem, the matches run on after the window', () => {
    const plan = planTournament({ format: owner({ days: [{ date: '2026-12-13', start: '18:00', end: '20:00' }] }), teamCount: 8 });
    expect(plan.ok).toBe(false);
    expect(plan.breakMinutes).toBe(0);
    expect(plan.problem).toBe('16 matches × 10 min need 170 min + 15 min knockout gap; the window is 120 min — add a pitch, a day, or shorten matches.');
    expect(plan.knockout).toHaveLength(4);
  });

  it('fixed breaks that do not fit say so too', () => {
    const plan = planTournament({ format: owner({ breakMode: 'fixed', breakMinutes: 10 }), teamCount: 8 });
    expect(plan.ok).toBe(false);
    expect(plan.problem).toContain('150 min of breaks');
  });

  it('league and straight knockout', () => {
    const league = planTournament({ format: { ...owner(), type: 'league' }, teamCount: 6 });
    expect(league.group).toHaveLength(15);
    expect(league.knockout).toHaveLength(0);
    expect(league.gapMinutes).toBe(0);
    expect(local(league.group[0].scheduled_at)).toBe('18:00');
    const ko = planTournament({ format: { ...owner(), type: 'knockout' }, teamCount: 8 });
    expect(ko.knockout.map(m => m.code)).toEqual(['QF1', 'QF2', 'QF3', 'QF4', 'SF1', 'SF2', '3P', 'F']);
    expect(local(ko.knockout[0].scheduled_at)).toBe('18:00');
  });

  it('without match days nothing is planned (the classic schedule stays)', () => {
    const plan = planTournament({ format: OWNER_FORMAT, teamCount: 8 });
    expect(plan.ok).toBe(false);
    expect(plan.problem).toBeNull();
  });

  it('bad match days are a problem', () => {
    expect(planTournament({ format: owner({ days: [{ date: '2026-12-13', start: '22:00', end: '18:00' }] }), teamCount: 8 }).problem).toMatch(/end must be after the start/);
  });
});
