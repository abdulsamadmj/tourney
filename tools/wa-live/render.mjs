/**
 * One announcement -> a portrait video (1080 x 1920 MP4) that IS the big screen's moment:
 *   1. picture: the live dashboard in clip mode (`/t/<slug>/live?clip=…`, src/features/matchday/live/clip.ts)
 *      opened in the machine's Chrome (playwright-core, headless, a 360 x 640 portrait viewport at
 *      6x: 4K, 2160 x 3840), so the tournament's own theme, fonts, crests and animations; the page plays the moment
 *      once on a virtual clock (vclock.mjs) and is captured frame by frame, a steady 30 fps;
 *   2. sound: the moment's cue sheet from the page (the same recordings the big screen plays: the
 *      referee's whistle, the net, the theme's goal accent, and the stadium crowd unless
 *      config.crowd is false; cues.ts) placed on the recording's timeline, the knockout reveal's own
 *      score (rendered by the page), and, unless config.narration is false, the narrator's line (the
 *      page's own script) in the same neural voice as the big screen (Kokoro, am_fenrir, on the
 *      CPU), with the crowd ducked under it. Never Shaiju Damodaran's voice: that is only ever the
 *      reviewed Malayalam phrasebook clips (docs/design/MALAYALAM_COMMENTARY.md);
 *   3. ffmpeg: constant 30 fps H.264 + AAC, faststart.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { speak } from './tts.mjs';
import { VCLOCK_SCRIPT } from './vclock.mjs';

const run = promisify(execFile);
/** 4K portrait. The page is laid out at 360 x 640 (so text is larger in the frame) and drawn at 6x. */
export const W = 2160;
export const H = 3840;
const VIEW = { width: 360, height: 640 };
const FPS = 30;
/** Recorded before the moment starts (the board settles) and after it ends. */
const LEAD_S = 0.35;
const TAIL_S = 0.5;

let browserPromise = null;
async function browser(config) {
  if (!browserPromise) {
    browserPromise = (async () => {
      const { chromium } = await import('playwright-core');
      return chromium.launch({ channel: config.chromeChannel ?? 'chrome', executablePath: config.chromePath || undefined, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
    })();
  }
  return browserPromise;
}

export async function closeRenderer() {
  if (browserPromise) await (await browserPromise).close().catch(() => {});
  browserPromise = null;
}

/** The clip request for an announcement (`ev:<match>:<event>`, `stage:…`), or null. Pure. */
export function clipParam(a) {
  if (a.key?.startsWith('ev:') && a.matchId) return `ev:${a.matchId}:${a.key.slice(3)}`;
  if (a.key === 'stage:knockout' || a.key === 'stage:completed') return a.key;
  if (a.key?.startsWith('next:')) return a.key;
  return null;
}

/** Frames per second of the clips, and the step of the virtual clock per frame. */
const FRAME_MS = 1000 / FPS;
/** A moment that never reports its end stops here (frames). */
const MAX_FRAMES = FPS * 40;

/**
 * Record the page playing the moment, frame by frame on its virtual clock (vclock.mjs): each frame
 * is exactly 1/30 s of the animation, so the clip is smooth however long a screenshot takes.
 * Returns the frames (jpeg, with their time in virtual epoch seconds) and the page's clip info.
 */
async function record(url, config, framesDir) {
  const b = await browser(config);
  const ctx = await b.newContext({ viewport: VIEW, deviceScaleFactor: W / VIEW.width, reducedMotion: 'no-preference' });
  try {
    await ctx.addInitScript(VCLOCK_SCRIPT);
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: 'load', timeout: 45_000 });
    await page.waitForFunction(() => ['ready', 'missing'].includes(window.__clip?.state), null, { timeout: 45_000 });
    if ((await page.evaluate(() => window.__clip.state)) === 'missing') throw new Error('the moment is not on the live feed any more');
    await page.evaluate(() => document.fonts.ready);
    // Crests and photos.
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    const cdp = await ctx.newCDPSession(page);
    const frames = [];
    const date0 = await page.evaluate(() => window.__vt.start());
    const shoot = async () => {
      await page.evaluate(ms => window.__vt.step(ms), FRAME_MS);
      // Near-lossless 4K frames (PNG at this size is several times slower to grab and write).
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 95, optimizeForSpeed: true });
      const file = join(framesDir, `f${String(frames.length + 1).padStart(5, '0')}.jpg`);
      writeFileSync(file, Buffer.from(data, 'base64'));
      frames.push({ file, ts: (date0 + (frames.length + 1) * FRAME_MS) / 1000 });
    };
    for (let i = 0; i < Math.round(LEAD_S * FPS); i++) await shoot();
    await page.evaluate(() => window.__clipGo());
    while (frames.length < MAX_FRAMES) {
      await shoot();
      if ((await page.evaluate(() => window.__clip?.state)) === 'done') break;
    }
    for (let i = 0; i < Math.round(TAIL_S * FPS); i++) await shoot();
    await page.waitForFunction(() => !window.__clip?.audioPending, null, { timeout: 20_000 }).catch(() => {});
    const info = await page.evaluate(() => window.__clip);
    if (!frames.length) throw new Error('no frames recorded');
    return { frames, endTs: frames.at(-1).ts + FRAME_MS / 1000, info };
  } finally {
    await ctx.close().catch(() => {});
  }
}

