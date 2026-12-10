import { test } from 'node:test';
import assert from 'node:assert/strict';
import { announcements, eventAnnouncement, nextScheduled, scoreAfter } from './events.mjs';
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
