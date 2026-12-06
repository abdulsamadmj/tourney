/** Knockout results: penalties input, who goes through. Pure. */
import { codeTitle, sideName, type FormatMatch } from './labels';
import { progression, winnerSide } from './graph';

/** A knockout match: someone must go through (level after the match -> penalties). */
export const isKnockoutFixture = (m: Pick<FormatMatch, 'is_knockout' | 'stage'>) => m.is_knockout || m.stage !== 'group';

/** Penalty inputs -> numbers, or the problem to show. */
export function parsePens(home: string, away: string): { home: number; away: number } | { problem: string } {
  const h = home.trim();
  const a = away.trim();
  if (!/^\d{1,2}$/.test(h) || !/^\d{1,2}$/.test(a)) return { problem: 'Enter both penalty scores.' };
  if (Number(h) === Number(a)) return { problem: 'A shoot-out cannot end level.' };
  return { home: Number(h), away: Number(a) };
}

/** "Kerala FC win 4–3 on penalties and go through to the final." for a decided knockout match. */
export function outcomeLine(match: FormatMatch, all: FormatMatch[]): string | null {
  if (match.status !== 'completed' || !(match.is_knockout || match.stage !== 'group')) return null;
  const side = winnerSide(match);
  if (!side) return null;
  const other = side === 'home' ? 'away' : 'home';
  const pens = match.home_pens != null && match.away_pens != null;
  const won = pens
    ? `${sideName(match, side)} win ${Math.max(match.home_pens!, match.away_pens!)}–${Math.min(match.home_pens!, match.away_pens!)} on penalties`
    : `${sideName(match, side)} win`;
  const { winnerTo, loserTo } = progression(match, all);
  const name = (m: FormatMatch) => (codeTitle(m.code) ?? `match ${m.match_number}`).replace(/^Final$/, 'final').replace(/^Losers’ final$/, 'losers’ final');
  if (!winnerTo) return match.stage === 'final' || match.code === 'F' ? `${won} and are the champions.` : `${won}.`;
  return `${won} and go through to the ${name(winnerTo)}.${loserTo ? ` ${sideName(match, other)} play the ${name(loserTo)}.` : ''}`;
}
