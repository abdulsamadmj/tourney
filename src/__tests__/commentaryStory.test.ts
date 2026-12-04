import { describe, it, expect } from 'vitest';
import type { AuctionPlayer, Player, PlayerPosition, Team, TeamMember } from '@/types/database.types';
import type { AuctionEvent } from '@/features/auction/live/types';
import { StoryEngine, orgOf, storyFacts, type StorySnapshot, type TalkingPoint } from '@/lib/commentary';

/** A tiny auction world for the story engine: teams with members, auction rows, events. */
class World {
  now = 1_000_000;
  seq = 0;
  players = new Map<string, Player>();
  teams: Team[];
  rows: AuctionPlayer[] = [];
  story = new StoryEngine();
  raised: TalkingPoint[] = [];
  current: string | null = null;

  constructor(teamIds: string[], opts: { budget?: number; maxSquad?: number } = {}) {
    const budget = opts.budget ?? 1000;
    this.settings = { bid_increment: 10, min_starting_bid: 50, max_squad_size: opts.maxSquad ?? 6, min_squad_size: 0, min_player_acquisition_price: 50, token_budget_per_team: budget };
    this.teams = teamIds.map(id => ({ id, name: `Team ${id}`, wallet: { allocated_tokens: budget, spent_tokens: 0 }, members: [] as TeamMember[] }) as Team);
  }
  settings: StorySnapshot['settings'];

  player(id: string, position: PlayerPosition, notes: string | null = null): Player {
    const p = { id, full_name: `Player ${id}`, position, notes } as Player;
    this.players.set(id, p);
    this.rows.push({ id: `ap-${id}`, player_id: id, order_index: this.rows.length, status: 'upcoming', starting_bid: 50, final_price: null, winning_team_id: null, auctioned_at: null, player: p } as AuctionPlayer);
    return p;
  }
  member(teamId: string, id: string, position: PlayerPosition, notes: string | null = null) {
    const p = { id, full_name: `Captain ${id}`, position, notes } as Player;
    this.players.set(id, p);
    this.team(teamId).members!.push({ id: `m-${id}`, team_id: teamId, player_id: id, player: p } as TeamMember);
  }
  team(id: string) {
    return this.teams.find(t => t.id === id)!;
  }
  snap(): StorySnapshot {
    return { settings: this.settings, teams: this.teams, auctionPlayers: this.rows, upcoming: this.rows.filter(r => r.status === 'upcoming') };
  }
  private push(e: Record<string, unknown>) {
    const ev = { id: `e${this.seq + 1}`, seq: ++this.seq, at: this.now, ...e } as unknown as AuctionEvent;
    const out = this.story.observe(this.snap(), [ev], this.now);
    this.raised.push(...out);
    return out;
  }
  nominate(id: string) {
    this.now += 8000;
    this.current = id;
    const row = this.rows.find(r => r.player_id === id)!;
    row.status = 'in_ring';
    return this.push({ type: 'nominated', player: this.players.get(id), startingBid: 50, auctionPlayer: row });
  }
  bid(teamId: string, amount: number) {
    this.now += 1200;
    return this.push({ type: 'bid', bid: { id: `b${this.seq}`, player_id: this.current, team_id: teamId, amount, created_at: new Date(this.now).toISOString() }, team: this.team(teamId), amount, previousAmount: null, previousTeam: null, delta: null, player: this.players.get(this.current!) });
  }
  sold(teamId: string, price: number) {
    this.now += 15000;
    const id = this.current!;
    const row = this.rows.find(r => r.player_id === id)!;
    Object.assign(row, { status: 'sold', final_price: price, winning_team_id: teamId, auctioned_at: new Date(this.now).toISOString() });
    const t = this.team(teamId);
    t.wallet!.spent_tokens += price;
    t.members!.push({ id: `m-${id}`, team_id: teamId, player_id: id, player: this.players.get(id) } as TeamMember);
    this.current = null;
    return this.push({ type: 'sold', player: this.players.get(id), team: t, price, bidCount: 1 });
  }
  unsold() {
    this.now += 20000;
    const id = this.current!;
    Object.assign(this.rows.find(r => r.player_id === id)!, { status: 'unsold' });
    this.current = null;
    return this.push({ type: 'unsold', player: this.players.get(id) });
  }
  /** One quick lot: nominate, one bid, sold. */
  lot(id: string, position: PlayerPosition, team: string, price: number, notes: string | null = null) {
    this.player(id, position, notes);
    this.nominate(id);
    this.bid(team, price);
    return this.sold(team, price);
  }
}

