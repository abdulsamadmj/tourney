/**
 * Badminton draws (public /draws): the road to the final of each category, round by round (rounds
 * are drawn as the previous one ends: lucky loser), the rounds to come as empty ties, the champion
 * once the final is won. Category chips on top; columns side by side on wide screens, stacked on a
 * phone.
 */
import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/ui/PageHeader';
import { PageLoader } from '@/components/ui/Loader';
import { Tag } from '@/components/ui/Badge';
import { useTournament, useTournamentPath } from '@/features/tournament/TournamentContext';
import { categoryRounds, isBye, projectRounds } from '@/lib/sport/badmintonDraw';
import { roundLabel } from '@/lib/sport/luckyLoser';
import type { BadmintonCategory } from '@/lib/sport/badminton';
import type { Match, Team } from '@/types/database.types';
import { CategoryChips, EntryFace, EntryName, scoreOfMatch, settingsOf, timeOf, useBadmintonData, winnerSideOf } from './shared';

/** "Best of 3 · 21 points", "One game · 11 points". */
export const rulesText = (c: BadmintonCategory) =>
  `${c.rules.best_of === 1 ? 'One game' : `Best of ${c.rules.best_of}`} · ${c.rules.points_to_win} points${c.doubles ? ' · Doubles' : ''}`;

/** One tie of the draw: both entries, games won (points of each game under), the winner bold. */
const Tie: React.FC<{ match: Match; teamById: Map<string, Team>; big?: boolean }> = ({ match, teamById, big }) => {
  const path = useTournamentPath();
  const bye = isBye(match);
  const win = match.status === 'completed' ? winnerSideOf(match) : null;
  const live = match.status === 'live';
  const score = scoreOfMatch(match);
  const played = (score?.games ?? []).filter(g => g.home || g.away);
  const lines = (['home', 'away'] as const).map(side => {
    const id = side === 'home' ? match.home_team_id : match.away_team_id;
    return { side, team: (side === 'home' ? match.home_team : match.away_team) ?? (id ? teamById.get(id) : undefined) ?? null };
  });
  return (
    <Link to={path(`/matches/${match.id}`)} className="block hover:opacity-90" data-testid="draw-tie" data-code={match.code ?? undefined}>
      <div className={`bg-bg ${big ? 'border-2 border-ink px-3.5 pt-2 pb-1.5' : 'border border-line px-3 pt-1.5 pb-1'}`}>
        <div className="flex items-center justify-between gap-2 tf-label !text-[10px] pb-1">
          <span className="truncate tabular-nums">{match.code}</span>
          {live ? <span className="tf-live">Live</span> : bye ? <span>Bye</span> : match.status === 'scheduled' ? <span className="tabular-nums">{timeOf(match)}{match.venue ? ` · ${match.venue}` : ''}</span> : null}
        </div>
        {lines.map(({ side, team }, i) => (
          <div key={side} className={`flex items-center gap-2 py-1.5 ${i === 0 ? 'border-b border-line' : ''} ${win && win !== side ? 'text-muted' : 'text-ink'}`}>
            <EntryFace team={team} size={big ? 28 : 22} />
            <EntryName team={team} placeholder={bye ? 'Bye' : 'To be decided'} className={`flex-1 min-w-0 text-sm leading-tight ${win === side ? 'font-extrabold' : team ? 'font-semibold' : ''}`} />
            {!bye && (
              <span className="flex items-center gap-1 font-mono tabular-nums text-xs">
                {played.map((g, gi) => (
                  <span key={gi} className={g.winner === side ? 'font-bold text-ink' : 'text-muted'}>
                    {side === 'home' ? g.home : g.away}
                  </span>
                ))}
                {!played.length && match.status === 'completed' && <span className="font-bold">{side === 'home' ? match.home_score : match.away_score}</span>}
              </span>
            )}
          </div>
        ))}
      </div>
    </Link>
  );
};

const EmptyTie: React.FC = () => (
  <div className="border border-dashed border-line bg-bg px-3 py-2.5 flex flex-col gap-2" aria-hidden>
    <span className="h-3 w-24 bg-line/60 rounded-sm" />
    <span className="h-3 w-20 bg-line/40 rounded-sm" />
  </div>
);

