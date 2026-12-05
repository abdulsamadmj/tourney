/**
 * Soundboard (contract: src/lib/soundboard/types.ts): config editing helpers, hotkey mapping,
 * realtime `sfx` frames (fresh only, no snapshot refetch) and the offline demo store.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addPad,
  canAddPad,
  freeHotkeys,
  isTypingTarget,
  labelForHit,
  labelFromFileName,
  movePad,
  movePadTo,
  normalizeSoundboard,
  padForKey,
  padVolume,
  playsOnConsole,
  playsOnStage,
  removePad,
  sameSoundboard,
  soundboardOf,
  soundboardProblem,
  sourceForHit,
  updatePad,
  uploadTypeOf,
} from '../features/soundboard/config';
import { DEFAULT_SOUNDBOARD, PAD_HOTKEYS, SOUNDBOARD_MAX_PADS, type SfxMessage, type SoundboardConfig } from '../lib/soundboard/types';
import { parseSfxMessage, SFX_MAX_AGE_MS, subscribeSfx, subscribeTopic } from '../lib/cloudflare/realtime';
import { getLiveSnapshot } from '../lib/cloudflare/liveCache';
import {
  DEMO_SFX_CHANNEL,
  DEMO_SOUNDS,
  dataService,
  demoSoundboard,
  isDemoSoundUrl,
  setLegacySessionAccount,
  subscribeDemoSfx,
  type LegacyAccount,
} from '../lib/supabase/dataService';
import { DEFAULT_TOURNAMENT_ID, INITIAL_TOURNAMENT } from '../lib/demo/seed';
import { resetActiveSlugForTests } from '../lib/tournament/active';
import { resetOnce } from '../lib/sfx/once';
import { playSfxMessage } from '../features/auction/useSoundboardSfx';

const url = (n: number) => `/api/tournaments/t1/soundboard/sounds/${String(n).padStart(40, 'a')}.mp3`;

function board(n: number, extra: Partial<SoundboardConfig> = {}): SoundboardConfig {
  let b: SoundboardConfig = { ...DEFAULT_SOUNDBOARD, pads: [] };
  for (let i = 0; i < n; i++) b = addPad(b, { label: `Pad ${i}`, url: url(i), id: `p${i}` });
  return { ...b, ...extra };
}

describe('soundboard config helpers', () => {
  it('addPad gives each pad a unique id, the next free hotkey and a palette colour', () => {
    const b = board(3);
    expect(b.pads.map(p => p.id)).toEqual(['p0', 'p1', 'p2']);
    expect(b.pads.map(p => p.hotkey)).toEqual(['1', '2', '3']);
    expect(b.pads.every(p => /^#[0-9a-f]{6}$/.test(p.color ?? ''))).toBe(true);
    // A clashing id is replaced; a taken hotkey falls back to the first free one.
    const c = addPad(b, { label: 'Again', url: url(9), id: 'p0', hotkey: '1' });
    expect(c.pads[3].id).not.toBe('p0');
    expect(c.pads[3].id).toMatch(/^[a-z0-9-]{1,40}$/);
    expect(c.pads[3].hotkey).toBe('4');
  });

  it('respects SOUNDBOARD_MAX_PADS, and pads past the hotkeys get none', () => {
    const full = board(SOUNDBOARD_MAX_PADS);
    expect(full.pads).toHaveLength(SOUNDBOARD_MAX_PADS);
    expect(canAddPad(full)).toBe(false);
    expect(addPad(full, { label: 'x', url: url(99) })).toBe(full);
    expect(new Set(full.pads.map(p => p.hotkey)).size).toBe(Math.min(SOUNDBOARD_MAX_PADS, PAD_HOTKEYS.length));
    expect(freeHotkeys(full)).toEqual([]);
  });

  it('updatePad moves a hotkey to the edited pad (unique) and clamps gain and label', () => {
    const b = updatePad(board(3), 'p2', { hotkey: '1', gain: 3, label: 'x'.repeat(80) });
    expect(b.pads.map(p => p.hotkey)).toEqual([null, '2', '1']);
    expect(b.pads[2].gain).toBe(1);
    expect(b.pads[2].label).toHaveLength(40);
    expect(freeHotkeys(b, 'p2')).toContain('1');
    expect(freeHotkeys(b)).not.toContain('1');
    expect(soundboardProblem(b)).toBeNull();
  });

  it('moves pads left and right (and to an index), and removes them', () => {
    const b = board(3);
    expect(movePad(b, 'p1', -1).pads.map(p => p.id)).toEqual(['p1', 'p0', 'p2']);
    expect(movePad(b, 'p1', 1).pads.map(p => p.id)).toEqual(['p0', 'p2', 'p1']);
    expect(movePad(b, 'p0', -1)).toBe(b);
    expect(movePad(b, 'p2', 1)).toBe(b);
    expect(movePadTo(b, 'p2', 0).pads.map(p => p.id)).toEqual(['p2', 'p0', 'p1']);
    expect(removePad(b, 'p1').pads.map(p => p.id)).toEqual(['p0', 'p2']);
  });

  it('normalizeSoundboard makes a stored board safe: defaults, dropped pads, unique ids and keys', () => {
    expect(normalizeSoundboard(null)).toEqual(DEFAULT_SOUNDBOARD);
    const n = normalizeSoundboard({
      volume: 7,
      target: 'nowhere',
      pads: [
        { id: 'a', label: 'A', url: url(1), hotkey: 'q', color: '#ABCDEF' },
        { id: 'a', label: 'dup id', url: url(2) },
        { id: 'b', label: '', url: url(3), hotkey: 'q', gain: -1 },
        { id: 'BAD ID', label: 'x', url: url(4) },
        { id: 'c', label: 'no url' },
        'junk',
      ],
    });
    expect(n.volume).toBe(1);
    expect(n.target).toBe('stage');
    expect(n.pads.map(p => [p.id, p.label, p.hotkey, p.gain])).toEqual([
      ['a', 'A', 'q', 1],
      ['b', 'Sound', null, 0],
    ]);
    expect(n.pads[0].color).toBe('#abcdef');
    expect(soundboardOf({ extra_settings: { theme: 'hammer', soundboard: { pads: [], volume: 0.5, target: 'both' } } })).toEqual({ pads: [], volume: 0.5, target: 'both' });
    expect(soundboardOf(null)).toEqual(DEFAULT_SOUNDBOARD);
    expect(sameSoundboard(board(2), JSON.parse(JSON.stringify(board(2))))).toBe(true);
    expect(sameSoundboard(board(2), movePad(board(2), 'p0', 1))).toBe(false);
  });

  it('soundboardProblem mirrors the server checks', () => {
    expect(soundboardProblem(board(2))).toBeNull();
    const dupKey = { ...board(2), pads: board(2).pads.map(p => ({ ...p, hotkey: '1' as const })) };
    expect(soundboardProblem(dupKey)).toMatch(/Two pads use the 1 key/);
    expect(soundboardProblem({ ...board(1), volume: 2 })).toMatch(/Volume/);
    expect(soundboardProblem(updatePad(board(1), 'p0', { label: '  ' }))).toMatch(/label/);
    expect(soundboardProblem(updatePad(board(1), 'p0', { color: 'red' }))).toMatch(/#rrggbb/);
    expect(soundboardProblem(board(1), u => u.startsWith('/assets/'))).toMatch(/not stored/);
    expect(soundboardProblem({ ...board(1), target: 'x' as never })).toMatch(/where/);
  });

  it('final volume is board volume x pad gain; targets', () => {
    expect(padVolume({ volume: 0.8 }, { gain: 0.5 })).toBe(0.4);
    expect(padVolume({ volume: 0.8 }, {})).toBe(0.8);
    expect([playsOnConsole('stage'), playsOnConsole('console'), playsOnConsole('both')]).toEqual([false, true, true]);
    expect([playsOnStage('stage'), playsOnStage('console'), playsOnStage('both')]).toEqual([true, false, true]);
  });

  it('labels, sources and upload types', () => {
    expect(labelForHit({ title: '  Vine   Boom  ', slug: 'vine-boom-1' })).toBe('Vine Boom');
    expect(labelForHit({ title: '', slug: 'faaah-63455' })).toBe('faaah-63455');
    expect(sourceForHit({ slug: 'faaah-63455' })).toBe('myinstants: faaah-63455');
    expect(labelFromFileName('air_horn-2.mp3')).toBe('air horn 2');
    expect(uploadTypeOf({ name: 'a.MP3' })).toBe('audio/mpeg');
    expect(uploadTypeOf({ name: 'a.ogg' })).toBe('audio/ogg');
    expect(uploadTypeOf({ name: 'clip', type: 'audio/x-wav' })).toBe('audio/wav');
    expect(uploadTypeOf({ name: 'a.flac', type: 'audio/flac' })).toBeNull();
  });
});

describe('hotkey mapping', () => {
  const b = board(12);
  const input = { tagName: 'INPUT' } as unknown as EventTarget;
  it('maps keys to pads, case-insensitively', () => {
    expect(padForKey(b, { key: '1' })?.id).toBe('p0');
    expect(padForKey(b, { key: '0' })?.id).toBe('p9');
    expect(padForKey(b, { key: 'q' })?.id).toBe('p10');
    expect(padForKey(b, { key: 'W' })?.id).toBe('p11');
    expect(padForKey(b, { key: 'e' })).toBeNull(); // no pad on E
    expect(padForKey(b, { key: 'z' })).toBeNull(); // not a pad key
    expect(padForKey(b, { key: 'Enter' })).toBeNull();
  });
  it('ignores modifiers, auto-repeat and typing in a field', () => {
    expect(padForKey(b, { key: '1', ctrlKey: true })).toBeNull();
    expect(padForKey(b, { key: '1', metaKey: true })).toBeNull();
    expect(padForKey(b, { key: '1', altKey: true })).toBeNull();
    expect(padForKey(b, { key: '1', repeat: true })).toBeNull();
    expect(padForKey(b, { key: '1', target: input })).toBeNull();
    expect(padForKey(b, { key: '1', target: { tagName: 'textarea' } as unknown as EventTarget })).toBeNull();
    expect(padForKey(b, { key: '1', target: { tagName: 'DIV', isContentEditable: true } as unknown as EventTarget })).toBeNull();
    expect(padForKey(b, { key: '1', target: { tagName: 'BUTTON' } as unknown as EventTarget })?.id).toBe('p0');
    expect(isTypingTarget(null)).toBe(false);
    expect(isTypingTarget({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true);
  });
});

// --------------------------------------------------------------------------------------------
// Realtime sfx frames
// --------------------------------------------------------------------------------------------

class FakeWebSocket {
  static OPEN = 1;
  static CLOSED = 3;
  static all: FakeWebSocket[] = [];
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeWebSocket.all.push(this);
  }
  send() {}
  close() {
    this.readyState = 3;
  }
  deliver(data: unknown) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }
}

const sfxFrame = (at: Date, extra: Partial<SfxMessage> = {}): SfxMessage => ({
  type: 'sfx',
  topic: 'auction',
  url: '/api/tournaments/t/soundboard/sounds/x.mp3',
  volume: 0.6,
  padId: 'p1',
  label: 'Horn',
  at: at.toISOString(),
  ...extra,
});

describe('realtime sfx frames', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWebSocket.all = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
    vi.stubGlobal('window', { location: { origin: 'http://localhost' }, addEventListener() {}, removeEventListener() {} });
    vi.stubGlobal('document', { addEventListener() {}, visibilityState: 'visible' });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('parseSfxMessage keeps fresh frames and drops old, malformed and non-sfx ones', () => {
    const now = Date.parse('2026-12-05T12:00:10Z');
    const fresh = parseSfxMessage(sfxFrame(new Date(now - 1000)), now);
    expect(fresh).toMatchObject({ type: 'sfx', url: '/api/tournaments/t/soundboard/sounds/x.mp3', volume: 0.6, padId: 'p1' });
    expect(parseSfxMessage(sfxFrame(new Date(now - SFX_MAX_AGE_MS - 1)), now)).toBeNull();
    expect(parseSfxMessage(sfxFrame(new Date(now + 2000)), now)).not.toBeNull(); // server clock slightly ahead
    expect(parseSfxMessage({ ...sfxFrame(new Date(now)), url: '' }, now)).toBeNull();
    expect(parseSfxMessage({ ...sfxFrame(new Date(now)), at: 'yesterday' }, now)).toBeNull();
    expect(parseSfxMessage({ type: 'update', topic: 'auction' }, now)).toBeNull();
    expect(parseSfxMessage(sfxFrame(new Date(now), { volume: 4 }), now)?.volume).toBe(1);
  });

  it('an sfx frame reaches the sfx subscribers only: no topic callback, no snapshot', () => {
    const onAuction = vi.fn();
    const onSfx = vi.fn();
    const offA = subscribeTopic('room-a', 'auction', onAuction);
    const offS = subscribeSfx('room-a', onSfx);
    expect(FakeWebSocket.all).toHaveLength(1); // one shared socket
    const ws = FakeWebSocket.all[0];
    ws.onopen?.();

    ws.deliver(sfxFrame(new Date()));
    vi.advanceTimersByTime(200);
    expect(onSfx).toHaveBeenCalledTimes(1);
    expect(onSfx.mock.calls[0][0]).toMatchObject({ type: 'sfx', padId: 'p1', label: 'Horn' });
    expect(onAuction).not.toHaveBeenCalled();
    expect(getLiveSnapshot('room-a')).toBeNull();

    // A replayed (old) frame is dropped.
    ws.deliver(sfxFrame(new Date(Date.now() - SFX_MAX_AGE_MS - 500)));
    vi.advanceTimersByTime(200);
    expect(onSfx).toHaveBeenCalledTimes(1);

    // Normal updates still reload the topic (and never reach the sfx subscribers).
    ws.deliver({ type: 'update', topic: 'auction' });
    vi.advanceTimersByTime(200);
    expect(onAuction).toHaveBeenCalledTimes(1);
    expect(onSfx).toHaveBeenCalledTimes(1);
    offA();
    offS();
  });

  it('an sfx subscriber alone keeps the socket open; it closes after the last one leaves', () => {
    const off = subscribeSfx('room-b', () => {});
    const ws = FakeWebSocket.all[0];
    expect(ws).toBeDefined();
    off();
    vi.advanceTimersByTime(5000);
    expect(ws.readyState).toBe(FakeWebSocket.CLOSED);
  });
});

describe('big-screen playback', () => {
  beforeEach(() => resetOnce());
  it('plays each press once, even when the frame is seen twice', () => {
    const msg = sfxFrame(new Date());
    expect(playSfxMessage(msg)).toBe(true);
    expect(playSfxMessage(msg)).toBe(false);
    expect(playSfxMessage({ ...msg, at: new Date(Date.now() + 1).toISOString() })).toBe(true);
  });
});

// --------------------------------------------------------------------------------------------
// Offline demo store
// --------------------------------------------------------------------------------------------

const ADMIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000099', role: 'admin', displayName: 'Demo Admin' };
const COADMIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000098', role: 'admin', displayName: 'Demo Co-admin', tournamentRole: 'admin' };
const CAPTAIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000001', role: 'captain' };

class FakeChannel {
  static posted: { name: string; data: unknown }[] = [];
  static open: FakeChannel[] = [];
  onmessage: ((ev: MessageEvent) => void) | null = null;
  constructor(readonly name: string) {
    FakeChannel.open.push(this);
  }
  postMessage(data: unknown) {
    FakeChannel.posted.push({ name: this.name, data });
    // Deliver to the other channels of the same name (like other tabs).
    for (const c of FakeChannel.open) if (c !== this && c.name === this.name) c.onmessage?.({ data } as MessageEvent);
  }
  close() {
    FakeChannel.open = FakeChannel.open.filter(c => c !== this);
  }
}

async function errorOf(p: Promise<unknown> | (() => unknown)): Promise<Error & { code?: string; status?: number }> {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (e) {
    return e as Error & { code?: string; status?: number };
  }
  throw new Error('expected a rejection');
}

describe('demo store soundboard', () => {
  const T = DEFAULT_TOURNAMENT_ID;
  beforeEach(() => {
    resetActiveSlugForTests();
    setLegacySessionAccount(ADMIN);
    dataService.resetDemoData();
    FakeChannel.posted = [];
    FakeChannel.open = [];
    vi.stubGlobal('BroadcastChannel', FakeChannel);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setLegacySessionAccount(null);
  });

  const demoBoard = (target: SoundboardConfig['target'] = 'stage'): SoundboardConfig => {
    let b: SoundboardConfig = { pads: [], volume: 0.5, target };
    b = addPad(b, { id: 'horn', label: 'Air horn', url: DEMO_SOUNDS[0].url, gain: 0.8, source: sourceForHit(DEMO_SOUNDS[0]) });
    b = addPad(b, { id: 'roar', label: 'Roar', url: DEMO_SOUNDS[1].url });
    return b;
  };

  it('search answers the built-in samples ("meme": all of them), filtered by words, paged', () => {
    const all = demoSoundboard.search('meme');
    expect(all.results.length).toBeGreaterThan(0);
    expect(all.results.every(r => isDemoSoundUrl(r.url) && r.slug && r.title)).toBe(true);
    expect(all.page).toBe(1);
    const more = demoSoundboard.search('meme', 2);
    expect(all.hasMore).toBe(more.results.length > 0);
    expect(demoSoundboard.search('horn').results.map(r => r.slug)).toEqual(['demo-air-horn']);
    expect(demoSoundboard.search('nothing-like-this').results).toEqual([]);
  });

  it('import keeps the sample url; anything else is refused', async () => {
    expect(demoSoundboard.importSound(T, DEMO_SOUNDS[2].url)).toEqual({ url: DEMO_SOUNDS[2].url, bytes: 0 });
    expect((await errorOf(() => demoSoundboard.importSound(T, 'https://www.myinstants.com/media/sounds/x.mp3'))).status).toBe(400);
  });

  it('upload keeps small files as data URLs and refuses big or wrong ones', async () => {
    const r = await demoSoundboard.uploadSound(T, new Blob([new Uint8Array([1, 2, 3])]), 'audio/mpeg');
    expect(r.url).toMatch(/^data:audio\/mpeg;base64,/);
    expect(isDemoSoundUrl(r.url)).toBe(true);
    expect((await errorOf(demoSoundboard.uploadSound(T, new Blob([new Uint8Array(300_000)]), 'audio/mpeg'))).status).toBe(413);
    expect((await errorOf(demoSoundboard.uploadSound(T, new Blob([new Uint8Array(3)]), 'audio/flac'))).status).toBe(415);
  });

  it('save stores the board in the tournament settings, next to the theme', async () => {
    await dataService.updateTournamentSettings(T, { theme: 'hammer' });
    const settings = demoSoundboard.save(T, demoBoard());
    expect(settings.extra_settings.theme).toBe('hammer');
    expect(soundboardOf(settings).pads.map(p => p.id)).toEqual(['horn', 'roar']);
    const bundle = await dataService.getTournament(INITIAL_TOURNAMENT.slug);
    expect(soundboardOf(bundle.settings).pads).toHaveLength(2);
    // A theme change afterwards keeps the board.
    const after = await dataService.updateTournamentSettings(T, { theme: 'solari' });
    expect(soundboardOf(after).pads).toHaveLength(2);
  });

  it('save rejects what the server rejects (as a 400 with the reason)', async () => {
    const b = demoBoard();
    const dup = { ...b, pads: b.pads.map(p => ({ ...p, hotkey: 'q' as const })) };
    const e = await errorOf(() => demoSoundboard.save(T, dup));
    expect(e.status).toBe(400);
    expect(e.message).toMatch(/Q key/);
    expect((await errorOf(() => demoSoundboard.save(T, { ...b, pads: [{ ...b.pads[0], url: 'https://evil.example/x.mp3' }] }))).status).toBe(400);
  });

  it('co-admins may use it, captains may not', async () => {
    setLegacySessionAccount(COADMIN);
    expect(() => demoSoundboard.save(T, demoBoard())).not.toThrow();
    setLegacySessionAccount(CAPTAIN);
    expect((await errorOf(() => demoSoundboard.save(T, demoBoard()))).status).toBe(403);
    expect((await errorOf(() => demoSoundboard.play(T, 'horn'))).status).toBe(403);
  });

  it('play sends the press to the other tabs with the final volume; console target sends nothing', () => {
    demoSoundboard.save(T, demoBoard('stage'));
    const heard: SfxMessage[] = [];
    const other: SfxMessage[] = [];
    const off = subscribeDemoSfx(T, m => heard.push(m));
    const offOther = subscribeDemoSfx('another-tournament', m => other.push(m));

    const r = demoSoundboard.play(T, 'horn');
    expect(r).toEqual({ ok: true, broadcast: true, sent: 1 });
    expect(FakeChannel.posted).toHaveLength(1);
    expect(FakeChannel.posted[0].name).toBe(DEMO_SFX_CHANNEL);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatchObject({ type: 'sfx', topic: 'auction', url: DEMO_SOUNDS[0].url, volume: 0.4, padId: 'horn', label: 'Air horn' });
    expect(other).toEqual([]);

    demoSoundboard.save(T, demoBoard('console'));
    expect(demoSoundboard.play(T, 'horn')).toEqual({ ok: true, broadcast: false, sent: 0 });
    expect(heard).toHaveLength(1);
    off();
    offOther();
  });

  it('play of a pad that is not saved is a 404', async () => {
    expect((await errorOf(() => demoSoundboard.play(T, 'nope'))).status).toBe(404);
  });
});
