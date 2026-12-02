import { describe, it, expect, beforeEach } from 'vitest';
import { numberWords } from '../lib/announcer/numbers';
import {
  LinePicker,
  MOMENT_SPEED,
  bidLine,
  callWords,
  countdownLine,
  bidMoment,
  countdownMoment,
  defaultAnnouncerScript,
  nominateLine,
  positionWord,
  resolveScript,
  scriptLine,
  soldLine,
  withArticle,
  splitParts,
  type CountdownCallState,
  type Line,
} from '../lib/announcer/script';
import { planLines } from '../lib/announcer/plan';
import { calloutLine } from '../lib/announcer/script';
import { browserVoiceFor, deliveryFor, NEUTRAL_DELIVERY } from '../lib/announcer/delivery';
import { CALLOUT_IDS, type Cue } from '../features/auction/live/intensity';
import { narratorStatusLabel, onClipFailed, onClipLate, routeLine } from '../lib/announcer/policy';
import { Narrator, type NarratorClock, type SpeechPort } from '../lib/announcer/narrator';
import { pickVoice, rankVoices, type VoiceLike } from '../lib/announcer/voices';
import { fallbackUrlOverride, narrateUrlOverride, narratorOn, parseAnnouncerPref, serializeAnnouncerPref, DEFAULT_ANNOUNCER_PREF } from '../lib/announcer/prefs';

/* ------------------------------------------------------------------ numbers & words */

describe('numberWords / auctioneer calls', () => {
  it('reads numbers naturally', () => {
    expect(numberWords(0)).toBe('zero');
    expect(numberWords(75)).toBe('seventy-five');
    expect(numberWords(150)).toBe('one hundred and fifty');
    expect(numberWords(120, { casual: true })).toBe('a hundred and twenty');
    expect(numberWords(1250)).toBe('one thousand, two hundred and fifty');
  });
  it('calls prices like an auctioneer', () => {
    expect(callWords(60)).toBe('sixty');
    expect(callWords(100)).toBe('a hundred');
    expect(callWords(150)).toBe('one-fifty');
    expect(callWords(105)).toBe('one-oh-five');
    expect(callWords(200)).toBe('two hundred');
    expect(callWords(250)).toBe('two-fifty');
    expect(callWords(1000)).toBe('a thousand');
    expect(callWords(1250)).toBe('twelve-fifty');
  });
});

describe('position words', () => {
  it('maps every position code', () => {
    expect(positionWord('GK')).toBe('goalkeeper');
    expect(positionWord('DEF')).toBe('defender');
    expect(positionWord('MID')).toBe('midfielder');
    expect(positionWord('FWD')).toBe('forward');
    expect(positionWord('ALL_ROUNDER')).toBe('all-rounder');
    expect(positionWord(null)).toBeNull();
    expect(withArticle('all-rounder')).toBe('an all-rounder');
    expect(withArticle('forward')).toBe('a forward');
  });
});

/* ------------------------------------------------------------------ script lines */

/** rng that always picks the first variant (then rotation forces the second, etc.). */
const firstRng = () => 0;
const T = (l: Line | null) => l?.text ?? null;

