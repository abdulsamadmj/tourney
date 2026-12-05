/**
 * The integrated commentary path (what useCommentary runs) over a synthetic auction script:
 * LiveAuctionState snapshots → CommentaryRuntime (own intensity store, StoryEngine, director,
 * randomiser detection, prefetch) → a fake engine port that behaves like engine.sayCommentary (a
 * line with a part missing from the manifest is dropped) on the real Narrator and a fake clock.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Narrator, type LineKind } from '@/lib/announcer/narrator';
import {
  CommentaryRuntime,
  FakeClock,
  ML_PHRASEBOOK,
  PREVIEW_T0,
  buildInventory,
  buildRoster,
  inventoryKey,
  type AuctionScript,
  type CommentaryLine,
  type CommentaryManifestView,
  type CommentaryPort,
  type CommentaryRoster,
  type CommentaryRuntimeOptions,
  type DirectedLine,
  type Phrasebook,
  type SpokenNames,
} from '@/lib/commentary';
import { LiveAuctionSim } from './liveAuctionSim';

export const wholeAuction = (): AuctionScript =>
  JSON.parse(readFileSync(join(__dirname, '..', 'fixtures', 'auction', 'whole-auction.json'), 'utf8')) as AuctionScript;

export const spokenOf = (s: AuctionScript): SpokenNames => ({
  teams: Object.fromEntries(s.teams.filter(t => t.spoken).map(t => [t.id, t.spoken!])),
  players: Object.fromEntries(s.players.filter(p => p.spoken).map(p => [p.id, p.spoken!])),
  orgs: s.orgs ?? {},
});

/** The roster of the script's auction pool and teams (the demo inventory's names). */
export function poolRoster(s: AuctionScript, spoken: SpokenNames): CommentaryRoster {
  return buildRoster({
    teams: s.teams,
    players: s.players.filter(p => !p.team).map(p => ({ id: p.id, full_name: p.name, position: p.position, notes: null })),
    settings: { bid_increment: s.settings.increment, min_starting_bid: s.settings.startingBid, token_budget_per_team: s.settings.budget },
    auctionPlayers: s.players.filter(p => !p.team).map(() => ({ starting_bid: s.settings.startingBid })),
    spoken,
  });
}

/** The manifest the pipeline would render for this script (scripts/narration/inventory.ts does the same). */
export function manifestFor(s: AuctionScript, spoken: SpokenNames, drop: (text: string) => boolean = () => false, book: Phrasebook = ML_PHRASEBOOK): Set<string> {
  const roster = buildRoster({
    teams: s.teams,
    players: s.players.map(p => ({ id: p.id, full_name: p.name, position: p.position, notes: p.notes ?? null })),
    settings: { bid_increment: s.settings.increment, min_starting_bid: s.settings.startingBid, token_budget_per_team: s.settings.budget },
    auctionPlayers: s.players.filter(p => !p.team).map(() => ({ starting_bid: s.settings.startingBid })),
    spoken,
  });
  return new Set(buildInventory(book, roster).filter(i => !drop(i.text)).map(i => inventoryKey(i.ref, i.text)));
}

const KIND: Record<CommentaryLine['kind'], LineKind> = { nominate: 'major', sold: 'major', unsold: 'major', status: 'major', bid: 'bid', timer: 'timer', color: 'color' };

export interface Run {
  spoken: Array<{ t: number; line: DirectedLine; cut: boolean }>;
  /** Every line the director handed to the port, in order (spoken or not). */
  said: DirectedLine[];
  notRendered: DirectedLine[];
  prefetches: CommentaryLine[][];
  bids: Array<{ t: number; amount: number }>;
  runtime: CommentaryRuntime;
}

