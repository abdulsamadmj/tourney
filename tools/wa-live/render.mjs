/**
 * One announcement -> a short portrait video (1080 x 1920 MP4, ~7 s) on this laptop:
 *   1. the card: HTML drawn by the machine's Chrome (playwright-core), team logos bare (fitted,
 *      never in a shape) with a monogram when there is none;
 *   2. sound: effects synthesised by ffmpeg (whistle, crowd) unless config.sfx names files (e.g.
 *      the tournament's soundboard downloads), plus English narration from Windows' built-in voice
 *      (System.Speech; config.narration: false turns it off). Never Shaiju Damodaran's voice:
 *      that is only ever the reviewed Malayalam phrasebook clips (docs/design/MALAYALAM_COMMENTARY.md);
 *   3. ffmpeg: a slow zoom on the card, fades, audio mixed, H.264 + AAC, faststart.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const W = 1080;
export const H = 1920;
const FPS = 30;

let browserPromise = null;
async function browser(config) {
  if (!browserPromise) {
    browserPromise = (async () => {
      const { chromium } = await import('playwright-core');
      return chromium.launch({ channel: config.chromeChannel ?? 'chrome', executablePath: config.chromePath || undefined, headless: true });
    })();
  }
  return browserPromise;
}

export async function closeRenderer() {
  if (browserPromise) await (await browserPromise).close().catch(() => {});
  browserPromise = null;
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const DROP = new Set(['FC', 'SC', 'UNITED', 'AFC', 'CF', 'CLUB']);
export function monogram(name) {
  const words = String(name ?? '').split(/[\s\-_.]+/).map(w => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean);
  const kept = words.filter(w => !DROP.has(w.toUpperCase()));
  const use = kept.length ? kept : words;
  if (!use.length) return '?';
  return use.length === 1 ? use[0].slice(0, 2).toUpperCase() : (use[0][0] + use[1][0]).toUpperCase();
}

/** Relative luminance of #rgb / #rrggbb (0 dark .. 1 light); null when not a hex colour. */
export function luminance(hex) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].replace(/./g, c => c + c) : m[1];
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** A team colour that reads on the dark card (dark colours fall back to the ink). */
const readable = (hex, ink) => ((luminance(hex) ?? 0) < 0.06 ? ink : hex);

/** The crest in a fixed box (so names line up): the logo bare, fitted; else the monogram. */
function crest(team, size, ink = '#ffffff') {
  const box = `width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center`;
  if (!team) return `<div style="${box}"></div>`;
  return team.logo_url
    ? `<div style="${box}"><img src="${esc(team.logo_url)}" style="max-width:${size}px;max-height:${size}px;object-fit:contain" alt=""></div>`
    : `<div style="${box};font:800 ${Math.round(size * 0.42)}px var(--d);color:${esc(readable(team.primary_color, ink))}">${esc(monogram(team.name))}</div>`;
}

