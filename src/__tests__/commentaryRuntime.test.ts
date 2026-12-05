import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Narrator, type LineKind } from '@/lib/announcer/narrator';
import { parseClipManifest, parseSpokenNames } from '@/lib/announcer/library/manifest';
import { parseManifest, parseSpoken } from '../../worker/narration/manifest';
import {
  CommentaryRuntime,
  FakeClock,
  ML_PHRASEBOOK,
  PREVIEW_T0,
  buildDemoInventory,
  buildInventory,
  buildRoster,
  inventoryKey,
  liveRoster,
  mlPriceWord,
  type AuctionScript,
  type CommentaryLine,
  type CommentaryManifestView,
  type CommentaryPort,
  type CommentaryRuntimeOptions,
  type DirectedLine,
  type SpokenNames,
} from '@/lib/commentary';
import { LiveAuctionSim } from './helpers/liveAuctionSim';

/**
 * The integrated commentary path (what useCommentary runs) over the synthetic whole auction:
 * LiveAuctionState snapshots → CommentaryRuntime (own intensity store, StoryEngine, director,
 * randomiser detection, prefetch) → a fake engine port that behaves like engine.sayCommentary (a
 * line with a part missing from the manifest is dropped) on the real Narrator and a fake clock.
 */

const whole = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'auction', 'whole-auction.json'), 'utf8')) as AuctionScript;
const spokenOf = (s: AuctionScript): SpokenNames => ({
  teams: Object.fromEntries(s.teams.filter(t => t.spoken).map(t => [t.id, t.spoken!])),
  players: Object.fromEntries(s.players.filter(p => p.spoken).map(p => [p.id, p.spoken!])),
  orgs: s.orgs ?? {},
});

/** The manifest the pipeline would render for this script (scripts/narration/inventory.ts does the same). */
function manifestFor(s: AuctionScript, spoken: SpokenNames, drop: (text: string) => boolean = () => false): Set<string> {
  const roster = buildRoster({
    teams: s.teams,
    players: s.players.map(p => ({ id: p.id, full_name: p.name, position: p.position, notes: p.notes ?? null })),
    settings: { bid_increment: s.settings.increment, min_starting_bid: s.settings.startingBid, token_budget_per_team: s.settings.budget },
    auctionPlayers: s.players.filter(p => !p.team).map(() => ({ starting_bid: s.settings.startingBid })),
    spoken,
  });
  return new Set(buildInventory(ML_PHRASEBOOK, roster).filter(i => !drop(i.text)).map(i => inventoryKey(i.ref, i.text)));
}

const KIND: Record<CommentaryLine['kind'], LineKind> = { nominate: 'major', sold: 'major', unsold: 'major', status: 'major', bid: 'bid', timer: 'timer', color: 'color' };

interface Run {
  spoken: Array<{ t: number; line: DirectedLine; cut: boolean }>;
  notRendered: DirectedLine[];
  prefetches: CommentaryLine[][];
  bids: Array<{ t: number; amount: number }>;
  runtime: CommentaryRuntime;
}