describe('script lines per moment', () => {
  const sc = defaultAnnouncerScript;
  const base = { increment: 10, burst: 1 };

  it('nominate: lot, name, position word, opening price (calm delivery)', () => {
    const l = nominateLine(sc, new LinePicker(firstRng), { lot: 3, name: 'Lucas Silva', position: 'MID', amount: 60 });
    expect(l?.text).toBe('Lot three. Lucas Silva, midfielder. We start at sixty.'); // key 3 % 3 = 0
    expect(l?.speed).toBe(MOMENT_SPEED.nominate);
    const all = sc.nominate({ lot: 3, lotWords: 'three', name: 'Lucas Silva', position: 'all-rounder', amount: 60, price: 'sixty' });
    expect(all.some(x => x.includes('an all-rounder'))).toBe(true);
  });

  it('first bid, bid, bidding war, jump, burst; energy rises', () => {
    const p = new LinePicker(firstRng);
    expect(bidMoment({ ...base, amount: 60, team: 'Red Titans', previousTeam: null, delta: 0 })).toBe('firstBid');
    expect(T(bidLine(sc, p, { ...base, amount: 60, team: 'Red Titans', previousTeam: null, delta: 0 }))).toBe('Sixty! Red Titans get us going!');
    expect(bidMoment({ ...base, amount: 70, team: 'Blue Thunder', previousTeam: 'Red Titans', delta: 10 })).toBe('bid');
    // key 7 % 3 = 1
    expect(T(bidLine(sc, p, { ...base, amount: 70, team: 'Blue Thunder', previousTeam: 'Red Titans', delta: 10 }))).toBe('Seventy! Blue Thunder!');
    expect(T(bidLine(sc, p, { ...base, amount: 80, team: 'Shadow Wolves', previousTeam: 'Blue Thunder', delta: 10 }))).toBe('Eighty! Shadow Wolves take the lead!');
    expect(bidMoment({ ...base, count: 5, amount: 90, team: 'X', previousTeam: 'Y', delta: 10 })).toBe('war');
    expect(T(bidLine(sc, p, { ...base, count: 5, amount: 90, team: 'Shadow Wolves', previousTeam: 'Y', delta: 10 }))).toBe("Ninety! Shadow Wolves, the bidding's alive!");
    // ≥ 3 increments = jump
    expect(bidMoment({ ...base, amount: 120, team: 'Apex Predators', previousTeam: 'Blue Thunder', delta: 30 })).toBe('jump');
    expect(T(bidLine(sc, p, { ...base, amount: 120, team: 'Apex Predators', previousTeam: 'Blue Thunder', delta: 30 }))).toBe('One-twenty! What a jump from Apex Predators!'); // key 12 % 3 = 0
    // burst beats jump: latest amount and team only
    expect(bidMoment({ ...base, burst: 3, amount: 160, team: 'Golden Hawks', previousTeam: 'Y', delta: 50 })).toBe('burst');
    const b = bidLine(sc, p, { ...base, burst: 4, amount: 160, team: 'Golden Hawks', previousTeam: 'Y', delta: 10 });
    expect(b?.text).toBe('One-sixty! Golden Hawks!');
    expect(MOMENT_SPEED.nominate).toBeLessThan(MOMENT_SPEED.bid);
    expect(MOMENT_SPEED.war).toBe(MOMENT_SPEED.bid); // shared price clips
    expect(b?.speed).toBe(MOMENT_SPEED.burst);
  });

  it('sold, unsold, pause, resume, end, test, countdown', () => {
    const p = new LinePicker(firstRng);
    expect(T(soldLine(sc, p, { name: 'Lucas Silva', team: 'Red Titans', amount: 150 }))).toBe('Sold! Red Titans! One-fifty! What a signing!'); // key 15 % 3 = 0
    expect(T(soldLine(sc, new LinePicker(firstRng), { name: 'Lucas Silva', team: null, amount: 150 }))).toBe('Sold! One-fifty!'); // key 15 % 2 = 1
    expect(T(scriptLine(sc, p, 'unsold', { name: 'Lucas Silva' }))).toBe('No takers! Lucas Silva passes.');
    expect(T(scriptLine(sc, p, 'pause'))).toBe("We'll take a short pause.");
    expect(T(scriptLine(sc, p, 'resume'))).toBe('And we\'re back!');
    expect(T(scriptLine(sc, p, 'end'))).toBe("That's the end of the auction! Thank you, all!");
    expect(T(scriptLine(sc, p, 'test'))).toBe('Lot one, Marcus Vance. We open at fifty.');
    expect(T(countdownLine(sc, p, 'goingOnce', { team: 'Red Titans', amount: 90 }))).toBe('Going once…'); // key 9 % 3 = 0
    expect(T(countdownLine(sc, p, 'goingTwice', { team: 'Red Titans', amount: 90 }))).toBe('Going twice…');
    expect(T(countdownLine(sc, p, 'lastCall', { team: 'the room', amount: 50 }))).toBe('Fifty to start. Anyone?');
  });

  it('splits lines into reusable clip parts for the neural voice', () => {
    const p = new LinePicker(firstRng);
    const l = bidLine(defaultAnnouncerScript, p, { amount: 70, team: 'Blue Thunder', previousTeam: 'Red Titans', delta: 10, increment: 10, burst: 1 });
    expect(l?.parts).toEqual(['Seventy!', 'Blue Thunder!']);
    expect(l?.text).toBe('Seventy! Blue Thunder!');
    const sold = soldLine(defaultAnnouncerScript, new LinePicker(firstRng), { name: 'A', team: 'Red Titans', amount: 150 });
    expect(sold?.parts).toEqual(['Sold!', 'Red Titans!', 'One-fifty!', 'What a signing!']);
    // the price clip is the same one the bid calls use
    expect(sold?.parts[2]).toBe(bidLine(defaultAnnouncerScript, new LinePicker(firstRng), { amount: 150, team: 'X', previousTeam: 'Y', delta: 10, increment: 10, burst: 1 })?.parts[0]);
    expect(MOMENT_SPEED.sold).toBe(MOMENT_SPEED.bid);
    expect(splitParts('one|two')).toEqual(['One', 'Two']);
  });

  it('keeps every line short (under ~3s of speech ≈ 11 words)', () => {
    const moments = [
      ...sc.nominate({ lot: 12, lotWords: 'twelve', name: 'Alexander Montgomery', position: 'goalkeeper', amount: 150, price: 'one-fifty' }),
      ...sc.firstBid({ team: 'Shadow Wolves', amount: 60, price: 'sixty', previousTeam: null, increments: 1 }),
      ...sc.bid({ team: 'Shadow Wolves', amount: 60, price: 'one-twenty', previousTeam: 'X', increments: 1 }),
      ...sc.war({ team: 'Shadow Wolves', amount: 60, price: 'one-twenty', previousTeam: 'X', increments: 1 }),
      ...sc.jump({ team: 'Apex Predators', amount: 60, price: 'one-twenty', previousTeam: 'X', increments: 3 }),
      ...sc.sold({ team: 'Apex Predators', name: 'Alexander Montgomery', amount: 150, price: 'one-fifty' }),
      ...sc.unsold({ name: 'Alexander Montgomery' }),
    ];
    for (const l of moments) expect(l.replace(/\|/g, ' ').split(/\s+/).length, l).toBeLessThanOrEqual(11);
  });
});

describe('intensity-aware lines', () => {
  const sc = defaultAnnouncerScript;
  const base = { increment: 10, burst: 1 };
  const cue = (id: Cue['id'], form: Cue['form'], teams: string[], data = {}): Cue => ({ id, form, priority: 1, teams, at: 0, expiresAt: 0, seq: 1, serial: 1, amount: 160, data });

  it('no level: exactly today\'s lines; a level picks its pool', () => {
    const b = { ...base, amount: 70, team: 'Blue Thunder', previousTeam: 'Red Titans', delta: 10 };
    expect(T(bidLine(sc, new LinePicker(firstRng), b))).toBe('Seventy! Blue Thunder!');
    expect(T(bidLine(sc, new LinePicker(firstRng), { ...b, level: 'calm' }))).toBe('Seventy! Blue Thunder step up.'); // key 7 % 4 = 3
    expect(T(bidLine(sc, new LinePicker(firstRng), { ...b, level: 'heated' }))).toBe('Seventy! Right back!');
    // frenzy: a price chant, the bare team name every third call
    expect(T(bidLine(sc, new LinePicker(firstRng), { ...b, level: 'frenzy', count: 7 }))).toBe('Seventy!');
    expect(T(bidLine(sc, new LinePicker(firstRng), { ...b, level: 'frenzy', count: 9 }))).toBe('Seventy! Blue Thunder!');
  });

  it('a tail cue replaces the team phrase; plain keeps the normal line', () => {
    const l = bidLine(sc, new LinePicker(firstRng), { ...base, amount: 160, team: 'Golden Hawks', previousTeam: 'Red Titans', delta: 10, level: 'calm' }, cue('lateBid', 'tail', ['Golden Hawks'], { late: 'late' }));
    expect(l?.parts).toEqual(['One-sixty!', 'A late bid from Golden Hawks!']); // key 16 % 3 = 1
    expect(l?.callout).toBe('lateBid');
    expect(l?.plain?.[0]).toBe('One-sixty!');
    expect(l?.plain?.length).toBe(2);
    expect(l?.speed).toBe(MOMENT_SPEED.bid);
  });

  it('sold: hot forms by peak level, one suffix part, plain without it', () => {
    const l = soldLine(sc, new LinePicker(firstRng), { name: 'A', team: 'Golden Hawks', amount: 180, peakLevel: 'frenzy' }, 10, cue('firstSale', 'suffix', ['Golden Hawks']));
    expect(l?.parts).toEqual(['Sold!', 'Golden Hawks win it!', 'One-eighty!', 'Take a bow!', 'First signing tonight!']); // key 18 % 4 = 2
    expect(l?.plain).toEqual(['Sold!', 'Golden Hawks win it!', 'One-eighty!', 'Take a bow!']);
    expect(l?.alt).toEqual(['Sold!', 'One-eighty!']);
  });

  it('countdown: hush and hot-lot forms carry price and team', () => {
    expect(T(countdownLine(sc, new LinePicker(firstRng), 'goingOnce', { team: 'Golden Hawks', amount: 180, hush: true, peakLevel: 'heated' }))).toBe('One-eighty with Golden Hawks… Going once…');
    expect(T(countdownLine(sc, new LinePicker(firstRng), 'goingTwice', { team: 'Golden Hawks', amount: 180, peakLevel: 'heated' }))).toBe('Fair warning… Going twice…');
    expect(T(countdownLine(sc, new LinePicker(firstRng), 'goingOnce', { team: 'Golden Hawks', amount: 90, peakLevel: 'calm' }))).toBe('Going once…');
  });

  it('every callout has a line, no rating words, at most one "!" per part', () => {
    for (const id of CALLOUT_IDS) {
      const l = calloutLine(sc, new LinePicker(firstRng), { id, form: 'tail', teams: ['Red Titans', 'Blue Thunder'], amount: 50, data: {} });
      expect(l?.parts.length, id).toBeGreaterThan(0);
      for (const p of l!.parts) {
        expect((p.match(/!/g) ?? []).length, p).toBeLessThanOrEqual(1);
        expect(p, p).not.toMatch(/rating|rated|\d/i);
      }
    }
  });
});

