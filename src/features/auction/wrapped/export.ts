/**
 * PNG export of a Wrapped slide (and the video export's keyframes), with no dependencies: the
 * slide's DOM is cloned with every computed style inlined, web fonts and images embedded as data
 * URLs, wrapped in an SVG <foreignObject>, decoded as an image and drawn onto a 1080x1920 canvas.
 *
 * - Styles: each element gets the computed values that differ from its parent's and from the
 *   browser default for its tag (so inheritance in the clone gives the same result); ::before and
 *   ::after become generated rules. CSS variables are already resolved in computed values.
 * - Fonts: @font-face rules of the page (same-origin sheets read directly, cross-origin sheets such
 *   as Google Fonts fetched with CORS), filtered to the families, weights, styles and unicode
 *   ranges the slide uses, with their files inlined.
 * - Images: <img> sources and CSS background-image url()s are fetched (CORS; same-origin /media/...
 *   always works) and inlined. An image that cannot be fetched is dropped (its box stays).
 * - SlideSnapshotter keeps the clone: the video export (video/capture.ts) rasterizes it again per
 *   keyframe after copying only the animated properties (sync) or re-cloning changed subtrees.
 * Limits (also listed for skin authors in SharedSkin.tsx): no backdrop-filter; url(#id) references
 * only to SVG inside the slide (masks, filters, clip-paths, gradients); <canvas> is snapshotted as an
 * image, <video> is not exported; images from hosts without CORS are dropped.
 */
import { STORY_H, STORY_W } from './contract';
import { waitForAssets } from './assets';

const SKIP_PROPS = /^(--|animation|transition|will-change|view-transition|cursor|pointer-events|user-select|-webkit-user-select|caret)/;
/**
 * Always written: their computed value depends on another property (a border width computes to 0
 * while the style is none), so "equal to the default" does not mean "safe to omit".
 */
const ALWAYS_PROPS = /^(border-(top|right|bottom|left)-(width|style|color)|outline-(width|style)|column-rule-width|display|position|box-sizing)$/;

// ---------------------------------------------------------------------------------------------
// fetch + data URLs (cached for the page's lifetime)

const dataUrlCache = new Map<string, Promise<string | null>>();

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Fetches `url` (CORS) as a data URL; null when it cannot be fetched. */
export function toDataUrl(url: string): Promise<string | null> {
  if (!url || url.startsWith('data:')) return Promise.resolve(url || null);
  const abs = new URL(url, document.baseURI).href;
  let p = dataUrlCache.get(abs);
  if (!p) {
    p = (async () => {
      for (const cache of ['default', 'reload'] as RequestCache[]) {
        try {
          const res = await fetch(abs, { mode: 'cors', credentials: 'omit', cache });
          if (res.ok) return await blobToDataUrl(await res.blob());
        } catch {
          /* CORS refused or offline: try once more bypassing the HTTP cache (an opaque cached copy) */
        }
      }
      return null;
    })();
    dataUrlCache.set(abs, p);
  }
  return p;
}

// ---------------------------------------------------------------------------------------------
// default computed styles per tag (a blank same-origin iframe)

let sandbox: HTMLIFrameElement | null = null;
const defaults = new Map<string, Map<string, string>>();

function defaultStyle(tag: string, ns: string | null): Map<string, string> {
  const key = `${ns ?? ''}:${tag}`;
  let d = defaults.get(key);
  if (d) return d;
  if (!sandbox) {
    sandbox = document.createElement('iframe');
    sandbox.setAttribute('aria-hidden', 'true');
    sandbox.tabIndex = -1;
    sandbox.style.cssText = 'position:fixed;left:-9999px;top:0;width:10px;height:10px;border:0;visibility:hidden';
    document.body.appendChild(sandbox);
  }
  const doc = sandbox.contentDocument!;
  if (!doc.body) doc.write('<!DOCTYPE html><html><body></body></html>');
  const el = ns && ns !== 'http://www.w3.org/1999/xhtml' ? doc.createElementNS(ns, tag) : doc.createElement(tag);
  const host = ns === 'http://www.w3.org/2000/svg' && tag !== 'svg' ? doc.createElementNS(ns, 'svg') : null;
  if (host) {
    host.appendChild(el);
    doc.body.appendChild(host);
  } else doc.body.appendChild(el);
  const cs = sandbox.contentWindow!.getComputedStyle(el);
  d = new Map();
  for (let i = 0; i < cs.length; i++) d.set(cs[i], cs.getPropertyValue(cs[i]));
  (host ?? el).remove();
  defaults.set(key, d);
  return d;
}

