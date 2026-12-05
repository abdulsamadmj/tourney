/**
 * A scripted auction as `useLiveAuction` would show it: real `LiveAuctionState` snapshots (teams
 * with wallets and members, auction rows, the bid clock, typed events with seq) built from an
 * AuctionScript (src/lib/commentary/preview.ts format), on a caller's clock. For tests that drive
 * code consuming live state (the commentary runtime) without React or a backend.
 */
import type { Auction, AuctionPlayer, Bid, Player, Team, TeamMember, Tournament, TournamentSettings } from '@/types/database.types';
import type { AuctionEvent, LiveAuctionState } from '@/features/auction/live/types';
import type { AuctionScript, ScriptStep } from '@/lib/commentary';

export class LiveAuctionSim {
  readonly settings: TournamentSettings;
  private teams: Team[];
  private rows: AuctionPlayer[] = [];
  private players = new Map<string, Player>();
  private auction: Auction;
  private bids: Bid[] = [];
  private events: AuctionEvent[] = [];
  private seq = 0;
  private timerEndsAt: number | null = null;
  private readonly refresh = async () => undefined;
  private state: LiveAuctionState;

  constructor(
    readonly script: AuctionScript,
    private now: () => number
  ) {
    const S = script.settings;
    this.settings = {
      bid_increment: S.increment,
      min_starting_bid: S.startingBid,
      max_squad_size: S.maxSquad,
      min_squad_size: S.minSquad,
      min_player_acquisition_price: S.startingBid,
      token_budget_per_team: S.budget,
    } as TournamentSettings;
    script.players.forEach((p, i) =>
      this.players.set(p.id, { id: p.id, full_name: p.name, nickname: null, position: p.position, notes: p.notes ?? null, rating: 80, player_number: i + 1 } as Player)
    );
    this.teams = script.teams.map(t => ({ id: t.id, name: t.name, wallet: { allocated_tokens: S.budget, spent_tokens: S.budget - (t.walletLeft ?? S.budget) }, members: [] as TeamMember[] }) as Team);
    for (const p of script.players) if (p.team) this.member(p.team, p.id, 0);
    let order = 0;
    for (const p of script.players)
      if (!p.team)
        this.rows.push({ id: `ap-${p.id}`, player_id: p.id, order_index: order++, status: 'upcoming', starting_bid: S.startingBid, final_price: null, winning_team_id: null, auctioned_at: null, allocation: null, player: this.players.get(p.id) } as AuctionPlayer);
    this.auction = { id: 'auction-1', status: script.steps.some(s => s.do === 'start') ? 'pending' : 'active', current_player_id: null, current_bid: 0, current_bidder_team_id: null, bid_count: 0, timer_seconds: S.timerSeconds } as Auction;
    this.state = this.build();
  }

  /** The current snapshot (a new object after every step, like React state). */
  get live(): LiveAuctionState {
    return this.state;
  }

  private member(teamId: string, playerId: string, price: number) {
    this.teams.find(t => t.id === teamId)?.members?.push({ id: `m-${playerId}`, team_id: teamId, player_id: playerId, acquisition_price: price, player: this.players.get(playerId) } as TeamMember);
  }
  private row(pid: string) {
    return this.rows.find(r => r.player_id === pid)!;
  }
  private team(id: string) {
    return this.teams.find(t => t.id === id)!;
  }
  private emit(e: Record<string, unknown>) {
    const ev = { id: `e${this.seq + 1}`, seq: ++this.seq, at: this.now(), ...e } as unknown as AuctionEvent;
    this.events = [...this.events, ev].slice(-50);
  }
  private iso() {
    return new Date(this.now()).toISOString();
  }

