/**
 * Render a beat-synced score (a reveal's music, scorePlayer.ts) to a WAV offline, on the same synth
 * kit and SFX graph the live screen plays it through, so a recording of the screen (the WhatsApp
 * clips, src/features/matchday/live/clip.ts) can carry the exact same sound.
 */
import { createSfxGraph } from './engine';
import { Kit, createScoreBus } from './kit';
import type { ScoreSheet } from './scorePlayer';

const RATE = 44100;

/** The score as a 16-bit stereo WAV (base64), `tailS` seconds after its last note. */
export async function renderScoreWav<N extends { t: number }>(sheet: ScoreSheet<N> & { end: number }, render: (kit: Kit, note: N, when: number) => void, tailS = 2.5): Promise<string | null> {
  const Ctor = (globalThis as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
  if (!Ctor) return null;
  const ctx = new Ctor(2, Math.ceil(RATE * (sheet.end / 1000 + tailS)), RATE);
  const graph = createSfxGraph(ctx, 0.9);
  const bus = createScoreBus(ctx, graph.dry);
  const kit = new Kit({ ctx, bus: bus.input, verb: graph.verb, noise: graph.noise });
  for (const n of sheet.notes) render(kit, n, n.t / 1000);
  return wavBase64(await ctx.startRendering());
}

/** An AudioBuffer as a 16-bit PCM WAV, base64. */
export function wavBase64(buf: AudioBuffer): string {
  const ch = Math.min(2, buf.numberOfChannels);
  const n = buf.length;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  out.setUint32(4, 36 + n * ch * 2, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  out.setUint32(16, 16, true);
  out.setUint16(20, 1, true);
  out.setUint16(22, ch, true);
  out.setUint32(24, buf.sampleRate, true);
  out.setUint32(28, buf.sampleRate * ch * 2, true);
  out.setUint16(32, ch * 2, true);
  out.setUint16(34, 16, true);
  str(36, 'data');
  out.setUint32(40, n * ch * 2, true);
  const data = Array.from({ length: ch }, (_, c) => buf.getChannelData(c));
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < ch; c++) {
      const v = Math.max(-1, Math.min(1, data[c][i]));
      out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
      o += 2;
    }
  }
  const bytes = new Uint8Array(out.buffer);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
