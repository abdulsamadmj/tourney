/**
 * Auction Wrapped music: the step sequencer (pure, src/features/auction/wrapped/music/sequencer.ts),
 * every theme's song (songs.ts), and the `extra_settings.wrapped` validation shared by the Worker
 * and the offline demo store (src/lib/tournament/wrappedSettings.ts).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StepClock, chordTone, eventsAt, isDrum, songProblems, stepSeconds, type Song } from '../features/auction/wrapped/music/sequencer';
import { SONGS, songFor } from '../features/auction/wrapped/music/songs';
import { trackType } from '../features/auction/wrapped/music/api';
import { TOURNAMENT_THEME_IDS } from '../lib/tournament/theme';
import {
  DEFAULT_WRAPPED_SETTINGS,
  parseWrappedSettings,
  sniffWrappedTrack,
  wrappedSettingsOf,
  wrappedTrackFileOf,
  wrappedTrackPath,
} from '../lib/tournament/wrappedSettings';
import { dataService, setLegacySessionAccount, type LegacyAccount } from '../lib/supabase/dataService';
import { DEFAULT_TOURNAMENT_ID, INITIAL_TOURNAMENT } from '../lib/demo/seed';
import { resetActiveSlugForTests } from '../lib/tournament/active';

const SONG: Song = {
  bpm: 120,
  root: 48,
  chords: [[0, 4, 7], [5, 9, 12]],
  introBars: 1,
  tracks: [
    { voice: 'pad', bars: ['x---------------'], intro: true, gain: 0.5 },
    { voice: 'kick', bars: ['x...x...x...x...'], gain: 1 },
    { voice: 'arp', bars: ['0.1.2.3.........', '3-..............'], oct: 1, gain: 0.4 },
  ],
};

describe('sequencer: events', () => {
  it('the intro bars play only intro tracks (the swell), then everything comes in', () => {
    expect(eventsAt(SONG, 0).map(e => e.voice)).toEqual(['pad']);
    expect(eventsAt(SONG, 4)).toEqual([]);
    const bar2 = eventsAt(SONG, 16).map(e => e.voice);
    expect(bar2).toEqual(['pad', 'kick', 'arp']);
  });

  it('chord tracks play the bar’s chord, held for the dashes; digits are chord tones', () => {
    const [pad] = eventsAt(SONG, 0);
    expect(pad).toEqual({ voice: 'pad', notes: [48, 52, 55], vel: 0.5, steps: 16 });
    // bar 1: second chord (F) and the arp's second bar ("3-"): root an octave up, two steps long
    expect(eventsAt(SONG, 16).find(e => e.voice === 'arp')).toMatchObject({ notes: [48 + 12 + 17], steps: 2 });
    // bar 2 loops back to chord 0 (C) and the arp's first bar: 0,1,2,3 on steps 0,2,4,6
    expect(eventsAt(SONG, 32 + 2).find(e => e.voice === 'arp')!.notes).toEqual([48 + 12 + 4]);
    expect(eventsAt(SONG, 32 + 6).find(e => e.voice === 'arp')!.notes).toEqual([48 + 12 + 12]);
    expect(chordTone([0, 4, 7], 4)).toBe(16);
  });

  it('drums carry no notes; soft hits are quieter', () => {
    const s: Song = { ...SONG, introBars: 0, tracks: [{ voice: 'hat', bars: ['xo..............'], gain: 1 }] };
    const [hard] = eventsAt(s, 0);
    const [soft] = eventsAt(s, 1);
    expect(hard.notes).toEqual([]);
    expect(soft.vel).toBeLessThan(hard.vel);
    expect(isDrum('hat')).toBe(true);
    expect(isDrum('bass')).toBe(false);
  });
});

describe('sequencer: the look-ahead clock schedules every step once, on time', () => {
  it('steps due before `until`, in order, without repeats or gaps', () => {
    const clock = new StepClock(120, 0, 10);
    const d = stepSeconds(120);
    expect(d).toBeCloseTo(0.125);
    const a = clock.due(10.3, 10);
    expect(a.map(x => x.step)).toEqual([0, 1, 2]);
    expect(a[1].time).toBeCloseTo(10.125);
    const b = clock.due(10.6, 10.3);
    expect(b.map(x => x.step)).toEqual([3, 4]);
    expect(clock.due(10.6, 10.3)).toEqual([]);
  });

  it('swing delays the off 16ths', () => {
    const clock = new StepClock(100, 0.3, 0);
    const d = stepSeconds(100);
    expect(clock.timeOf(1)).toBeCloseTo(d * 1.3);
    expect(clock.timeOf(2)).toBeCloseTo(d * 2);
  });

  it('skips steps that are already too late (a stalled tab) instead of bursting them', () => {
    const clock = new StepClock(120, 0, 0);
    const due = clock.due(5.1, 5);
    expect(due[0].step).toBe(40);
    expect(due.every(x => x.time >= 4.95)).toBe(true);
  });

  it('rebase continues without a gap', () => {
    const clock = new StepClock(120, 0, 0);
    clock.due(1);
    clock.rebase(20);
    expect(clock.timeOf(clock.next)).toBeCloseTo(20);
  });

  it('a whole loop of a theme song schedules notes on every bar after the intro', () => {
    for (const [id, song] of Object.entries(SONGS)) {
      const bars = song.chords.length + song.introBars;
      for (let bar = song.introBars; bar < bars; bar++) {
        const n = Array.from({ length: 16 }, (_, s) => eventsAt(song, bar * 16 + s).length).reduce((a, b) => a + b, 0);
        expect(n, `${id} bar ${bar}`).toBeGreaterThan(8);
      }
      expect(eventsAt(song, 0).length, `${id} intro starts with sound`).toBeGreaterThan(0);
    }
  });
});

describe('theme songs', () => {
  it('every theme has its own, valid song', () => {
    for (const id of TOURNAMENT_THEME_IDS) {
      expect(SONGS[id], id).toBeDefined();
      expect(songProblems(SONGS[id]), id).toEqual([]);
    }
    expect(new Set(TOURNAMENT_THEME_IDS.map(id => SONGS[id].bpm)).size).toBeGreaterThan(5);
    expect(songFor('nope')).toBe(SONGS['deadline-day']);
  });

  it('songProblems catches malformed patterns', () => {
    expect(songProblems({ ...SONG, tracks: [{ voice: 'kick', bars: ['x...'] }] })).toHaveLength(1);
    expect(songProblems({ ...SONG, tracks: [{ voice: 'kick', bars: ['0...............'] }] })).toHaveLength(1);
  });
});

describe('wrapped settings validation', () => {
  const T = 'tour-1';
  const file = `${'a'.repeat(40)}.m4a`;
  const url = wrappedTrackPath(T, file);

  it("accepts 'builtin', 'off' and a track of this tournament; drops unknown keys", () => {
    expect(parseWrappedSettings({ music: 'builtin', x: 1 }, T)).toEqual({ ok: true, value: { music: 'builtin' } });
    expect(parseWrappedSettings({}, T)).toEqual({ ok: true, value: { music: 'builtin' } });
    expect(parseWrappedSettings({ music: 'off' }, T)).toEqual({ ok: true, value: { music: 'off' } });
    expect(parseWrappedSettings({ music: { url, extra: 1 } }, T)).toEqual({ ok: true, value: { music: { url } } });
  });

  it('refuses anything else', () => {
    for (const bad of [null, 'builtin', [], { music: 'loud' }, { music: { url: 'https://evil.example/x.mp3' } }, { music: { url: wrappedTrackPath('other', file) } }, { music: { url: wrappedTrackPath(T, 'x.exe') } }, { music: 7 }]) {
      expect(parseWrappedSettings(bad, T).ok, JSON.stringify(bad)).toBe(false);
    }
    expect(wrappedTrackFileOf(T, url)).toBe(file);
    expect(wrappedTrackFileOf(T, `${url}/../x`)).toBeNull();
  });

  it('reads leniently with the built-in default', () => {
    expect(wrappedSettingsOf(null)).toEqual(DEFAULT_WRAPPED_SETTINGS);
    expect(wrappedSettingsOf({ extra_settings: { theme: 'solari' } })).toEqual({ music: 'builtin' });
    expect(wrappedSettingsOf({ extra_settings: { wrapped: { music: 'off' } } })).toEqual({ music: 'off' });
    expect(wrappedSettingsOf({ extra_settings: { wrapped: { music: { url } } } })).toEqual({ music: { url } });
    expect(wrappedSettingsOf({ extra_settings: { wrapped: 'junk' } })).toEqual({ music: 'builtin' });
  });

  it('sniffs mp3 / ogg / wav / m4a and refuses the rest (video containers too)', () => {
    const b = (s: string, pre: number[] = []) => new Uint8Array([...pre, ...[...s].map(c => c.charCodeAt(0))]);
    expect(sniffWrappedTrack(b('ID3\u0004'))).toBe('mp3');
    expect(sniffWrappedTrack(new Uint8Array([0xff, 0xfb, 0x90]))).toBe('mp3');
    expect(sniffWrappedTrack(b('OggS'))).toBe('ogg');
    expect(sniffWrappedTrack(b('RIFF\u0000\u0000\u0000\u0000WAVE'))).toBe('wav');
    expect(sniffWrappedTrack(b('ftypM4A ', [0, 0, 0, 0x20]))).toBe('m4a');
    expect(sniffWrappedTrack(b('ftypqt  ', [0, 0, 0, 0x20]))).toBeNull();
    expect(sniffWrappedTrack(b('\u0089PNG'))).toBeNull();
  });

  it('picks the upload content type by extension', () => {
    expect(trackType({ name: 'Anthem.M4A', type: '' })).toBe('audio/mp4');
    expect(trackType({ name: 'song.mp3', type: 'audio/mpeg' })).toBe('audio/mpeg');
    expect(trackType({ name: 'x', type: 'audio/x-m4a' })).toBe('audio/mp4');
    expect(trackType({ name: 'video.mov', type: 'video/quicktime' })).toBeNull();
  });
});

describe('offline demo store: extra_settings.wrapped', () => {
  const ADMIN: LegacyAccount = { userId: '00000000-0000-0000-0000-000000000099', role: 'admin' };
  beforeEach(() => {
    resetActiveSlugForTests();
    setLegacySessionAccount(ADMIN);
    dataService.resetDemoData();
  });
  afterEach(() => {
    resetActiveSlugForTests();
    setLegacySessionAccount(null);
  });

  it('stores builtin / off next to the theme; refuses a track (no uploads offline) and junk', async () => {
    await dataService.updateTournamentSettings(DEFAULT_TOURNAMENT_ID, { theme: 'solari' });
    const s = await dataService.updateTournamentSettings(DEFAULT_TOURNAMENT_ID, { extra_settings: { wrapped: { music: 'off', junk: true } } });
    expect(s.extra_settings).toMatchObject({ theme: 'solari', wrapped: { music: 'off' } });
    setLegacySessionAccount(null);
    expect(wrappedSettingsOf((await dataService.getTournament(INITIAL_TOURNAMENT.slug)).settings)).toEqual({ music: 'off' });
    setLegacySessionAccount(ADMIN);
    await expect(dataService.updateTournamentSettings(DEFAULT_TOURNAMENT_ID, { extra_settings: { wrapped: { music: 'loud' } } })).rejects.toMatchObject({ status: 400 });
    await expect(
      dataService.updateTournamentSettings(DEFAULT_TOURNAMENT_ID, { extra_settings: { wrapped: { music: { url: 'https://evil.example/a.mp3' } } } }),
    ).rejects.toMatchObject({ status: 400 });
  });
});
