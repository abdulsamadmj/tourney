/**
 * Text-only preview of the Malayalam commentary: replays a scripted auction through the real
 * IntensityTracker, StoryEngine, CommentaryDirector and the English narrator's speech queue
 * (`Narrator`: no backlog, bid lines cut, colour lines only in quiet moments) on a fake clock,
 * with speech time estimated from the text, and prints a readable timeline:
 *
 *   t=  12.4 [heated] bid    (rising) നൂറ്റമ്പത്! | ടീം കിരൺ!
 *                              = 150! | Team Kiran!
 *
 * Pure and deterministic (no files, no network): tests read the fixtures and snapshot the text.
 */
import type { AuctionPlayer, Bid, Player, PlayerPosition, Team, TeamMember, TournamentSettings } from '@/types/database.types';
import type { AuctionEvent } from '@/features/auction/live/types';
import { IntensityTracker, type Cue, type IntensityLevel, type LotContext, type RatingTier, type TeamLotInfo } from '@/features/auction/live/intensity';
import { bidRules, maxAffordableBid } from '@/features/auction/live/bidRules';
import { Narrator, type LineKind, type NarratorClock, type SpeechPort } from '@/lib/announcer/narrator';
import { deliveryFor } from '@/lib/announcer/delivery';
import type { CommentaryKind } from './types';
import { CommentaryDirector, type DirectedLine, type DirectorEvent, type RandomiserEvent } from './director';
import { StoryEngine, type StorySnapshot } from './story';
import { ML_PHRASEBOOK } from './phrasebook.ml';
import { fillText, slotsOf, type Phrasebook, type SlotValues } from './phrasebook';
import { ML_POSITION_WORDS, bareTeamName, buildRoster, type CommentaryRoster } from './roster';
import { mlPriceWord } from './numbers.ml';

/* ------------------------------------------------------------------ script format */

export type ScriptStep =
  | { t: number; do: 'start' | 'pause' | 'resume' | 'end' }
  | { t: number; do: 'nominate'; player: string; startingBid?: number; tier?: RatingTier }
  | { t: number; do: 'bid'; team: string; amount: number }
  | { t: number; do: 'sold'; team: string; price: number; walletAfter?: number; slotsLeft?: number }
  | { t: number; do: 'unsold' }
  | { t: number; do: 'randomise'; allocations: Array<{ player: string; team: string }> };

export interface AuctionScript {
  name: string;
  description: string;
  settings: {
    startingBid: number;
    increment: number;
    budget: number;
    maxSquad: number;
    minSquad: number;
    /** Opening clock (s). */
    timerSeconds: number;
    /** Clock after each bid (s). */
    bidResetSeconds: number;
  };
  teams: Array<{ id: string; name: string; spoken?: string; walletLeft?: number }>;
  /** Pool players and pre-registered members (`team`). */
  players: Array<{ id: string; name: string; spoken?: string; position: PlayerPosition; notes?: string | null; team?: string }>;
  /** Spoken forms of organisations (as written in notes → Malayalam). */
  orgs?: Record<string, string>;
  /** Sales before the replay starts. */
  history?: Array<{ player: string; team: string; price: number }>;
  /** Cap for the price ladder (default: the budget). */
  maxPrice?: number;
  /** Replay until this many ms after the first step. */
  endMs: number;
  steps: ScriptStep[];
}

/** The English replay's single-lot fixture (src/__tests__/fixtures/lots/*.json). */
export interface LotFixtureLike {
  name: string;
  description: string;
  startingBid: number;
  timerSeconds: number;
  soldCount: number;
  sessionRecord: number | null;
  tier: RatingTier;
  wallets: Partial<Record<string, number>>;
  endMs: number;
  steps: Array<
    | { t: number; do: 'nominate' }
    | { t: number; do: 'bid'; team: string; amount: number }
    | { t: number; do: 'sold'; team: string; price: number; walletAfter?: number; slotsLeft?: number }
    | { t: number; do: 'unsold' }
  >;
}

