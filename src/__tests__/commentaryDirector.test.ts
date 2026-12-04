import { describe, it, expect, beforeEach } from 'vitest';
import type { AuctionEvent } from '@/features/auction/live/types';
import type { Cue, IntensityLevel } from '@/features/auction/live/intensity';
import {
  CommentaryDirector,
  ML_PHRASEBOOK,
  VariantPicker,
  buildInventory,
  buildRoster,
  estimateMs,
  inventoryKey,
  inventoryKeys,
  mlPriceWord,
  type DirectedLine,
  type DirectorInput,
  type StoryView,
  type TalkingPoint,
} from '@/lib/commentary';

const roster = buildRoster({
  teams: [
    { id: 'a', name: 'Team Kiran' },
    { id: 'b', name: 'Team Arun' },
    { id: 'c', name: 'Team Ryyan' },
  ],
  players: [
    { id: 'p1', full_name: 'Francis Jyothis', position: 'GK', notes: 'Model Engineering College · Also Defence' },
    { id: 'p2', full_name: 'Akhil Babu', position: 'MID', notes: null },
  ],
  settings: { bid_increment: 10, min_starting_bid: 50, token_budget_per_team: 1000 },
  spoken: { teams: { a: 'കിരൺ', b: 'അരുൺ', c: 'റയാൻ' }, players: { p1: 'ഫ്രാൻസിസ് ജ്യോതിസ്', p2: 'അഖിൽ ബാബു' }, orgs: { 'Model Engineering College': 'മോഡൽ എഞ്ചിനീയറിംഗ് കോളേജ്' } },
});
const inventory = inventoryKeys(buildInventory(ML_PHRASEBOOK, roster));
const inInventory = (lines: DirectedLine[]) => lines.every(l => l.parts.every(p => inventory.has(inventoryKey(p.ref, p.text))));

let now = 1_000_000;
let seq = 0;
let dir: CommentaryDirector;
let dropped: number[];

const state = (level: IntensityLevel, s: Partial<DirectorInput['intensity']['signals']> = {}, extra: Partial<DirectorInput['intensity']> = {}): DirectorInput['intensity'] =>
  ({ level, hush: false, peakLevel: level, endedLot: null, signals: { bidCount: 1, burst: 1, gapMs: null, jumpIncrements: 0, ...s }, ...extra }) as DirectorInput['intensity'];

const ev = (e: Record<string, unknown>): AuctionEvent => ({ id: `e${seq + 1}`, seq: ++seq, at: now, ...e }) as unknown as AuctionEvent;
const nominate = (pid = 'p2', inp: Partial<DirectorInput> = {}) =>
  dir.onEvents([ev({ type: 'nominated', player: { id: pid, full_name: 'x', position: pid === 'p1' ? 'GK' : 'MID', notes: null }, startingBid: 50, auctionPlayer: null })], { now, intensity: state('calm'), timerEndsAt: now + 20000, ...inp });
let leader: string | null = null;
let amount = 50;
const bid = (team: string, amt: number, intensity = state('calm'), inp: Partial<DirectorInput> = {}) => {
  const e = ev({ type: 'bid', bid: { id: `b${seq}`, player_id: 'p2', team_id: team, amount: amt, created_at: '' }, team: { id: team, name: team }, amount: amt, previousAmount: leader ? amount : null, previousTeam: null, delta: leader ? amt - amount : null, player: null });
  leader = team;
  amount = amt;
  return dir.onEvents([e], { now, intensity, timerEndsAt: now + 15000, ...inp });
};
const story = (points: TalkingPoint[]): StoryView & { spent: string[]; released: string[] } => {
  const s = {
    spent: [] as string[],
    released: [] as string[],
    points: (_now: number, moment?: string) => points.filter(p => !s.spent.includes(p.id) && (!moment || p.moments.includes(moment as never))),
    spend: (id: string) => void s.spent.push(id),
    release: (id: string) => {
      s.released.push(id);
      s.spent = s.spent.filter(x => x !== id);
    },
  };
  return s;
};
const point = (o: Partial<TalkingPoint>): TalkingPoint => ({
  id: `pt${Math.random()}`,
  key: 'k',
  storyline: 'need',
  variant: 'needBidder',
  priority: 5,
  moments: ['bidding'],
  lot: 1,
  at: now,
  expiresAt: now + 60000,
  teams: ['a'],
  position: 'MID',
  ...o,
});
const gapCue = (id: Cue['id'], o: Partial<Cue> = {}): Cue => ({ id, form: 'gap', priority: 2, teams: [], at: now, expiresAt: now + 2000, seq: null, serial: Math.floor(Math.random() * 1e6), amount: 50, ...o });
const commentary = (lines: DirectedLine[]) => lines.filter(l => l.storyline && l.storyline !== 'randomiser');