/** The road to the final of one category. */
export const CategoryBracket: React.FC<{ category: BadmintonCategory; matches: Match[]; teams: Team[]; teamById: Map<string, Team> }> = ({ category, matches, teams, teamById }) => {
  const rounds = categoryRounds(matches, category.id);
  const entries = teams.filter(t => t.category === category.id).length;
  if (!rounds.length) {
    return (
      <p className="px-4 py-12 text-center text-sm text-muted" data-testid="draw-empty">
        {entries ? `${entries} ${entries === 1 ? 'entry' : 'entries'}. The draw appears here once round 1 is drawn.` : 'No entries yet.'}
      </p>
    );
  }
  const last = rounds[rounds.length - 1];
  const future = projectRounds(last.matches.length).map((n, i) => ({ round: last.round + i + 1, title: roundLabel(last.round + i + 1, n), count: n }));
  const final = future.length ? null : last.matches.length === 1 ? last.matches[0] : null;
  const champ = final && final.status === 'completed' ? winnerSideOf(final) : null;
  const champion = champ ? (champ === 'home' ? final!.home_team ?? teamById.get(final!.home_team_id ?? '') : final!.away_team ?? teamById.get(final!.away_team_id ?? '')) ?? null : null;
  const columns = rounds.length + future.length;
  return (
    <div className="p-4 sm:p-6 flex flex-col gap-6" data-testid="draw-bracket" data-category={category.id}>
      <div className="flex flex-col md:flex-row md:items-stretch gap-6 md:gap-6 overflow-x-auto">
        {rounds.map((r, ci) => (
          <section key={r.round} className={`flex min-w-0 md:min-w-[220px] flex-1 flex-col gap-3 ${ci === columns - 1 ? 'md:flex-[1.15]' : ''}`} aria-label={r.title}>
            <span className={`tf-label ${ci === columns - 1 ? 'text-ink' : ''}`}>{r.title}</span>
            <div className="flex flex-1 flex-col justify-around gap-3">
              {r.matches.map(m => (
                <Tie key={m.id} match={m} teamById={teamById} big={ci === columns - 1} />
              ))}
            </div>
          </section>
        ))}
        {future.map(f => (
          <section key={f.round} className="flex min-w-0 md:min-w-[200px] flex-1 flex-col gap-3 opacity-80" aria-label={`${f.title} (to be drawn)`}>
            <span className="tf-label">{f.title}</span>
            <div className="flex flex-1 flex-col justify-around gap-3">
              {Array.from({ length: f.count }, (_, i) => (
                <EmptyTie key={i} />
              ))}
            </div>
          </section>
        ))}
      </div>
      {champion && (
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4" data-testid="draw-champion">
          <Tag tone="accent" stamp>
            Champion
          </Tag>
          <span className="flex items-center gap-3 min-w-0">
            <EntryFace team={champion} size={40} />
            <span className="tf-display text-[22px] sm:text-[28px] [overflow-wrap:anywhere]">{champion.name}</span>
          </span>
        </div>
      )}
    </div>
  );
};

/** Public /draws: one category at a time. */
export const BadmintonDrawsPage: React.FC = () => {
  const { tournament, settings } = useTournament();
  const b = settingsOf(settings);
  const data = useBadmintonData(tournament.id);
  const [picked, setPicked] = useState<string | null>(null);
  if (data.loading) return <PageLoader label="Loading the draws" />;
  const category = b.categories.find(c => c.id === picked) ?? b.categories[0] ?? null;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={`${b.categories.length} ${b.categories.length === 1 ? 'category' : 'categories'} · knockout`} title="Draws" />
      {b.categories.length > 1 && <CategoryChips categories={b.categories} value={category?.id ?? null} onChange={id => setPicked(id)} all={false} />}
      {category ? (
        <section className="tf-panel" aria-label={category.name}>
          <header className="tf-panel-head">
            <span className="min-w-0 truncate">{category.name}</span>
            <span className="shrink-0">{rulesText(category)}</span>
          </header>
          <CategoryBracket category={category} matches={data.matches} teams={data.teams} teamById={data.teamById} />
        </section>
      ) : (
        <div className="tf-panel py-16 text-center text-sm text-muted">No categories yet.</div>
      )}
    </div>
  );
};
