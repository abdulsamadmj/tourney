/**
 * Headless narration replay: scripted lots driven through the real tracker, script, delivery and
 * `Narrator` on a fake clock and a fake speech port whose line duration is estimated from the
 * text. Mirrors `useAnnouncer.narrateBatch` (bid, sold, nominate, countdown calls, gap callouts),
 * so what the timeline shows is what the room would hear, without a browser.
 */
import type { AuctionEvent } from '@/features/auction/live/types';
import {
  IntensityTracker,
  type Cue,
  type CalloutId,
  type IntensityLevel,
  type LotContext,
  type RatingTier,
  type TeamLotInfo,
} from '@/features/auction/live/intensity';
import { Narrator, type LineKind, type NarratorClock, type SpeechPort } from '@/lib/announcer/narrator';
import { deliveryFor, type Delivery } from '@/lib/announcer/delivery';
import {
  GOING_ONCE_AT,
  GOING_TWICE_AT,
  LinePicker,
  bidLine,
  calloutLine,
  countdownLine,
  countdownMoment,
  defaultAnnouncerScript,
  nominateLine,
  scriptLine,
  soldLine,
  type AnnouncerScript,
  type Line,
} from '@/lib/announcer/script';
import { T0, TEAMS } from './intensitySim';

export { T0, TEAMS };

/* ------------------------------------------------------------------ fixtures */

export type FixtureStep =
  | { t: number; do: 'nominate' }
  | { t: number; do: 'bid'; team: string; amount: number }
  | { t: number; do: 'sold'; team: string; price: number; walletAfter?: number; slotsLeft?: number }
  | { t: number; do: 'unsold' };

export interface LotFixture {
  name: string;
  description: string;
  startingBid: number;
  timerSeconds: number;
  soldCount: number;
  sessionRecord: number | null;
  tier: RatingTier;
  /** Tokens left per team id (default 1000). */
  wallets: Partial<Record<string, number>>;
  /** Replay runs until this many ms after the nomination. */
  endMs: number;
  steps: FixtureStep[];
}

/* ------------------------------------------------------------------ clock and speech */

export class ReplayClock implements NarratorClock {
  t = T0;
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
      for (const e of this.timers) if (e[1].at <= end && (!next || e[1].at < next[1].at)) next = e;
      if (!next) break;
      this.timers.delete(next[0]);
      this.t = next[1].at;
      next[1].fn();
    }
    this.t = end;
  }
}

/** Speech time of a line (ms): ~330ms a word plus a breath, at the bid-call pace, over the playback rate. */
export function estimateSpeechMs(line: Pick<Line, 'parts' | 'text'>, d: Pick<Delivery, 'rate' | 'partGapMs'>): number {
  const words = line.text.split(/\s+/).filter(Boolean).length;
  const base = (words * 330 + 150) / 1.1 / d.rate;
  return Math.round(base + d.partGapMs * Math.max(0, line.parts.length - 1));
}

/* ------------------------------------------------------------------ replay */

export interface SpokenLine {
  /** ms after the nomination. */
  t: number;
  /** ms after the nomination the line ended or was cut. */
  endT: number;
  kind: LineKind;
  text: string;
  level: IntensityLevel;
  heat: number;
  hush: boolean;
  cut: boolean;
  callout?: CalloutId;
}

export interface SaidLine {
  t: number;
  kind: LineKind;
  text: string;
  started: boolean;
}

export interface ReplayBid {
  t: number;
  team: string;
  amount: number;
}

export interface ReplayResult {
  fixture: LotFixture;
  lines: SpokenLine[];
  said: SaidLine[];
  bids: ReplayBid[];
  /** Callouts that hold the budget (raised, and their line not cut or dropped). */
  cues: Cue[];
  /** Level changes: [t, level]. */
  levels: Array<[number, IntensityLevel]>;
  maxHeat: number;
  /** Rendered timeline, readable (one event per line). */
  timeline: string;
}

export interface ReplayOptions {
  script?: AnnouncerScript;
  /** Variant picker rng (seeded, so a timeline is reproducible). */
  rng?: () => number;
  stepMs?: number;
}

const seededRng = (seed = 7) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

const SOLD_DELAY_MS = 450;
const UNSOLD_DELAY_MS = 250;
const CEREMONY_MS = 7000;

