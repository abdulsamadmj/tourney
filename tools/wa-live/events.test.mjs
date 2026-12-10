import { test } from 'node:test';
import assert from 'node:assert/strict';
import { announcements, eventAnnouncement, nextScheduled, scoreAfter, roundLabel, categoryOfMatch, roundOfMatch, BM_UP_NEXT_LEAD_MIN } from './events.mjs';
import { clipParam } from './render.mjs';

const teams = [
  { id: 'H', name: 'Mavericks FC', primary_color: '#e11d48', logo_url: null, members: [{ player: { id: 'p1', full_name: 'Aibel Thomas' } }] },
  { id: 'A', name: 'Switch FC', primary_color: '#2563eb', logo_url: 'https://x/logo.png', members: [{ player: { id: 'p2', full_name: 'Rahul K', nickname: 'Rahu' } }] },
];
const ev = (id, kind, team_id, at, extra = {}) => ({ id, kind, team_id, created_at: `2026-12-13T12:${String(at).padStart(2, '0')}:00Z`, minute: at, period: 1, player_id: null, ...extra });
const match = events => ({ match_id: 'm1', code: 'G-A-1', stage: 'group', home_team_id: 'H', away_team_id: 'A', home_pens: null, away_pens: null, venue: 'Turf 1', events });

test('running score counts goals in order (own goals for the credited team; shoot-out kicks are not goals)', () => {
  const m = match([ev('k', 'kickoff', null, 0), ev('g1', 'goal', 'H', 2), ev('og', 'own_goal', 'A', 3), ev('s', 'shootout_kick', 'H', 9), ev('g2', 'goal', 'H', 5)]);
  assert.deepEqual(scoreAfter(m, 'g1'), { home: 1, away: 0 });
  assert.deepEqual(scoreAfter(m, 'og'), { home: 1, away: 1 });
  assert.deepEqual(scoreAfter(m, 'g2'), { home: 2, away: 1 });
});