describe('intensity delivery', () => {
  it('off: today\'s delivery exactly', () => {
    expect(deliveryFor(null)).toBe(NEUTRAL_DELIVERY);
    expect(NEUTRAL_DELIVERY).toMatchObject({ rate: 1, partGapMs: 60, presenceDb: 3.5, wet: 0.16, duck: 0.45, bidGapMs: 900 });
    expect(deliveryFor({ heat: 0.1, level: 'calm', hush: false })).toMatchObject({ rate: 1, partGapMs: 60, presenceDb: 3.5, wet: 0.16, duck: 0.45, bidGapMs: 900 });
  });
  it('rises with heat up to the one-semitone cap; bid gap per level; hush relaxes', () => {
    const f = deliveryFor({ heat: 0.97, level: 'frenzy', hush: false });
    expect(f).toMatchObject({ rate: 1.06, partGapMs: 25, presenceDb: 5.5, wet: 0.09, duck: 0.35, bidGapMs: 600 });
    let prev = 0;
    for (let h = 0; h <= 1; h += 0.05) {
      const d = deliveryFor({ heat: h, level: 'heated', hush: false });
      expect(d.rate).toBeGreaterThanOrEqual(prev);
      expect(d.rate).toBeLessThanOrEqual(1.06);
      prev = d.rate;
    }
    expect(deliveryFor({ heat: 0.5, level: 'heated', hush: true })).toMatchObject({ rate: 0.97, partGapMs: 140, wet: 0.2, bidGapMs: 900 });
    expect(deliveryFor({ heat: 0.97, level: 'frenzy', hush: false }, { pitchLift: false }).rate).toBe(1);
  });
  it('browser voice: rate x (1 + 0.08 heat), pitch + 0.06 heat', () => {
    const d = deliveryFor({ heat: 1, level: 'frenzy', hush: false });
    expect(browserVoiceFor(d, 1.1, 0.85)).toEqual({ rate: 1.1 * 1.08, pitch: 0.85 + 0.06 });
    expect(browserVoiceFor(d, 1.1, 0.85, { pitchLift: false }).pitch).toBe(0.85);
    expect(browserVoiceFor(NEUTRAL_DELIVERY, 1.1, 0.85)).toEqual({ rate: 1.1, pitch: 0.85 });
  });
  it('prefs: intensity and pitch lift default on, persist; ?intensity=0 overrides', () => {
    expect(DEFAULT_ANNOUNCER_PREF.intensity).toBe(true);
    expect(DEFAULT_ANNOUNCER_PREF.pitchLift).toBe(true);
    const p = parseAnnouncerPref(serializeAnnouncerPref({ ...DEFAULT_ANNOUNCER_PREF, intensity: false, pitchLift: false }));
    expect([p.intensity, p.pitchLift]).toEqual([false, false]);
    expect(parseAnnouncerPref('{"screen":true}').intensity).toBe(true);
  });
});

describe('variant rotation', () => {
  it('never picks the same variant twice in a row (random)', () => {
    let seed = 7;
    const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const p = new LinePicker(rng);
    let prev = '';
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const l = T(scriptLine(defaultAnnouncerScript, p, 'pause'))!;
      expect(l).not.toBe(prev);
      seen.add(l);
      prev = l;
    }
    expect(seen.size).toBe(3);
  });

  it('keyed picks are deterministic and still never repeat', () => {
    const p = new LinePicker(firstRng);
    // same key twice: the second is bumped to the next variant
    const a = T(scriptLine(defaultAnnouncerScript, p, 'resume', {}, 4));
    const b = T(scriptLine(defaultAnnouncerScript, p, 'resume', {}, 4));
    expect(a).not.toBe(b);
    // consecutive price steps rotate
    const q = new LinePicker(firstRng);
    const seq = [7, 8, 9, 10].map(k => T(bidLine(defaultAnnouncerScript, q, { amount: k * 10, team: 'A', previousTeam: 'B', delta: 10, increment: 10, burst: 1 })));
    for (let i = 1; i < seq.length; i++) expect(seq[i]).not.toBe(seq[i - 1]);
    // a different moment has its own memory
    expect(T(scriptLine(defaultAnnouncerScript, p, 'pause'))).toBe("We'll take a short pause.");
  });

  it('track overrides merge over the default and a throwing override falls back', () => {
    const sc = resolveScript({ sold: ({ team }) => [`Done. ${team} get their player.`], unsold: () => { throw new Error('x'); } });
    const p = new LinePicker(firstRng);
    expect(T(soldLine(sc, p, { name: 'A', team: 'Red Titans', amount: 100 }))).toBe('Done. Red Titans get their player.');
    expect(T(scriptLine(sc, p, 'unsold', { name: 'Lucas Silva' }))).toBe('No takers! Lucas Silva passes.');
    expect(sc.pause).toBe(defaultAnnouncerScript.pause);
  });
});

