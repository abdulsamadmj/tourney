/**
 * Fixtures grouped for display: group stage by matchday (round), then each knockout stage in order
 * (quarter-finals, semi-finals, losers' final, final). Within a section: kick-off time, then number.
 */
import { STAGE_ORDER, stageTitle, type FormatMatch } from './labels';

export interface FixtureSection {
  key: string;
  title: string;
  matches: FormatMatch[];
}

const byKickoff = (a: FormatMatch, b: FormatMatch) =>
  (a.scheduled_at ?? '').localeCompare(b.scheduled_at ?? '') || a.match_number - b.match_number;

/** Group name of a match ("Group A") from its code or group id. */
export function groupNameOf(match: FormatMatch, groups: { id: string; name: string }[]): string | null {
  const g = match.group_id ? groups.find(x => x.id === match.group_id) : undefined;
  const name = g?.name ?? /^G-([A-Z])-/.exec(match.code ?? '')?.[1] ?? null;
  if (!name) return null;
  return /^group/i.test(name) ? name : `Group ${name}`;
}

export function fixtureSections(matches: FormatMatch[], league = false): FixtureSection[] {
  const out: FixtureSection[] = [];
  for (const stage of STAGE_ORDER) {
    const ms = matches.filter(m => m.stage === stage).sort(byKickoff);
    if (!ms.length) continue;
    if (stage === 'group') {
      const rounds = [...new Set(ms.map(m => m.round ?? null))].sort((a, b) => (a ?? 0) - (b ?? 0));
      const label = league ? 'League' : stageTitle('group');
      if (rounds.length === 1 && rounds[0] == null) out.push({ key: 'group', title: label, matches: ms });
      else
        for (const r of rounds)
          out.push({ key: `group-${r ?? 'x'}`, title: r == null ? label : `${label} · Matchday ${r}`, matches: ms.filter(m => (m.round ?? null) === r) });
    } else {
      out.push({ key: stage, title: stageTitle(stage), matches: ms });
    }
  }
  // Stages outside the known list (future codes) at the end.
  const rest = matches.filter(m => !STAGE_ORDER.includes(m.stage)).sort(byKickoff);
  if (rest.length) out.push({ key: 'other', title: 'Other matches', matches: rest });
  return out;
}