// ---------------------------------------------------------------------------------------------
// clone with inlined styles

interface CloneState {
  pseudo: string[];
  n: number;
  images: Promise<void>[];
  fonts: Map<string, { weights: Set<number>; styles: Set<string> }>;
  text: Set<number>;
  /** Source element -> its clone (for SlideSnapshotter.sync). */
  map: Map<Element, Element>;
  /** Source element -> index in `pseudo` of its ::before / ::after rule. */
  pseudoAt: Map<Element, { cls: string; before?: number; after?: number }>;
}

const URL_RE = /url\((['"]?)(.*?)\1\)/g;

/** url("https://host/page#grad") in computed values -> url("#grad"), so in-slide SVG references survive. */
function localRefs(v: string): string {
  const page = location.href.split('#')[0];
  return v.replace(/url\((['"]?)([^'")]*)#([^'")]+)\1\)/g, (m, _q, pre: string, id: string) =>
    pre === '' || pre === page ? `url("#${id}")` : m
  );
}

function styleText(cs: CSSStyleDeclaration, parent: CSSStyleDeclaration | null, def: Map<string, string> | null): string {
  let out = '';
  for (let i = 0; i < cs.length; i++) {
    const prop = cs[i];
    if (SKIP_PROPS.test(prop)) continue;
    let v = cs.getPropertyValue(prop);
    if (v.includes('url(') && v.includes('#')) v = localRefs(v);
    if (def && parent && !ALWAYS_PROPS.test(prop) && v === def.get(prop) && v === parent.getPropertyValue(prop)) continue;
    out += `${prop}:${v};`;
  }
  return out;
}

function pseudoRule(cls: string, which: string, ps: CSSStyleDeclaration): string {
  return `.${cls}${which}{${styleText(ps, null, null)}animation:none;transition:none;}`;
}

function noteFont(state: CloneState, cs: CSSStyleDeclaration) {
  const weight = Number.parseInt(cs.fontWeight, 10) || 400;
  const style = cs.fontStyle.startsWith('italic') || cs.fontStyle.startsWith('oblique') ? 'italic' : 'normal';
  for (const raw of cs.fontFamily.split(',')) {
    const fam = raw.trim().replace(/^['"]|['"]$/g, '').toLowerCase();
    if (!fam) continue;
    let f = state.fonts.get(fam);
    if (!f) state.fonts.set(fam, (f = { weights: new Set(), styles: new Set() }));
    f.weights.add(weight);
    f.styles.add(style);
  }
}

function inlineBackground(state: CloneState, target: HTMLElement | SVGElement, prop: string, value: string) {
  if (!value || value === 'none' || !value.includes('url(')) return;
  const urls = [...value.matchAll(URL_RE)].map(m => m[2]).filter(u => !u.startsWith('data:'));
  if (!urls.length) return;
  state.images.push(
    Promise.all(urls.map(u => toDataUrl(u).then(d => [u, d] as const))).then(pairs => {
      let v = value;
      for (const [u, d] of pairs) v = v.split(u).join(d ?? '');
      v = v.replace(/url\((['"]?)\1\)/g, 'none');
      target.style.setProperty(prop, v);
    })
  );
}

function cloneTree(src: Node, parentCs: CSSStyleDeclaration | null, state: CloneState): Node | null {
  if (src.nodeType === Node.TEXT_NODE) {
    const t = src.textContent ?? '';
    for (const ch of t) state.text.add(ch.codePointAt(0)!);
    return document.createTextNode(t);
  }
  if (src.nodeType !== Node.ELEMENT_NODE) return null;
  const el = src as Element;
  const tag = el.localName;
  if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') return null;

  const win = el.ownerDocument.defaultView ?? window;
  const cs = win.getComputedStyle(el);
  if (cs.display === 'none') return null;

  let clone: Element;
  if (tag === 'canvas') {
    // canvases do not survive serialization: snapshot them as an image
    const img = document.createElement('img');
    try {
      img.src = (el as HTMLCanvasElement).toDataURL('image/png');
    } catch {
      /* tainted canvas: leave it empty */
    }
    clone = img;
  } else {
    clone = el.cloneNode(false) as Element;
  }
  clone.removeAttribute('class');
  const def = defaultStyle(clone.localName, clone.namespaceURI);
  const css = styleText(cs, parentCs, parentCs ? def : null);
  const target = clone as HTMLElement | SVGElement;
  target.setAttribute('style', `${css}animation:none;transition:none;`);
  noteFont(state, cs);
  inlineBackground(state, target, 'background-image', cs.backgroundImage);
  inlineBackground(state, target, 'mask-image', cs.getPropertyValue('mask-image'));
  inlineBackground(state, target, '-webkit-mask-image', cs.getPropertyValue('-webkit-mask-image'));

  state.map.set(el, clone);
  for (const which of ['::before', '::after'] as const) {
    const ps = win.getComputedStyle(el, which);
    const content = ps.content;
    if (!content || content === 'none' || content === 'normal') continue;
    let at = state.pseudoAt.get(el);
    if (!at) {
      at = { cls: `wrx${state.n++}` };
      state.pseudoAt.set(el, at);
      clone.classList.add(at.cls);
    }
    at[which === '::before' ? 'before' : 'after'] = state.pseudo.length;
    state.pseudo.push(pseudoRule(at.cls, which, ps));
    noteFont(state, ps);
    const m = /^"(.*)"$/.exec(content);
    if (m) for (const ch of m[1]) state.text.add(ch.codePointAt(0)!);
  }

  if (tag === 'img') {
    const img = clone as HTMLImageElement;
    const srcUrl = (el as HTMLImageElement).currentSrc || (el as HTMLImageElement).src;
    img.removeAttribute('srcset');
    img.removeAttribute('sizes');
    img.removeAttribute('loading');
    state.images.push(
      toDataUrl(srcUrl).then(d => {
        if (d) img.setAttribute('src', d);
        else {
          img.removeAttribute('src');
          img.style.setProperty('visibility', 'hidden');
        }
      })
    );
  } else if (tag === 'image' && el.namespaceURI === 'http://www.w3.org/2000/svg') {
    const href = el.getAttribute('href') ?? el.getAttribute('xlink:href');
    if (href) state.images.push(toDataUrl(href).then(d => void (d ? clone.setAttribute('href', d) : clone.removeAttribute('href'))));
  }

  for (const child of Array.from(el.childNodes)) {
    const c = cloneTree(child, cs, state);
    if (c) clone.appendChild(c);
  }
  return clone;
}

// ---------------------------------------------------------------------------------------------
// fonts

interface FaceRule {
  css: string;
  base: string;
}

let facesPromise: Promise<FaceRule[]> | null = null;
const sheetTextCache = new Map<string, Promise<string>>();

function fetchText(url: string): Promise<string> {
  let p = sheetTextCache.get(url);
  if (!p) {
    p = fetch(url, { mode: 'cors', credentials: 'omit' })
      .then(r => (r.ok ? r.text() : ''))
      .catch(() => '');
    sheetTextCache.set(url, p);
  }
  return p;
}

async function facesFromText(text: string, base: string, depth: number): Promise<FaceRule[]> {
  const out: FaceRule[] = [];
  for (const m of text.matchAll(/@import\s+(?:url\()?['"]?([^'")\s;]+)['"]?\)?[^;]*;/g)) {
    if (depth < 3) {
      const href = new URL(m[1], base).href;
      out.push(...(await facesFromText(await fetchText(href), href, depth + 1)));
    }
  }
  for (const m of text.matchAll(/@font-face\s*{[^}]*}/g)) out.push({ css: m[0], base });
  return out;
}

async function facesFromSheet(sheet: CSSStyleSheet, depth: number): Promise<FaceRule[]> {
  const base = sheet.href ?? document.baseURI;
  let rules: CSSRuleList;
  try {
    rules = sheet.cssRules;
  } catch {
    return sheet.href ? facesFromText(await fetchText(sheet.href), sheet.href, depth) : [];
  }
  const out: FaceRule[] = [];
  const walk = async (list: CSSRuleList) => {
    for (const rule of Array.from(list)) {
      if (rule instanceof CSSFontFaceRule) out.push({ css: rule.cssText, base });
      else if (rule instanceof CSSImportRule) {
        if (rule.styleSheet && depth < 3) out.push(...(await facesFromSheet(rule.styleSheet, depth + 1)));
      } else if ('cssRules' in rule && (rule as CSSGroupingRule).cssRules) await walk((rule as CSSGroupingRule).cssRules);
    }
  };
  await walk(rules);
  return out;
}

function allFaces(): Promise<FaceRule[]> {
  // re-read when the theme swapped its font links since last time
  const key = Array.from(document.styleSheets)
    .map(s => s.href ?? 'inline')
    .join('|');
  if (!facesPromise || (facesPromise as Promise<FaceRule[]> & { key?: string }).key !== key) {
    const p = (async () => {
      const out: FaceRule[] = [];
      for (const s of Array.from(document.styleSheets)) out.push(...(await facesFromSheet(s, 0)));
      return out;
    })() as Promise<FaceRule[]> & { key?: string };
    p.key = key;
    facesPromise = p;
  }
  return facesPromise;
}

const descriptor = (css: string, name: string) => new RegExp(`${name}\\s*:\\s*([^;}]+)`, 'i').exec(css)?.[1].trim() ?? null;

function rangeHits(range: string | null, text: Set<number>): boolean {
  if (!range) return true;
  for (const part of range.split(',')) {
    const m = /U\+([0-9a-f?]+)(?:-([0-9a-f]+))?/i.exec(part.trim());
    if (!m) continue;
    let lo: number, hi: number;
    if (m[1].includes('?')) {
      lo = parseInt(m[1].replace(/\?/g, '0'), 16);
      hi = parseInt(m[1].replace(/\?/g, 'f'), 16);
    } else {
      lo = parseInt(m[1], 16);
      hi = m[2] ? parseInt(m[2], 16) : lo;
    }
    for (const cp of text) if (cp >= lo && cp <= hi) return true;
  }
  return false;
}

function weightHits(weight: string | null, used: Set<number>): boolean {
  if (!weight) return true;
  const nums = weight.split(/\s+/).map(w => (w === 'bold' ? 700 : w === 'normal' ? 400 : Number(w))).filter(n => !Number.isNaN(n));
  if (!nums.length) return true;
  const lo = Math.min(...nums), hi = Math.max(...nums);
  for (const w of used) if (w >= lo && w <= hi) return true;
  return false;
}

async function fontCss(state: CloneState): Promise<string> {
  const faces = await allFaces();
  const picked: string[] = [];
  await Promise.all(
    faces.map(async f => {
      const fam = descriptor(f.css, 'font-family')?.replace(/^['"]|['"]$/g, '').toLowerCase();
      if (!fam) return;
      const use = state.fonts.get(fam);
      if (!use) return;
      if (!weightHits(descriptor(f.css, 'font-weight'), use.weights)) return;
      const style = (descriptor(f.css, 'font-style') ?? 'normal').startsWith('normal') ? 'normal' : 'italic';
      if (!use.styles.has(style)) return;
      if (!rangeHits(descriptor(f.css, 'unicode-range'), state.text)) return;
      // inline the first url() of src (woff2 first in practice), drop local() and the rest
      const src = descriptor(f.css, 'src') ?? '';
      const m = /url\((['"]?)(.*?)\1\)(\s*format\([^)]*\))?/.exec(src);
      if (!m) return;
      const data = await toDataUrl(new URL(m[2], f.base).href);
      if (!data) return;
      picked.push(f.css.replace(/src\s*:\s*[^;}]+/i, `src:url(${data})${m[3] ?? ''}`));
    })
  );
  return picked.join('\n');
}

// ---------------------------------------------------------------------------------------------
// render

const isWebKit = () => /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium|Edg\//.test(navigator.userAgent);
const escXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** camelCase keyframe property (getKeyframes) -> CSS property name. */
export function cssPropName(key: string): string {
  if (key === 'cssFloat') return 'float';
  if (key === 'cssOffset') return 'offset';
  if (key.startsWith('--')) return key;
  const kebab = key.replace(/[A-Z]/g, c => `-${c.toLowerCase()}`);
  return /^(webkit|moz|ms)-/.test(kebab) ? `-${kebab}` : kebab;
}

const KEYFRAME_META = new Set(['offset', 'computedOffset', 'easing', 'composite']);

/** The CSS properties an animation writes. */
export function animatedProps(effect: KeyframeEffect): string[] {
  const out = new Set<string>();
  for (const kf of effect.getKeyframes()) for (const k of Object.keys(kf)) if (!KEYFRAME_META.has(k)) out.add(cssPropName(k));
  return [...out];
}

/**
 * A slide node turned into an exportable clone once (styles inlined, fonts and images embedded),
 * then rasterized as often as needed. For video keyframes: seek the slide's animations, `sync()`
 * copies just the animated properties into the clone (no full restyle), `image()` rasterizes.
 * When the DOM itself changed (a JS-driven skin) call `refresh()` for a full clone; fonts and
 * images come from the page-lifetime caches, so that is cheaper than the first clone too.
 */
export class SlideSnapshotter {
  private state!: CloneState;
  private clone!: HTMLElement;
  private fonts = '';
  private observer: MutationObserver | null = null;

  private constructor(
    readonly node: HTMLElement,
    readonly width: number,
    readonly height: number,
  ) {}

  static async open(node: HTMLElement, width = STORY_W, height = STORY_H): Promise<SlideSnapshotter> {
    node.querySelectorAll('img[loading="lazy"]').forEach(img => img.setAttribute('loading', 'eager'));
    await waitForAssets(node);
    const s = new SlideSnapshotter(node, width, height);
    await s.refresh();
    return s;
  }

  /** Full clone of the node's current state. */
  async refresh(): Promise<void> {
    const state: CloneState = { pseudo: [], n: 0, images: [], fonts: new Map(), text: new Set(), map: new Map(), pseudoAt: new Map() };
    const clone = cloneTree(this.node, null, state) as HTMLElement | null;
    if (!clone) throw new Error('Nothing to export');
    clone.style.setProperty('margin', '0');
    clone.style.setProperty('transform', 'none');
    clone.style.setProperty('position', 'relative');
    clone.style.setProperty('left', '0');
    clone.style.setProperty('top', '0');
    const [css] = await Promise.all([fontCss(state), Promise.all(state.images)]);
    this.state = state;
    this.clone = clone;
    this.fonts = css;
    this.observer?.takeRecords();
  }

  /**
   * Re-clones only what changed in the DOM since the last clone (watched with a MutationObserver
   * from the first call on): each changed element's subtree. For a skin that re-renders its slide
   * per frame (a JS clock) this is much cheaper than refresh(), which it falls back to when the
   * root itself changed.
   */
  async refreshChanged(): Promise<void> {
    if (!this.observer) {
      this.observer = new MutationObserver(() => undefined);
      this.observer.observe(this.node, { subtree: true, childList: true, characterData: true, attributes: true });
      return this.refresh();
    }
    const dirty = new Set<Element>();
    for (const r of this.observer.takeRecords()) {
      const el = r.type === 'characterData' ? r.target.parentElement : (r.target as Element);
      if (el) dirty.add(el);
    }
    if (dirty.has(this.node)) return this.refresh();
    const tops = [...dirty].filter(el => {
      for (let p = el.parentElement; p && p !== this.node; p = p.parentElement) if (dirty.has(p)) return false;
      return this.node.contains(el);
    });
    const state = this.state;
    const textBefore = state.text.size;
    for (const el of tops) {
      const old = state.map.get(el);
      if (!old) {
        // a subtree the clone does not have yet (it was display: none): start from its parent
        if (el.parentElement && el.parentElement !== this.node && state.map.has(el.parentElement)) tops.push(el.parentElement);
        else return this.refresh();
        continue;
      }
      const parent = el.parentElement;
      const parentCs = parent ? (parent.ownerDocument.defaultView ?? window).getComputedStyle(parent) : null;
      const next = cloneTree(el, parentCs, state);
      if (next) old.replaceWith(next);
      else old.remove();
    }
    await Promise.all(state.images);
    if (state.text.size !== textBefore) this.fonts = await fontCss(state);
  }

  /** Stops watching the DOM (refreshChanged). */
  close(): void {
    this.observer?.disconnect();
    this.observer = null;
  }

  /**
   * Copies the current values of the properties `anims` animate into the clone. False when that
   * cannot be done in place (an animated custom property, an element or ::before/::after the clone
   * does not have): call refresh() then.
   */
  sync(anims: readonly Animation[]): boolean {
    for (const a of anims) {
      const eff = a.effect;
      if (!(eff instanceof KeyframeEffect) || !eff.target) continue;
      const target = eff.target;
      const props = animatedProps(eff);
      if (props.some(p => p.startsWith('--'))) return false;
      const win = target.ownerDocument.defaultView ?? window;
      const pseudo = eff.pseudoElement;
      if (pseudo === '::before' || pseudo === '::after') {
        const ps = win.getComputedStyle(target, pseudo);
        const at = this.state.pseudoAt.get(target);
        const i = at?.[pseudo === '::before' ? 'before' : 'after'];
        if (at && i !== undefined) this.state.pseudo[i] = pseudoRule(at.cls, pseudo, ps);
        else if (ps.content && ps.content !== 'none' && ps.content !== 'normal') return false;
        continue;
      }
      if (pseudo) continue;
      const clone = this.state.map.get(target) as HTMLElement | SVGElement | undefined;
      if (!clone) {
        if (!this.node.contains(target) && target !== this.node) continue;
        if (win.getComputedStyle(target).display === 'none') continue;
        return false;
      }
      const cs = win.getComputedStyle(target);
      for (const p of props) {
        let v = cs.getPropertyValue(p);
        if (v.includes('url(') && v.includes('#')) v = localRefs(v);
        clone.style.setProperty(p, v);
      }
    }
    return true;
  }

  /** The clone as a decoded SVG image (width x height). */
  async image(): Promise<HTMLImageElement> {
    const { width, height } = this;
    const body = new XMLSerializer().serializeToString(this.clone);
    const css = escXml(`${this.fonts}\n${this.state.pseudo.join('\n')}`);
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
      `<foreignObject x="0" y="0" width="100%" height="100%">` +
      `<div xmlns="http://www.w3.org/1999/xhtml" style="width:${width}px;height:${height}px;overflow:hidden;margin:0;padding:0"><style>${css}</style>${body}</div>` +
      `</foreignObject></svg>`;
    const img = new Image();
    img.decoding = 'sync';
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await img.decode();
    // WebKit lays out web fonts in SVG images a beat after decode: give it a moment and decode again.
    if (isWebKit()) {
      await new Promise(r => setTimeout(r, 120));
      await img.decode().catch(() => undefined);
    }
    return img;
  }

  /** The clone drawn onto a fresh width x height canvas. */
  async canvas(): Promise<HTMLCanvasElement> {
    const img = await this.image();
    const canvas = document.createElement('canvas');
    canvas.width = this.width;
    canvas.height = this.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(img, 0, 0, this.width, this.height);
    if (isWebKit()) {
      // a second draw picks up fonts that arrived after the first
      await new Promise(r => setTimeout(r, 60));
      ctx.clearRect(0, 0, this.width, this.height);
      ctx.drawImage(img, 0, 0, this.width, this.height);
    }
    return canvas;
  }
}

/** The slide node (STORY_W x STORY_H, rendered at 1:1, `still`) as a PNG blob. */
export async function slideToPng(node: HTMLElement, width = STORY_W, height = STORY_H): Promise<Blob> {
  const canvas = await (await SlideSnapshotter.open(node, width, height)).canvas();
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png'));
}

// ---------------------------------------------------------------------------------------------
// share / save

export type ShareOutcome = 'shared' | 'downloaded' | 'cancelled' | 'needs-tap';

/** Web Share with files when the browser can share them (mobile: straight to Instagram). */
export function canShareFiles(files: File[]): boolean {
  try {
    return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files });
  } catch {
    return false;
  }
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/**
 * Share the files (Web Share Level 2) or download them. `needs-tap`: the share sheet was refused
 * because the tap that started the export expired while the PNG rendered; call again from a new
 * tap (the files are ready, so it opens instantly).
 */
export async function shareOrDownload(files: File[], opts: { title: string; text?: string; preferShare: boolean }): Promise<ShareOutcome> {
  if (opts.preferShare && canShareFiles(files)) {
    try {
      await navigator.share({ files, title: opts.title, text: opts.text });
      return 'shared';
    } catch (e) {
      const name = (e as { name?: string })?.name;
      if (name === 'AbortError') return 'cancelled';
      if (name === 'NotAllowedError') return 'needs-tap';
      // anything else: fall through to download
    }
  }
  for (let i = 0; i < files.length; i++) {
    downloadBlob(files[i], files[i].name);
    // browsers throttle bursts of downloads: space them out
    if (i < files.length - 1) await new Promise(r => setTimeout(r, 350));
  }
  return 'downloaded';
}

/** Touch-first device (phones / tablets): prefer the share sheet over a download. */
export function prefersShareSheet(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true;
}