/** Teams of the English lot fixtures, with Malayalam spoken forms. */
export const LOT_FIXTURE_TEAMS: AuctionScript['teams'] = [
  { id: 'red', name: 'Red Titans', spoken: 'റെഡ് ടൈറ്റൻസ്' },
  { id: 'blue', name: 'Blue Thunder', spoken: 'ബ്ലൂ തണ്ടർ' },
  { id: 'wolves', name: 'Shadow Wolves', spoken: 'ഷാഡോ വുൾവ്സ്' },
  { id: 'hawks', name: 'Golden Hawks', spoken: 'ഗോൾഡൻ ഹോക്സ്' },
  { id: 'apex', name: 'Apex Predators', spoken: 'എപെക്സ് പ്രിഡേറ്റേഴ്സ്' },
];

/** Turn an English lot fixture into an auction script (one lot, with its history). */
export function lotFixtureToScript(f: LotFixtureLike): AuctionScript {
  const history: AuctionScript['history'] = [];
  const players: AuctionScript['players'] = [{ id: 'p1', name: 'Lucas Silva', spoken: 'ലൂക്കാസ് സിൽവ', position: 'MID', notes: 'Rajagiri College · Also Forward' }];
  // Earlier sales (the fixture's sold count; the first one sets the session record, 400 when the
  // fixture has none so no record is in play) and later players, so the lot is not the last one.
  const positions: PlayerPosition[] = ['GK', 'DEF', 'FWD', 'DEF', 'MID'];
  for (let i = 0; i < f.soldCount; i++) {
    const id = `h${i + 1}`;
    players.push({ id, name: `Earlier Player ${i + 1}`, position: positions[i % positions.length], notes: null });
    history.push({ player: id, team: LOT_FIXTURE_TEAMS[i % LOT_FIXTURE_TEAMS.length].id, price: i === 0 ? f.sessionRecord ?? 400 : f.startingBid });
  }
  // Enough later players that the lot is before halfway (no progress talk in single-lot fixtures).
  for (let i = 0; i < f.soldCount + 4; i++) players.push({ id: `n${i + 1}`, name: `Later Player ${i + 1}`, position: positions[i % positions.length], notes: null });
  return {
    name: f.name,
    description: f.description,
    settings: { startingBid: f.startingBid, increment: 10, budget: 1000, maxSquad: 10, minSquad: 0, timerSeconds: f.timerSeconds, bidResetSeconds: f.timerSeconds },
    teams: LOT_FIXTURE_TEAMS.map(t => ({ ...t, walletLeft: f.wallets[t.id] ?? 1000 })),
    players,
    orgs: { 'Rajagiri College': 'രാജഗിരി കോളേജ്' },
    history,
    endMs: f.endMs,
    steps: f.steps.map(s => (s.do === 'nominate' ? { t: s.t, do: 'nominate' as const, player: 'p1', startingBid: f.startingBid, tier: f.tier } : s)),
  };
}

/* ------------------------------------------------------------------ result */

export const PREVIEW_T0 = 1_750_000_000_000;

export interface PreviewLine {
  /** ms from the start. */
  t: number;
  endT: number;
  kind: CommentaryKind;
  level: IntensityLevel | 'hush';
  line: DirectedLine;
  cut: boolean;
}

export interface PreviewResult {
  script: AuctionScript;
  roster: CommentaryRoster;
  /** Every line the director produced (spoken or not). */
  directed: DirectedLine[];
  /** Lines that started speaking. */
  spoken: PreviewLine[];
  /** Directed lines that never started (dropped by the queue), with why. */
  unspoken: Array<{ t: number; line: DirectedLine }>;
  /** Bids: ms from start, team id, amount. */
  bids: Array<{ t: number; team: string; amount: number }>;
  /** Countdown due times (ms from start) per lot, for overlap checks. */
  levels: Array<[number, IntensityLevel]>;
  /** Lot boundaries (ms from start of each nomination). */
  lots: number[];
  timeline: string;
}