export function replayLot(fixture: LotFixture, opts: ReplayOptions = {}): ReplayResult {
  const clock = new ReplayClock();
  const script = opts.script ?? defaultAnnouncerScript;
  const picker = new LinePicker(opts.rng ?? seededRng());
  const tracker = new IntensityTracker();
  const increment = 10;

  const teams: Record<string, TeamLotInfo> = {};
  for (const [id, name] of Object.entries(TEAMS)) {
    const left = fixture.wallets[id] ?? 1000;
    teams[id] = { name, walletLeft: left, maxBid: left, slotsLeft: 5 };
  }
  let ctx: LotContext = {
    playerId: null,
    startingBid: fixture.startingBid,
    increment,
    timerSeconds: fixture.timerSeconds,
    timerEndsAt: null,
    ratingTier: fixture.tier,
    sessionRecord: fixture.sessionRecord,
    soldCount: fixture.soldCount,
    teams,
    paused: false,
  };

  const lines: SpokenLine[] = [];
  const said: SaidLine[] = [];
  const bids: ReplayBid[] = [];
  const cues: Cue[] = [];
  const levels: Array<[number, IntensityLevel]> = [];
  const lineByText = new Map<string, Line>();
  let delivery: Delivery = deliveryFor(null);
  let nomAt = T0;
  let speakTimer: unknown = null;
  let lastBidAt = 0;
  let ceremonyAt = 0;
  let leader: string | null = null;
  let leaderAmount = 0;
  let seq = 0;
  let maxHeat = 0;
  const rel = (abs: number) => abs - nomAt;

  const port: SpeechPort = {
    speak(text, onEnd) {
      if (speakTimer) clock.clearTimeout(speakTimer);
      const line = lineByText.get(text);
      const ms = line ? estimateSpeechMs(line, delivery) : estimateSpeechMs({ parts: [text], text }, delivery);
      speakTimer = clock.setTimeout(onEnd, ms);
    },
    cancel() {
      if (speakTimer) clock.clearTimeout(speakTimer);
      speakTimer = null;
    },
  };

  const narrator = new Narrator(port, {
    clock,
    onStart: (text, kind, at) => {
      const st = tracker.state;
      const sayRec = [...said].reverse().find(s => s.text === text && s.kind === kind && !s.started);
      if (sayRec) sayRec.started = true;
      const line = lineByText.get(text);
      lines.push({ t: rel(at), endT: rel(at), kind, text, level: st.level, heat: st.heat, hush: st.hush, cut: false, callout: line?.callout });
    },
    onCut: (text, kind, at) => {
      const l = [...lines].reverse().find(x => x.text === text && x.kind === kind && !x.cut);
      if (l) {
        l.cut = true;
        l.endT = rel(at);
      }
    },
  });

  const say = (line: Line | null, kind: LineKind, o: Parameters<Narrator['say']>[2] = {}) => {
    if (!line) return;
    lineByText.set(line.text, line);
    said.push({ t: rel(clock.now()), kind, text: line.text, started: false });
    narrator.say(line.text, kind, o);
  };

  const applyDelivery = () => {
    const s = tracker.state;
    delivery = deliveryFor({ heat: s.heat, level: s.level, hush: s.hush });
    narrator.setBidGap(delivery.bidGapMs);
    maxHeat = Math.max(maxHeat, s.heat);
    const last = levels[levels.length - 1];
    if (!last || last[1] !== s.level) levels.push([rel(clock.now()), s.level]);
  };

  // ---- events
  const push = (ev: Record<string, unknown>): AuctionEvent => ({ id: `e${seq}`, seq: ++seq, at: clock.now(), ...ev }) as unknown as AuctionEvent;

  const sayGap = (cue: Cue) => {
    const now = clock.now();
    if (now > cue.expiresAt) return;
    const line = calloutLine(script, picker, cue, { level: tracker.state.level, increment });
    if (!line) return;
    let mustEndBy: number | undefined;
    if (ctx.timerEndsAt != null) {
      const once = ctx.timerEndsAt - GOING_ONCE_AT * 1000;
      const twice = ctx.timerEndsAt - GOING_TWICE_AT * 1000;
      mustEndBy = now < once ? once : now < twice ? twice : ctx.timerEndsAt;
    }
    say(line, 'color', {
      expiresAt: cue.expiresAt,
      priority: cue.priority,
      mustEndBy,
      durationMs: estimateSpeechMs(line, delivery),
      valid: () => !cue.released,
      onSettle: o => tracker.settleCue(cue.serial, o),
    });
  };

  const countdownTimers: unknown[] = [];
  const scheduleCountdown = () => {
    countdownTimers.splice(0).forEach(id => clock.clearTimeout(id));
    const endsAt = ctx.timerEndsAt;
    if (endsAt == null || !ctx.playerId) return;
    const calls: Array<['once' | 'twice', number]> = [
      ['once', GOING_ONCE_AT],
      ['twice', GOING_TWICE_AT],
    ];
    for (const [call, s] of calls) {
      const due = endsAt - s * 1000;
      if (due < clock.now() - 250) continue;
      countdownTimers.push(
        clock.setTimeout(() => {
          const t = clock.now();
          const moment = countdownMoment({
            call,
            auctionActive: true,
            hasPlayer: !!ctx.playerId,
            inCeremony: ceremonyAt > 0 && t - ceremonyAt < CEREMONY_MS,
            hasLeader: leader != null,
            sinceLastBidMs: lastBidAt ? t - lastBidAt : Infinity,
            lateMs: Math.max(0, t - due),
          });
          if (!moment || ctx.timerEndsAt !== endsAt) return;
          const st = tracker.state;
          say(
            countdownLine(script, picker, moment, { team: leader ?? 'the room', amount: leaderAmount || ctx.startingBid, level: st.level, hush: st.hush, peakLevel: st.peakLevel }, increment),
            'timer'
          );
        }, Math.max(0, due - clock.now()))
      );
    }
  };

  const doStep = (step: FixtureStep) => {
    const now = clock.now();
    if (step.do === 'nominate') {
      nomAt = now;
      ctx = { ...ctx, playerId: 'p1', startingBid: fixture.startingBid, timerEndsAt: now + ctx.timerSeconds * 1000 };
      leader = null;
      leaderAmount = 0;
      lastBidAt = 0;
      ceremonyAt = 0;
      const ev = push({ type: 'nominated', player: { id: 'p1', full_name: 'Lucas Silva', position: 'MID' }, startingBid: fixture.startingBid, auctionPlayer: null });
      tracker.ingest([ev], ctx);
      applyDelivery();
      say(nominateLine(script, picker, { lot: ctx.soldCount + 1, name: 'Lucas Silva', position: 'MID', amount: fixture.startingBid }), 'major');
      scheduleCountdown();
    } else if (step.do === 'bid') {
      const prevTeam = leader;
      const prevAmount = leaderAmount || null;
      leader = TEAMS[step.team];
      leaderAmount = step.amount;
      lastBidAt = now;
      bids.push({ t: rel(now), team: leader, amount: step.amount });
      ctx = { ...ctx, timerEndsAt: now + ctx.timerSeconds * 1000 };
      const ev = push({
        type: 'bid',
        bid: { id: `b${seq + 1}`, player_id: 'p1', team_id: step.team, amount: step.amount, created_at: new Date(now).toISOString() },
        team: { id: step.team, name: leader },
        amount: step.amount,
        previousAmount: prevAmount,
        previousTeam: prevTeam ? { id: Object.keys(TEAMS).find(k => TEAMS[k] === prevTeam), name: prevTeam } : null,
        delta: prevAmount != null ? step.amount - prevAmount : 0,
        player: { id: 'p1' },
      });
      const newCues = tracker.ingest([ev], ctx);
      for (const c of newCues) if (!cues.some(x => x.serial === c.serial)) cues.push(c);
      applyDelivery();
      const st = tracker.state;
      const tail = newCues.find(c => c.form === 'tail' && c.seq === ev.seq) ?? null;
      const e = ev as Extract<AuctionEvent, { type: 'bid' }>;
      say(
        bidLine(
          script,
          picker,
          {
            amount: step.amount,
            team: leader,
            previousTeam: prevTeam,
            delta: e.delta,
            increment,
            burst: Math.max(1, st.signals.burst),
            count: Math.max(1, st.signals.bidCount),
            level: st.level,
            hush: st.hush,
          },
          tail
        ),
        'bid',
        tail ? { onSettle: o => tracker.settleCue(tail.serial, o) } : {}
      );
      for (const c of newCues) if (c.form === 'gap' && c.seq === ev.seq) sayGap(c);
      scheduleCountdown();
    } else if (step.do === 'sold') {
      ceremonyAt = now;
      const team = ctx.teams[step.team];
      const patch: Partial<TeamLotInfo> = {};
      if (step.walletAfter != null) Object.assign(patch, { walletLeft: step.walletAfter, maxBid: step.walletAfter });
      if (step.slotsLeft != null) patch.slotsLeft = step.slotsLeft;
      ctx = {
        ...ctx,
        playerId: null,
        timerEndsAt: null,
        soldCount: ctx.soldCount + 1,
        teams: { ...ctx.teams, [step.team]: { ...team, ...patch } },
      };
      countdownTimers.splice(0).forEach(id => clock.clearTimeout(id));
      const ev = push({ type: 'sold', player: { id: 'p1', full_name: 'Lucas Silva' }, team: { id: step.team, name: TEAMS[step.team] }, price: step.price, bidCount: 0 });
      const newCues = tracker.ingest([ev], ctx);
      for (const c of newCues) if (!cues.some(x => x.serial === c.serial)) cues.push(c);
      applyDelivery();
      const st = tracker.state;
      const suffix = newCues.find(c => c.form === 'suffix' && c.seq === ev.seq) ?? null;
      const peakLevel = st.endedLot?.seq === ev.seq ? st.endedLot.peakLevel : st.peakLevel;
      say(soldLine(script, picker, { name: 'Lucas Silva', team: TEAMS[step.team], amount: step.price, peakLevel }, increment, suffix), 'major', {
        delayMs: SOLD_DELAY_MS,
        ...(suffix ? { onSettle: (o: 'spoken' | 'cut' | 'dropped') => tracker.settleCue(suffix.serial, o) } : {}),
      });
    } else if (step.do === 'unsold') {
      ceremonyAt = now;
      ctx = { ...ctx, playerId: null, timerEndsAt: null };
      countdownTimers.splice(0).forEach(id => clock.clearTimeout(id));
      const ev = push({ type: 'unsold', player: { id: 'p1', full_name: 'Lucas Silva' } });
      tracker.ingest([ev], ctx);
      applyDelivery();
      say(scriptLine(script, picker, 'unsold', { name: 'Lucas Silva' }), 'major', { delayMs: UNSOLD_DELAY_MS });
    }
  };

  // ---- drive: 50ms steps, the tracker ticks every 500ms like useAuctionIntensity
  const stepMs = opts.stepMs ?? 50;
  const steps = [...fixture.steps].sort((a, b) => a.t - b.t);
  let i = 0;
  let sinceTick = 0;
  // The first step is the nomination: it defines t = 0.
  for (let ms = 0; ms <= fixture.endMs; ms += stepMs) {
    if (ms > 0) {
      clock.advance(stepMs);
      sinceTick += stepMs;
    }
    while (i < steps.length && steps[i].t <= ms) doStep(steps[i++]);
    if (sinceTick >= 500 && ctx.playerId) {
      sinceTick = 0;
      const r = tracker.advance(clock.now(), ctx);
      for (const c of r.cues) {
        cues.push(c);
        if (c.seq == null) sayGap(c);
      }
      applyDelivery();
    }
  }
  // Line ends: lines that were never cut end when the speech estimate says so.
  for (const l of lines) {
    if (!l.cut) {
      const line = lineByText.get(l.text);
      l.endT = l.t + (line ? estimateSpeechMs(line, deliveryFor({ heat: l.heat, level: l.level, hush: l.hush })) : 0);
    }
  }

  // Cues whose line was cut or never started gave their budget back: the result lists the
  // callouts that hold the budget (the timeline shows every cue and what became of it).
  const heard = cues.filter(c => !c.released);
  return { fixture, lines, said, bids, cues: heard, levels, maxHeat, timeline: formatTimeline(fixture, lines, said, bids, cues) };
}