function run(script: AuctionScript, keys: Set<string>, spoken: SpokenNames, opts: CommentaryRuntimeOptions = {}): Run {
  const clock = new FakeClock();
  const sim = new LiveAuctionSim(script, clock.now);
  const out: Run = { spoken: [], notRendered: [], prefetches: [], bids: [], runtime: null as never };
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

const spoken = spokenOf(whole);
const keys = manifestFor(whole, spoken);
const R = run(whole, keys, spoken);
const texts = R.spoken.map(s => s.line.parts.map(p => p.text).join(' | '));

describe('commentary runtime over the whole auction (integrated path, fake engine)', () => {
  it('every spoken part is in the manifest, and nothing was asked for that is not', () => {
    for (const s of R.spoken) for (const p of s.line.parts) expect(keys.has(inventoryKey(p.ref, p.text)), `${p.ref}|${p.text}`).toBe(true);
    expect(R.notRendered.map(l => l.parts.map(p => p.text).join(' | '))).toEqual([]);
  });

  it('names are spoken as the manifest spells them (no Latin script in any line)', () => {
    expect(texts.length).toBeGreaterThan(150);
    for (const t of texts) expect(t, t).not.toMatch(/[A-Za-z]/);
    expect(texts.some(t => t.includes('ടീം കിരൺ'))).toBe(true);
  });

  it('narrates every moment: status, nominations, bids, countdown, sold, unsold, colour, the randomiser', () => {
    const kinds = new Set(R.spoken.map(s => s.line.kind));
    for (const k of ['status', 'nominate', 'bid', 'timer', 'sold', 'unsold', 'color']) expect(kinds.has(k as never), k).toBe(true);
    const reveals = R.spoken.filter(s => s.line.storyline === 'randomiser' && s.line.kind === 'sold');
    expect(reveals).toHaveLength(6);
    expect(R.spoken.at(-1)!.line.sources[0]).toMatch(/^status\.end/);
  });

  it('bid calls start within 950 ms of their bid and call the current price', () => {
    for (const s of R.spoken.filter(x => x.line.kind === 'bid')) {
      const b = [...R.bids].reverse().find(x => x.t <= s.t)!;
      expect(s.t - b.t).toBeLessThanOrEqual(950);
      expect(s.line.parts[0].text).toBe(`${mlPriceWord(b.amount)}!`);
    }
  });

  it('prefetches only manifest clips, at most 240 at a time, the price neighbourhood first in a lot', () => {
    expect(R.prefetches.length).toBeGreaterThan(30);
    for (const list of R.prefetches) {
      expect(list.length).toBeLessThanOrEqual(240);
      for (const l of list) expect(keys.has(inventoryKey(l.parts[0].ref, l.parts[0].text)), l.parts[0].text).toBe(true);
    }
    const inLot = R.prefetches.find(l => l[0]?.sources[0] === 'part.price.rising');
    expect(inLot).toBeTruthy();
  });
});

describe('commentary runtime: a player rendered after the manifest is left unnamed', () => {
  const late = whole.players.find(p => p.id === 'p17')!;
  const partial = manifestFor(whole, spoken, text => text.includes(late.spoken!));
  const r = run(whole, partial, spoken);

  it('the roster drops names without a rendered clip, so no line is lost for it', () => {
    expect(r.runtime.currentRoster.players.some(p => p.id === late.id)).toBe(false);
    expect(r.notRendered).toEqual([]);
    for (const s of r.spoken) for (const p of s.line.parts) expect(p.text.includes(late.spoken!)).toBe(false);
    // The lot still has its nomination, without the name.
    expect(r.spoken.filter(s => s.line.kind === 'nominate')).toHaveLength(R.spoken.filter(s => s.line.kind === 'nominate').length);
  });

  it('liveRoster keeps every rendered name and price', () => {
    const roster = r.runtime.currentRoster;
    expect(roster.teams).toHaveLength(9);
    expect(roster.prices[0]).toBe(50);
    expect(liveRoster({ teams: [], auctionPlayers: [], settings: null }, null).teams).toEqual([]);
  });
});

describe('commentary runtime over a partial inventory (the offline demo bundle, onlyRendered)', () => {
  const roster = buildRoster({
    teams: whole.teams,
    players: whole.players.filter(p => !p.team).map(p => ({ id: p.id, full_name: p.name, position: p.position, notes: null })),
    settings: { bid_increment: whole.settings.increment, min_starting_bid: whole.settings.startingBid, token_budget_per_team: whole.settings.budget },
    auctionPlayers: whole.players.filter(p => !p.team).map(() => ({ starting_bid: whole.settings.startingBid })),
    spoken,
  });
  const demoKeys = new Set(buildDemoInventory(ML_PHRASEBOOK, roster).map(i => inventoryKey(i.ref, i.text)));
  const plain = run(whole, demoKeys, spoken);
  const only = run(whole, demoKeys, spoken, { onlyRendered: true });

  it('without it, many lines ask for a variant that was not rendered and are lost', () => {
    expect(plain.notRendered.length).toBeGreaterThan(50);
  });

  it('with it, the director asks only for rendered clips and still narrates the auction', () => {
    expect(only.notRendered).toEqual([]);
    for (const s of only.spoken) for (const p of s.line.parts) expect(demoKeys.has(inventoryKey(p.ref, p.text)), `${p.ref}|${p.text}`).toBe(true);
    const kinds = new Set(only.spoken.map(s => s.line.kind));
    for (const k of ['status', 'nominate', 'bid', 'timer', 'sold']) expect(kinds.has(k as never), k).toBe(true);
    expect(only.spoken.length).toBeGreaterThan(plain.spoken.length);
  });

  it('is off by default: a full manifest speaks exactly the same lines', () => {
    const again = run(whole, keys, spoken, { onlyRendered: true });
    expect(again.spoken.map(s => s.line.parts.map(p => p.text).join(' | '))).toEqual(texts);
  });
});

describe('manifest spoken names (contract)', () => {
  const base = { version: 1, lang: 'ml', voice: 'v1', generatedAt: new Date(0).toISOString(), clips: [] };

  it('the Worker accepts and normalises spoken maps, refuses bad ones', () => {
    const ok = parseManifest({ ...base, spoken: { teams: { t1: ' കിരൺ ' }, orgs: { CUSAT: 'കുസാറ്റ്' } } });
    expect(ok.ok && ok.value.spoken).toEqual({ teams: { t1: 'കിരൺ' }, orgs: { CUSAT: 'കുസാറ്റ്' } });
    expect(parseManifest(base).ok && 'spoken' in (parseManifest(base) as { value: object }).value).toBe(false);
    for (const bad of ['x', { nick: {} }, { teams: [] }, { players: { a: '' } }, { players: { a: 3 } }]) expect(parseSpoken(bad).ok, JSON.stringify(bad)).toBe(false);
    const big = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`t${i}`, 'x']));
    expect(parseSpoken({ teams: big }).ok).toBe(false);
  });

  it('the client keeps spoken through parseClipManifest', () => {
    const m = parseClipManifest({ ...base, enabled: true, spoken: { players: { p1: 'ഫ്രാൻസിസ്', bad: 4 } } });
    expect(m?.spoken).toEqual({ players: { p1: 'ഫ്രാൻസിസ്' } });
    expect(parseSpokenNames(null)).toBeNull();
  });
});