export interface PreviewOptions {
  book?: Phrasebook;
  stepMs?: number;
  seed?: number;
}

/* ------------------------------------------------------------------ fake clock */

/** A fake clock for the narrator (timers run in order on `advance`). */
export class FakeClock implements NarratorClock {
  t = PREVIEW_T0;
  private seq = 0;
  private timers = new Map<number, { at: number; fn: () => void }>();
  now = () => this.t;
  setTimeout = (fn: () => void, ms: number) => {
    const id = ++this.seq;
    this.timers.set(id, { at: this.t + ms, fn });
    return id;
  };
  clearTimeout = (id: unknown) => {
    this.timers.delete(id as number);
  };
  advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      let next: [number, { at: number; fn: () => void }] | null = null;
      for (const e of this.timers) if (e[1].at <= end && (!next || e[1].at < next[1].at || (e[1].at === next[1].at && e[0] < next[0]))) next = e;
      if (!next) break;
      this.timers.delete(next[0]);
      this.t = next[1].at;
      next[1].fn();
    }
    this.t = end;
  }
}

const NARRATOR_KIND: Record<CommentaryKind, LineKind> = {
  nominate: 'major',
  sold: 'major',
  unsold: 'major',
  status: 'major',
  bid: 'bid',
  timer: 'timer',
  color: 'color',
};

/* ------------------------------------------------------------------ replay */