/* ------------------------------------------------------------------ timeline */

const sec = (ms: number) => (ms / 1000).toFixed(1).padStart(5);

export function formatTimeline(fixture: LotFixture, lines: SpokenLine[], said: SaidLine[], bids: ReplayBid[], cues: Cue[]): string {
  type Row = { t: number; order: number; s: string };
  const rows: Row[] = [];
  for (const c of cues)
    rows.push({
      t: c.at - T0,
      order: 0,
      s: `       cue    ${c.id} (${c.form}, priority ${c.priority})${c.released === 'dropped' ? '  (not heard: budget given back)' : c.released === 'cut' ? '  (cut: budget and spacing given back)' : ''}`,
    });
  for (const b of bids) rows.push({ t: b.t, order: 1, s: `       bid    ${b.team} ${b.amount}` });
  for (const l of lines) {
    const tag = `[${l.hush ? 'hush' : l.level} ${l.heat.toFixed(2)}]`;
    rows.push({
      t: l.t,
      order: 2,
      s: `${tag.padEnd(14)} ${l.kind.padEnd(6)} ${l.text}${l.callout ? `  {${l.callout}}` : ''}${l.cut ? `  (cut at ${sec(l.endT).trim()})` : ''}`,
    });
  }
  for (const s of said) if (!s.started) rows.push({ t: s.t, order: 3, s: `       -      ${s.kind.padEnd(6)} ${s.text}  (not spoken: replaced or expired)` });
  rows.sort((a, b) => a.t - b.t || a.order - b.order);
  return [`# ${fixture.name}: ${fixture.description}`, ...rows.map(r => `${sec(r.t)}  ${r.s}`)].join('\n');
}

