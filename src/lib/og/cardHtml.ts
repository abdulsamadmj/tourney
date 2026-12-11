/**
 * The link preview card as a standalone HTML page, drawn on the server (docs/design/LINK_PREVIEWS.md,
 * "Server rendering"). The Worker builds it from D1 (worker/og/facts.ts), serves it at
 * /og/card/<slug>/<kind> (noindex) and hands it to Browser Run (worker/og/renderer.ts), which
 * screenshots it at 1200x630.
 *
 * Same markup and class names as the in-app card (src/features/og/OgCard.tsx), styled by the same
 * src/features/og/og.css (passed in as text) and the theme's tokens (src/lib/og/themeTokens.ts) set
 * on the card itself. Logos are shown bare (bounded box, natural aspect), a monogram only without a
 * logo or when it fails to load. No framework: a small inline script fits the long names
 * (FitText's algorithm), waits for the web fonts and images, then sets `window.__ogReady` and
 * `<html data-og-ready>`, which the renderer waits for before the screenshot.
 *
 * Pure (no DOM, no Worker APIs): unit-tested in src/__tests__/ogServer.test.ts.
 */
import { OG_H, OG_W, type OgKind } from './contract';
import { fmtRupees, fundPercent, ogFeaturesChip, ogSportKicker, ogTeamsChip, type OgCardData, type OgTeam } from './inputs';
import { OG_DEFAULT_THEME, OG_THEME_STYLES, OG_TOKEN_NAMES } from './themeTokens';
import { isTournamentThemeId } from '../tournament/theme';