/** Replay a script and render the timeline (deterministic). */
export function previewAuction(script: AuctionScript, opts: PreviewOptions = {}): PreviewResult {
  const book = opts.book ?? ML_PHRASEBOOK;
  const clock = new FakeClock();
  const S = script.settings;
  const settings = {
    bid_increment: S.increment,
    min_starting_bid: S.startingBid,
    max_squad_size: S.maxSquad,
    min_squad_size: S.minSquad,
    min_player_acquisition_price: S.startingBid,
    token_budget_per_team: S.budget,
  } as TournamentSettings;
  const rules = bidRules(settings);
  const iso = (ms: number) => new Date(ms).toISOString();

  // ---- world state
  const playerById = new Map<string, Player>();
  script.players.forEach((p, i) =>
    playerById.set(p.id, { id: p.id, full_name: p.name, nickname: null, position: p.position, notes: p.notes ?? null, rating: 80, player_number: i + 1 } as Player)
  );
  const teams: Team[] = script.teams.map(t => ({
    id: t.id,
    name: t.name,
    wallet: { allocated_tokens: S.budget, spent_tokens: S.budget - (t.walletLeft ?? S.budget) },
    members: [] as TeamMember[],
  })) as Team[];
  const teamById = new Map(teams.map(t => [t.id, t]));
  const addMember = (teamId: string, playerId: string, price: number, type: TeamMember['assignment_type']) =>
    teamById.get(teamId)?.members?.push({ id: `m-${playerId}`, team_id: teamId, player_id: playerId, acquisition_price: price, assignment_type: type, player: playerById.get(playerId) } as TeamMember);
  for (const p of script.players) if (p.team) addMember(p.team, p.id, 0, 'pre_registered');
  const rows: AuctionPlayer[] = [];
  let order = 0;
  for (const h of script.history ?? []) {
    rows.push({ id: `ap-${h.player}`, player_id: h.player, order_index: order++, status: 'sold', starting_bid: S.startingBid, final_price: h.price, winning_team_id: h.team, auctioned_at: iso(PREVIEW_T0 - 600000 + order * 1000), allocation: null, player: playerById.get(h.player) } as AuctionPlayer);
    addMember(h.team, h.player, h.price, 'auction_acquired');
  }
  const inHistory = new Set((script.history ?? []).map(h => h.player));
  for (const p of script.players)
    if (!p.team && !inHistory.has(p.id))
      rows.push({ id: `ap-${p.id}`, player_id: p.id, order_index: order++, status: 'upcoming', starting_bid: S.startingBid, final_price: null, winning_team_id: null, auctioned_at: null, allocation: null, player: playerById.get(p.id) } as AuctionPlayer);
  const rowOf = (pid: string) => rows.find(r => r.player_id === pid)!;

  const roster = buildRoster({
    teams,
    players: script.players.map(p => ({ id: p.id, full_name: p.name, position: p.position, notes: p.notes ?? null })),
    settings,
    auctionPlayers: rows,
    maxPrice: script.maxPrice,
    spoken: {
      teams: Object.fromEntries(script.teams.filter(t => t.spoken).map(t => [t.id, t.spoken!])),
      players: Object.fromEntries(script.players.filter(p => p.spoken).map(p => [p.id, p.spoken!])),
      orgs: script.orgs,
    },
  });

  // ---- brain
  const tracker = new IntensityTracker();
  const story = new StoryEngine();
  const director = new CommentaryDirector(book, roster, opts.seed != null ? { seed: opts.seed } : {});
  director.onCueDropped = serial => tracker.settleCue(serial, 'dropped');

  // ---- lot state
  let status: 'pending' | 'active' | 'paused' | 'completed' = script.steps.some(s => s.do === 'start') ? 'pending' : 'active';
  let current: { pid: string; startingBid: number; tier: RatingTier } | null = null;
  let leader: string | null = null;
  let amount = 0;
  let timerEndsAt: number | null = null;
  let seq = 0;

  const snapshot = (): StorySnapshot => ({ settings, teams, auctionPlayers: rows, upcoming: rows.filter(r => r.status === 'upcoming') });
  const ctxNow = (): LotContext => {
    const info: Record<string, TeamLotInfo> = {};
    for (const t of teams) {
      const left = (t.wallet?.allocated_tokens ?? 0) - (t.wallet?.spent_tokens ?? 0);
      const members = t.members?.length ?? 0;
      info[t.id] = { name: t.name, walletLeft: left, maxBid: maxAffordableBid(left, members, rules), slotsLeft: Math.max(0, rules.maxSquad - members) };
    }
    const sold = rows.filter(r => r.status === 'sold' && r.allocation !== 'random');
    return {
      playerId: current?.pid ?? null,
      startingBid: current?.startingBid ?? S.startingBid,
      increment: S.increment,
      timerSeconds: current && leader ? S.bidResetSeconds : S.timerSeconds,
      timerEndsAt,
      ratingTier: current?.tier ?? 'rest',
      sessionRecord: sold.length ? Math.max(...sold.map(r => r.final_price ?? 0)) : null,
      soldCount: sold.length,
      teams: info,
      paused: status === 'paused',
    };
  };

  // ---- speech queue (the English narrator's rules)
  const spoken: PreviewLine[] = [];
  const directed: DirectedLine[] = [];
  const started = new Set<number>();
  const byText = new Map<string, DirectedLine>();
  const textOf = (l: DirectedLine) => l.parts.map(p => p.text).join(' | ');
  let speakTimer: unknown = null;
  const rel = (abs: number) => abs - PREVIEW_T0;
  const port: SpeechPort = {
    speak(text, onEnd) {
      if (speakTimer) clock.clearTimeout(speakTimer);
      const l = byText.get(text);
      speakTimer = clock.setTimeout(onEnd, l ? l.estMs : 800);
    },
    cancel() {
      if (speakTimer) clock.clearTimeout(speakTimer);
      speakTimer = null;
    },
  };
  const narrator = new Narrator(port, {
    clock,
    onStart: (text, _kind, at) => {
      const l = byText.get(text);
      if (!l) return;
      started.add(l.id);
      spoken.push({ t: rel(at), endT: rel(at) + l.estMs, kind: l.kind, level: l.level, line: l, cut: false });
    },
    onCut: (text, _kind, at) => {
      const s = [...spoken].reverse().find(x => textOf(x.line) === text && !x.cut);
      if (s) {
        s.cut = true;
        s.endT = rel(at);
      }
    },
  });
  const say = (lines: DirectedLine[]) => {
    for (const l of lines) {
      directed.push(l);
      const text = textOf(l);
      byText.set(text, l);
      const settle = (o: 'spoken' | 'cut' | 'dropped') => {
        director.settle(l, o, clock.now());
        if (l.cueSerial != null) tracker.settleCue(l.cueSerial, o);
      };
      const kind = NARRATOR_KIND[l.kind];
      if (kind === 'color')
        narrator.say(text, 'color', { expiresAt: l.expiresAt, priority: 3, mustEndBy: l.mustEndBy, durationMs: l.estMs, onSettle: settle });
      else narrator.say(text, kind, { ...(l.delayMs ? { delayMs: l.delayMs } : {}), onSettle: settle });
    }
  };

  // ---- events
  const bids: PreviewResult['bids'] = [];
  const levels: Array<[number, IntensityLevel]> = [];
  const lots: number[] = [];
  const marks: Array<{ t: number; s: string }> = [];
  const ev = (e: Record<string, unknown>): AuctionEvent => ({ id: `e${seq + 1}`, seq: ++seq, at: clock.now(), ...e }) as unknown as AuctionEvent;
  const pendingCues: Cue[] = [];

  const feed = (events: DirectorEvent[]) => {
    const now = clock.now();
    const auctionEvents = events.filter((e): e is AuctionEvent => 'seq' in e);
    const ctx = ctxNow();
    tracker.ingest(auctionEvents, ctx);
    const cues = tracker.recentCues().filter(c => c.seq != null && auctionEvents.some(e => e.seq === c.seq) && !c.released);
    story.observe(snapshot(), auctionEvents, now);
    applyDelivery();
    say(director.onEvents(events, { now, intensity: tracker.state, cues, story, timerEndsAt, active: status === 'active' }));
  };

  const applyDelivery = () => {
    const s = tracker.state;
    narrator.setBidGap(deliveryFor({ heat: s.heat, level: s.level, hush: s.hush }).bidGapMs);
    const last = levels[levels.length - 1];
    if (!last || last[1] !== s.level) levels.push([rel(clock.now()), s.level]);
  };

  const teamName = (id: string) => teamById.get(id)?.name ?? id;
  const doStep = (step: ScriptStep) => {
    const now = clock.now();
    switch (step.do) {
      case 'start':
      case 'pause':
      case 'resume':
      case 'end': {
        const to = step.do === 'start' || step.do === 'resume' ? 'active' : step.do === 'pause' ? 'paused' : 'completed';
        const from = status;
        status = to;
        marks.push({ t: rel(now), s: `status ${from} → ${to}` });
        feed([ev({ type: 'status', from, to })]);
        break;
      }
      case 'nominate': {
        const p = playerById.get(step.player)!;
        const row = rowOf(step.player);
        row.status = 'in_ring';
        current = { pid: step.player, startingBid: step.startingBid ?? row.starting_bid, tier: step.tier ?? 'rest' };
        leader = null;
        amount = 0;
        timerEndsAt = now + S.timerSeconds * 1000;
        lots.push(rel(now));
        const org = p.notes ? ` · ${p.notes}` : '';
        marks.push({ t: rel(now), s: `nominate ${p.full_name} (${p.position}${org}), from ${current.startingBid}` });
        feed([ev({ type: 'nominated', player: p, startingBid: current.startingBid, auctionPlayer: row })]);
        break;
      }
      case 'bid': {
        if (!current) break;
        const prevTeam = leader ? teamById.get(leader) ?? null : null;
        const prevAmount = leader ? amount : current.startingBid;
        leader = step.team;
        amount = step.amount;
        timerEndsAt = now + S.bidResetSeconds * 1000;
        bids.push({ t: rel(now), team: step.team, amount: step.amount });
        marks.push({ t: rel(now), s: `bid ${teamName(step.team)} ${step.amount}` });
        const bid = { id: `b${seq + 1}`, player_id: current.pid, team_id: step.team, amount: step.amount, created_at: iso(now) } as Bid;
        feed([
          ev({
            type: 'bid',
            bid,
            team: teamById.get(step.team),
            amount: step.amount,
            previousAmount: prevAmount,
            previousTeam: prevTeam,
            delta: step.amount - prevAmount,
            player: playerById.get(current.pid),
          }),
        ]);
        break;
      }
      case 'sold': {
        if (!current) break;
        const p = playerById.get(current.pid)!;
        const row = rowOf(current.pid);
        Object.assign(row, { status: 'sold', final_price: step.price, winning_team_id: step.team, auctioned_at: iso(now) });
        const team = teamById.get(step.team)!;
        team.wallet!.spent_tokens += step.price;
        if (step.walletAfter != null) team.wallet!.spent_tokens = team.wallet!.allocated_tokens - step.walletAfter;
        addMember(step.team, current.pid, step.price, 'auction_acquired');
        if (step.slotsLeft != null) while (rules.maxSquad - (team.members?.length ?? 0) > step.slotsLeft) addMember(step.team, `filler-${team.members!.length}`, 0, 'pre_registered');
        marks.push({ t: rel(now), s: `sold ${p.full_name} to ${team.name} for ${step.price}` });
        const bidCount = bids.filter(b => b.t >= (lots[lots.length - 1] ?? 0)).length;
        current = null;
        timerEndsAt = null;
        leader = null;
        feed([ev({ type: 'sold', player: p, team, price: step.price, bidCount })]);
        break;
      }
      case 'unsold': {
        if (!current) break;
        const p = playerById.get(current.pid)!;
        Object.assign(rowOf(current.pid), { status: 'unsold', auctioned_at: iso(now) });
        marks.push({ t: rel(now), s: `unsold ${p.full_name}` });
        current = null;
        timerEndsAt = null;
        leader = null;
        feed([ev({ type: 'unsold', player: p })]);
        break;
      }
      case 'randomise': {
        // The reveal overlay's pacing (randomiser/reveals.ts revealTimings): intro 2.6 s, 4.5 s a
        // player (3 s over 10 players), summary 6 s.
        const n = step.allocations.length;
        const per = n > 10 ? 3000 : 4500;
        marks.push({ t: rel(now), s: `randomiser: ${n} players` });
        for (const a of step.allocations) {
          Object.assign(rowOf(a.player), { status: 'sold', allocation: 'random', winning_team_id: a.team, final_price: 0, auctioned_at: iso(now) });
          addMember(a.team, a.player, 0, 'auction_acquired');
        }
        const events: Array<{ at: number; e: RandomiserEvent }> = [{ at: now, e: { type: 'randomiserStart', at: now, total: n } }];
        step.allocations.forEach((a, i) => {
          const at = now + 2600 + i * per;
          events.push({ at, e: { type: 'randomiserReveal', at, playerId: a.player, teamId: a.team, index: i, total: n } });
        });
        const endAt = now + 2600 + n * per;
        events.push({ at: endAt, e: { type: 'randomiserEnd', at: endAt, total: n } });
        for (const x of events)
          clock.setTimeout(() => {
            if (x.e.type === 'randomiserReveal') marks.push({ t: rel(clock.now()), s: `reveal ${playerById.get(x.e.playerId)?.full_name} → ${teamName(x.e.teamId)}` });
            say(director.onEvents([x.e], { now: clock.now(), intensity: tracker.state, story, timerEndsAt: null }));
          }, x.at - now);
        break;
      }
    }
  };

  // ---- drive: fixed steps; the tracker ticks every 500 ms (useAuctionIntensity), the director every 100 ms.
  const stepMs = opts.stepMs ?? 50;
  const steps = [...script.steps].sort((a, b) => a.t - b.t);
  let i = 0;
  let sinceTrack = 0;
  let sinceTick = 0;
  for (let ms = 0; ms <= script.endMs; ms += stepMs) {
    if (ms > 0) {
      clock.advance(stepMs);
      sinceTrack += stepMs;
      sinceTick += stepMs;
    }
    while (i < steps.length && steps[i].t <= ms) doStep(steps[i++]);
    if (sinceTrack >= 500) {
      sinceTrack = 0;
      const r = tracker.advance(clock.now(), ctxNow());
      pendingCues.push(...r.cues);
      applyDelivery();
    }
    if (sinceTick >= 100) {
      sinceTick = 0;
      const cues = pendingCues.splice(0);
      say(director.tick({ now: clock.now(), intensity: tracker.state, cues, story, timerEndsAt, active: status === 'active' }));
    }
  }

  const unspoken = directed.filter(l => !started.has(l.id)).map(l => ({ t: rel(l.at), line: l }));
  const timeline = formatPreview(script, roster, book, spoken, unspoken, marks);
  return { script, roster, directed, spoken, unspoken, bids, levels, lots, timeline };
}

