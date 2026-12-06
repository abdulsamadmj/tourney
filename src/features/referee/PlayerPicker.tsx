import React from 'react';
import type { Lineup } from '@/lib/matchday/contract';
import type { BoardPlayer, BoardTeam } from '@/lib/matchday/refereeTypes';

export interface PickerGroup {
  label: string;
  players: BoardPlayer[];
}

/**
 * Players of a team for the picker: the match lineup when the captain set one (starters, then the
 * bench), then the rest of the squad; the squad alone otherwise.
 */
export function pickerGroups(team: BoardTeam | undefined, lineup: Lineup | null | undefined): PickerGroup[] {
  if (!team) return [];
  const byId = new Map(team.players.map(p => [p.id, p]));
  if (!lineup || (!lineup.starters?.length && !lineup.bench?.length)) return [{ label: 'Squad', players: team.players }];
  const starters = (lineup.starters ?? []).map(s => byId.get(s.player_id)).filter((p): p is BoardPlayer => !!p);
  const bench = (lineup.bench ?? []).map(id => byId.get(id)).filter((p): p is BoardPlayer => !!p);
  const used = new Set([...starters, ...bench].map(p => p.id));
  const rest = team.players.filter(p => !used.has(p.id));
  return [
    { label: 'On the pitch', players: starters },
    { label: 'Bench', players: bench },
    { label: 'Rest of the squad', players: rest },
  ].filter(g => g.players.length);
}

const num = (p: BoardPlayer) => p.jersey_number ?? p.player_number ?? null;

/** Big-row player list with an optional "none" choice on top. */
export const PlayerPicker: React.FC<{
  groups: PickerGroup[];
  onPick: (playerId: string | null) => void;
  noneLabel?: string;
  exclude?: string[];
}> = ({ groups, onPick, noneLabel, exclude = [] }) => {
  const hidden = new Set(exclude);
  return (
    <div className="space-y-3" data-testid="ref-player-picker">
      {noneLabel && (
        <button type="button" onClick={() => onPick(null)} className="w-full min-h-12 rounded-[10px] border border-dashed border-line text-muted text-sm font-semibold" data-testid="ref-pick-none">
          {noneLabel}
        </button>
      )}
      {groups.map(g => {
        const list = g.players.filter(p => !hidden.has(p.id));
        if (!list.length) return null;
        return (
          <div key={g.label}>
            {groups.length > 1 && <p className="tf-label px-1 pb-1">{g.label}</p>}
            <ul className="grid grid-cols-1 gap-1.5">
              {list.map(p => (
                <li key={p.id}>
                  <button
                    type="button"
                    onClick={() => onPick(p.id)}
                    className="w-full min-h-12 flex items-center gap-3 px-3 rounded-[10px] bg-surface-2 border border-line text-left active:scale-[0.99]"
                    data-testid="ref-pick-player"
                  >
                    <span className="w-8 font-mono tabular-nums text-muted text-sm text-right">{num(p) ?? ''}</span>
                    {p.photo_url ? <img src={p.photo_url} alt="" className="w-8 h-8 rounded-full object-cover" loading="lazy" /> : <span className="w-8 h-8" />}
                    <span className="flex-1 min-w-0 truncate text-ink font-medium">{p.nickname || p.full_name}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {!groups.some(g => g.players.length) && <p className="text-sm text-muted text-center py-4">No players in this squad yet.</p>}
    </div>
  );
};