beforeEach(() => {
  now = 1_000_000;
  seq = 0;
  leader = null;
  amount = 50;
  dir = new CommentaryDirector(ML_PHRASEBOOK, roster);
  dropped = [];
  dir.onCueDropped = s => dropped.push(s);
});

describe('director: bid calls by level', () => {
  it('calm: price, team, an informative phrase; every part from the inventory', () => {
    nominate();
    now += 4000;
    const [l] = bid('a', 50);
    expect(l.kind).toBe('bid');
    expect(l.parts.map(p => p.text).slice(0, 2)).toEqual(['അമ്പത്!', 'ടീം കിരൺ!']);
    expect(l.parts).toHaveLength(3);
    expect(l.parts[2].ref).toBe('calm');
    expect(inInventory([l])).toBe(true);
  });

  it('heated and quick: the price alone when the team would run past the next bid', () => {
    nominate();
    now += 4000;
    bid('a', 50);
    now += 1100;
    const [l] = bid('b', 60, state('heated', { bidCount: 2, burst: 2, gapMs: 1100 }));
    expect(l.parts.map(p => p.text)).toEqual(['അറുപത്!']);
  });

  it('frenzy: the price chant on peak, the team every third call, never a phrase', () => {
    nominate();
    const lines: DirectedLine[] = [];
    for (let i = 1; i <= 6; i++) {
      now += 700;
      lines.push(...bid(i % 2 ? 'a' : 'b', 50 + i * 10, state('frenzy', { bidCount: i, burst: 3, gapMs: 700 })));
    }
    for (const l of lines) {
      expect(l.parts.every(p => p.ref === 'peak')).toBe(true);
      expect(l.parts.length).toBe(l.parts.length === 2 ? 2 : 1);
    }
    expect(lines.filter(l => l.parts.length === 2).length).toBe(2); // bids 3 and 6
    expect(lines[0].parts[0].text).toBe(`${mlPriceWord(60)}!`);
  });

  it('a tracker tail cue replaces the phrase and is carried on the line', () => {
    nominate();
    now += 4000;
    bid('a', 50);
    now += 5000; // past the 8 s spacing of the nomination's colour line
    const e = seq + 1;
    const cue: Cue = { id: 'statement', form: 'tail', priority: 2, teams: ['Team Kiran'], at: now, expiresAt: now, seq: e, serial: 7, amount: 120 };
    const [l] = bid('a', 120, state('building', { bidCount: 2, jumpIncrements: 7 }), { cues: [cue] });
    expect(l.cueSerial).toBe(7);
    expect(l.storyline).toBe('callout:statement');
    expect(l.sources.some(s => s.startsWith('callout.statement'))).toBe(true);
  });

  it('a price off the ladder is never said, an unknown team is left out', () => {
    nominate();
    now += 4000;
    const [off] = bid('a', 53);
    expect(off.parts[0].text).toBe('ടീം കിരൺ!');
    now += 4000;
    const [unknown] = bid('zzz', 70);
    expect(unknown.parts[0].text).toBe(`${mlPriceWord(70)}!`);
    expect(unknown.parts.some(p => /\{|zzz/.test(p.text))).toBe(false);
    expect(inInventory([off, unknown])).toBe(true);
  });
});

describe('director: variant rotation', () => {
  it('never the same variant twice in a row, deterministic for a seed', () => {
    const a = new VariantPicker(5);
    const b = new VariantPicker(5);
    let prev = -1;
    for (let i = 0; i < 500; i++) {
      const x = a.index('pool', 4);
      expect(x).not.toBe(prev);
      expect(b.index('pool', 4)).toBe(x);
      prev = x;
    }
  });

  it('consecutive calm bid lines never repeat their phrase', () => {
    nominate();
    let prev = '';
    for (let i = 0; i < 30; i++) {
      now += 9000;
      const [l] = bid(i % 2 ? 'a' : 'b', 60 + i * 10, state('calm', { bidCount: 2 }));
      const tail = l.parts[2].text;
      expect(tail).not.toBe(prev);
      prev = tail;
    }
  });
});

describe('director: countdown calls', () => {
  it('going once at 6 s and twice at 3 s left, once each, never late', () => {
    nominate();
    now += 4000;
    bid('a', 50);
    const endsAt = now + 15000;
    now = endsAt - 6000;
    const once = dir.tick({ now, intensity: state('calm'), timerEndsAt: endsAt });
    expect(once.map(l => l.kind)).toEqual(['timer']);
    expect(dir.tick({ now: now + 100, intensity: state('calm'), timerEndsAt: endsAt })).toEqual([]);
    // twice, 700 ms late: skipped (the English narrator's 600 ms rule)
    now = endsAt - 3000 + 700;
    expect(dir.tick({ now, intensity: state('calm'), timerEndsAt: endsAt }).filter(l => l.kind === 'timer')).toEqual([]);
  });

  it('after a hot lot the once call carries the price (and the team when it fits in 3 s)', () => {
    nominate();
    now += 4000;
    bid('a', 150, state('heated'));
    const endsAt = now + 15000;
    now = endsAt - 6000;
    const [l] = dir.tick({ now, intensity: state('calm', {}, { peakLevel: 'heated' }), timerEndsAt: endsAt });
    expect(l.parts[0].text).toBe(`${mlPriceWord(150)}...`);
    expect(l.estMs).toBeLessThanOrEqual(3000);
  });

  it('no bid: a last call at 6 s, nothing at 3 s', () => {
    nominate();
    const endsAt = now + 20000;
    now = endsAt - 6000;
    const [l] = dir.tick({ now, intensity: state('calm'), timerEndsAt: endsAt });
    expect(l.sources.some(s => s.startsWith('countdown.last'))).toBe(true);
    now = endsAt - 3000;
    expect(dir.tick({ now, intensity: state('calm'), timerEndsAt: endsAt })).toEqual([]);
  });
});

describe('director: commentary budget', () => {
  it('a storyline in the quiet gap after a bid (3 s), spent on the story', () => {
    const s = story([point({ teams: ['a'] })]);
    nominate('p2', { story: s });
    now += 6000;
    bid('a', 50, state('calm'), { story: s });
    now += 2900;
    expect(dir.tick({ now, intensity: state('calm'), story: s, timerEndsAt: now + 12000 })).toEqual([]);
    now += 200;
    const [l] = dir.tick({ now, intensity: state('calm'), story: s, timerEndsAt: now + 12000 });
    expect(l.kind).toBe('color');
    expect(l.storyline).toBe('need');
    expect(s.spent).toHaveLength(1);
    expect(l.expiresAt).toBeGreaterThan(now);
  });

  it('at most one commentary line per 8 s and three per lot (the nomination colour included); dropped cues are reported', () => {
    const out: DirectedLine[] = [...nominate()];
    for (let i = 0; i < 12; i++) {
      now += 3000;
      out.push(...dir.tick({ now, intensity: state('calm'), cues: [gapCue('milestone', { data: { multiple: 2 } })], timerEndsAt: now + 15000 }));
    }
    const c = commentary(out);
    expect(c.length).toBe(3);
    for (let i = 1; i < c.length; i++) expect(c[i].at - c[i - 1].at).toBeGreaterThanOrEqual(8000);
    expect(dropped.length).toBe(10);
  });

  it('never in frenzy', () => {
    const s = story([point({ storyline: 'rivalry', variant: 'rivalry', teams: ['a', 'b'] })]);
    nominate('p2', { story: s });
    now += 4000;
    bid('a', 50, state('frenzy'), { story: s });
    now += 4000;
    expect(dir.tick({ now, intensity: state('frenzy'), story: s, timerEndsAt: now + 11000, cues: [gapCue('milestone', { data: { multiple: 2 } })] })).toEqual([]);
  });

  it('a colour line must end 400 ms before the next countdown call', () => {
    nominate();
    now += 9000;
    const cue = gapCue('milestone', { data: { multiple: 3 } });
    // 6.5 s left: the once call is due in 0.5 s, nothing fits.
    expect(dir.tick({ now, intensity: state('calm'), cues: [cue], timerEndsAt: now + 6500 })).toEqual([]);
    expect(dropped).toEqual([cue.serial]);
    const ok = dir.tick({ now, intensity: state('calm'), cues: [gapCue('milestone', { data: { multiple: 3 } })], timerEndsAt: now + 6000 + estimateMs([{ text: 'തുടക്കവിലയുടെ മൂന്നിരട്ടി!' }]) + 1000 });
    expect(ok).toHaveLength(1);
    expect(ok[0].mustEndBy).toBeLessThanOrEqual(now + 6000 + 2000);
  });

  it('a dropped line gives its budget and its story point back', () => {
    const s = story([point({ teams: ['a'] }), point({ teams: ['a'], storyline: 'purse', variant: 'spent' })]);
    nominate('p2', { story: s });
    now += 6000;
    bid('a', 50, state('calm'), { story: s });
    now += 3000;
    const [l] = dir.tick({ now, intensity: state('calm'), story: s, timerEndsAt: now + 12000 });
    dir.settle(l, 'dropped', now);
    expect(s.released).toEqual([l.pointId]);
    now += 500;
    bid('b', 60, state('calm'), { story: s });
    now += 3000;
    expect(dir.tick({ now, intensity: state('calm'), story: s, timerEndsAt: now + 12000 })).toHaveLength(1);
  });
});

describe('director: nomination, sold, unsold, randomiser, status', () => {
  it('calm nomination is short (about 4 s) and every part is from the inventory', () => {
    for (let i = 0; i < 6; i++) {
      now += 60000;
      const [l] = nominate(i % 2 ? 'p1' : 'p2');
      expect(l.kind).toBe('nominate');
      expect(l.estMs).toBeLessThanOrEqual(5200);
      expect(inInventory([l])).toBe(true);
    }
  });

  it('sold: by the lot peak, hammer + team + price, peak refs after a frenzy', () => {
    nominate();
    now += 4000;
    bid('a', 230, state('frenzy'));
    now += 15000;
    const sold = ev({ type: 'sold', player: { id: 'p2', full_name: 'x' }, team: { id: 'a', name: 'Team Kiran' }, price: 230, bidCount: 9 });
    const [l] = dir.onEvents([sold], { now, intensity: state('calm', {}, { peakLevel: 'calm', endedLot: { seq: sold.seq, peak: 0.9, peakLevel: 'frenzy' } }) });
    expect(l.kind).toBe('sold');
    expect(l.level).toBe('frenzy');
    expect(l.delayMs).toBeGreaterThan(0);
    expect(l.parts.slice(1, 3).map(p => p.text)).toEqual(['ടീം കിരൺ!', `${mlPriceWord(230)}!`]);
    expect(l.parts.every(p => p.ref !== 'calm')).toBe(true);
  });

  it('unsold names the player; status lines for start, pause, resume, end', () => {
    nominate();
    now += 20000;
    const [u] = dir.onEvents([ev({ type: 'unsold', player: { id: 'p2', full_name: 'x' } })], { now, intensity: state('calm') });
    expect(u.parts.map(p => p.text)).toContain('അഖിൽ ബാബു...');
    const kinds = ['pending>active', 'active>paused', 'paused>active', 'active>completed'].map(x => {
      const [from, to] = x.split('>');
      return dir.onEvents([ev({ type: 'status', from, to })], { now, intensity: state('calm') })[0]?.sources[0].split('.').slice(0, 2).join('.');
    });
    expect(kinds).toEqual(['status.start', 'status.pause', 'status.resume', 'status.end']);
  });

  it('randomiser: intro, one line per reveal (player, connector, team), outro', () => {
    const lines = dir.onEvents(
      [
        { type: 'randomiserStart', at: now, total: 2 },
        { type: 'randomiserReveal', at: now, playerId: 'p1', teamId: 'b', index: 0, total: 2 },
        { type: 'randomiserReveal', at: now, playerId: 'nobody', teamId: 'c', index: 1, total: 2 },
        { type: 'randomiserEnd', at: now, total: 2 },
      ],
      { now, intensity: state('calm') }
    );
    expect(lines.map(l => l.kind)).toEqual(['status', 'sold', 'sold', 'status']);
    expect(lines[1].parts[0].text).toBe('ഫ്രാൻസിസ് ജ്യോതിസ്!');
    expect(lines[1].parts[2].text).toBe('ടീം അരുൺ!');
    expect(lines[2].parts.map(p => p.text)).toEqual([expect.any(String), 'ടീം റയാൻ!']);
    expect(inInventory(lines)).toBe(true);
  });
});
