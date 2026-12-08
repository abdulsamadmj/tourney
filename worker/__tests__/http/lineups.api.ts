/**
 * Captain lineups (worker/routes/lineups.ts, migrations/0018_lineups.sql):
 * GET /api/matches/:id/lineups (public, the tournament's visibility, no phones) and
 * PUT /api/matches/:id/lineups/:teamId (that team's captain or an admin; squad players only, no
 * duplicates, at most players_on_field starters, x/y clamped; locked for captains once completed).
 */
import { describe, expect, it } from 'vitest';
import type { Match, Player, Team } from '../../../src/types/database.types';
import type { Lineup, LiveMatch, MatchLineups } from '../../../src/lib/matchday/contract';
import { addTeamWithCaptain, anon, createTournament, signUp, type Client } from './harness';

type ErrorBody = { error: string; code: string; details?: { field?: string } };

async function squadPlayer(owner: Client, T: string, teamId: string, name: string): Promise<Player> {
  const r = await owner.post<Player>('/api/players', {
    tournament_id: T,
    full_name: name,
    position: 'MID',
    registration_status: 'pre_registered',
    team_id: teamId,
    phone: '+919876500000',
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body;
}

async function world(tag: string) {
  const owner = await signUp(`lineup-${tag}`);
  const bundle = await createTournament(owner);
  const T = bundle.tournament.id;
  expect((await owner.patch(`/api/tournaments/${T}/settings`, { players_on_field: 5 })).status).toBe(200);
  const home = await addTeamWithCaptain(owner, T, `Home ${tag}`);
  const away = await addTeamWithCaptain(owner, T, `Away ${tag}`);
  const homePlayers: Player[] = [];
  for (let i = 0; i < 7; i++) homePlayers.push(await squadPlayer(owner, T, home.team.id, `Home P${i} ${tag}`));
  const awayPlayers: Player[] = [];
  for (let i = 0; i < 2; i++) awayPlayers.push(await squadPlayer(owner, T, away.team.id, `Away P${i} ${tag}`));
  const made = await owner.post<Match>('/api/matches', { tournament_id: T, home_team_id: home.team.id, away_team_id: away.team.id, stage: 'group' });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  return { owner, T, home, away, homePlayers, awayPlayers, match: made.body };
}

const spots = (players: Player[], n: number) => players.slice(0, n).map((p, i) => ({ player_id: p.id, x: (i + 1) / (n + 1), y: 0.5 }));

describe('lineups: permissions', () => {
  it('anonymous 401, the other captain 403, an organiser of another tournament 403; own captain and admins save', async () => {
    const w = await world('perm');
    const url = `/api/matches/${w.match.id}/lineups/${w.home.team.id}`;
    const body = { starters: spots(w.homePlayers, 3), bench: [w.homePlayers[5].id], captain_player_id: w.homePlayers[0].id, shape: '2-1' };

    expect((await anon().request('PUT', url, body)).status).toBe(401);
    const other = await w.away.captain.request<ErrorBody>('PUT', url, body);
    expect([other.status, other.body.code]).toEqual([403, 'forbidden']);
    const stranger = await signUp('lineup-stranger');
    expect((await stranger.request('PUT', url, body)).status).toBe(403);

    const mine = await w.home.captain.request<Lineup>('PUT', url, body);
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.body).toMatchObject({ match_id: w.match.id, team_id: w.home.team.id, bench: [w.homePlayers[5].id], captain_player_id: w.homePlayers[0].id, shape: '2-1', updated_by: w.home.captainUserId });
    expect(mine.body.starters).toHaveLength(3);

    // The admin can set either team's lineup.
    const admin = await w.owner.request<Lineup>('PUT', `/api/matches/${w.match.id}/lineups/${w.away.team.id}`, { starters: spots(w.awayPlayers, 2), bench: [] });
    expect(admin.status, JSON.stringify(admin.body)).toBe(200);
    // A captain cannot set the other team's lineup even of their own match.
    expect((await w.home.captain.request('PUT', `/api/matches/${w.match.id}/lineups/${w.away.team.id}`, { starters: [] })).status).toBe(403);
  });

  it('a team not in the match is 404; an unknown match is 404', async () => {
    const w = await world('notin');
    const third = (await w.owner.post<Team>('/api/teams', { tournament_id: w.T, name: 'Third FC notin' })).body;
    expect((await w.owner.request('PUT', `/api/matches/${w.match.id}/lineups/${third.id}`, { starters: [] })).status).toBe(404);
    expect((await w.owner.request('PUT', `/api/matches/nope-${w.match.id.slice(0, 8)}/lineups/${w.home.team.id}`, { starters: [] })).status).toBe(404);
    expect((await anon().get(`/api/matches/nope-${w.match.id.slice(0, 8)}/lineups`)).status).toBe(404);
  });
});

describe('lineups: validation', () => {
  it('squad players only, no duplicates, at most players_on_field starters, numbers clamped, captain in the lineup', async () => {
    const w = await world('valid');
    const url = `/api/matches/${w.match.id}/lineups/${w.home.team.id}`;
    const put = (body: unknown) => w.home.captain.request<ErrorBody & Lineup>('PUT', url, body);

    const foreign = await put({ starters: [{ player_id: w.awayPlayers[0].id, x: 0.5, y: 0.5 }] });
    expect([foreign.status, foreign.body.code]).toEqual([422, 'not_in_squad']);
    const dup = await put({ starters: spots(w.homePlayers, 2), bench: [w.homePlayers[0].id] });
    expect([dup.status, dup.body.code]).toEqual([400, 'duplicate_player']);
    const six = await put({ starters: spots(w.homePlayers, 6) });
    expect([six.status, six.body.code]).toEqual([422, 'too_many_starters']);
    const badX = await put({ starters: [{ player_id: w.homePlayers[0].id, x: 'left', y: 0.5 }] });
    expect([badX.status, badX.body.code]).toEqual([400, 'bad_request']);
    const notList = await put({ starters: 'everyone' });
    expect(notList.status).toBe(400);
    const cap = await put({ starters: spots(w.homePlayers, 1), captain_player_id: w.homePlayers[4].id });
    expect([cap.status, cap.body.code]).toEqual([422, 'captain_not_in_lineup']);
    const longShape = await put({ starters: [], shape: 'x'.repeat(40) });
    expect(longShape.status).toBe(400);

    // Exactly players_on_field, positions anywhere (no position rules), clamped to 0..1.
    const ok = await put({
      starters: [
        { player_id: w.homePlayers[0].id, x: -3, y: 2 },
        { player_id: w.homePlayers[1].id, x: 0.123456789, y: 0.98765 },
        ...spots(w.homePlayers.slice(2), 3),
      ],
      bench: [w.homePlayers[5].id, w.homePlayers[6].id],
      shape: '  1   2  ',
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.starters[0]).toEqual({ player_id: w.homePlayers[0].id, x: 0, y: 1 });
    expect(ok.body.starters[1]).toEqual({ player_id: w.homePlayers[1].id, x: 0.1235, y: 0.9877 });
    expect(ok.body.shape).toBe('1 2');
    // Fewer starters while editing, and an empty lineup (clear), are fine.
    expect((await put({ starters: spots(w.homePlayers, 1) })).status).toBe(200);
    const cleared = await put({ starters: [], bench: [], captain_player_id: null, shape: '' });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toMatchObject({ starters: [], bench: [], captain_player_id: null, shape: null });
  });
});

describe('lineups: read and lock', () => {
  it('GET shows both lineups and squads to the public (no phones); players who left the squad drop out', async () => {
    const w = await world('read');
    const empty = await anon().get<MatchLineups>(`/api/matches/${w.match.id}/lineups`);
    expect(empty.status).toBe(200);
    expect(empty.body).toMatchObject({ match_id: w.match.id, home: null, away: null, locked: false, players_on_field: 5, home_team_id: w.home.team.id, away_team_id: w.away.team.id });
    // 7 + 2 squad players, and each team's captain (a captain is a player on their squad).
    expect(Object.keys(empty.body.players)).toHaveLength(11);
    expect(JSON.stringify(empty.body)).not.toMatch(/phone|9876500000/);

    await w.home.captain.request('PUT', `/api/matches/${w.match.id}/lineups/${w.home.team.id}`, {
      starters: spots(w.homePlayers, 3),
      bench: [w.homePlayers[4].id],
      captain_player_id: w.homePlayers[2].id,
    });
    // Player 2 (the captain) moves to the other team: gone from the lineup, captain cleared.
    expect((await w.owner.patch(`/api/players/${w.homePlayers[2].id}`, { team_id: w.away.team.id })).status).toBe(200);
    const after = (await anon().get<MatchLineups>(`/api/matches/${w.match.id}/lineups`)).body;
    expect(after.home?.starters.map(s => s.player_id)).toEqual([w.homePlayers[0].id, w.homePlayers[1].id]);
    expect(after.home?.captain_player_id).toBeNull();
    expect(after.home?.bench).toEqual([w.homePlayers[4].id]);
    expect(after.players[w.homePlayers[2].id]?.team_id).toBe(w.away.team.id);
  });

  it('a private tournament hides lineups from the public', async () => {
    const owner = await signUp('lineup-private');
    const bundle = await createTournament(owner, { is_public: false });
    const a = (await owner.post<Team>('/api/teams', { tournament_id: bundle.tournament.id, name: 'Priv A' })).body;
    const b = (await owner.post<Team>('/api/teams', { tournament_id: bundle.tournament.id, name: 'Priv B' })).body;
    const m = (await owner.post<Match>('/api/matches', { tournament_id: bundle.tournament.id, home_team_id: a.id, away_team_id: b.id, stage: 'group' })).body;
    expect((await anon().get(`/api/matches/${m.id}/lineups`)).status).toBe(404);
    expect((await owner.get(`/api/matches/${m.id}/lineups`)).status).toBe(200);
  });

  it('live: captains can still change it (substitutions); completed: locked for captains, admins can fix it', async () => {
    const w = await world('lock');
    const url = `/api/matches/${w.match.id}/lineups/${w.home.team.id}`;
    expect((await w.owner.patch(`/api/matches/${w.match.id}/status`, { status: 'live' })).status).toBe(200);
    expect((await w.home.captain.request('PUT', url, { starters: spots(w.homePlayers, 5) })).status).toBe(200);

    expect((await w.owner.patch(`/api/matches/${w.match.id}/status`, { status: 'completed' })).status).toBe(200);
    const locked = await w.home.captain.request<ErrorBody>('PUT', url, { starters: spots(w.homePlayers, 4) });
    expect([locked.status, locked.body.code]).toEqual([409, 'lineup_locked']);
    expect((await anon().get<MatchLineups>(`/api/matches/${w.match.id}/lineups`)).body.locked).toBe(true);
    const fixed = await w.owner.request<Lineup>('PUT', url, { starters: spots(w.homePlayers, 4) });
    expect(fixed.status).toBe(200);
    expect(fixed.body.starters).toHaveLength(4);
  });
});

describe('lineups: on the live matches (worker/matchday/load.ts)', () => {
  it('a live match carries both lineups (squad players only) in /live-matches and /matches/:id/live', async () => {
    const w = await world('live');
    const home = { starters: spots(w.homePlayers, 3), bench: [w.homePlayers[4].id], captain_player_id: w.homePlayers[0].id, shape: null };
    expect((await w.home.captain.request('PUT', `/api/matches/${w.match.id}/lineups/${w.home.team.id}`, home)).status).toBe(200);
    // Before kick-off nothing is live.
    expect((await w.owner.get<LiveMatch[]>(`/api/tournaments/${w.T}/live-matches`)).body).toEqual([]);
    const start = await w.owner.post(`/api/matches/${w.match.id}/live`, { action: 'start' });
    expect(start.status, JSON.stringify(start.body)).toBe(200);
    const list = await w.owner.get<LiveMatch[]>(`/api/tournaments/${w.T}/live-matches`);
    expect(list.status).toBe(200);
    const live = list.body.find(m => m.match_id === w.match.id)!;
    expect(live.lineups.home?.starters.map(s => s.player_id)).toEqual(home.starters.map(s => s.player_id));
    expect(live.lineups.home?.captain_player_id).toBe(w.homePlayers[0].id);
    expect(live.lineups.away).toBeNull();
    // The admin sets the away side mid-match: the live match shows it.
    expect((await w.owner.request('PUT', `/api/matches/${w.match.id}/lineups/${w.away.team.id}`, { starters: spots(w.awayPlayers, 2), bench: [] })).status).toBe(200);
    const one = await w.owner.get<LiveMatch>(`/api/matches/${w.match.id}/live`);
    expect(one.body.lineups.away?.starters.map(s => s.player_id)).toEqual(w.awayPlayers.map(p => p.id));
    // A player who left the squad drops off the live lineup.
    const gone = w.homePlayers[1];
    const del = await w.owner.request('PATCH', `/api/players/${gone.id}`, { team_id: null });
    if (del.status === 200) {
      const after = (await w.owner.get<LiveMatch>(`/api/matches/${w.match.id}/live`)).body;
      expect(after.lineups.home?.starters.map(s => s.player_id)).not.toContain(gone.id);
    }
  });
});