describe('prefetch planner', () => {
  const teams = ['Red Titans', 'Blue Thunder', 'Shadow Wolves', 'Golden Hawks', 'Apex Predators', 'Neon Strikers'];
  it('plans the next prices first, then sold / countdown, then the next bid for every other team, and predicts exactly what is said', () => {
    const picker = new LinePicker(firstRng);
    // Live: the opening bid was just called.
    bidLine(defaultAnnouncerScript, picker, { amount: 60, team: 'Red Titans', previousTeam: null, delta: 0, increment: 10, burst: 1 });
    const plan = planLines({
      script: defaultAnnouncerScript, picker, increment: 10, teams, leader: 'Red Titans', amount: 60, bidCount: 1,
      player: { name: 'Lucas Silva' }, next: { lot: 4, name: 'Tariq Al-Mansoor', position: 'DEF', amount: 50 },
    });
    const texts = plan.map(l => l.text);
    // the next prices on their own first (shared by every team / variant), then the hammer ...
    expect(texts.slice(0, 3)).toEqual(['Seventy!', 'Eighty!', 'Ninety!']);
    expect(plan[3].moment).toBe('sold');
    expect(plan[4].moment).toBe('goingOnce');
    expect(plan[5].moment).toBe('goingTwice');
    expect(texts.slice(6, 8)).toEqual(['A hundred!', 'One-ten!']);
    // ... the next lot's nomination, then the next bid for every team but the leader
    expect(plan[8].moment).toBe('nominate');
    expect(texts.slice(9, 14).every(t => t.startsWith('Seventy!'))).toBe(true);
    expect(texts.slice(9, 14).some(t => t.includes('Red Titans'))).toBe(false);
    expect(texts).toContain(T(soldLine(defaultAnnouncerScript, picker.clone(), { name: 'Lucas Silva', team: 'Red Titans', amount: 60 })));
    expect(texts.some(t => t.startsWith('Going once') || t.includes('going once'))).toBe(true);
    expect(texts.some(t => t.includes('Tariq Al-Mansoor'))).toBe(true);
    // idle warm-up at the end: every team's bid / war phrases
    expect(texts.slice(-3).every(t => !/^(Seventy|Eighty|Ninety|Sold)/.test(t))).toBe(true);
    expect(texts).toContain('Neon Strikers in!');
    expect(texts).toContain("Neon Strikers, the bidding's alive!");
    // What the live picker actually says for Blue Thunder at seventy is in the plan.
    const actual = bidLine(defaultAnnouncerScript, picker, { amount: 70, team: 'Blue Thunder', previousTeam: 'Red Titans', delta: 10, increment: 10, burst: 1, count: 2 });
    expect(texts).toContain(actual!.text);
    // ... and the plan was built on a clone: planning never moved the live rotation.
  });
  it('adds the whole price ladder (after the next lot) when asked', () => {
    const plan = planLines({
      script: defaultAnnouncerScript, picker: new LinePicker(firstRng), increment: 10, teams, leader: 'Red Titans', amount: 60, bidCount: 1,
      player: { name: 'Lucas Silva' }, ladder: { from: 50, to: 300 },
    });
    const texts = plan.map(l => l.text);
    expect(texts).toContain('Two-thirty!');
    expect(texts).toContain('Three hundred!');
    expect(texts).not.toContain('Three-ten!');
    expect(texts.filter(t => t === 'Seventy!').length).toBe(1);
  });
  it("slow device: bids planned as the price part only ('Seventy!')", () => {
    const plan = planLines({
      script: defaultAnnouncerScript, picker: new LinePicker(firstRng), increment: 10, teams, leader: 'Red Titans', amount: 60, bidCount: 1,
      player: { name: 'Lucas Silva' }, depth: 2, bids: 'amounts',
    });
    const bidParts = plan.filter(l => l.moment === 'bid' || l.moment === 'war' || l.moment === 'jump');
    expect(bidParts.length).toBeGreaterThan(0);
    expect(bidParts.every(l => l.parts.length === 1 && /^(Seventy|Eighty|Ninety)!$/.test(l.text))).toBe(true);
  });
  it('no bid lines at all when bids is false', () => {
    const plan = planLines({
      script: defaultAnnouncerScript, picker: new LinePicker(firstRng), increment: 10, teams, leader: 'Red Titans', amount: 60, bidCount: 1,
      player: { name: 'Lucas Silva' }, depth: 2, bids: false,
    });
    expect(plan.every(l => l.moment === 'sold' || l.moment === 'goingOnce' || l.moment === 'goingTwice')).toBe(true);
    expect(plan.some(l => /seventy/i.test(l.text))).toBe(true);
    expect(plan.some(l => /eighty|ninety/i.test(l.text))).toBe(false);
  });
});