/** The card's HTML (pure; tested). */
export function cardHtml(a, { tournamentName = '', accent = '#facc15', bg = '#0b1020', ink = '#ffffff', muted = '#9aa4bf' } = {}) {
  const tint = readable(a.forTeam?.primary_color, accent) || accent;
  const score = a.score
    ? `<div class="mid"><div class="score"><span>${a.score.home}</span><i>–</i><span>${a.score.away}</span></div>${a.pens ? `<div class="pens">${a.pens.home}–${a.pens.away} pens</div>` : ''}</div>`
    : '';
  const teams =
    a.home && a.away
      ? `<div class="teams"><div class="side">${crest(a.home, 220, ink)}<b>${esc(a.home.name)}</b></div>${score || '<div class="v">v</div>'}<div class="side">${crest(a.away, 220, ink)}<b>${esc(a.away.name)}</b></div></div>`
      : a.home
        ? `<div class="solo">${crest(a.home, 420, ink)}<b>${esc(a.home.name)}</b></div>`
        : '';
  const lines = a.lines?.length ? `<ul>${a.lines.map(l => `<li>${esc(l)}</li>`).join('')}</ul>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  :root{--d:'Bebas Neue','Oswald','Impact','Arial Narrow',sans-serif;--b:'Segoe UI',system-ui,sans-serif}
  *{box-sizing:border-box;margin:0}
  body{width:${W}px;height:${H}px;background:radial-gradient(120% 70% at 50% 30%, ${esc(tint)}55, ${esc(bg)} 62%);color:${esc(ink)};font-family:var(--b);display:flex;flex-direction:column;align-items:center;justify-content:space-between;padding:120px 70px 140px;overflow:hidden}
  .top{text-align:center}
  .t{font:700 40px var(--b);letter-spacing:.16em;text-transform:uppercase;color:${esc(muted)}}
  .m{margin-top:14px;font:700 44px var(--b);letter-spacing:.08em;text-transform:uppercase;color:${esc(accent)}}
  h1{width:100%;font:400 230px/0.9 var(--d);letter-spacing:.02em;text-align:center;text-transform:uppercase;text-shadow:0 8px 40px ${esc(tint)}88}
  .teams{display:flex;align-items:flex-start;justify-content:space-between;width:100%;gap:20px}
  .side{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:26px;text-align:center}
  .mid{display:flex;flex-direction:column;align-items:center;padding-top:20px}
  .side b,.solo b{font:400 64px/1 var(--d);letter-spacing:.03em;text-transform:uppercase}
  .score{display:flex;align-items:center;gap:18px;font:400 200px/1 var(--d)}
  .score i{font-style:normal;color:${esc(muted)}}
  .pens{margin-top:6px;font:700 40px var(--b);color:${esc(muted)}}
  .v{font:400 90px var(--d);color:${esc(accent)}}
  .solo{display:flex;flex-direction:column;align-items:center;gap:40px}
  .solo b{font-size:110px}
  .detail{font:700 52px/1.2 var(--b);text-align:center;color:${esc(ink)}}
  ul{list-style:none;padding:0;display:flex;flex-direction:column;gap:28px;font:700 50px/1.2 var(--b);text-align:center}
  .bar{position:fixed;left:0;right:0;top:0;height:18px;background:${esc(accent)}}
  </style></head><body><div class="bar"></div>
  <div class="top"><div class="t">${esc(tournamentName)}</div><div class="m">${esc(a.title ?? '')}${a.minute != null && a.kind !== 'full_time' ? ` · ${esc(a.minute)}'` : ''}</div></div>
  <h1>${esc(a.headline)}</h1>
  ${teams}${lines}
  <div class="detail">${esc(a.detail ?? '')}</div>
  <script>for(const h of document.querySelectorAll('h1')){let s=230;while(h.scrollWidth>h.clientWidth&&s>90){s-=6;h.style.fontSize=s+'px'}}</script>
  </body></html>`;
}

async function renderCard(a, config, file) {
  const b = await browser(config);
  const page = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  try {
    await page.setContent(cardHtml(a, { tournamentName: config.tournamentName, ...(config.theme ?? {}) }), { waitUntil: 'load', timeout: 15000 });
    await page.waitForTimeout(150);
    await page.screenshot({ path: file, type: 'png' });
  } finally {
    await page.close();
  }
}

/** ffmpeg lavfi recipes: no recorded sounds are shipped. */
const SYNTH = {
  whistle: 'sine=f=2900:d=1.1,tremolo=f=26:d=0.9,afade=t=in:d=0.03,afade=t=out:st=0.9:d=0.2,volume=0.30',
  whistle2: 'sine=f=2900:d=0.5,tremolo=f=26:d=0.9,afade=t=out:st=0.4:d=0.1,volume=0.30,apad=pad_dur=0.25[w1];sine=f=2900:d=1.0,tremolo=f=26:d=0.9,afade=t=out:st=0.8:d=0.2,volume=0.30[w2];[w1][w2]concat=n=2:v=0:a=1',
  whistle3:
    'sine=f=2900:d=0.45,tremolo=f=26:d=0.9,volume=0.30,apad=pad_dur=0.2[w1];sine=f=2900:d=0.45,tremolo=f=26:d=0.9,volume=0.30,apad=pad_dur=0.2[w2];sine=f=2900:d=1.4,tremolo=f=26:d=0.9,afade=t=out:st=1.1:d=0.3,volume=0.30[w3];[w1][w2][w3]concat=n=3:v=0:a=1',
  goal: 'anoisesrc=color=pink:d=6.5:a=0.9,highpass=f=180,lowpass=f=2600,afade=t=in:d=0.25,afade=t=out:st=3.5:d=3,volume=0.55',
};

async function sfxFile(kind, config, dir) {
  const own = config.sfx?.[kind];
  if (own && existsSync(own)) return own;
  const file = join(dir, `sfx-${kind}.wav`);
  if (existsSync(file)) return file;
  const recipe = SYNTH[kind] ?? SYNTH.whistle;
  await run(config.ffmpeg ?? 'ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-filter_complex', `${recipe}[out]`, '-map', '[out]', '-ar', '44100', '-ac', '2', file]);
  return file;
}

/** English narration from Windows' built-in voice (System.Speech); null when off or unavailable. */
async function speak(text, config, file) {
  if (config.narration === false || process.platform !== 'win32' || !text) return null;
  const script =
    'Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; ' +
    'if ($env:WA_LIVE_VOICE) { try { $s.SelectVoice($env:WA_LIVE_VOICE) } catch {} }; $s.Rate = [int]$env:WA_LIVE_RATE; ' +
    '$s.SetOutputToWaveFile($env:WA_LIVE_OUT); $s.Speak($env:WA_LIVE_TEXT); $s.Dispose()';
  try {
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, WA_LIVE_TEXT: text, WA_LIVE_OUT: file, WA_LIVE_VOICE: config.voice ?? '', WA_LIVE_RATE: String(config.voiceRate ?? 1) },
      timeout: 30000,
    });
    return existsSync(file) ? file : null;
  } catch {
    return null;
  }
}

/** Render `a` to `<dir>/<name>.mp4`; returns the path. */
export async function renderVideo(a, config, dir, name) {
  mkdirSync(dir, { recursive: true });
  const png = join(dir, `${name}.png`);
  const voice = join(dir, `${name}.wav`);
  const out = join(dir, `${name}.mp4`);
  await renderCard(a, config, png);
  const sfx = await sfxFile(a.sfx ?? 'whistle', config, dir);
  const said = await speak(a.speech, config, voice);
  const seconds = config.videoSeconds ?? 7;
  const frames = seconds * FPS;
  const inputs = ['-loop', '1', '-framerate', String(FPS), '-i', png, '-i', sfx];
  if (said) inputs.push('-i', said);
  const audio = said
    ? `[1:a]volume=${config.sfxVolume ?? 0.8}[s];[2:a]adelay=700|700,volume=${config.voiceVolume ?? 1.4}[n];[s][n]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.89:level=disabled,apad=whole_dur=${seconds}[a]`
    : `[1:a]volume=${config.sfxVolume ?? 0.8},alimiter=limit=0.89:level=disabled,apad=whole_dur=${seconds}[a]`;
  const video = `[0:v]scale=${W}:${H},zoompan=z='min(1.0+on*0.00035,1.07)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${W}x${H}:fps=${FPS},fade=t=in:st=0:d=0.35,fade=t=out:st=${seconds - 0.4}:d=0.4,format=yuv420p[v]`;
  await run(
    config.ffmpeg ?? 'ffmpeg',
    ['-y', '-hide_banner', '-loglevel', 'error', ...inputs, '-filter_complex', `${video};${audio}`, '-map', '[v]', '-map', '[a]', '-t', String(seconds), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-movflags', '+faststart', out],
    { timeout: 120000 },
  );
  writeFileSync(join(dir, `${name}.txt`), `${a.caption}\n`);
  return out;
}
