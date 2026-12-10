import { test } from 'node:test';
import assert from 'node:assert/strict';
import { announcements, eventAnnouncement, scoreAfter } from './events.mjs';
import { cardHtml, monogram } from './render.mjs';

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

test('the card: logos bare, a monogram when there is none, text escaped', () => {
  const html = cardHtml({ headline: 'GOAL!', title: '<b>x</b>', home: teams[0], away: teams[1], score: { home: 0, away: 1 } }, { tournamentName: 'SpaceBar Cup' });
  assert.match(html, /<img src="https:\/\/x\/logo.png" style="max-width:220px;max-height:220px;object-fit:contain"/);
  assert.match(html, />MA</);
  assert.ok(!html.includes('<b>x</b>'));
  assert.equal(monogram('Neon Strikers FC'), 'NS');
});