describe('prefetch planner with intensity', () => {
  const teams = ['Red Titans', 'Blue Thunder', 'Shadow Wolves', 'Golden Hawks'];
  const base = {
    script: defaultAnnouncerScript, increment: 10, teams, leader: 'Red Titans', amount: 120, bidCount: 8,
    player: { name: 'Lucas Silva' }, next: { lot: 4, name: 'Tariq Al-Mansoor', position: 'DEF' as const, amount: 50 },
  };
  it('without intensity: the same plan as before', () => {
    const a = planLines({ ...base, picker: new LinePicker(firstRng) }).map(l => l.text);
    const b = planLines({ ...base, picker: new LinePicker(firstRng), intensity: null, armed: [] }).map(l => l.text);
    expect(b).toEqual(a);
  });
  it('armed callouts come right after the first block, before the ladder and the team calls', () => {
    const plan = planLines({
      ...base, picker: new LinePicker(firstRng), ladder: { from: 50, to: 400 },
      intensity: { level: 'heated', hush: false, peakLevel: 'heated', activeBidders: ['Red Titans', 'Blue Thunder'] },
      armed: [{ id: 'duel', teams: ['Red Titans', 'Blue Thunder'], data: { beat: 4 } }, { id: 'lull', teams: [] }, { id: 'hotSold', teams: ['Blue Thunder'] }],
    });
    const texts = plan.map(l => l.text);
    const nom = plan.findIndex(l => l.moment === 'nominate');
    const duel = texts.indexOf('Two-horse race!');
    expect(duel).toBeGreaterThan(nom);
    expect(texts.indexOf('Silence in the room…')).toBeGreaterThan(nom);
    expect(texts.some(t => /^Sold! .*Blue Thunder.* One-twenty!/.test(t))).toBe(true);
    const firstTeamCall = texts.findIndex(t => /^One-thirty! .+/.test(t));
    expect(duel).toBeLessThan(firstTeamCall);
    expect(duel).toBeLessThan(texts.indexOf('Two hundred!'));
    // heated tails of the active bidders are ahead of the far ladder
    expect(texts.indexOf('Blue Thunder!')).toBeGreaterThan(-1);
    expect(texts.indexOf('Blue Thunder!')).toBeLessThan(texts.indexOf('Two hundred!'));
    // idle warm-up: generic callout parts
    expect(texts).toContain('A new record for the night!');
  });
  it('predicted bid lines at a level match what is said; frenzy plans the price chant', () => {
    const picker = new LinePicker(firstRng);
    const I = { level: 'heated' as const, hush: false, peakLevel: 'heated' as const, activeBidders: ['Red Titans'] };
    const texts = planLines({ ...base, picker, intensity: I }).map(l => l.text);
    const said = bidLine(defaultAnnouncerScript, picker, { amount: 130, team: 'Blue Thunder', previousTeam: 'Red Titans', delta: 10, increment: 10, burst: 1, count: 9, level: 'heated' });
    expect(texts).toContain(said!.text);
    // at every level the plan predicts the line that is then said (a slow exchange: burst 1)
    for (const level of ['calm', 'building', 'heated', 'frenzy'] as const) {
      const pk = new LinePicker(firstRng);
      const plan = planLines({ ...base, picker: pk, intensity: { ...I, level, peakLevel: level } }).map(l => l.text);
      for (const [team, amount] of [['Blue Thunder', 130], ['Shadow Wolves', 130]] as const) {
        const line = bidLine(defaultAnnouncerScript, pk.clone(), { amount, team, previousTeam: 'Red Titans', delta: 10, increment: 10, burst: 1, count: 9, level });
        expect(plan, `${level}: ${line!.text}`).toContain(line!.text);
      }
    }
    // idle warm-up: with intensity the calm tails of every team are rendered ahead (the lines a quiet lot says)
    const warm = planLines({ ...base, picker: new LinePicker(firstRng), bids: true, intensity: { ...I, level: 'calm', peakLevel: 'calm' } }).map(l => l.text);
    for (const team of teams) expect(warm).toContain(`${team} take the lead.`);
    expect(warm).toContain('Big move!'); // the short jump tail
    const f = planLines({ ...base, picker: new LinePicker(firstRng), intensity: { ...I, level: 'frenzy' } }).map(l => l.text);
    expect(f.slice(0, 3)).toEqual(['One-thirty!', 'One-forty!', 'One-fifty!']);
  });
});

describe('going once / going twice rules', () => {
  const ok: CountdownCallState = {
    call: 'once',
    auctionActive: true,
    hasPlayer: true,
    inCeremony: false,
    hasLeader: true,
    sinceLastBidMs: 24000,
    lateMs: 0,
  };
  it('fires once and twice when a bid stands and nothing happened since', () => {
    expect(countdownMoment(ok)).toBe('goingOnce');
    expect(countdownMoment({ ...ok, call: 'twice' })).toBe('goingTwice');
  });
  it('never during a ceremony, a pause, an empty ring, or right after a bid', () => {
    expect(countdownMoment({ ...ok, inCeremony: true })).toBeNull();
    expect(countdownMoment({ ...ok, auctionActive: false })).toBeNull();
    expect(countdownMoment({ ...ok, hasPlayer: false })).toBeNull();
    expect(countdownMoment({ ...ok, sinceLastBidMs: 400 })).toBeNull();
    expect(countdownMoment({ ...ok, lateMs: 2000 })).toBeNull();
  });
  it('without a standing bid: a last call at ~6s only', () => {
    expect(countdownMoment({ ...ok, hasLeader: false, sinceLastBidMs: Infinity })).toBe('lastCall');
    expect(countdownMoment({ ...ok, call: 'twice', hasLeader: false, sinceLastBidMs: Infinity })).toBeNull();
  });
});

/* ------------------------------------------------------------------ voices & prefs */

describe('voice selection', () => {
  const v = (name: string, lang: string, voiceURI = name): VoiceLike => ({ name, lang, voiceURI });
  it('prefers Daniel, then Google UK English Male, ... Fred last', () => {
    const list = [v('Samantha', 'en-US'), v('Fred', 'en-US'), v('Aaron', 'en-US'), v('Google UK English Male', 'en-GB'), v('Daniel', 'en-GB'), v('Bubbles', 'en-US')];
    expect(rankVoices(list).map(x => x.name)).toEqual(['Daniel', 'Google UK English Male', 'Aaron', 'Fred', 'Samantha', 'Bubbles']);
  });
  it('enhanced / premium male voices beat compact ones; Fred loses to any male voice', () => {
    const list = [v('Daniel', 'en-GB'), v('Arthur (Enhanced)', 'en-GB', 'com.apple.voice.enhanced.en-GB.Arthur'), v('Fred', 'en-US'), v('Reed (English (UK))', 'en-GB')];
    const r = rankVoices(list).map(x => x.name);
    expect(r[0]).toBe('Arthur (Enhanced)');
    expect(r[1]).toBe('Daniel');
    expect(r[r.length - 1]).toBe('Fred');
  });
  it('falls back to any male-sounding en-*, then any en-*, ignoring other languages', () => {
    expect(pickVoice([v('Thomas', 'fr-FR'), v('Karen', 'en-AU'), v('Microsoft Mark - English (United States)', 'en-US')])?.name).toBe(
      'Microsoft Mark - English (United States)'
    );
    expect(pickVoice([v('Karen', 'en-AU'), v('Moira', 'en-IE')])?.name).toBe('Karen');
    expect(pickVoice([v('Thomas', 'fr-FR')])).toBeNull();
  });
  it('honours a saved voice when present', () => {
    expect(pickVoice([v('Daniel', 'en-GB'), v('Karen', 'en-AU')], 'Karen')?.name).toBe('Karen');
    expect(pickVoice([v('Daniel', 'en-GB')], 'Gone')?.name).toBe('Daniel');
  });
});