const has = (ps: TalkingPoint[], storyline: string, variant?: string) => ps.some(p => p.storyline === storyline && (!variant || p.variant === variant));

describe('story: facts', () => {
  it('parses the organisation from notes (before " · ")', () => {
    expect(orgOf('Model Engineering College · Also Defence')).toBe('Model Engineering College');
    expect(orgOf('CUSAT')).toBe('CUSAT');
    expect(orgOf('  ')).toBeNull();
    expect(orgOf(null)).toBeNull();
  });

  it('counts positions, organisations, purse and slots per team', () => {
    const w = new World(['a', 'b']);
    w.member('a', 'ca', 'GK', 'CUSAT · Captain');
    w.lot('p1', 'DEF', 'a', 120, 'CUSAT');
    const f = storyFacts(w.snap());
    expect(f.teams.a.positions.GK).toBe(1);
    expect(f.teams.a.positions.DEF).toBe(1);
    expect(f.teams.a.orgs.CUSAT).toBe(2);
    expect(f.teams.a.walletLeft).toBe(880);
    expect(f.teams.a.slotsLeft).toBe(4);
    expect(f.soldCount).toBe(1);
    expect(f.record).toBe(120);
    expect(f.pricesByPosition.DEF).toEqual([120]);
  });
});

describe('story: storylines', () => {
  it('position need: one or two teams with no keeper when a keeper is in the ring', () => {
    const w = new World(['a', 'b', 'c']);
    w.member('a', 'ga', 'GK');
    w.member('b', 'gb', 'GK');
    for (let i = 0; i < 3; i++) w.lot(`f${i}`, 'FWD', ['a', 'b', 'c'][i], 50);
    w.player('k', 'GK');
    const out = w.nominate('k');
    const need = out.find(p => p.storyline === 'need' && p.variant === 'need');
    expect(need?.teams).toEqual(['c']);
    expect(need?.position).toBe('GK');
  });

  it('no need talk early (every team lacks everything) and needBidder when the bidder lacks the position', () => {
    const w = new World(['a', 'b', 'c']);
    w.player('k', 'GK');
    expect(has(w.nominate('k'), 'need')).toBe(false);
    w.bid('a', 50);
    w.sold('a', 50);
    w.lot('x', 'DEF', 'b', 50);
    w.lot('y', 'DEF', 'c', 50);
    w.player('k2', 'GK');
    w.nominate('k2');
    expect(has(w.bid('b', 50), 'need', 'needBidder')).toBe(true);
  });

  it('rivalry: two teams that duelled on an earlier lot trade bids again', () => {
    const w = new World(['a', 'b', 'c']);
    w.player('p1', 'MID');
    w.nominate('p1');
    for (const [t, amt] of [['a', 50], ['b', 60], ['a', 70], ['b', 80]] as const) w.bid(t, amt);
    w.sold('b', 80);
    w.player('p2', 'MID');
    w.nominate('p2');
    w.bid('a', 50);
    w.bid('b', 60);
    const out = w.bid('a', 70);
    const r = out.find(p => p.storyline === 'rivalry');
    expect(r?.teams.sort()).toEqual(['a', 'b']);
  });

  it('streak: three sales in a row to one team; runner-up of three duels in a row', () => {
    const w = new World(['a', 'b', 'c'], { maxSquad: 10 });
    w.lot('p1', 'MID', 'a', 50);
    w.lot('p2', 'MID', 'a', 50);
    expect(has(w.lot('p3', 'MID', 'a', 50), 'streak', 'win')).toBe(true);
    let lose: TalkingPoint[] = [];
    for (let i = 0; i < 3; i++) {
      w.player(`d${i}`, 'DEF');
      w.nominate(`d${i}`);
      for (const [t, amt] of [['b', 50], ['c', 60], ['b', 70], ['c', 80]] as const) w.bid(t, amt);
      lose = w.sold('c', 80);
    }
    const p = lose.find(x => x.storyline === 'streak' && x.variant === 'lose');
    expect(p?.teams).toEqual(['b']);
  });

  it('bargain and overpay against the position average (3+ earlier sales)', () => {
    const w = new World(['a', 'b'], { maxSquad: 20 });
    for (let i = 0; i < 3; i++) w.lot(`m${i}`, 'MID', 'a', 100);
    expect(has(w.lot('cheap', 'MID', 'b', 50), 'bargain')).toBe(true);
    expect(has(w.lot('dear', 'MID', 'b', 250), 'overpay')).toBe(true);
    const fair = w.lot('fair', 'MID', 'b', 100);
    expect(has(fair, 'bargain') || has(fair, 'overpay')).toBe(false);
  });

  it('reunion: the winner already has a player from the same organisation', () => {
    const w = new World(['a', 'b']);
    w.member('a', 'cap', 'MID', 'Model Engineering College · Captain');
    const out = w.lot('p1', 'DEF', 'a', 60, 'Model Engineering College · Also Defence');
    const r = out.find(p => p.storyline === 'reunion');
    expect(r?.org).toBe('Model Engineering College');
    expect(has(w.lot('p2', 'DEF', 'b', 60, 'Model Engineering College'), 'reunion')).toBe(false);
  });

  it('first of a kind: first keeper, a team\'s first signing, the first three-figure price; record after 3 sales', () => {
    const w = new World(['a', 'b', 'c']);
    w.lot('p1', 'MID', 'a', 60);
    const keeper = w.lot('p2', 'GK', 'b', 70);
    expect(keeper.some(p => p.variant === 'position' && p.position === 'GK')).toBe(true);
    expect(keeper.some(p => p.variant === 'team')).toBe(true);
    const big = w.lot('p3', 'MID', 'c', 120);
    expect(big.some(p => p.variant === 'threshold' && p.threshold === 100)).toBe(true);
    expect(has(big, 'record')).toBe(false); // only 2 earlier sales
    expect(has(w.lot('p4', 'DEF', 'a', 130), 'record')).toBe(true);
  });

  it('progress: halfway, the last five, the last player', () => {
    const w = new World(['a', 'b'], { maxSquad: 20 });
    for (let i = 0; i < 10; i++) w.player(`p${i}`, 'MID');
    const seen: string[] = [];
    for (let i = 0; i < 10; i++) {
      for (const p of w.nominate(`p${i}`)) if (p.storyline === 'progress') seen.push(`${i}:${p.variant}`);
      w.bid('a', 50);
      w.sold('a', 50);
    }
    expect(seen).toEqual(['4:halfway', '5:lastFive', '9:last']);
  });

  it('silent team: no bid for 5 lots with bids while it has places and purse', () => {
    const w = new World(['a', 'b', 'quiet'], { maxSquad: 20 });
    let out: TalkingPoint[] = [];
    for (let i = 0; i < 5; i++) out = w.lot(`p${i}`, 'MID', i % 2 ? 'a' : 'b', 50);
    const s = out.find(p => p.storyline === 'silent');
    expect(s?.teams).toEqual(['quiet']);
  });

  it('purse: most of it spent with places to fill', () => {
    const w = new World(['a', 'b'], { budget: 500 });
    w.lot('p1', 'MID', 'a', 200);
    expect(has(w.lot('p2', 'MID', 'a', 160), 'purse', 'spent')).toBe(true);
  });
});

