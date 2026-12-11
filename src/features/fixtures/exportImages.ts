/**
 * Fixtures as Instagram portrait images (1080 x 1350, 4:5) for the admin's Export button: the
 * fixture list's sections paginated onto pages, drawn on a canvas in the active theme's colours and
 * fonts. Team logos are drawn bare (fitted, never in a shape), a monogram when there is none or it
 * does not load. Badminton (no logos) passes `rows`: each side's player names, one per line, and the
 * court and category under the time. Pagination is pure (fixturePages, paginate); drawing needs a
 * browser canvas.
 */
import type { Team } from '@/types/database.types';
import { monogram } from '@/features/auction/live/teamIdentity';
import { fixtureSections, type FixtureSection } from '@/features/tournament/bracket/fixtures';
import { sideName, type FormatMatch } from '@/features/tournament/bracket/labels';
import { venueTime } from '@/lib/tournament/format/schedule';

export const IMAGE_W = 1080;
export const IMAGE_H = 1350;

const PAD = 72;
const CONTENT_TOP = 310;
const CONTENT_BOTTOM = IMAGE_H - 90;
const HEADING_H = 54;
const ROW_H = 65;

export type PageItem = { kind: 'heading'; text: string } | { kind: 'match'; match: FormatMatch };

/**
 * The fixture list's sections on pages: a section that does not fit what is left of a page starts
 * the next one when it fits there whole; a longer one continues with its heading repeated. A
 * heading never ends a page. (12 group matches fit one image, the knockouts the next.)
 */
export function fixturePages(matches: FormatMatch[], league = false, height = CONTENT_BOTTOM - CONTENT_TOP): PageItem[][] {
  return paginate(fixtureSections(matches, league), height);
}

/** Any titled sections on pages, by the rules of fixturePages. */
export function paginate(sections: Pick<FixtureSection, 'title' | 'matches'>[], height = CONTENT_BOTTOM - CONTENT_TOP): PageItem[][] {
  const pages: PageItem[][] = [];
  let page: PageItem[] = [];
  let used = 0;
  const flush = () => {
    if (page.length) pages.push(page);
    page = [];
    used = 0;
  };
  for (const sec of sections) {
    const whole = HEADING_H + sec.matches.length * ROW_H;
    if (used > 0 && used + whole > height && whole <= height) flush();
    sec.matches.forEach((m, i) => {
      const need = (i === 0 ? HEADING_H : 0) + ROW_H;
      if (used + need > height && page.length) flush();
      if (i === 0 || used === 0) {
        page.push({ kind: 'heading', text: i === 0 ? sec.title : `${sec.title} (cont.)` });
        used += HEADING_H;
      }
      page.push({ kind: 'match', match: m });
      used += ROW_H;
    });
  }
  flush();
  return pages;
}

export interface ExportTheme {
  bg: string;
  surface: string;
  ink: string;
  muted: string;
  line: string;
  accent: string;
  display: string;
  body: string;
}

/** The theme's colours and fonts as resolved on `el` (the page inherits the admin-selected theme). */
export function themeOf(el: Element): ExportTheme {
  const cs = getComputedStyle(el);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  return {
    bg: v('--bg', '#0b1020'),
    surface: v('--surface', '#121a2e'),
    ink: v('--ink', '#ffffff'),
    muted: v('--muted', '#94a3b8'),
    line: v('--line', '#334155'),
    accent: v('--accent', '#facc15'),
    display: v('--font-display', 'system-ui, sans-serif'),
    body: v('--font-body', 'system-ui, sans-serif'),
  };
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 5000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = url;
  });
}

/** Text shrunk (down to `min` px) to fit `maxW`, then ellipsised. Returns the font size used. */
function fitText(ctx: CanvasRenderingContext2D, text: string, font: (px: number) => string, size: number, min: number, maxW: number): { text: string; px: number } {
  let px = size;
  ctx.font = font(px);
  while (px > min && ctx.measureText(text).width > maxW) {
    px -= 1;
    ctx.font = font(px);
  }
  let t = text;
  while (t.length > 1 && ctx.measureText(t).width > maxW) t = t.slice(0, -2) + '…';
  return { text: t, px };
}