describe('narrator prefs', () => {
  it('defaults: on for the screen, off for consoles', () => {
    const p = parseAnnouncerPref(null);
    expect(p).toEqual(DEFAULT_ANNOUNCER_PREF);
    expect(narratorOn(p, 'screen')).toBe(true);
    expect(narratorOn(p, 'console')).toBe(false);
    expect(narratorOn({ ...p, console: true }, 'console')).toBe(true);
    expect(narratorOn({ ...p, screen: false }, 'screen')).toBe(false);
  });
  it('round-trips and clamps', () => {
    const p = parseAnnouncerPref(serializeAnnouncerPref({ ...DEFAULT_ANNOUNCER_PREF, voice: 'Daniel', rate: 3, pitch: 0.1, neuralVoice: 'bm_george', neural: false }));
    expect(p.neuralVoice).toBe('bm_george');
    expect(p.neural).toBe(false);
    expect(p.voice).toBe('Daniel');
    expect(p.rate).toBe(1.5);
    expect(p.pitch).toBe(0.5);
    expect(parseAnnouncerPref('{junk')).toEqual(DEFAULT_ANNOUNCER_PREF);
  });
  it('?narrate=0|1 overrides', () => {
    expect(narrateUrlOverride('?narrate=0')).toBe(false);
    expect(narrateUrlOverride('?theme=x&narrate=1')).toBe(true);
    expect(narrateUrlOverride('?theme=x')).toBeNull();
  });
});

/* ------------------------------------------------------------------ queue & throttle */