describe('story: points lifecycle', () => {
  it('points expire, are filtered by moment, and spend starts the cooldown; release gives it back', () => {
    const w = new World(['a', 'b'], { maxSquad: 20 });
    for (let i = 0; i < 2; i++) w.lot(`p${i}`, 'MID', 'a', 50);
    const [streak] = w.lot('p2', 'MID', 'a', 50).filter(p => p.storyline === 'streak');
    expect(w.story.points(w.now, 'sold').map(p => p.id)).toContain(streak.id);
    expect(w.story.points(w.now, 'nomination').map(p => p.id)).not.toContain(streak.id);
    expect(w.story.points(streak.expiresAt + 1)).not.toContainEqual(streak);
    w.story.spend(streak.id, w.now);
    expect(w.story.points(w.now).map(p => p.id)).not.toContain(streak.id);
    w.story.release(streak.id, w.now);
    expect(w.story.points(w.now).map(p => p.id)).toContain(streak.id);
    w.story.spend(streak.id, w.now);
    // Cooling down: the same streak key is not raised again within its cooldown.
    w.lot('p3', 'MID', 'b', 50);
    w.lot('p4', 'MID', 'a', 50);
    w.lot('p5', 'MID', 'a', 50);
    expect(has(w.lot('p6', 'MID', 'a', 50), 'streak')).toBe(false);
  });

  it('is idempotent by seq', () => {
    const w = new World(['a', 'b']);
    w.player('p1', 'MID');
    w.nominate('p1');
    const ev = { id: 'x', seq: w.seq, at: w.now, type: 'nominated', player: w.players.get('p1'), startingBid: 50, auctionPlayer: null } as unknown as AuctionEvent;
    expect(w.story.observe(w.snap(), [ev], w.now)).toEqual([]);
    expect(w.story.lot).toBe(1);
  });
});