  /** Apply one script step and rebuild the snapshot. */
  apply(step: ScriptStep) {
    const S = this.script.settings;
    const a = this.auction;
    switch (step.do) {
      case 'start':
      case 'pause':
      case 'resume':
      case 'end': {
        const to = step.do === 'start' || step.do === 'resume' ? 'active' : step.do === 'pause' ? 'paused' : 'completed';
        this.emit({ type: 'status', from: a.status, to });
        a.status = to;
        break;
      }
      case 'nominate': {
        const row = this.row(step.player);
        row.status = 'in_ring';
        Object.assign(a, { current_player_id: step.player, current_bid: row.starting_bid, current_bidder_team_id: null, current_player: this.players.get(step.player) });
        this.timerEndsAt = this.now() + S.timerSeconds * 1000;
        this.emit({ type: 'nominated', player: this.players.get(step.player), startingBid: row.starting_bid, auctionPlayer: row });
        break;
      }
      case 'bid': {
        const pid = a.current_player_id!;
        const prevTeam = a.current_bidder_team_id ? this.team(a.current_bidder_team_id) : null;
        const prevAmount = a.current_bid;
        const bid = { id: `b${this.bids.length + 1}`, player_id: pid, team_id: step.team, amount: step.amount, created_at: this.iso(), team: this.team(step.team) } as Bid;
        this.bids = [bid, ...this.bids].slice(0, 30);
        Object.assign(a, { current_bid: step.amount, current_bidder_team_id: step.team, bid_count: (a.bid_count ?? 0) + 1 });
        this.timerEndsAt = this.now() + S.bidResetSeconds * 1000;
        this.emit({ type: 'bid', bid, team: this.team(step.team), amount: step.amount, previousAmount: prevAmount, previousTeam: prevTeam, delta: step.amount - prevAmount, player: this.players.get(pid) });
        break;
      }
      case 'sold': {
        const pid = a.current_player_id!;
        Object.assign(this.row(pid), { status: 'sold', final_price: step.price, winning_team_id: step.team, auctioned_at: this.iso() });
        this.team(step.team).wallet!.spent_tokens += step.price;
        this.member(step.team, pid, step.price);
        Object.assign(a, { current_player_id: null, current_bid: 0, current_bidder_team_id: null, current_player: undefined });
        this.timerEndsAt = null;
        this.emit({ type: 'sold', player: this.players.get(pid), team: this.team(step.team), price: step.price, bidCount: 1 });
        break;
      }
      case 'unsold': {
        const pid = a.current_player_id!;
        Object.assign(this.row(pid), { status: 'unsold', auctioned_at: this.iso() });
        Object.assign(a, { current_player_id: null, current_bid: 0, current_bidder_team_id: null, current_player: undefined });
        this.timerEndsAt = null;
        this.emit({ type: 'unsold', player: this.players.get(pid) });
        break;
      }
      case 'randomise': {
        // No events: the randomiser shows up as rows placed in teams (allocation 'random').
        step.allocations.forEach((x, i) => {
          Object.assign(this.row(x.player), { status: 'sold', allocation: 'random', winning_team_id: x.team, final_price: 0, auctioned_at: new Date(this.now() + i).toISOString() });
          this.member(x.team, x.player, 0);
        });
        break;
      }
    }
    this.state = this.build();
  }

  private build(): LiveAuctionState {
    const teamsById: Record<string, Team> = {};
    const teams = this.teams.map(t => ({ ...t, members: [...(t.members ?? [])], wallet: { ...t.wallet! } }) as Team);
    teams.forEach(t => (teamsById[t.id] = t));
    const rows = this.rows.map(r => ({ ...r }));
    const recent = (x: AuctionPlayer, y: AuctionPlayer) => (Date.parse(y.auctioned_at ?? '') || 0) - (Date.parse(x.auctioned_at ?? '') || 0);
    const a = { ...this.auction };
    const cur = a.current_player_id;
    const now = this.now();
    return {
      loading: false,
      error: null,
      tournament: { id: 'tournament-1', name: 'Test' } as Tournament,
      settings: this.settings,
      auction: a,
      openingSeconds: a.timer_seconds ?? null,
      currentPlayer: cur ? this.players.get(cur) ?? null : null,
      currentAuctionPlayer: cur ? rows.find(r => r.player_id === cur) ?? null : null,
      currentBidderTeam: a.current_bidder_team_id ? teamsById[a.current_bidder_team_id] : null,
      teams,
      teamsById,
      bids: this.bids,
      currentBids: cur ? this.bids.filter(b => b.player_id === cur) : [],
      auctionPlayers: rows,
      upcoming: rows.filter(r => r.status === 'upcoming'),
      sold: rows.filter(r => r.status === 'sold' && r.allocation !== 'random').sort(recent),
      unsold: rows.filter(r => r.status === 'unsold' || r.status === 'passed').sort(recent),
      randomised: rows.filter(r => r.status === 'sold' && r.allocation === 'random').sort(recent),
      events: this.events,
      lastEvent: this.events.at(-1) ?? null,
      timeLeft: this.timerEndsAt != null ? Math.max(0, (this.timerEndsAt - now) / 1000) : null,
      timerFraction: null,
      timerEndsAt: this.timerEndsAt,
      refresh: this.refresh,
    };
  }
}