const cacheDir = home => {
  const d = join(home, 'cache');
  mkdirSync(d, { recursive: true });
  return d;
};

/** A cue's recording, downloaded once (the site's own static files). */
async function cached(url, home) {
  const file = join(cacheDir(home), createHash('sha1').update(url).digest('hex').slice(0, 16) + '.mp3');
  if (!existsSync(file)) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  }
  return file;
}

/**
 * Render one announcement. `site` is the tournament site (config.workerUrl), `home` the tool's
 * folder (the sound cache). Returns the MP4 path.
 */
export async function renderVideo(a, config, outDir, name, o = {}) {
  const param = clipParam(a);
  if (!param) throw new Error(`no clip for ${a.key}`);
  const site = String(config.workerUrl).replace(/\/+$/, '');
  const url = `${site}/t/${encodeURIComponent(config.slug)}/live?clip=${encodeURIComponent(param)}`;
  const work = join(outDir, `${name}.work`);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  try {
    const { frames, endTs, info } = await record(url, config, work);
    const t0 = frames[0].ts;
    const start = (info.startedAt ?? Date.now()) / 1000 - t0; // the moment's start on the video timeline (s)
    const impact = start + (info.impactMs ?? 0) / 1000;
    let duration = endTs - t0;

    // Narration: the neural voice, placed after the impact (the whistle / the net first).
    let narr = null;
    if (config.narration !== false && info.narration?.text) {
      const wav = join(work, 'narration.wav');
      const ms = await speak(info.narration.text, wav, { voice: config.voice || undefined, speed: config.voiceRate ?? 1 });
      const at = Math.max(start + (info.narration.delayMs ?? 0) / 1000, impact + 0.3);
      narr = { wav, at, len: ms / 1000 };
      duration = Math.max(duration, at + ms / 1000 + 0.6);
    }

    // Picture: variable-rate frames -> constant 30 fps, the last frame held to the end.
    const list = frames.map((f, i) => `file '${f.file.replace(/\\/g, '/')}'\nduration ${Math.max(0.001, (frames[i + 1]?.ts ?? endTs) - f.ts).toFixed(4)}`).join('\n');
    writeFileSync(join(work, 'frames.txt'), `${list}\nfile '${frames.at(-1).file.replace(/\\/g, '/')}'\n`);
    const pad = Math.max(0, duration - (endTs - t0));

    // Sound: the cues and the narration, crowd ducked under the voice.
    const inputs = [];
    const chains = [];
    // config.crowd === false: whistles, hits and the theme's accents only.
    const cues = (info.cues ?? []).filter(c => config.crowd !== false || c.layer !== 'crowd');
    // Sound the page rendered itself (the knockout reveal's score).
    if (info.audio?.wav) {
      const wav = join(work, 'page-audio.wav');
      writeFileSync(wav, Buffer.from(info.audio.wav, 'base64'));
      cues.push({ file: wav, at: info.audio.at ?? 0, gain: 1, fromStart: true });
    }
    for (const c of cues) {
      const file = c.file ?? (await cached(c.url, o.home ?? outDir));
      const i = inputs.push(file) - 1;
      const at = Math.max(0, (c.fromStart ? start : impact) + c.at);
      const trim = c.duration != null ? `atrim=start=${c.offset ?? 0}:duration=${c.duration},afade=t=out:st=${Math.max(0, c.duration - 0.35)}:d=0.35,` : `atrim=start=${c.offset ?? 0},`;
      chains.push(`[${i + 1}:a]${trim}asetpts=N/SR/TB,aresample=44100,aformat=channel_layouts=stereo,volume=${c.gain},adelay=${Math.round(at * 1000)}:all=1[c${i}]`);
    }
    const nCues = chains.length;
    let graph = chains.join(';');
    let mixIn = Array.from({ length: nCues }, (_, i) => `[c${i}]`).join('');
    if (nCues) graph += `;${mixIn}amix=inputs=${nCues}:normalize=0:duration=longest[sfx]`;
    else graph += `anullsrc=r=44100:cl=stereo,atrim=duration=0.1[sfx]`;
    if (narr) {
      const ni = inputs.push(narr.wav);
      // The big screen's "hall": presence lift, gentle compression, a short room.
      graph += `;[${ni}:a]aresample=44100,aformat=channel_layouts=stereo,highpass=f=85,equalizer=f=180:t=q:w=1:g=2,equalizer=f=3200:t=q:w=0.9:g=3.5,acompressor=threshold=-22dB:ratio=3.2:attack=4:release=140,aecho=0.85:0.5:14|37:0.14|0.09,volume=1.25,adelay=${Math.round(narr.at * 1000)}:all=1,asplit=2[nv][nk]`;
      graph += `;[sfx][nk]sidechaincompress=threshold=0.03:ratio=5:attack=30:release=400[duck];[duck][nv]amix=inputs=2:normalize=0:duration=longest[mix]`;
    } else graph += `;[sfx]anull[mix]`;
    // Phone speakers: loud and even (about -14 LUFS, like other social clips), never clipping.
    graph += `;[mix]apad,atrim=duration=${duration.toFixed(3)},loudnorm=I=-14:TP=-1.5:LRA=9,aresample=44100,alimiter=limit=0.89:level=disabled[aout]`;
    // Broadcast colour (limited range, BT.709) so phones show the theme's colours as they are.
    graph += `;[0:v]fps=${FPS},scale=${W}:${H}:flags=lanczos+accurate_rnd+full_chroma_int:in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p${pad > 0 ? `,tpad=stop_mode=clone:stop_duration=${pad.toFixed(3)}` : ''}[vout]`;

    const out = join(outDir, `${name}.mp4`);
    await run(
      'ffmpeg',
      [
        '-y', '-loglevel', 'error',
        '-f', 'concat', '-safe', '0', '-i', join(work, 'frames.txt'),
        ...inputs.flatMap(f => ['-i', f]),
        '-filter_complex', graph,
        '-map', '[vout]', '-map', '[aout]',
        // High quality for graphics and text: low CRF with a quantiser cap (no soft frames on the
        // quiet parts), the animation tune, High profile; ~6-12 Mbps, well inside WhatsApp's limits.
        '-c:v', 'libx264', '-preset', 'medium', '-tune', 'animation', '-crf', '14', '-x264-params', 'qpmax=20:aq-mode=3', '-profile:v', 'high', '-level', '5.2', '-r', String(FPS),
        '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
        '-c:a', 'aac', '-b:a', '192k',
        '-t', duration.toFixed(3),
        '-movflags', '+faststart',
        out,
      ],
      { maxBuffer: 1 << 24 },
    );
    return out;
  } finally {
    if (!o.keepWork) rmSync(work, { recursive: true, force: true });
  }
}