interface RenderInput {
  pages: PageItem[][];
  tournamentName: string;
  tournamentLogo?: string | null;
  /** Venue minutes east of UTC (kick-off times are venue time). */
  offset: number;
  teamsById: Record<string, Pick<Team, 'name' | 'logo_url' | 'primary_color'>>;
  theme: ExportTheme;
  /** Rows without logos (badminton): each side's lines (none: to be decided) and the line under the time. */
  rows?: ExportRows;
}

export interface ExportRows {
  /** One line per player; [] when the side is not decided yet. */
  side: (m: FormatMatch, s: 'home' | 'away') => string[];
  /** Under the time, instead of the match code ("Court 1 · MS"). */
  sub: (m: FormatMatch) => string;
}

/** Each page as a PNG blob, 1080 x 1350. */
export async function renderFixtureImages(input: RenderInput): Promise<Blob[]> {
  const { pages, theme, offset } = input;
  const display = (w: number, px: number) => `${w} ${px}px ${theme.display}`;
  const body = (w: number, px: number) => `${w} ${px}px ${theme.body}`;
  await Promise.all([document.fonts?.load(display(700, 40)), document.fonts?.load(body(600, 24))].map(p => p?.catch(() => undefined)));

  const urls = new Set<string>();
  for (const p of pages) for (const it of p) if (it.kind === 'match') for (const id of [it.match.home_team_id, it.match.away_team_id]) if (id && input.teamsById[id]?.logo_url) urls.add(input.teamsById[id].logo_url!);
  if (input.tournamentLogo) urls.add(input.tournamentLogo);
  const logos = new Map<string, HTMLImageElement | null>();
  await Promise.all([...urls].map(async u => logos.set(u, await loadImage(u))));

  const all = pages.flatMap(p => p.filter((x): x is Extract<PageItem, { kind: 'match' }> => x.kind === 'match').map(x => x.match));
  const days = [...new Set(all.filter(m => m.scheduled_at).map(m => venueTime(m.scheduled_at!, offset).day))];
  const venues = [...new Set(all.map(m => m.venue).filter(Boolean))] as string[];
  const subline = [days.length === 1 ? days[0] : days.length ? `${days[0]} – ${days[days.length - 1]}` : null, venues.length === 1 ? venues[0] : null].filter(Boolean).join('  ·  ');

  const out: Blob[] = [];
  for (const [pi, page] of pages.entries()) {
    const canvas = document.createElement('canvas');
    canvas.width = IMAGE_W;
    canvas.height = IMAGE_H;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, IMAGE_W, IMAGE_H);
    ctx.fillStyle = theme.accent;
    ctx.fillRect(0, 0, IMAGE_W, 12);

    // Header: tournament (logo bare, fitted), FIXTURES, day and pitch.
    let x = PAD;
    const tLogo = input.tournamentLogo ? logos.get(input.tournamentLogo) : null;
    if (tLogo) {
      const s = Math.min(64 / tLogo.naturalWidth, 64 / tLogo.naturalHeight);
      ctx.drawImage(tLogo, x, 78, tLogo.naturalWidth * s, tLogo.naturalHeight * s);
      x += tLogo.naturalWidth * s + 20;
    }
    ctx.fillStyle = theme.muted;
    ctx.textBaseline = 'middle';
    const name = fitText(ctx, input.tournamentName.toUpperCase(), px => display(700, px), 32, 20, IMAGE_W - PAD - x);
    ctx.fillText(name.text, x, 110);
    ctx.fillStyle = theme.ink;
    ctx.textBaseline = 'alphabetic';
    ctx.font = display(800, 112);
    ctx.fillText('FIXTURES', PAD - 4, 236);
    ctx.fillStyle = theme.accent;
    ctx.font = body(700, 28);
    ctx.fillText(subline.toUpperCase(), PAD, 280);

    // Rows.
    let y = CONTENT_TOP;
    for (const it of page) {
      if (it.kind === 'heading') {
        ctx.fillStyle = theme.accent;
        ctx.font = display(700, 26);
        ctx.textBaseline = 'middle';
        const t = it.text.toUpperCase();
        ctx.fillText(t, PAD, y + 27);
        const w = ctx.measureText(t).width;
        ctx.fillStyle = theme.line;
        ctx.fillRect(PAD + w + 18, y + 27, IMAGE_W - PAD * 2 - w - 18, 2);
        y += HEADING_H;
        continue;
      }
      const m = it.match;
      ctx.fillStyle = theme.surface;
      ctx.fillRect(PAD, y + 3, IMAGE_W - PAD * 2, ROW_H - 8);
      ctx.textBaseline = 'middle';
      const mid = y + ROW_H / 2 - 1;
      // Kick-off and match code.
      const time = m.scheduled_at ? venueTime(m.scheduled_at, offset).time : 'TBC';
      ctx.fillStyle = theme.ink;
      // "10:00 AM" fits the column (shrunk when the theme's display font is wide).
      ctx.fillText(fitText(ctx, time, px => display(700, px), 30, 20, 140).text, PAD + 20, mid - 8);
      ctx.fillStyle = theme.muted;
      ctx.font = body(600, 16);
      ctx.fillText(input.rows ? input.rows.sub(m) : m.code ?? `#${m.match_number}`, PAD + 20, mid + 17);
      // Home | v | Away.
      const left = PAD + 176;
      const right = IMAGE_W - PAD - 20;
      const centre = (left + right) / 2;
      const logo = 42;
      const nameW = centre - left - logo - 50;
      const lines = (s: 'home' | 'away') => {
        const names = input.rows!.side(m, s);
        const known = names.length > 0;
        const text = known ? names : ['To be decided'];
        ctx.fillStyle = known ? theme.ink : theme.muted;
        ctx.textAlign = s === 'home' ? 'left' : 'right';
        text.forEach((ln, li) => {
          const t = fitText(ctx, ln.toUpperCase(), px => (known ? display(700, px) : body(600, px)), text.length > 1 ? 22 : 28, 14, centre - left - 40);
          ctx.fillText(t.text, s === 'home' ? left : right, mid + (li - (text.length - 1) / 2) * 25);
        });
        ctx.textAlign = 'left';
      };
      const side = (s: 'home' | 'away') => {
        if (input.rows) return lines(s);
        const id = s === 'home' ? m.home_team_id : m.away_team_id;
        const team = id ? input.teamsById[id] : undefined;
        const label = sideName(m, s);
        const img = team?.logo_url ? logos.get(team.logo_url) : null;
        const lx = s === 'home' ? left : right - logo;
        if (img) {
          const sc = Math.min(logo / img.naturalWidth, logo / img.naturalHeight);
          const w = img.naturalWidth * sc;
          const h = img.naturalHeight * sc;
          ctx.drawImage(img, lx + (logo - w) / 2, mid - h / 2, w, h);
        } else if (team) {
          ctx.fillStyle = team.primary_color || theme.muted;
          ctx.font = display(800, 26);
          ctx.textAlign = 'center';
          ctx.fillText(monogram(team.name), lx + logo / 2, mid);
          ctx.textAlign = 'left';
        }
        ctx.fillStyle = team ? theme.ink : theme.muted;
        const t = fitText(ctx, label.toUpperCase(), px => (team ? display(700, px) : body(600, px)), team ? 28 : 22, 16, nameW);
        if (s === 'home') {
          ctx.textAlign = 'left';
          ctx.fillText(t.text, lx + logo + 14, mid);
        } else {
          ctx.textAlign = 'right';
          ctx.fillText(t.text, lx - 14, mid);
          ctx.textAlign = 'left';
        }
      };
      side('home');
      side('away');
      ctx.fillStyle = theme.accent;
      ctx.font = display(700, 24);
      ctx.textAlign = 'center';
      ctx.fillText('V', centre, mid);
      ctx.textAlign = 'left';
      y += ROW_H;
    }

    // Footer.
    if (pages.length > 1) {
      ctx.fillStyle = theme.muted;
      ctx.font = body(600, 22);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(`${pi + 1} / ${pages.length}`, IMAGE_W - PAD, IMAGE_H - 44);
      ctx.textAlign = 'left';
    }
    out.push(await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not draw the image'))), 'image/png')));
  }
  return out;
}
