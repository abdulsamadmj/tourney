/**
 * Badminton entries (public /teams): by category, each entry with its players' photos and names
 * (links to their player pages) and its record so far. No phone, no notes, no ratings.
 */
import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/ui/PageHeader';
import { PageLoader } from '@/components/ui/Loader';
import { PlayerPhoto } from '@/components/ui/PlayerCard';
import { Crest } from '@/components/ui/Crest';
import { useTournament } from '@/features/tournament/TournamentContext';
import { badmintonEntryStats } from '@/lib/sport/badmintonStats';
import type { Team } from '@/types/database.types';
import { CategoryChips, entryPlayers, settingsOf, useBadmintonData } from './shared';
import { rulesText } from './BadmintonDraws';

const EntryCard: React.FC<{ team: Team; record?: { played: number; won: number } }> = ({ team, record }) => {
  const { path } = useTournament();
  const players = entryPlayers(team);
  return (
    <li className="tf-panel flex flex-col" style={{ '--tf-slab': team.primary_color, '--tf-panel-slab': '4px' } as React.CSSProperties} data-testid="entry-card">
      <div className="flex flex-col divide-y divide-line">
        {players.length ? (
          players.map(p => (
            <Link key={p.id} to={path(`/players/${p.id}`)} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2 transition-colors min-w-0">
              <PlayerPhoto player={p} fill={team.primary_color} fullColor className="w-12 h-12 shrink-0 rounded-full" />
              <span className="min-w-0 flex-1">
                <span className="block font-display font-bold text-ink text-[17px] leading-tight [overflow-wrap:anywhere]">{p.full_name}</span>
                {p.nickname && <span className="block text-xs text-muted truncate">“{p.nickname}”</span>}
              </span>
            </Link>
          ))
        ) : (
          <span className="flex items-center gap-3 px-4 py-3">
            <Crest team={team} size={40} />
            <span className="font-display font-bold text-ink">{team.name}</span>
          </span>
        )}
      </div>
      {record && record.played > 0 && (
        <div className="mt-auto px-4 py-2 border-t border-line tf-label !text-[10px] tabular-nums">
          {record.played} played · {record.won} won
        </div>
      )}
    </li>
  );
};

export const BadmintonEntriesPage: React.FC = () => {
  const { tournament, settings } = useTournament();
  const b = settingsOf(settings);
  const data = useBadmintonData(tournament.id);
  const [picked, setPicked] = useState<string | null>(null);
  const records = useMemo(() => badmintonEntryStats(data.matches), [data.matches]);
  if (data.loading) return <PageLoader label="Loading entries" />;
  const players = data.teams.reduce((n, t) => n + (t.members?.length ?? 0), 0);
  const shown = b.categories.filter(c => !picked || c.id === picked);
  const counts = Object.fromEntries(b.categories.map(c => [c.id, data.teams.filter(t => t.category === c.id).length]));
  const loose = data.teams.filter(t => !b.categories.some(c => c.id === t.category));
  return (
    <div className="flex flex-col gap-6">
      <PageHeader eyebrow={`${data.teams.length} entries · ${players} players`} title="Entries" />
      {b.categories.length > 1 && <CategoryChips categories={b.categories} value={picked} onChange={setPicked} counts={counts} />}
      {shown.map(c => {
        const entries = data.teams.filter(t => t.category === c.id);
        return (
          <section key={c.id} className="flex flex-col gap-3" aria-label={c.name} data-testid={`entries-${c.id}`}>
            <h2 className="tf-label text-ink flex items-center gap-3 flex-wrap">
              <span>{c.name}</span>
              <span className="normal-case tracking-normal text-muted font-normal">{rulesText(c)}</span>
              <span className="h-px flex-1 bg-line min-w-[24px]" aria-hidden />
              <span className="tabular-nums">{entries.length}</span>
            </h2>
            {entries.length ? (
              <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {entries.map(t => (
                  <EntryCard key={t.id} team={t} record={records.get(t.id)} />
                ))}
              </ul>
            ) : (
              <p className="tf-panel px-4 py-6 text-sm text-muted text-center">No entries yet.</p>
            )}
          </section>
        );
      })}
      {!picked && loose.length > 0 && (
        <section className="flex flex-col gap-3" aria-label="Other entries">
          <h2 className="tf-label text-ink">Other entries</h2>
          <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {loose.map(t => (
              <EntryCard key={t.id} team={t} record={records.get(t.id)} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};