export const OG_SAFE_X = 100;
export const OG_SAFE_Y = 55;

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Text and attribute values (both quotes escaped). */
export const esc = (s: string) => s.replace(/[&<>"']/g, c => ESC[c]);

const fmtNum = (n: number) => Math.round(n).toLocaleString('en-IN');
const plural = (n: number, one: string, many = `${one}s`) => `${fmtNum(n)} ${n === 1 ? one : many}`;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Sat, 5 Dec 2026" from YYYY-MM-DD (the in-app card's en-GB format, without depending on ICU). */
export function ogDateLabel(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

const DROP_WORDS = new Set(['FC', 'SC', 'UNITED', 'AFC', 'CF', 'CLUB']);

/** Crest monogram (same rule as src/features/auction/live/teamIdentity.ts monogram). */
export function ogMonogram(name: string | null | undefined): string {
  const words = (name ?? '')
    .split(/[\s\-_.]+/)
    .map(w => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean);
  const kept = words.filter(w => !DROP_WORDS.has(w.toUpperCase()));
  const use = kept.length ? kept : words;
  if (use.length === 0) return '?';
  if (use.length === 1) return use[0].slice(0, 2).toUpperCase();
  return (use[0][0] + use[1][0]).toUpperCase();
}

/**
 * An image URL the browser can load: absolute http(s) as is, a root path ("/media/...") on
 * `origin`; anything else (data:, javascript:, relative) is dropped.
 */
export function absoluteImageUrl(url: string | null | undefined, origin: string): string | null {
  const u = (url ?? '').trim();
  if (!u) return null;
  if (/^https?:\/\//i.test(u)) return u;
  if (u.startsWith('/') && !u.startsWith('//')) return `${origin.replace(/\/+$/, '')}${u}`;
  return null;
}

const HEX_RE = /^#[0-9a-fA-F]{3,8}$/;
const cssColor = (c: string | null | undefined) => (c && HEX_RE.test(c) ? c : null);

// On a load error the image hides itself and shows the monogram that follows it.
const ON_ERROR = "this.hidden=true;var m=this.nextElementSibling;if(m)m.hidden=false";

interface Ctx {
  origin: string;
}

/** A logo as it is (bounded box, natural aspect), else the monogram tile. */
function logo(ctx: Ctx, url: string | null, name: string, max: number, cls = '', mono = ''): string {
  const src = absoluteImageUrl(url, ctx.origin);
  const tile = (hidden: boolean) =>
    `<span class="og-mono ${cls}"${hidden ? ' hidden' : ''} style="width:${max}px;height:${max}px;font-size:${Math.round(max * 0.4)}px;${mono}">${esc(ogMonogram(name))}</span>`;
  if (!src) return tile(false);
  return `<img class="og-logo-img ${cls}" src="${esc(src)}" alt="" draggable="false" onerror="${ON_ERROR}" style="max-width:${max}px;max-height:${max}px">${tile(true)}`;
}

function teamLogo(ctx: Ctx, team: Pick<OgTeam, 'name' | 'logoUrl' | 'primary' | 'secondary'>, size: number): string {
  const primary = cssColor(team.primary);
  const secondary = cssColor(team.secondary);
  const mono = primary ? `background:${primary};color:${secondary && secondary !== primary ? secondary : '#fff'};` : '';
  return logo(ctx, team.logoUrl, team.name, size, 'og-team', mono);
}

const BRAND = '<span class="og-brand" aria-hidden="true"><span class="og-brand-dot"></span>Tourney</span>';

/** FitText: the inline script shrinks the text until it fits `lines` lines. */
function fit(tag: string, cls: string, text: string, max: number, min: number, lines: number, lineHeight: number): string {
  return `<${tag} class="${cls}" data-fit="${max},${min},${lines},${lineHeight}" style="font-size:${max}px;line-height:${lineHeight};overflow-wrap:normal;word-break:normal">${esc(text)}</${tag}>`;
}

const KICKER: Record<OgKind, (d: OgCardData) => string> = {
  tournament: ogSportKicker,
  auction: d => (d.auction === 'after' ? 'Auction results' : 'Live player auction'),
  wrapped: d => (d.auction === 'after' ? 'Auction Wrapped' : 'Auction Wrapped · so far'),
  replay: () => 'Watch the auction again',
  fund: () => 'Community fund',
};

function metaLine(d: OgCardData): string | null {
  return [ogDateLabel(d.tournament.date), d.tournament.venue].filter(Boolean).join('  ·  ') || null;
}

function head(ctx: Ctx, d: OgCardData, kind: OgKind, logoSize: number, nameMax: number, nameMin = 48): string {
  const meta = metaLine(d);
  const live = kind === 'auction' && d.auction === 'live' ? '<span class="og-live-dot"></span>' : '';
  return `<div class="og-head">${
    logoSize > 0
      ? `<div class="og-logo" style="width:${logoSize}px;height:${logoSize}px">${logo(ctx, d.tournament.logoUrl, d.tournament.name, logoSize)}</div>`
      : ''
  }<div class="og-head-text"><div class="og-kicker">${live}<span>${esc(KICKER[kind](d))}</span></div>${fit('h1', 'og-name', d.tournament.name, nameMax, nameMin, 2, 0.95)}${
    meta ? `<div class="og-meta">${esc(meta)}</div>` : ''
  }</div></div>`;
}

function teamsRow(ctx: Ctx, teams: OgTeam[], size = 66, max = 8): string {
  if (!teams.length) return '';
  const shown = teams.slice(0, max);
  const more = teams.length - shown.length;
  return `<div class="og-teams">${shown
    .map(t => `<span class="og-teams-item" style="width:${size}px;height:${size}px">${teamLogo(ctx, t, size)}</span>`)
    .join('')}${more > 0 ? `<span class="og-teams-more">+${more}</span>` : ''}</div>`;
}

const BODIES: Record<OgKind, (ctx: Ctx, d: OgCardData) => string> = {
  tournament: (ctx, d) => {
    const count = ogTeamsChip(d);
    return `${head(ctx, d, 'tournament', 210, 112)}<div class="og-foot"><div class="og-chips">${
      count ? `<span class="og-chip og-chip-strong">${esc(count)}</span>` : ''
    }<span class="og-chip">${esc(ogFeaturesChip(d))}</span></div>${BRAND}</div>`;
  },

  auction: (ctx, d) => {
    const w = d.wrapped;
    const stat =
      d.auction === 'after' && w && w.totals.playersSold > 0
        ? `<div class="og-stat-line">${esc(`${plural(w.totals.playersSold, 'player')} sold · ${fmtNum(w.totals.spent)} TKN`)}</div>`
        : '';
    return `${head(ctx, d, 'auction', 190, 104)}<div class="og-foot"><div class="og-foot-main">${teamsRow(ctx, d.teams)}${stat}</div>${BRAND}</div>`;
  },

  wrapped: (ctx, d) => {
    const w = d.wrapped;
    const top = w?.topSigning ?? null;
    const spender = w?.biggestSpender ?? null;
    const meta = metaLine(d);
    const photoSrc = top ? absoluteImageUrl(top.player.photoUrl, ctx.origin) : null;
    const photoMono = (hidden: boolean) => (top ? `<span class="og-photo-mono"${hidden ? ' hidden' : ''}>${esc(ogMonogram(top.player.name))}</span>` : '');
    const photo = top
      ? photoSrc
        ? `<img class="og-photo-img" src="${esc(photoSrc)}" alt="" draggable="false" onerror="${ON_ERROR}">${photoMono(true)}`
        : photoMono(false)
      : '';
    return `<div class="og-wrapped"><div class="og-photo">${photo}${top ? `<div class="og-price">${esc(`${fmtNum(top.price)} TKN`)}</div>` : ''}</div>
<div class="og-wrapped-text"><div class="og-wrapped-head"><div class="og-logo og-logo-sm" style="width:84px;height:84px">${logo(ctx, d.tournament.logoUrl, d.tournament.name, 84)}</div><div class="og-wrapped-title"><div class="og-kicker">${esc(
      KICKER.wrapped(d),
    )}</div>${fit('div', 'og-name og-name-sm', d.tournament.name, 52, 30, 1, 1)}</div></div>${
      top
        ? `<div class="og-top"><div class="og-label">Top signing</div>${fit('div', 'og-player', top.player.name, 84, 44, 2, 0.95)}<div class="og-club">${teamLogo(
            ctx,
            top.team,
            48,
          )}<span>${esc(`to ${top.team.name}`)}</span></div></div>`
        : ''
    }${
      spender
        ? `<div class="og-spender"><span class="og-label">Biggest spender</span>${teamLogo(ctx, spender.team, 40)}<span class="og-spender-name">${esc(
            spender.team.name,
          )}</span><span class="og-spender-amt">${esc(`${fmtNum(spender.spent)} TKN`)}</span></div>`
        : ''
    }<div class="og-wrapped-foot">${meta ? `<span class="og-meta og-meta-sm">${esc(meta)}</span>` : '<span></span>'}${BRAND}</div></div></div>`;
  },

  replay: (ctx, d) => {
    const t = d.wrapped?.totals;
    const cells: [string, string][] = t
      ? [
          [fmtNum(t.playersSold), t.playersSold === 1 ? 'player' : 'players'],
          [fmtNum(t.spent), 'TKN spent'],
          [fmtNum(t.bids), t.bids === 1 ? 'bid' : 'bids'],
          ...(t.durationMin ? ([[fmtNum(t.durationMin), 'minutes']] as [string, string][]) : []),
        ]
      : [];
    const play =
      '<div class="og-play" aria-hidden="true"><svg viewBox="0 0 100 100" width="150" height="150"><circle cx="50" cy="50" r="48" class="og-play-disc"></circle><path d="M40 30 L72 50 L40 70 Z" class="og-play-tri"></path></svg></div>';
    const logoCell = absoluteImageUrl(d.tournament.logoUrl, ctx.origin)
      ? `<span class="og-totals-logo">${logo(ctx, d.tournament.logoUrl, d.tournament.name, 72)}</span>`
      : '';
    return `<div class="og-replay-head">${play}${head(ctx, d, 'replay', 0, 100)}</div><div class="og-foot"><div class="og-totals">${logoCell}${cells
      .map(([n, l]) => `<span class="og-total"><b>${esc(n)}</b> ${esc(l)}</span>`)
      .join('')}</div>${BRAND}</div>`;
  },

  fund: (ctx, d) => {
    const f = d.fund;
    if (!f) return BODIES.tournament(ctx, d);
    const pct = fundPercent(f);
    const goal = f.goalRupees > 0 ? `<span class="og-fund-goal">of ${esc(fmtRupees(f.goalRupees * 100))}</span>` : '';
    const bar =
      f.goalRupees > 0
        ? `<div class="og-fund-bar"><div class="og-fund-fill" style="width:${Math.max(pct, f.raisedPaise > 0 ? 2 : 0).toFixed(1)}%"></div><span class="og-fund-pct">${Math.floor(pct)}%</span></div>`
        : '';
    const donors = f.donors > 0 ? `<span class="og-chip">${esc(`${plural(f.donors, 'verified contribution')}`)}</span>` : '<span class="og-chip">Be the first to chip in</span>';
    return `${head(ctx, d, 'fund', 150, 80, 40)}<div class="og-fund"><div class="og-fund-amounts"><span class="og-fund-raised">${esc(
      fmtRupees(f.raisedPaise),
    )}</span>${goal}</div>${bar}</div><div class="og-foot"><div class="og-chips">${donors}</div>${BRAND}</div>`;
  },
};

/** The in-page script: fit the names, wait for fonts and images, then flag ready (6 s at most). */
const READY_SCRIPT = `(function(){
var done=false;function ready(){if(done)return;done=true;window.__ogReady=true;document.documentElement.setAttribute('data-og-ready','1');}
setTimeout(ready,6000);
function wait(p,ms){return Promise.race([p,new Promise(function(r){setTimeout(r,ms);})]);}
function fit(){var els=document.querySelectorAll('[data-fit]');for(var j=0;j<els.length;j++){var el=els[j],a=el.getAttribute('data-fit').split(',');var max=+a[0],min=+a[1],lines=+a[2],lh=+a[3],fs=max;el.style.fontSize=fs+'px';for(var i=0;i<40&&fs>min;i++){var tall=el.scrollHeight>Math.ceil(fs*(lh*lines+0.35))+2;var wide=el.scrollWidth>el.clientWidth+1;if(!tall&&!wide)break;fs=Math.max(min,Math.floor(fs*0.94));el.style.fontSize=fs+'px';}}}
function images(){return Promise.all(Array.prototype.map.call(document.images,function(img){if(img.complete)return img.naturalWidth&&img.decode?img.decode().catch(function(){}):null;return new Promise(function(r){img.addEventListener('load',function(){r();});img.addEventListener('error',function(){r();});});}));}
function go(){fit();wait(document.fonts?document.fonts.ready:null,4000).then(function(){fit();return wait(images(),4000);}).then(function(){return wait(document.fonts?document.fonts.ready:null,1000);}).then(function(){fit();requestAnimationFrame(function(){requestAnimationFrame(ready);});},ready);}
if(document.readyState==='complete')go();else window.addEventListener('load',go);
})();`;

export interface OgCardHtmlOptions {
  kind: OgKind;
  data: OgCardData;
  /** Origin that root-relative media paths (/media/...) are loaded from. */
  origin: string;
  /** src/features/og/og.css as text. */
  css: string;
}

/** The theme id the card is drawn in (unknown or none: the default theme). */
export const ogCardTheme = (theme: string | null | undefined) => (isTournamentThemeId(theme) ? theme : OG_DEFAULT_THEME);

/** The complete HTML document of one card (1200x630 CSS pixels). */
export function ogCardHtml({ kind, data, origin, css }: OgCardHtmlOptions): string {
  const theme = ogCardTheme(data.theme);
  const style = OG_THEME_STYLES[theme];
  const tokens = OG_TOKEN_NAMES.map(n => `${n}:${style.tokens[n]}`).join(';');
  const ctx: Ctx = { origin };
  const fonts = style.fonts.map(href => `<link rel="stylesheet" href="${esc(href)}">`).join('');
  // `</style` can never appear in og.css, but keep the document well-formed whatever it holds.
  const safeCss = css.replace(/<\/style/gi, '<\\/style');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex, nofollow"><meta name="viewport" content="width=${OG_W}">
<title>${esc(`${data.tournament.name} · ${kind}`)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>${fonts}
<style>html,body{margin:0;padding:0;width:${OG_W}px;height:${OG_H}px;overflow:hidden;background:${style.tokens['--bg']}}.og-card [hidden]{display:none!important}
${safeCss}</style></head>
<body><div class="og-card og-k-${kind}" data-theme="${theme}" data-og-kind="${kind}" style="width:${OG_W}px;height:${OG_H}px;${tokens}"><div class="og-bg"></div><div class="og-deco"></div><div class="og-safe" style="inset:${OG_SAFE_Y}px ${OG_SAFE_X}px">${BODIES[
    kind
  ](ctx, data)}</div></div>
<script>${READY_SCRIPT}</script></body></html>`;
}