class FakeClock implements NarratorClock {
  t = 0;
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

/** Mock speechSynthesis port: each line "speaks" for 60ms per character, then ends. */
class FakeSpeech implements SpeechPort {
  spoken: Array<{ t: number; text: string }> = [];
  cancels = 0;
  stuck = false;
  private endTimer: unknown = null;
  constructor(private clock: FakeClock, private msPerChar = 60) {}
  speak(text: string, onEnd: () => void) {
    this.spoken.push({ t: this.clock.t, text });
    if (this.endTimer) this.clock.clearTimeout(this.endTimer);
    if (!this.stuck) this.endTimer = this.clock.setTimeout(onEnd, text.length * this.msPerChar);
  }
  cancel() {
    this.cancels++;
    if (this.endTimer) this.clock.clearTimeout(this.endTimer);
    this.endTimer = null;
  }
}

describe('Narrator queue / throttle', () => {
  let clock: FakeClock;
  let speech: FakeSpeech;
  let n: Narrator;
  let idle = 0;
  let cut: string[] = [];
  beforeEach(() => {
    clock = new FakeClock();
    speech = new FakeSpeech(clock);
    idle = 0;
    cut = [];
    n = new Narrator(speech, { clock, onIdle: () => idle++, onCut: t => cut.push(t) });
  });

  it('a new bid cuts the bid line speaking (after the 900ms throttle) and speaks the latest', () => {
    n.say('Sixty, Red Titans.', 'bid');
    clock.advance(500);
    n.say('Seventy, Blue Thunder.', 'bid');
    expect(speech.spoken.map(s => s.text)).toEqual(['Sixty, Red Titans.']);
    clock.advance(400); // 900ms after the first line
    expect(speech.spoken.map(s => s.text)).toEqual(['Sixty, Red Titans.', 'Seventy, Blue Thunder.']);
    expect(cut).toEqual(['Sixty, Red Titans.']);
    expect(speech.spoken[1].t).toBe(900);
  });

  it('rapid bids never build a backlog: at most one bid line per 900ms, always the latest', () => {
    for (let i = 0; i < 20; i++) {
      n.say(`Bid ${i}`, 'bid');
      clock.advance(150); // 20 bids in 3s
    }
    clock.advance(3000);
    const texts = speech.spoken.map(s => s.text);
    expect(texts.length).toBeLessThanOrEqual(5);
    expect(texts[texts.length - 1]).toBe('Bid 19');
    for (let i = 1; i < speech.spoken.length; i++) expect(speech.spoken[i].t - speech.spoken[i - 1].t).toBeGreaterThanOrEqual(900);
    expect(n.waiting).toEqual({ bid: null, major: null, color: null });
  });

  it('sold preempts bid lines: cuts the one speaking and drops the waiting one', () => {
    n.say('Ninety, Golden Hawks.', 'bid');
    clock.advance(100);
    n.say('A hundred, Red Titans.', 'bid'); // waiting for the throttle
    n.say('Sold! To Red Titans, for one hundred.', 'major');
    clock.advance(5000);
    expect(speech.spoken.map(s => s.text)).toEqual(['Ninety, Golden Hawks.', 'Sold! To Red Titans, for one hundred.']);
    expect(cut).toEqual(['Ninety, Golden Hawks.']);
  });

  it('the sold line can be delayed to land on the ceremony impact, and bids during the delay are dropped', () => {
    n.say('Sold! To Red Titans, for one hundred.', 'major', { delayMs: 450 });
    expect(speech.spoken).toEqual([]);
    clock.advance(449);
    expect(speech.spoken).toEqual([]);
    clock.advance(1);
    expect(speech.spoken[0]).toEqual({ t: 450, text: 'Sold! To Red Titans, for one hundred.' });
  });

  it('a timed unsold line keeps its place before a nomination that arrives right after it', () => {
    n.say('No takers. Dmitri Petrov passes.', 'major', { delayMs: 250 });
    n.say('Lot five. Mateo Rossi, all-rounder. We open at sixty.', 'major');
    clock.advance(10000);
    expect(speech.spoken.map(s => s.text)).toEqual(['No takers. Dmitri Petrov passes.', 'Lot five. Mateo Rossi, all-rounder. We open at sixty.']);
    expect(speech.spoken[0].t).toBe(250);
  });

  it('the sold line cuts a stale nomination line when its impact moment comes', () => {
    n.say('Lot one. A, forward. We open at fifty.', 'major');
    clock.advance(300);
    n.say('Sold! To Red Titans, for fifty.', 'major', { delayMs: 450 });
    clock.advance(450);
    expect(speech.spoken.map(s => s.text)).toEqual(['Lot one. A, forward. We open at fifty.', 'Sold! To Red Titans, for fifty.']);
    expect(cut).toEqual(['Lot one. A, forward. We open at fifty.']);
  });

  it('a major line arriving during another major waits (one slot, newest wins), then speaks', () => {
    n.say('Sold! To Red Titans, for one hundred.', 'major'); // 37 chars → 2220ms
    clock.advance(300);
    n.say('Lot two. A, midfielder. We open at fifty.', 'major');
    n.say('Lot three. B, forward. We open at sixty.', 'major');
    clock.advance(1000);
    expect(speech.spoken.length).toBe(1);
    clock.advance(2000);
    expect(speech.spoken.map(s => s.text)).toEqual(['Sold! To Red Titans, for one hundred.', 'Lot three. B, forward. We open at sixty.']);
    expect(speech.spoken[1].t).toBe(2220);
  });

  it('a bid during the nomination line waits for it, then speaks the latest bid only', () => {
    n.say('Lot three. Lucas Silva, midfielder. We open at sixty.', 'major');
    clock.advance(500);
    n.say('Sixty, Red Titans.', 'bid');
    n.say('Seventy, Blue Thunder.', 'bid');
    clock.advance(6000);
    expect(speech.spoken.map(s => s.text)).toEqual(['Lot three. Lucas Silva, midfielder. We open at sixty.', 'Seventy, Blue Thunder.']);
    expect(cut).toEqual([]);
  });

  it('countdown lines never cut a major line and are dropped when a bid is due', () => {
    n.say('Sold! To Red Titans, for one hundred.', 'major');
    n.say('Going once…', 'timer');
    clock.advance(4000);
    expect(speech.spoken.map(s => s.text)).toEqual(['Sold! To Red Titans, for one hundred.']);
    n.say('Going twice…', 'timer');
    expect(speech.spoken.map(s => s.text)).toEqual(['Sold! To Red Titans, for one hundred.', 'Going twice…']);
  });

  it('watchdog: a stuck engine (no onend) does not block the queue', () => {
    speech.stuck = true;
    n.say('Lot one. A. We open at fifty.', 'major');
    n.say('Lot two. B. We open at sixty.', 'major');
    clock.advance(4000); // bounded major wait
    expect(speech.spoken.length).toBe(2);
    speech.stuck = false;
    clock.advance(10000);
    n.say('Fifty, Red Titans.', 'bid');
    expect(speech.spoken[speech.spoken.length - 1].text).toBe('Fifty, Red Titans.');
  });

  it('gate drops lines (hidden tab / off) and stop() clears everything and unducks', () => {
    let reason: string | null = 'hidden';
    const dropped: string[] = [];
    const g = new Narrator(speech, { clock, gate: () => reason, onDrop: t => dropped.push(t), onIdle: () => idle++ });
    g.say('Sixty, Red Titans.', 'bid');
    g.say('Sold! To Red Titans, for sixty.', 'major');
    expect(speech.spoken).toEqual([]);
    expect(dropped).toEqual(['Sixty, Red Titans.', 'Sold! To Red Titans, for sixty.']);
    reason = null;
    g.say('Test', 'major', { force: true });
    g.say('Lot one.', 'major');
    g.stop();
    expect(g.speaking).toBeNull();
    expect(g.waiting).toEqual({ bid: null, major: null, color: null });
    expect(idle).toBeGreaterThan(0);
  });
});

describe('Narrator color lines and bid gap (intensity)', () => {
  let clock: FakeClock;
  let speech: FakeSpeech;
  let n: Narrator;
  let cut: string[] = [];
  beforeEach(() => {
    clock = new FakeClock();
    speech = new FakeSpeech(clock, 20); // 20ms per character
    cut = [];
    n = new Narrator(speech, { clock, onCut: t => cut.push(t) });
  });
  const texts = () => speech.spoken.map(s => s.text);

  it('waits for the bid line to end plus 400ms quiet, then speaks if not expired', () => {
    n.say('Seventy! Blue Thunder!', 'bid'); // 22 chars → 440ms
    n.say('Double the opening price!', 'color', { expiresAt: 2500 });
    expect(n.waiting.color).toBe('Double the opening price!');
    clock.advance(839);
    expect(texts()).toEqual(['Seventy! Blue Thunder!']);
    clock.advance(1);
    expect(speech.spoken[1]).toEqual({ t: 840, text: 'Double the opening price!' });
  });

  it('expires instead of speaking late, and never starts while a bid is due', () => {
    n.say('A long bid line that keeps going for a while.', 'bid'); // 46 chars → 920ms
    n.say('Silence in the room…', 'color', { expiresAt: 1000 });
    clock.advance(5000);
    expect(texts()).toEqual(['A long bid line that keeps going for a while.']);
    expect(n.waiting.color).toBeNull();
  });

  it('a bid, major or countdown line drops a waiting color line and cuts a speaking one', () => {
    n.say('Silence in the room…', 'color', { expiresAt: 2000 });
    expect(texts()).toEqual(['Silence in the room…']);
    n.say('Eighty! Red Titans!', 'bid');
    expect(cut).toEqual(['Silence in the room…']);
    expect(texts()[1]).toBe('Eighty! Red Titans!');
    n.say('Two-horse race!', 'color', { expiresAt: 5000 });
    n.say('Going once…', 'timer');
    clock.advance(5000);
    expect(texts()).toEqual(['Silence in the room…', 'Eighty! Red Titans!', 'Going once…']);
    n.say('Still no bid at fifty.', 'color', { expiresAt: 20000 });
    n.say('Sold!', 'major');
    expect(cut).toContain('Still no bid at fifty.');
  });

  it('never starts while a major line owns the floor', () => {
    n.say('Lot three. Lucas Silva.', 'major');
    n.say('Silence in the room…', 'color', { expiresAt: 10000 });
    clock.advance(10000);
    expect(texts()).toEqual(['Lot three. Lucas Silva.']);
  });

  it('one slot: newest wins unless the waiting one has a higher priority', () => {
    n.say('Bid line here.', 'bid');
    n.say('Low priority', 'color', { expiresAt: 3000, priority: 3 });
    n.say('High priority', 'color', { expiresAt: 3000, priority: 1 });
    n.say('Another low', 'color', { expiresAt: 3000, priority: 3 });
    clock.advance(3000);
    expect(texts()).toEqual(['Bid line here.', 'High priority']);
  });

  it('skipped when it cannot end 400ms before the next countdown call', () => {
    n.say('Still no bid at fifty. Anyone?', 'color', { expiresAt: 1500, mustEndBy: 2000, durationMs: 1700 });
    expect(texts()).toEqual([]);
    n.say('Still no bid at fifty. Anyone?', 'color', { expiresAt: 1500, mustEndBy: 2000, durationMs: 1500 });
    expect(texts()).toEqual(['Still no bid at fifty. Anyone?']);
  });

  it('onSettle: spoken, cut, replaced, expired, and a color line made stale before it starts', () => {
    const out: string[] = [];
    const rec = (name: string) => (o: string) => out.push(`${name}:${o}`);
    n.say('Seventy! Blue Thunder take the lead in a long line.', 'bid', { onSettle: rec('b1') }); // 1s
    clock.advance(100);
    n.say('Eighty! Red Titans!', 'bid', { onSettle: rec('b2') }); // waits for the throttle
    n.say('Ninety! Golden Hawks!', 'bid', { onSettle: rec('b3') }); // replaces it
    clock.advance(800); // b3 starts and cuts b1
    clock.advance(2000);
    expect(out).toEqual(['b2:dropped', 'b1:cut', 'b3:spoken']);
    out.length = 0;
    let valid = true;
    n.say('Double the opening price!', 'color', { expiresAt: clock.t + 2500, valid: () => valid, onSettle: rec('c1') });
    expect(out).toEqual([]);
    clock.advance(2000);
    expect(out).toEqual(['c1:spoken']);
    n.say('Bid line.', 'bid');
    n.say('Silence in the room…', 'color', { expiresAt: clock.t + 2500, valid: () => valid, onSettle: rec('c2') });
    valid = false; // a bid landed in the tracker meanwhile
    clock.advance(2500);
    expect(out).toEqual(['c1:spoken', 'c2:dropped']);
    expect(texts()).not.toContain('Silence in the room…');
  });

  it('onSettle: a line the port skipped (clip not rendered) is dropped, not spoken', () => {
    const out: string[] = [];
    const skipper: SpeechPort = { speak: (_t, onEnd) => onEnd(true), cancel: () => {} };
    const m = new Narrator(skipper, { clock });
    m.say('One-sixty! Record price!', 'bid', { onSettle: o => out.push(o) });
    expect(out).toEqual(['dropped']);
  });

  it('setBidGap changes the bid throttle (clamped)', () => {
    n.setBidGap(600);
    n.say('Bid 1', 'bid');
    clock.advance(100);
    n.say('Bid 2', 'bid');
    clock.advance(500);
    expect(speech.spoken.map(s => s.t)).toEqual([0, 600]);
    n.setBidGap(50);
    expect(n.bidGap).toBe(300);
  });
});

describe('fallback voice off (neural or silence)', () => {
  it('defaults to on; persists; ?narrator-fallback=0|1 overrides', () => {
    expect(parseAnnouncerPref(null).fallback).toBe(true);
    expect(parseAnnouncerPref(serializeAnnouncerPref({ ...DEFAULT_ANNOUNCER_PREF, fallback: false })).fallback).toBe(false);
    expect(fallbackUrlOverride('?narrator-fallback=0')).toBe(false);
    expect(fallbackUrlOverride('?theme=x&narrator-fallback=1')).toBe(true);
    expect(fallbackUrlOverride('?narrate=0')).toBeNull();
  });

  it('never routes to the browser voice: silent while loading, failed, off or locked', () => {
    for (const neural of ['loading', 'not-loaded', 'error', 'off', 'unsupported'] as const) {
      expect(routeLine({ neural, audioOk: true, fallback: false }).route).toBe('silent');
      expect(routeLine({ neural, audioOk: true, fallback: true }).route).toBe('browser');
    }
    expect(routeLine({ neural: 'ready', audioOk: false, fallback: false })).toEqual({ route: 'silent', reason: 'audio-locked' });
    expect(routeLine({ neural: 'ready', audioOk: true, fallback: false })).toEqual({ route: 'neural', reason: null });
    expect(routeLine({ neural: 'loading', audioOk: true, fallback: false }).reason).toBe('loading');
  });

  it('late clips: bids skip; nominate / sold use a rendered short form, else skip (no browser voice)', () => {
    expect(onClipLate('bid', { altReady: true, fallback: true })).toBe('skip');
    expect(onClipLate('major', { altReady: true, fallback: false })).toBe('alt');
    expect(onClipLate('major', { altReady: false, fallback: false })).toBe('skip');
    expect(onClipLate('timer', { altReady: false, fallback: false })).toBe('skip');
    expect(onClipLate('major', { altReady: false, fallback: true })).toBe('browser');
    expect(onClipFailed({ fallback: false })).toBe('skip');
    expect(onClipFailed({ fallback: true })).toBe('browser');
  });

  it('a skipped line (port ends it at once) never blocks the queue', () => {
    const clock = new FakeClock();
    const started: string[] = [];
    const silentPort: SpeechPort = { speak: (_t, onEnd) => onEnd(), cancel: () => undefined };
    const n = new Narrator(silentPort, { clock, onStart: t => started.push(t) });
    n.say('Lot one. A. We start at fifty.', 'major');
    n.say('Fifty! Red Titans get us going!', 'bid');
    clock.advance(1000);
    n.say('Sold! Red Titans! Fifty!', 'major', { delayMs: 450 });
    clock.advance(500);
    expect(started).toEqual(['Lot one. A. We start at fifty.', 'Fifty! Red Titans get us going!', 'Sold! Red Titans! Fifty!']);
    expect(n.speaking).toBeNull();
    expect(n.waiting).toEqual({ bid: null, major: null, color: null });
  });

  it('the popover says why the narrator is silent', () => {
    const base = { neural: true, on: true, fallback: false, neuralSupported: true };
    const st = (state: 'loading' | 'ready' | 'error', extra = {}) => ({ state, progress: 0.42, device: 'webgpu' as const, weak: false, error: null, ...extra });
    expect(narratorStatusLabel({ ...base, status: st('loading') })).toBe('Waiting for neural voice… 42%');
    expect(narratorStatusLabel({ ...base, status: null })).toBe('Waiting for neural voice');
    expect(narratorStatusLabel({ ...base, status: st('error', { error: 'no model' }) })).toBe('Silent: neural voice failed (no model)');
    expect(narratorStatusLabel({ ...base, neural: false, status: null })).toBe('Silent: neural voice off and fallback off');
    expect(narratorStatusLabel({ ...base, neuralSupported: false, status: null })).toMatch(/^Silent: this browser/);
    expect(narratorStatusLabel({ ...base, status: st('ready') })).toBe('Neural · Kokoro · WebGPU');
    expect(narratorStatusLabel({ ...base, fallback: true, status: st('loading') })).toBe('Narrator voice loading… 42% (browser voice meanwhile)');
  });
});
