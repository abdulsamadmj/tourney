import React from 'react';
import { Link } from 'react-router-dom';
import type { Team } from '@/types/database.types';
import type { FormatConfig, KnockoutTie } from '@/lib/tournament/format/contract';
import { defaultPresetPairs, presetPairs } from '@/lib/tournament/format/resolve';
import { Crest } from '@/components/ui/Crest';
import { Tag, MatchStatusBadge } from '@/components/ui/Badge';
import { useTournamentPath } from '@/features/tournament/TournamentContext';
import { buildBracket, winnerSide } from './graph';
import { codeTitle, firstRoundName, pensLabel, sideName, sourceLabel, type FormatMatch } from './labels';

/** One tie: two team lines (crest bare, name or placeholder, score), the loser muted, pens under. */
export const BracketTie: React.FC<{ match: FormatMatch; big?: boolean }> = ({ match, big }) => {
  const path = useTournamentPath();
  const done = match.status === 'completed';
  const started = match.status !== 'scheduled' && match.status !== 'postponed' && match.status !== 'cancelled';
  const win = done ? winnerSide(match) : null;
  const pens = pensLabel(match);
  const lines = (['home', 'away'] as const).map(side => ({
    side,
    team: side === 'home' ? match.home_team : match.away_team,
    name: sideName(match, side),
    known: Boolean(side === 'home' ? match.home_team : match.away_team),
    score: side === 'home' ? match.home_score : match.away_score,
  }));
  const body = (
    <div className={`border bg-bg ${big ? 'border-2 border-ink px-4 pt-2.5 pb-2' : 'border-line px-3 pt-2 pb-1'}`} data-testid="bracket-tie" data-code={match.code ?? undefined}>
      <div className="flex items-center justify-between gap-2 tf-label !text-[10px] pb-1">
        <span className="truncate tabular-nums">{codeTitle(match.code) ?? `Match ${match.match_number}`}</span>
        <MatchStatusBadge status={match.status} minute={match.current_minute} />
      </div>
      {lines.map((l, i) => (
        <div
          key={l.side}
          className={`flex items-center gap-2.5 ${big ? 'py-2.5' : 'py-1.5'} ${i === 0 ? 'border-b border-line' : ''} ${win && win !== l.side ? 'text-muted' : 'text-ink'}`}
        >
          {l.known ? <Crest team={l.team} name={l.name} size={big ? 32 : 24} /> : <span className="shrink-0" style={{ width: big ? 32 : 24 }} aria-hidden />}
          <span className={`flex-1 min-w-0 truncate ${l.known ? 'font-semibold' : 'text-muted italic'} ${big ? 'text-base sm:text-lg' : 'text-sm'}`}>{l.name}</span>
          <span className={`font-mono font-bold tabular-nums ${big ? 'text-xl' : 'text-base'}`}>{started ? l.score : '-'}</span>
        </div>
      ))}
      {pens && <p className="pt-1 text-right font-mono text-[11px] text-muted tabular-nums">{pens}</p>}
    </div>
  );
  return (
    <Link to={path(`/matches/${match.id}`)} className="block hover:opacity-90" aria-label={`${lines[0].name} v ${lines[1].name}`}>
      {body}
    </Link>
  );
};

/** A tie being drawn live (knockout draw): sides fill in as they are drawn. */
const DrawTie: React.FC<{ tie: KnockoutTie; teamsById: Record<string, Team> }> = ({ tie, teamsById }) => (
  <div className="border border-dashed border-line bg-bg px-3 pt-2 pb-1">
    <div className="tf-label !text-[10px] pb-1">{codeTitle(tie.code) ?? tie.code}</div>
    {(['home', 'away'] as const).map((side, i) => {
      const s = tie[side];
      const team = s ? teamsById[s.team_id] : undefined;
      return (
        <div key={side} className={`flex items-center gap-2.5 py-1.5 ${i === 0 ? 'border-b border-line' : ''}`}>
          {team ? <Crest team={team} size={24} /> : <span className="w-6 shrink-0" aria-hidden />}
          <span className={`flex-1 min-w-0 truncate text-sm ${team ? 'font-semibold text-ink' : 'italic text-muted'}`}>{team?.name ?? 'To be drawn'}</span>
          {s && <span className="font-mono text-[10.5px] text-muted">{sourceLabel(s.slot)}</span>}
        </div>
      );
    })}
  </div>
);

/**
 * The knockout bracket from the match graph. Before the knockout matches exist it shows the ties
 * being drawn (knockout draw) or a short note of how the bracket is decided.
 */
export const Bracket: React.FC<{
  matches: FormatMatch[];
  format: FormatConfig;
  drawTies?: KnockoutTie[] | null;
  teamsById?: Record<string, Team>;
}> = ({ matches, format, drawTies, teamsById = {} }) => {
  const model = buildBracket(matches);
  if (!model.columns.length) {
    if (drawTies?.length) {
      return (
        <div className="p-4 sm:p-6 flex flex-col gap-3" data-testid="bracket-drawing">
          <span className="tf-label">Knockout draw in progress</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {drawTies.map(t => (
              <DrawTie key={t.code} tie={t} teamsById={teamsById} />
            ))}
          </div>
        </div>
      );
    }
    const q = format.type === 'groups_knockout' ? format.groups * format.advancePerGroup : 0;
    return (
      <p className="px-4 py-10 text-center text-sm text-muted" data-testid="bracket-empty">
        {format.type === 'groups_knockout'
          ? `The top ${format.advancePerGroup} of each group go to ${firstRoundName(q)}${
              format.bracket === 'drawn'
                ? ', paired by a live draw after the group stage'
                : ` (${(format.bracket === 'preset' ? presetPairs(format) : defaultPresetPairs(format)).map(([h, a]) => `${h} v ${a}`).join(', ')})`
            }.`
          : 'The bracket appears after the knockout draw.'}
      </p>
    );
  }
  const last = model.columns.length - 1;
  return (
    <div className="p-4 sm:p-6 flex flex-col gap-6" data-testid="bracket">
      <div className="flex flex-col md:flex-row md:items-stretch gap-6 md:gap-8">
        {model.columns.map((col, ci) => (
          <section key={ci} className={`flex min-w-0 flex-1 flex-col gap-3 ${ci === last ? 'md:flex-[1.15]' : ''}`} aria-label={col.title}>
            <span className={`tf-label ${ci === last ? 'text-ink' : ''}`}>{col.title}</span>
            <div className="flex flex-1 flex-col justify-around gap-4">
              {col.matches.map(m => (
                <BracketTie key={m.id} match={m} big={ci === last} />
              ))}
            </div>
          </section>
        ))}
      </div>
      {model.champion && (
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4" data-testid="bracket-champion">
          <Tag tone="accent" stamp>
            Champions
          </Tag>
          <span className="flex items-center gap-3 min-w-0">
            <Crest team={model.champion} size={40} />
            <span className="tf-display text-[24px] sm:text-[28px] [overflow-wrap:anywhere]">{model.champion.name}</span>
          </span>
        </div>
      )}
      {model.third && (
        <section className="flex flex-col gap-3 border-t border-line pt-4 md:max-w-sm" aria-label="Losers’ final">
          <span className="tf-label">Losers’ final</span>
          <BracketTie match={model.third} />
        </section>
      )}
    </div>
  );
};