/* ------------------------------------------------------------------ timeline */

const sec = (ms: number) => (ms / 1000).toFixed(1).padStart(6);

/** English gloss of a filled part: find the roster entity that produced the text. */
function glossPart(text: string, templateId: string, book: Phrasebook, roster: CommentaryRoster): string {
  const t = book.templates.find(x => x.id === templateId);
  if (!t) return text;
  const slots = slotsOf(t.text);
  if (!slots.length) return t.gloss;
  const english = (v: SlotValues, e: Record<string, string>) => (fillText(t.text, v) === text ? t.gloss.replace(/\{(\w+)\}/g, (_, s) => e[s] ?? `{${s}}`) : null);
  if (slots.includes('price'))
    for (const p of roster.prices) {
      const g = english({ price: mlPriceWord(p) ?? '' }, { price: String(p) });
      if (g) return g;
    }
  for (const tm of roster.teams) {
    const g = english({ team: tm.spoken }, { team: bareTeamName(tm.name) });
    if (g) return g;
  }
  for (const p of roster.players) {
    const v: SlotValues = { player: p.spoken, ...(p.orgSpoken ? { org: p.orgSpoken } : {}), ...(p.position ? { position: ML_POSITION_WORDS[p.position] } : {}) };
    const g = english(v, { player: p.name, org: p.org ?? '', position: p.position ?? '' });
    if (g) return g;
  }
  return t.gloss;
}