export function runAuction(script: AuctionScript, keys: Set<string>, spoken: SpokenNames, opts: CommentaryRuntimeOptions = {}): Run {
  const clock = new FakeClock();
  const sim = new LiveAuctionSim(script, clock.now);
  const out: Run = { spoken: [], said: [], notRendered: [], prefetches: [], bids: [], runtime: null as never };
  const byText = new Map<string, DirectedLine>();
  let timer: unknown = null;
  const narrator = new Narrator(
    {
      speak(text, onEnd) {
        if (timer) clock.clearTimeout(timer);
        timer = clock.setTimeout(onEnd, byText.get(text)?.estMs ?? 800);
      },
      cancel() {
        if (timer) clock.clearTimeout(timer);
        timer = null;
      },
    },
    {
      clock,
      onStart: (text, _k, at) => {
        const line = byText.get(text);
        if (line) out.spoken.push({ t: at - PREVIEW_T0, line, cut: false });
      },
      onCut: text => {
        const s = [...out.spoken].reverse().find(x => x.line.parts.map(p => p.text).join(' | ') === text);
        if (s) s.cut = true;
      },
    }
  );
  const view: CommentaryManifestView = { spoken, has: (ref, text) => keys.has(inventoryKey(ref, text)) };
  const port: CommentaryPort = {
    now: () => clock.now(),
    say(line, o) {
      out.said.push(line);
      // engine.sayCommentary: every part must be in the manifest, else the line is dropped.
      if (!line.parts.every(p => keys.has(inventoryKey(p.ref, p.text)))) {
        out.notRendered.push(line);
        o.onSettle('dropped');
        return false;
      }
      const text = line.parts.map(p => p.text).join(' | ');
      byText.set(text, line);
      narrator.say(text, KIND[line.kind], { ...o, durationMs: line.estMs });
      return true;
    },
    prefetch: lines => void out.prefetches.push(lines),
    manifest: () => view,
  };
  const rt = new CommentaryRuntime(port, opts);
  out.runtime = rt;
  rt.update(sim.live); // mount: nothing on screen is replayed
  const steps = [...script.steps].sort((a, b) => a.t - b.t);
  let i = 0;
  for (let ms = 0; ms <= script.endMs; ms += 50) {
    if (ms > 0) clock.advance(50);
    while (i < steps.length && steps[i].t <= ms) {
      const step = steps[i++];
      sim.apply(step);
      if (step.do === 'bid') out.bids.push({ t: ms, amount: step.amount });
      rt.update(sim.live);
    }
    if (ms % 200 === 0) rt.tick(sim.live);
  }
  return out;
}

/** Variant group of a template id (`bid.raise.calm.2` -> `bid.raise.calm`). */
const groupOf = (id: string) => id.replace(/\.\d+$/, '');

export interface VariantUse {
  group: string;
  id: string;
  lot: number;
}

/**
 * Template uses in the order the director chose them, with the lot each was on (`line.lot`).
 * Standalone slot parts (`part.*`) are left out unless `parts` is set. `withSkipped`: also the
 * variants that took their turn unsaid (an intro dropped for length), as the memory counts them.
 */
export function variantUses(lines: readonly DirectedLine[], o: { parts?: boolean; withSkipped?: boolean } = {}): VariantUse[] {
  const out: VariantUse[] = [];
  for (const l of lines) {
    const ids = [...l.sources, ...(o.withSkipped ? (l.skipped ?? []) : [])];
    for (const id of ids) if (o.parts || !id.startsWith('part.')) out.push({ group: groupOf(id), id, lot: l.lot });
  }
  return out;
}

/** Repeats of the same template in the same group within `window` lots (a pair per repeat). */
export function windowRepeats(uses: readonly VariantUse[], window = 5): Array<VariantUse & { prevLot: number }> {
  const last = new Map<string, number>();
  const out: Array<VariantUse & { prevLot: number }> = [];
  for (const u of uses) {
    const prev = last.get(u.id);
    if (prev != null && u.lot - prev < window) out.push({ ...u, prevLot: prev });
    last.set(u.id, u.lot);
  }
  return out;
}