test('a goal: headline, scorer by name, score after it, caption and narration', () => {
  const m = match([ev('g1', 'goal', 'A', 7, { player_id: 'p2' })]);
  const a = eventAnnouncement(m, m.events[0], teams);
  assert.equal(a.kind, 'goal');
  assert.equal(a.key, 'ev:g1');
  assert.deepEqual(a.score, { home: 0, away: 1 });
  assert.match(a.caption, /GOAL! Mavericks FC 0–1 Switch FC · Rahu 7' \(Group A\)/);
  assert.match(a.speech, /Goal for Switch FC! Scored by Rahu\./);
});

test('fouls and corners stay off the group; full time names the winner and the penalties', () => {
  const m = { ...match([ev('f', 'foul', 'H', 3), ev('g', 'goal', 'H', 4), ev('g2', 'goal', 'A', 6), ev('ft', 'full_time', null, 10)]), home_pens: 4, away_pens: 3, winner_team_id: 'H' };
  assert.equal(eventAnnouncement(m, m.events[0], teams), null);
  const ft = eventAnnouncement(m, m.events[3], teams);
  assert.equal(ft.kind, 'full_time');
  assert.match(ft.caption, /Full time: Mavericks FC 1–1 Switch FC \(4–3 on penalties\) · Mavericks FC win/);
});

test('the second-half kick-off is its own post', () => {
  const m = match([ev('k2', 'kickoff', null, 5, { period: 2 })]);
  assert.equal(eventAnnouncement(m, m.events[0], teams).kind, 'second_half');
});

test('stage changes: knockouts set and champions, only between two polls', () => {
  const matches = [
    { code: 'SF1', stage: 'semi_final', home_team_id: 'H', away_team_id: 'A' },
    { code: 'F', stage: 'final', home_team_id: 'H', away_team_id: 'A', winner_team_id: 'A' },
  ];
  assert.equal(announcements(null, { stage: 'knockout', liveMatches: [], matches }, teams).length, 0);
  const ko = announcements({ stage: 'group_stage' }, { stage: 'knockout', liveMatches: [], matches }, teams);
  assert.deepEqual(ko.map(a => a.key), ['stage:knockout']);
  assert.match(ko[0].caption, /Semi-final 1: Mavericks FC v Switch FC/);
  const champ = announcements({ stage: 'knockout' }, { stage: 'completed', liveMatches: [], matches }, teams);
  assert.match(champ[0].caption, /Switch FC are the champions/);
});

test('the clip each post records: the event moment, the knockout reveal, the champions', () => {
  assert.equal(clipParam({ key: 'ev:g1', matchId: 'm1' }), 'ev:m1:g1');
  assert.equal(clipParam({ key: 'stage:knockout' }), 'stage:knockout');
  assert.equal(clipParam({ key: 'stage:completed' }), 'stage:completed');
  assert.equal(clipParam({ key: 'ev:g1' }), null);
});

test('a yellow card is posted, with the player and the team', () => {
  const m = match([ev('y1', 'yellow_card', 'A', 9, { player_id: 'p2' })]);
  const a = eventAnnouncement(m, m.events[0], teams);
  assert.equal(a.kind, 'yellow');
  assert.match(a.caption, /Yellow card: Rahu \(Switch FC\) 9'/);
});

test('up next: after a full time, and ahead of the first kick-off when nothing is on', () => {
  const now = Date.parse('2026-12-13T12:20:00Z');
  const sched = [
    { id: 'n2', code: 'G-A-2', stage: 'group', status: 'scheduled', home_team_id: 'A', away_team_id: 'H', scheduled_at: '2026-12-13T12:45:00Z', venue: 'Turf 1' },
    { id: 'n1', code: 'G-A-1', stage: 'group', status: 'scheduled', home_team_id: 'H', away_team_id: 'A', scheduled_at: '2026-12-13T12:30:00Z', venue: 'Turf 1' },
    { id: 'sf', code: 'SF1', stage: 'semi_final', status: 'scheduled', home_team_id: null, away_team_id: null, scheduled_at: '2026-12-13T12:00:00Z', venue: 'Turf 1' },
  ];
  assert.equal(nextScheduled(sched).id, 'n1');
  // 10 minutes before the first kick-off, nothing live: posted
  const early = announcements({ stage: 'group_stage' }, { stage: 'group_stage', liveMatches: [], matches: sched }, teams, now);
  const up = early.find(a => a.kind === 'up_next');
  assert.equal(up.key, 'next:n1');
  assert.match(up.caption, /Up next: Mavericks FC v Switch FC · \d{1,2}:\d\d [AP]M \(.+\) · Turf 1 \(Group A\)/);
  // an hour before: not yet
  assert.equal(announcements(null, { liveMatches: [], matches: sched }, teams, now - 3600_000).some(a => a.kind === 'up_next'), false);
  // right after a full time: the next match, whatever the time
  const ft = match([ev('k', 'kickoff', null, 1), ev('f', 'full_time', null, 20)]);
  const after = announcements(null, { liveMatches: [ft], matches: sched.slice(0, 1) }, teams, now - 3600_000);
  assert.deepEqual(after.map(a => a.kind).slice(-2), ['full_time', 'up_next']);
});

test('up next waits while a match is in play (a finished one stays on the feed for minutes)', () => {
  const sched = [{ id: 'n3', code: 'G-B-2', stage: 'group', status: 'scheduled', home_team_id: 'H', away_team_id: 'A', scheduled_at: '2026-12-13T13:00:00Z', venue: 'Turf 1' }];
  const ended = { ...match([ev('f', 'full_time', null, 20)]), status: 'completed' };
  const playing = { ...match([ev('k2', 'kickoff', null, 1)]), match_id: 'm2', status: 'live' };
  const a = announcements(null, { liveMatches: [ended, playing], matches: sched }, teams, Date.parse('2026-12-13T12:50:00Z'));
  assert.equal(a.some(x => x.kind === 'up_next'), false);
});

/* ------------------------------------------------------------------ badminton (fake data) */

const bmTeams = [
  { id: 'e1', name: 'Asha Menon', members: [] },
  { id: 'e2', name: 'Bindu Raj', members: [] },
  { id: 'e3', name: 'Chitra K', members: [] },
  { id: 'e4', name: 'Devi S', members: [] },
  { id: 'x1', name: 'Arun / Beena', members: [] },
  { id: 'x2', name: 'Cyril / Dona', members: [] },
];
const categories = [
  { id: 'WS', name: "Women's Singles", doubles: false },
  { id: 'XD', name: 'Mixed Doubles', doubles: true },
];
const T = hhmm => `2026-12-13T${hhmm}:00.000Z`;
/** A compact match (the flow's matches list). */
const cm = (id, code, home, away, extra = {}) => {
  const [cat, r] = code.split('-');
  return { id, code, category: cat, round: Number(r.slice(1)), stage: 'quarter_final', status: 'scheduled', home_team_id: home, away_team_id: away, home_score: 0, away_score: 0, winner_team_id: null, venue: 'Court 1', scheduled_at: T('04:00'), match_number: 1, ...extra };
};
const bmEv = (id, kind, at, data = null) => ({ id, kind, team_id: null, created_at: T(at), minute: 0, period: null, player_id: null, data });
/** A live badminton match (the live-matches feed). */
const lm = (id, code, home, away, events, extra = {}) => ({ match_id: id, code, category: code.split('-')[0], status: 'live', home_team_id: home, away_team_id: away, home_score: 0, away_score: 0, venue: 'Court 1', events, ...extra });
const poll = (liveMatches, matches, extra = {}) => ({ sport: 'badminton', name: 'SpaceBar Badminton', categories, stage: 'knockout', liveMatches, matches, ...extra });
const round1 = [cm('w1', 'WS-R1-1', 'e1', 'e2'), cm('w2', 'WS-R1-2', 'e3', 'e4', { venue: 'Court 2' })];

test('badminton helpers: category and round from the columns or the code, round labels', () => {
  assert.equal(categoryOfMatch({ code: 'MS-R2-3' }), 'MS');
  assert.equal(roundOfMatch({ code: 'MS-R2-3' }), 2);
  assert.equal(roundOfMatch({ code: 'MS-R2-3', round: 4 }), 4);
  assert.deepEqual([roundLabel(1, 10), roundLabel(2, 4), roundLabel(3, 2), roundLabel(4, 1)], ['Round 1', 'Quarter-finals', 'Semi-finals', 'Final']);
});

test('badminton match start: the court, the category and round, the time; the clip is the event', () => {
  const m = lm('w1', 'WS-R1-1', 'e1', 'e2', [bmEv('k1', 'kickoff', '04:02')]);
  const [a] = announcements(null, poll([m], round1), bmTeams, Date.parse(T('04:02')));
  assert.equal(a.kind, 'bm_start');
  assert.equal(a.key, 'ev:k1');
  assert.match(a.caption, /^🏸 Now on Court 1: Asha Menon v Bindu Raj · Women's Singles, Semi-finals · \d{1,2}:\d\d [AP]M$/);
  assert.equal(clipParam(a), 'ev:w1:k1');
});

test('badminton games: every game won in a multi-game match is posted, the deciding one is not (the result is)', () => {
  const games = [
    { home: 21, away: 15, winner: 'home' },
    { home: 18, away: 21, winner: 'away' },
    { home: 21, away: 19, winner: 'home' },
  ];
  const evs = [
    bmEv('k', 'kickoff', '04:00'),
    bmEv('g1', 'custom', '04:10', { badminton: 'game', game: 1, home: 21, away: 15, winner: 'home', match: false }),
    bmEv('g2', 'custom', '04:20', { badminton: 'game', game: 2, home: 18, away: 21, winner: 'away', match: false }),
    bmEv('g3', 'custom', '04:30', { badminton: 'game', game: 3, home: 21, away: 19, winner: 'home', match: true }),
    bmEv('ft', 'full_time', '04:30'),
    bmEv('r', 'custom', '04:05', { rally: true }),
  ];
  const m = lm('w1', 'WS-R1-1', 'e1', 'e2', evs, { status: 'completed', home_score: 2, away_score: 1, winner_team_id: 'e1', badminton: { games, winner: 'home' } });
  const out = announcements(null, poll([m], round1), bmTeams, Date.parse(T('04:31')));
  assert.deepEqual(out.filter(a => a.key.startsWith('ev:')).map(a => a.kind), ['bm_start', 'bm_game', 'bm_game', 'bm_result']);
  const g2 = out.find(a => a.key === 'ev:g2');
  assert.match(g2.caption, /^🏸 Game 2 to Bindu Raj, 21–18 \(games 1–1\): Asha Menon v Bindu Raj · Women's Singles, Semi-finals · Court 1$/);
  const res = out.find(a => a.kind === 'bm_result');
  assert.match(res.caption, /^✅ Asha Menon beat Bindu Raj 21–15, 18–21, 21–19 · Women's Singles, Semi-finals · Court 1 · \d{1,2}:\d\d [AP]M$/);
  assert.equal(clipParam(res), 'ev:w1:ft');
});

test('badminton result reads from the winner: an away win shows the winner’s points first', () => {
  const m = lm('w2', 'WS-R1-2', 'e3', 'e4', [bmEv('ft2', 'full_time', '04:12')], { status: 'completed', venue: 'Court 2', badminton: { games: [{ home: 7, away: 11, winner: 'away' }], winner: 'away' } });
  const res = announcements(null, poll([m], round1), bmTeams, Date.parse(T('04:12'))).find(a => a.kind === 'bm_result');
  assert.match(res.caption, /^✅ Devi S beat Chitra K 11–7 · Women's Singles, Semi-finals · Court 2/);
});

test('badminton up next, per court: after the court’s match ends, or 15 minutes before; never while the court is busy', () => {
  const later = [
    cm('a1', 'XD-R1-1', 'x1', 'x2', { venue: 'Court 1', scheduled_at: T('05:00'), match_number: 3 }),
    cm('a2', 'WS-R1-2', 'e3', 'e4', { venue: 'Court 2', scheduled_at: T('04:15'), match_number: 2 }),
  ];
  const matches = [{ ...round1[0], status: 'completed' }, ...later];
  // Court 1's match just ended: its next match (an hour away) is up next; Court 2 is 10 minutes off.
  const ended = lm('w1', 'WS-R1-1', 'e1', 'e2', [bmEv('ft', 'full_time', '04:05')], { status: 'completed', badminton: { games: [{ home: 11, away: 4, winner: 'home' }], winner: 'home' } });
  const out = announcements(null, poll([ended], matches), bmTeams, Date.parse(T('04:05')));
  const ups = out.filter(a => a.kind === 'up_next');
  assert.deepEqual(ups.map(a => a.key).sort(), ['next:a1', 'next:a2']);
  assert.match(ups.find(a => a.key === 'next:a1').caption, /^⏭️ Up next on Court 1 · \d{1,2}:\d\d [AP]M: Arun \/ Beena v Cyril \/ Dona · Mixed Doubles, Final$/);
  assert.equal(clipParam(ups[0]), ups[0].key);
  // 20 minutes before Court 2's match, nothing ended: not yet.
  assert.equal(announcements(null, poll([], later), bmTeams, Date.parse(T('03:55'))).some(a => a.key === 'next:a2'), false);
  // Inside the lead time but Court 2 is busy: wait.
  const busy = lm('z', 'WS-R1-9', 'e1', 'e2', [], { venue: 'Court 2' });
  assert.equal(announcements(null, poll([busy], later), bmTeams, Date.parse(T('04:15')) - (BM_UP_NEXT_LEAD_MIN - 1) * 60_000).some(a => a.key === 'next:a2'), false);
});

test('badminton next round drawn: new matches of a later round, once, with the ties, courts and times', () => {
  const done = round1.map((m, i) => ({ ...m, status: 'completed', winner_team_id: i ? 'e4' : 'e1' }));
  const final = cm('f1', 'WS-R2-1', 'e1', 'e4', { venue: 'Court 2', scheduled_at: T('04:30'), stage: 'final' });
  const before = poll([], done);
  const after = poll([], [...done, final]);
  assert.equal(announcements(null, after, bmTeams).some(a => a.kind === 'bm_round'), false);
  const [r] = announcements(before, after, bmTeams, Date.parse(T('04:20'))).filter(a => a.kind === 'bm_round');
  assert.equal(r.key, 'round:WS:2');
  assert.equal(clipParam(r), 'round:WS:2');
  assert.match(r.caption, /^🎯 Women's Singles: the Final is set!\nAsha Menon v Devi S · Court 2, \d{1,2}:\d\d [AP]M$/);
  assert.equal(announcements(after, after, bmTeams).some(a => a.kind === 'bm_round'), false);
});

test('badminton category champion and tournament completed', () => {
  const ws = [...round1.map((m, i) => ({ ...m, status: 'completed', winner_team_id: i ? 'e4' : 'e1' })), cm('f1', 'WS-R2-1', 'e1', 'e4', { stage: 'final' })];
  const xd = [cm('xf', 'XD-R1-1', 'x1', 'x2', { stage: 'final', status: 'completed', winner_team_id: 'x2' })];
  const before = poll([], [...ws, ...xd]);
  const after = poll([], [...ws.slice(0, 2), { ...ws[2], status: 'completed', winner_team_id: 'e4' }, ...xd]);
  const out = announcements(before, after, bmTeams);
  const champ = out.find(a => a.kind === 'bm_champion');
  assert.equal(champ.key, 'champion:WS');
  assert.equal(clipParam(champ), 'champion:WS');
  assert.equal(champ.caption, "🏆 Women's Singles champion: Devi S! 🎉");
  // The Mixed Doubles final was already over: no second post for it.
  assert.equal(out.filter(a => a.kind === 'bm_champion').length, 1);
  const end = out.find(a => a.key === 'stage:completed');
  assert.equal(end.caption, "🏁 SpaceBar Badminton is a wrap! The champions:\nWomen's Singles: Devi S\nMixed Doubles: Cyril / Dona");
  assert.equal(clipParam(end), null); // a text post: every champion already had its clip
  // The flow moving to completed says the same (once: the key).
  const viaStage = announcements({ stage: 'knockout' }, { ...after, stage: 'completed' }, bmTeams);
  assert.deepEqual(viaStage.filter(a => a.key === 'stage:completed').length, 1);
  // A doubles champion is plural.
  const xdOnly = announcements(poll([], [{ ...xd[0], status: 'scheduled', winner_team_id: null }]), poll([], xd), bmTeams).find(a => a.kind === 'bm_champion');
  assert.equal(xdOnly.caption, '🏆 Mixed Doubles champions: Cyril / Dona! 🎉');
});

test('badminton walkover (completed without being played live): a text post, no clip', () => {
  const before = poll([], round1);
  const after = poll([], [{ ...round1[1], status: 'completed', winner_team_id: 'e3', home_score: 1 }, round1[0]]);
  const [w] = announcements(before, after, bmTeams).filter(a => a.kind === 'bm_result');
  assert.equal(w.key, 'result:w2');
  assert.equal(w.textOnly, true);
  assert.equal(clipParam(w), null);
  assert.match(w.caption, /^✅ Chitra K beat Devi S · Women's Singles, Semi-finals$/);
});

test('badminton: a bye in a drawn round is its own line', () => {
  const r2 = [cm('b1', 'WS-R2-1', 'e1', 'e4'), cm('b2', 'WS-R2-2', 'e2', null, { status: 'completed', winner_team_id: 'e2' })];
  const out = announcements(poll([], round1), poll([], [...round1, ...r2]), bmTeams).find(a => a.kind === 'bm_round');
  assert.match(out.caption, /Semi-finals are set!\n.*\nBindu Raj: a bye$/);
});