function formatPreview(
  script: AuctionScript,
  roster: CommentaryRoster,
  book: Phrasebook,
  spoken: PreviewLine[],
  unspoken: Array<{ t: number; line: DirectedLine }>,
  marks: Array<{ t: number; s: string }>
): string {
  type Row = { t: number; order: number; s: string };
  const rows: Row[] = [];
  const refs = (l: DirectedLine) => [...new Set(l.parts.map(p => p.ref))].join('/');
  const body = (l: DirectedLine) => l.parts.map(p => p.text).join(' | ');
  const gloss = (l: DirectedLine) => l.parts.map((p, i) => glossPart(p.text, l.sources[i], book, roster)).join(' | ');
  const tag = (l: DirectedLine) => (l.storyline ? `  {${l.storyline}}` : '');
  const pad = ' '.repeat(30);
  for (const m of marks) rows.push({ t: m.t, order: 0, s: `         · ${m.s}` });
  for (const s of spoken) {
    const l = s.line;
    const head = `[${s.level}]`.padEnd(11) + ` ${l.kind.padEnd(8)}`;
    rows.push({ t: s.t, order: 1, s: `${head} (${refs(l)}) ${body(l)}${tag(l)}${s.cut ? `  (cut at ${sec(s.endT).trim()})` : ''}\n${pad}= ${gloss(l)}` });
  }
  for (const u of unspoken) rows.push({ t: u.t, order: 2, s: `  -  not spoken (${u.line.kind}, dropped by the queue): ${body(u.line)}${tag(u.line)}` });
  rows.sort((a, b) => a.t - b.t || a.order - b.order);
  return [`# ${script.name}: ${script.description}`, ...rows.map(r => `t=${sec(r.t)} ${r.s}`)].join('\n');
}
