/**
 * /admin/awards: end the season and hand out the individual awards (lib/tournament/awards.ts).
 * Each award starts as a suggestion from the player stats and every part is editable: the winner
 * (any player), the title, the line under it; awards can be added and removed. "End season"
 * publishes them (the public /awards page) and marks the tournament completed; after that they can
 * still be edited, or taken down.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Award as AwardIcon, Plus, Trash2, Trophy, Sparkles, ExternalLink } from 'lucide-react';
import { useTournament } from '@/features/tournament/TournamentContext';
import { PageHeader } from '@/components/ui/PageHeader';
import { PageLoader } from '@/components/ui/Loader';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { dataService } from '@/lib/supabase/dataService';
import { usePlayerLookups, usePlayerModule } from '@/features/player/usePlayerModule';
import {
  AWARDS_SETTINGS_KEY,
  AWARD_STATS,
  MAX_AWARDS,
  MAX_NOTE,
  MAX_TITLE,
  awardsOf,
  cleanAwards,
  leaderOn,
  statLine,
  suggestedAwards,
  type Award,
  type AwardStat,
  type SeasonAwards,
} from '@/lib/tournament/awards';

const STAT_LABEL: Record<AwardStat, string> = {
  goals: 'Goals',
  assists: 'Assists',
  clean_sheets: 'Clean sheets',
  goal_involvements: 'Goals + assists',
};

export const AdminAwardsPage: React.FC = () => {
  const { tournament, settings, syncSettings, reload, path } = useTournament();
  const toast = useToast();
  const data = usePlayerModule(tournament.id);
  const { playerById, teamById } = usePlayerLookups(data);
  const saved = useMemo(() => awardsOf(settings), [settings]);
  const [items, setItems] = useState<Award[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<'end' | 'unpublish' | null>(null);

  // The editor starts from the saved awards, else the stats' suggestions (once the stats are in).
  useEffect(() => {
    if (items || data.loading) return;
    setItems(saved.items.length ? saved.items : suggestedAwards(data.stats));
  }, [items, data.loading, data.stats, saved.items]);

  const statsOf = useMemo(() => new Map(data.stats.map(s => [s.player_id, s])), [data.stats]);
  // Players for the pickers, by team then name (the team-less last).
  const groups = useMemo(() => {
    const byTeam = new Map<string, { label: string; players: { id: string; name: string }[] }>();
    for (const p of data.players) {
      const teamId = statsOf.get(p.id)?.team_id ?? '';
      const label = teamId ? (teamById.get(teamId)?.name ?? 'Team') : 'No team';
      const g = byTeam.get(teamId) ?? byTeam.set(teamId, { label, players: [] }).get(teamId)!;
      g.players.push({ id: p.id, name: p.full_name });
    }
    return [...byTeam.entries()]
      .sort(([a, ga], [b, gb]) => (a ? 0 : 1) - (b ? 0 : 1) || ga.label.localeCompare(gb.label))
      .map(([, g]) => ({ ...g, players: g.players.sort((x, y) => x.name.localeCompare(y.name)) }));
  }, [data.players, statsOf, teamById]);

  if (data.loading || !items) return <PageLoader label="Loading awards" />;

  const update = (id: string, patch: Partial<Award>) => setItems(list => (list ?? []).map(a => (a.id === id ? { ...a, ...patch } : a)));
  const remove = (id: string) => setItems(list => (list ?? []).filter(a => a.id !== id));
  const add = () =>
    setItems(list => {
      const l = list ?? [];
      let n = l.length + 1;
      while (l.some(a => a.id === `c${n}`)) n++;
      return [...l, { id: `c${n}`, title: 'New award', player_id: null, stat: null, note: null }];
    });
  const resetSuggestions = () => setItems(suggestedAwards(data.stats));

  const save = async (next: Partial<SeasonAwards>, done: string) => {
    setBusy(true);
    try {
      const awards = cleanAwards({ ...saved, items, ...next });
      const s = await dataService.updateTournamentSettings(tournament.id, { extra_settings: { [AWARDS_SETTINGS_KEY]: awards } });
      syncSettings(s);
      setItems(awards.items);
      toast.success(done);
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Could not save the awards');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const endSeason = async () => {
    setConfirm(null);
    const ok = await save({ published: true, published_at: new Date().toISOString() }, 'Season ended: the awards are live');
    if (!ok) return;
    if (tournament.status !== 'completed') {
      try {
        await dataService.updateTournament(tournament.id, { status: 'completed' });
        await reload();
      } catch {
        toast.error('The awards are live, but the tournament could not be marked completed');
      }
    }
  };

  const unpublish = async () => {
    setConfirm(null);
    await save({ published: false, published_at: null }, 'Awards taken down (saved as a draft)');
  };

  const untitled = items.some(a => !a.title.trim());
  const empty = items.length === 0;

  return (
    <div className="flex flex-col gap-6" data-testid="admin-awards">
      <PageHeader
        eyebrow={tournament.name}
        title="Season awards"
        description={
          saved.published
            ? 'The season is over and the awards are live. You can still change them.'
            : 'End the season: check the individual awards (suggested from the player stats), change anything, then publish.'
        }
        actions={
          saved.published ? (
            <Link to={path('/awards')} target="_blank" rel="noreferrer">
              <Button variant="secondary" size="sm">
                <ExternalLink className="w-4 h-4" /> View awards page
              </Button>
            </Link>
          ) : undefined
        }
      />

      <ul className="flex flex-col gap-3" aria-label="Awards">
        {items.map(a => {
          const winnerStats = a.player_id ? statsOf.get(a.player_id) : undefined;
          const leader = a.stat ? leaderOn(data.stats, a.stat) : null;
          const winner = a.player_id ? playerById.get(a.player_id) : undefined;
          return (
            <li key={a.id} className="tf-panel p-4 flex flex-col gap-3" data-testid={`award-${a.id}`}>
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 shrink-0 rounded-md bg-surface-2 border border-line grid place-items-center text-accent" aria-hidden>
                  <Trophy className="w-5 h-5" />
                </span>
                <div className="flex-1 min-w-0 grid gap-3 sm:grid-cols-2">
                  <label className="flex flex-col gap-1">
                    <span className="tf-label !text-[10px]">Award</span>
                    <input className="tf-input" value={a.title} maxLength={MAX_TITLE} onChange={e => update(a.id, { title: e.target.value })} aria-label="Award title" />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="tf-label !text-[10px]">Winner</span>
                    <select className="tf-input" value={a.player_id ?? ''} onChange={e => update(a.id, { player_id: e.target.value || null })} aria-label={`Winner of ${a.title}`}>
                      <option value="">No winner yet</option>
                      {groups.map(g => (
                        <optgroup key={g.label} label={g.label}>
                          {g.players.map(p => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="tf-label !text-[10px]">Stat shown</span>
                    <select className="tf-input" value={a.stat ?? ''} onChange={e => update(a.id, { stat: (e.target.value || null) as AwardStat | null })} aria-label={`Stat shown for ${a.title}`}>
                      <option value="">None</option>
                      {AWARD_STATS.map(s => (
                        <option key={s} value={s}>
                          {STAT_LABEL[s]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="tf-label !text-[10px]">Line under it (optional)</span>
                    <input className="tf-input" value={a.note ?? ''} maxLength={MAX_NOTE} placeholder="e.g. Unbeaten in goal all season" onChange={e => update(a.id, { note: e.target.value || null })} aria-label={`Note for ${a.title}`} />
                  </label>
                </div>
                <button type="button" className="p-2 text-muted hover:text-bad" onClick={() => remove(a.id)} aria-label={`Remove ${a.title}`} title="Remove this award">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-muted pl-[52px]">
                {winner ? (
                  <>
                    <b className="text-ink">{winner.full_name}</b>
                    {winnerStats?.team_id && teamById.get(winnerStats.team_id) ? ` · ${teamById.get(winnerStats.team_id)!.name}` : ''}
                    {statLine(winnerStats, a.stat) ? ` · ${statLine(winnerStats, a.stat)}` : ''}
                  </>
                ) : (
                  'No winner picked.'
                )}
                {a.stat && leader && leader !== a.player_id && playerById.get(leader) && (
                  <>
                    {' '}
                    Stats leader: {playerById.get(leader)!.full_name} ({statLine(statsOf.get(leader), a.stat)}).{' '}
                    <button type="button" className="underline underline-offset-2 text-ink" onClick={() => update(a.id, { player_id: leader })}>
                      Use
                    </button>
                  </>
                )}
              </p>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" onClick={add} disabled={items.length >= MAX_AWARDS}>
          <Plus className="w-4 h-4" /> Add an award
        </Button>
        <Button variant="ghost" size="sm" onClick={resetSuggestions} title="Replace the list with the four suggested from the stats">
          <Sparkles className="w-4 h-4" /> Reset to suggestions
        </Button>
      </div>

      <div className="tf-panel p-4 flex flex-wrap items-center gap-3 border-l-4 border-l-accent">
        <AwardIcon className="w-5 h-5 text-accent" aria-hidden />
        <p className="flex-1 min-w-[220px] text-sm text-muted">
          {saved.published ? 'Changes go live as soon as you save.' : 'Ending the season publishes the awards on the Awards page and marks the tournament completed.'}
        </p>
        {saved.published ? (
          <>
            <Button variant="ghost" size="sm" onClick={() => setConfirm('unpublish')} disabled={busy}>
              Take down
            </Button>
            <Button variant="primary" size="sm" onClick={() => save({}, 'Awards updated')} disabled={busy || untitled || empty}>
              Save changes
            </Button>
          </>
        ) : (
          <>
            <Button variant="secondary" size="sm" onClick={() => save({}, 'Draft saved')} disabled={busy || untitled}>
              Save draft
            </Button>
            <Button variant="primary" size="sm" onClick={() => setConfirm('end')} disabled={busy || untitled || empty}>
              <Trophy className="w-4 h-4" /> End season
            </Button>
          </>
        )}
      </div>

      <Modal
        isOpen={confirm === 'end'}
        onClose={() => setConfirm(null)}
        title="End the season?"
        description="The awards go live on the public Awards page and the tournament is marked completed. You can still edit the awards afterwards."
        maxWidth="sm"
      >
        <ul className="text-sm flex flex-col gap-1 mb-4">
          {items.map(a => (
            <li key={a.id}>
              <b className="text-ink">{a.title}</b>: {a.player_id ? (playerById.get(a.player_id)?.full_name ?? 'Player') : <span className="text-muted">no winner</span>}
            </li>
          ))}
        </ul>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" onClick={endSeason} disabled={busy}>
            End season and publish
          </Button>
        </div>
      </Modal>
      <Modal isOpen={confirm === 'unpublish'} onClose={() => setConfirm(null)} title="Take the awards down?" description="The Awards page stops showing them; they stay here as a draft." maxWidth="sm">
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button variant="danger" size="sm" onClick={unpublish} disabled={busy}>
            Take down
          </Button>
        </div>
      </Modal>
    </div>
  );
};

export default AdminAwardsPage;
