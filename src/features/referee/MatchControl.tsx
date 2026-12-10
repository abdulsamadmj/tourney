import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Check, Lock, Pause, Play, RotateCcw, StickyNote, Undo2, X } from 'lucide-react';
import { Crest } from '@/components/ui/Crest';
import { useToast } from '@/components/ui/Toast';
import { haptic } from '@/lib/haptics';
import { availableActions, eventMinute, type LiveAction } from '@/lib/matchday/clock';
import type { LiveMatch, MatchEventKind, MatchEventRecord } from '@/lib/matchday/contract';
import { shootoutTally } from '@/lib/matchday/events';
import { liveApi } from '@/lib/matchday/liveApi';
import type { BoardTeam, EventBody } from '@/lib/matchday/refereeTypes';
import { useMatchClock } from '@/lib/matchday/useLiveMatches';
import type { BadmintonSettings } from '@/lib/sport/badminton';
import { BadmintonControl } from './BadmintonControl';
import { PlayerPicker, pickerGroups } from './PlayerPicker';
import { MinuteStepper, Sheet } from './Sheet';
import { ASKS_PLAYER, QUICK_KINDS, actionLabel, kindLabel, periodLabel, stageName } from './labels';
import { useWakeLock } from './useWakeLock';

type Side = 'home' | 'away';

type Entry =
  | { step: 'player'; kind: MatchEventKind; side: Side; minute: number; stoppage: number }
  | { step: 'assist'; kind: MatchEventKind; side: Side; minute: number; stoppage: number; playerId: string | null }
  | { step: 'sub_in'; kind: MatchEventKind; side: Side; minute: number; stoppage: number; playerId: string | null }
  | { step: 'note'; side: Side | null; minute: number; stoppage: number; text: string };

const AUTO_KINDS: ReadonlySet<MatchEventKind> = new Set(['kickoff', 'half_time', 'full_time']);
const GOAL_KINDS: ReadonlySet<MatchEventKind> = new Set(['goal', 'penalty_goal', 'own_goal']);

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const minuteText = (e: MatchEventRecord) => {
  if (e.period === 5) return 'Pens';
  const st = typeof e.data?.stoppage === 'number' ? e.data.stoppage : 0;
  return st ? `${e.minute}+${st}'` : `${e.minute}'`;
};

const KIND_TONE: Partial<Record<MatchEventKind, string>> = {
  goal: 'bg-good text-bg',
  penalty_goal: 'bg-good text-bg',
  own_goal: 'bg-good/70 text-bg',
  yellow_card: 'bg-warn text-bg',
  second_yellow: 'bg-bad text-bg',
  red_card: 'bg-bad text-bg',
};

type MatchControlProps = {
  match: LiveMatch;
  teams: Map<string, BoardTeam>;
  backTo: string;
  onLive: (live: LiveMatch | null) => void;
  onReload: () => void;
};

/**
 * One match in the referee console: the football clock and events, or (a sport scored rally by
 * rally, featuresOf(...).clock false) the badminton scorer.
 */
export const MatchControl: React.FC<MatchControlProps & { badminton?: BadmintonSettings | null; allMatches?: LiveMatch[] }> = ({ badminton, allMatches, ...props }) =>
  badminton ? <BadmintonControl {...props} settings={badminton} allMatches={allMatches ?? [props.match]} /> : <FootballControl {...props} />;

const FootballControl: React.FC<MatchControlProps> = ({ match, teams, backTo, onLive, onReload }) => {
  const toast = useToast();
  const reading = useMatchClock(match.clock, true);
  const [busy, setBusy] = useState<string | null>(null);
  const [side, setSide] = useState<Side>('home');
  const [entry, setEntry] = useState<Entry | null>(null);
  const [editing, setEditing] = useState<MatchEventRecord | null>(null);
  const [confirm, setConfirm] = useState<'end' | 'reopen' | null>(null);
  const live = match.status === 'live' || match.status === 'half_time';
  const wake = useWakeLock(live);

  const home = match.home_team_id ? teams.get(match.home_team_id) : undefined;
  const away = match.away_team_id ? teams.get(match.away_team_id) : undefined;
  const teamOf = (s: Side) => (s === 'home' ? home : away);
  const teamIdOf = (s: Side) => (s === 'home' ? match.home_team_id : match.away_team_id);
  const knockout = !!match.is_knockout;

  // The captains' lineups come with the live match (squad-filtered; live as they change).
  const lineups = match.lineups;

  const state = {
    status: match.status === 'half_time' ? 'live' : match.status,
    phase: match.status === 'half_time' ? ('break' as const) : match.status === 'live' ? ('playing' as const) : null,
    period: match.clock.period,
    running: match.clock.running,
  };
  const actions = availableActions(state, knockout);
  const tally = useMemo(() => shootoutTally(match.events, match), [match]);
  const inShootout = match.clock.period === 5 && live;

  const run = async (key: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    haptic('tap');
    try {
      await fn();
    } catch (e) {
      haptic('rejected');
      toast.error('Not saved', message(e));
    } finally {
      setBusy(null);
    }
  };

  const doAction = (a: LiveAction, extra: { home_pens?: number; away_pens?: number } = {}) =>
    run(a, async () => {
      const r = await liveApi.action(match.match_id, a, extra);
      onLive(r.live);
      if (a === 'end' || a === 'reopen') {
        setConfirm(null);
        onReload();
        if (a === 'end') haptic('sold');
      }
    });

  const nowMinute = () => eventMinute(match.clock, Date.now());

  const startEntry = (kind: MatchEventKind) => {
    haptic('tap');
    const { minute, stoppage } = nowMinute();
    if (ASKS_PLAYER.has(kind)) setEntry({ step: 'player', kind, side, minute, stoppage });
    else void submit({ kind, side, minute, stoppage, playerId: null });
  };

  const submit = (e: { kind: MatchEventKind; side: Side | null; minute: number; stoppage: number; playerId: string | null; assistId?: string | null; inId?: string | null; note?: string }) =>
    run('event', async () => {
      const own = e.side ? teamIdOf(e.side) : null;
      const other = e.side ? teamIdOf(e.side === 'home' ? 'away' : 'home') : null;
      const body: EventBody = {
        kind: e.kind,
        // Own goal: the player is on `side`, the goal is credited to the other team.
        team_id: e.kind === 'own_goal' ? other : own,
        player_id: e.playerId,
        assist_player_id: e.assistId ?? null,
        player_in_id: e.inId ?? null,
        minute: e.minute,
        note: e.note ?? null,
        data: e.stoppage ? { stoppage: e.stoppage } : null,
      };
      const r = await liveApi.addEvent(match.match_id, body);
      onLive(r.live);
      setEntry(null);
      haptic(GOAL_KINDS.has(e.kind) ? 'sold' : 'bid');
    });

  const kick = (s: Side, scored: boolean) =>
    run(`kick-${s}`, async () => {
      const r = await liveApi.addEvent(match.match_id, { kind: 'shootout_kick', team_id: teamIdOf(s), data: { scored } });
      onLive(r.live);
      haptic(scored ? 'sold' : 'bid');
    });

  const lastUndoable = [...match.events].filter(e => !AUTO_KINDS.has(e.kind)).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];

  const remove = (e: MatchEventRecord) =>
    run(`del-${e.id}`, async () => {
      const r = await liveApi.deleteEvent(match.match_id, e.id);
      onLive(r.live);
      setEditing(null);
    });

  const saveEdit = (e: MatchEventRecord, body: EventBody) =>
    run(`edit-${e.id}`, async () => {
      const r = await liveApi.updateEvent(match.match_id, e.id, body);
      onLive(r.live);
      setEditing(null);
    });

  const playerName = (id: string | null) => {
    if (!id) return null;
    for (const t of [home, away]) {
      const p = t?.players.find(x => x.id === id);
      if (p) return p.nickname || p.full_name;
    }
    return null;
  };

  const primary: LiveAction | undefined = actions.find(a => a === 'start' || a === 'pause' || a === 'resume' || a === 'second_half') ?? actions.find(a => a !== 'end' && a !== 'reopen');
  const secondary = actions.filter(a => a !== primary);
  const level = match.home_score === match.away_score;
  const pensDecided = match.home_pens !== null && match.away_pens !== null && match.home_pens !== match.away_pens;

  const events = [...match.events].sort((a, b) => b.created_at.localeCompare(a.created_at));

  return (
    <div className="max-w-xl mx-auto pb-28" data-testid="ref-match" data-status={match.status}>
      {/* Top bar */}
      <div className="sticky top-0 z-20 -mx-3 px-3 py-2 bg-bg/95 backdrop-blur border-b border-line flex items-center gap-2">
        <Link to={backTo} className="w-11 h-11 -ml-2 flex items-center justify-center text-ink" aria-label="All matches" data-testid="ref-back">
          <ArrowLeft className="w-5 h-5" />
        </Link>
        <div className="flex-1 min-w-0 text-sm">
          <span className="font-semibold text-ink">{match.code ?? `Match ${match.match_number ?? ''}`}</span>
          <span className="text-muted"> · {stageName(match.stage)}{match.venue ? ` · ${match.venue}` : ''}</span>
        </div>
        {wake && (
          <span className="text-[10px] font-mono uppercase tracking-widest text-muted flex items-center gap-1" title="Screen stays on">
            <Lock className="w-3 h-3" /> on
          </span>
        )}
      </div>

      {/* Score and clock */}
      <section className="pt-4 pb-3 text-center">
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          {(['home', 'away'] as Side[]).map((s, i) => {
            const t = teamOf(s);
            return (
              <div key={s} className={`flex flex-col items-center gap-1.5 min-w-0 ${i === 1 ? 'order-3' : ''}`}>
                <Crest name={t?.name ?? 'TBD'} primary={t?.primary_color} secondary={t?.secondary_color} logo={t?.logo_url ?? undefined} size={44} />
                <span className="text-sm font-semibold text-ink truncate max-w-full">{t?.name ?? 'To be decided'}</span>
              </div>
            );
          })}
          <div className="order-2 px-2">
            <div className="font-mono tabular-nums font-black text-ink text-[56px] leading-none" data-testid="ref-score">
              {match.home_score}
              <span className="text-muted mx-1">–</span>
              {match.away_score}
            </div>
            {match.home_pens !== null && match.away_pens !== null && (
              <div className="font-mono text-sm text-muted mt-1" data-testid="ref-pens">
                pens {match.home_pens}–{match.away_pens}
              </div>
            )}
          </div>
        </div>
        <div className={`mt-3 flex items-baseline justify-center gap-3 ${match.clock.period === 5 ? 'hidden' : ''}`}>
          <span className={`font-mono tabular-nums text-4xl font-bold ${match.clock.running ? 'text-accent' : 'text-ink'}`} data-testid="ref-clock">
            {match.status === 'scheduled' ? '00:00' : reading?.clockText}
          </span>
          {live && reading?.minuteText && <span className="font-mono text-lg text-muted">{reading.minuteText}</span>}
        </div>
        <p className="mt-1 text-xs uppercase tracking-widest font-semibold text-muted" data-testid="ref-period">
          {periodLabel(match)}
          {live && match.status === 'live' && match.clock.period !== 5 && !match.clock.running ? ' · paused' : ''}
        </p>
      </section>

      {/* Clock controls */}
      <section className="space-y-2">
        {primary && (
          <button
            type="button"
            onClick={() => doAction(primary)}
            disabled={!!busy}
            className="w-full min-h-16 rounded-[14px] bg-accent text-accent-ink text-lg font-bold flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-60"
            data-testid={`ref-action-${primary}`}
          >
            {primary === 'pause' ? <Pause className="w-6 h-6" /> : <Play className="w-6 h-6" />}
            {actionLabel(primary, match)}
          </button>
        )}
        {secondary.length > 0 && (
          <div className={`grid gap-2 ${secondary.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
            {secondary.map(a => (
              <button
                key={a}
                type="button"
                disabled={!!busy}
                onClick={() => (a === 'end' ? setConfirm('end') : a === 'reopen' ? setConfirm('reopen') : doAction(a))}
                className={`min-h-14 rounded-[12px] border text-base font-semibold active:scale-[0.99] disabled:opacity-60 ${
                  a === 'end' ? 'border-bad text-bad' : 'border-line text-ink bg-surface'
                }`}
                data-testid={`ref-action-${a}`}
              >
                {actionLabel(a, match)}
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Shoot-out */}
      {inShootout && (
        <section className="mt-5 tf-panel p-3" data-testid="ref-shootout">
          <p className="tf-label mb-2">Penalty shoot-out · {tally.home}–{tally.away}</p>
          <div className="grid grid-cols-2 gap-3">
            {(['home', 'away'] as Side[]).map(s => {
              const teamId = teamIdOf(s);
              const kicks = tally.kicks.filter(k => k.team_id === teamId);
              return (
                <div key={s} className="space-y-2">
                  <p className="text-sm font-semibold text-ink truncate">{teamOf(s)?.name ?? s}</p>
                  <div className="flex flex-wrap gap-1 min-h-6">
                    {kicks.map(k => (
                      <span key={k.id} className={`w-6 h-6 rounded-full flex items-center justify-center ${k.scored ? 'bg-good text-bg' : 'bg-bad text-bg'}`}>
                        {k.scored ? <Check className="w-4 h-4" /> : <X className="w-4 h-4" />}
                      </span>
                    ))}
                  </div>
                  <button type="button" disabled={!!busy} onClick={() => kick(s, true)} className="w-full min-h-14 rounded-[12px] bg-good text-bg font-bold" data-testid={`ref-kick-${s}-scored`}>
                    Scored
                  </button>
                  <button type="button" disabled={!!busy} onClick={() => kick(s, false)} className="w-full min-h-12 rounded-[12px] border border-bad text-bad font-semibold" data-testid={`ref-kick-${s}-missed`}>
                    Missed
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Quick events */}
      {live && !inShootout && (
        <section className="mt-5">
          <div className="grid grid-cols-2 gap-2 mb-2" role="tablist" aria-label="Team">
            {(['home', 'away'] as Side[]).map(s => {
              const t = teamOf(s);
              const on = side === s;
              return (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setSide(s)}
                  className={`min-h-12 rounded-[12px] px-3 flex items-center gap-2 border-2 font-semibold truncate ${on ? 'border-accent text-ink bg-surface' : 'border-line text-muted'}`}
                  data-testid={`ref-side-${s}`}
                >
                  <Crest name={t?.name ?? s} primary={t?.primary_color} secondary={t?.secondary_color} logo={t?.logo_url ?? undefined} size={22} />
                  <span className="truncate">{t?.name ?? s}</span>
                </button>
              );
            })}
          </div>
          <div className="grid grid-cols-3 gap-2" data-testid="ref-quick">
            {QUICK_KINDS.map(q => (
              <button
                key={q.kind}
                type="button"
                disabled={!!busy}
                onClick={() => startEntry(q.kind)}
                className={`min-h-14 rounded-[12px] font-semibold text-[15px] active:scale-[0.98] disabled:opacity-40 ${KIND_TONE[q.kind] ?? 'bg-surface border border-line text-ink'}`}
                data-testid={`ref-ev-${q.kind}`}
              >
                {q.label}
              </button>
            ))}
            <button
              type="button"
              disabled={!!busy}
              onClick={() => {
                const { minute, stoppage } = nowMinute();
                setEntry({ step: 'note', side: null, minute, stoppage, text: '' });
              }}
              className="min-h-14 rounded-[12px] bg-surface border border-line text-ink font-semibold flex items-center justify-center gap-1.5"
              data-testid="ref-ev-custom"
            >
              <StickyNote className="w-4 h-4" /> Note
            </button>
          </div>
        </section>
      )}

      {/* Timeline */}
      <section className="mt-6">
        <div className="flex items-center justify-between mb-2">
          <p className="tf-label">Events</p>
          {lastUndoable && (
            <button type="button" onClick={() => remove(lastUndoable)} disabled={!!busy} className="tf-btn tf-btn-sm tf-btn-quiet" data-testid="ref-undo">
              <Undo2 className="w-4 h-4" /> Undo {kindLabel(lastUndoable.kind).toLowerCase()}
            </button>
          )}
        </div>
        {events.length ? (
          <ol className="divide-y divide-line border border-line rounded-[12px] bg-surface" data-testid="ref-events">
            {events.map(e => {
              const t = e.team_id ? teams.get(e.team_id) : undefined;
              const auto = AUTO_KINDS.has(e.kind);
              return (
                <li key={e.id}>
                  <button
                    type="button"
                    disabled={auto}
                    onClick={() => setEditing(e)}
                    className="w-full min-h-12 px-3 py-2 flex items-center gap-3 text-left disabled:cursor-default"
                    data-testid="ref-event"
                    data-kind={e.kind}
                  >
                    <span className="w-12 font-mono tabular-nums font-bold text-ink">{minuteText(e)}</span>
                    <span className="flex-1 min-w-0">
                      <span className={`text-sm font-semibold ${auto ? 'text-muted' : 'text-ink'}`}>{kindLabel(e.kind)}</span>
                      {e.kind === 'shootout_kick' && <span className="text-sm text-muted">{e.data?.scored ? ' · scored' : ' · missed'}</span>}
                      <span className="block text-xs text-muted truncate">
                        {[
                          playerName(e.player_id),
                          e.player_in_id ? `on: ${playerName(e.player_in_id) ?? '?'}` : null,
                          e.assist_player_id ? `assist ${playerName(e.assist_player_id) ?? ''}` : null,
                          e.note,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    {t && <Crest name={t.name} primary={t.primary_color} secondary={t.secondary_color} logo={t.logo_url ?? undefined} size={22} title={t.name} />}
                  </button>
                </li>
              );
            })}
          </ol>
        ) : (
          <p className="text-sm text-muted text-center py-6">{match.status === 'scheduled' ? 'Kick off to start logging.' : 'No events yet.'}</p>
        )}
      </section>

      {/* Event entry */}
      <Sheet
        open={!!entry && entry.step !== 'note'}
        onClose={() => setEntry(null)}
        testId="ref-entry"
        title={
          entry && entry.step !== 'note' ? (
            <div className="flex items-center justify-between gap-2">
              <span>
                {entry.step === 'assist' ? 'Assist?' : entry.step === 'sub_in' ? 'Player coming on' : entry.kind === 'substitution' ? 'Player going off' : kindLabel(entry.kind)}
                <span className="text-muted font-normal"> · {teamOf(entry.side)?.name}</span>
              </span>
              <MinuteStepper value={entry.minute} onChange={minute => setEntry({ ...entry, minute, stoppage: 0 })} />
            </div>
          ) : (
            ''
          )
        }
      >
        {entry && entry.step === 'player' && (
          <PlayerPicker
            groups={pickerGroups(teamOf(entry.side), lineups?.[entry.side])}
            noneLabel="Skip: no player"
            onPick={playerId => {
              if (entry.kind === 'goal' || entry.kind === 'penalty_goal') setEntry({ ...entry, step: 'assist', playerId });
              else if (entry.kind === 'substitution') setEntry({ ...entry, step: 'sub_in', playerId });
              else void submit({ ...entry, playerId });
            }}
          />
        )}
        {entry && entry.step === 'assist' && (
          <PlayerPicker
            groups={pickerGroups(teamOf(entry.side), lineups?.[entry.side])}
            noneLabel="No assist"
            exclude={entry.playerId ? [entry.playerId] : []}
            onPick={assistId => void submit({ ...entry, assistId })}
          />
        )}
        {entry && entry.step === 'sub_in' && (
          <PlayerPicker
            groups={pickerGroups(teamOf(entry.side), lineups?.[entry.side])}
            noneLabel="Skip"
            exclude={entry.playerId ? [entry.playerId] : []}
            onPick={inId => void submit({ ...entry, inId })}
          />
        )}
      </Sheet>

      {/* Note */}
      <Sheet open={entry?.step === 'note'} onClose={() => setEntry(null)} title="Note" testId="ref-note">
        {entry?.step === 'note' && (
          <form
            className="space-y-3"
            onSubmit={ev => {
              ev.preventDefault();
              if (entry.text.trim()) void submit({ kind: 'custom', side: entry.side, minute: entry.minute, stoppage: entry.stoppage, playerId: null, note: entry.text.trim() });
            }}
          >
            <textarea
              value={entry.text}
              onChange={ev => setEntry({ ...entry, text: ev.target.value })}
              maxLength={280}
              rows={3}
              autoFocus
              className="tf-input w-full !h-auto py-2 text-base"
              placeholder="What happened?"
              data-testid="ref-note-text"
            />
            <div className="flex items-center justify-between gap-2">
              <MinuteStepper value={entry.minute} onChange={minute => setEntry({ ...entry, minute, stoppage: 0 })} />
              <button type="submit" disabled={!entry.text.trim() || !!busy} className="tf-btn tf-btn-primary min-h-12 px-5" data-testid="ref-note-save">
                Save note
              </button>
            </div>
          </form>
        )}
      </Sheet>

      {/* Edit an event */}
      <EventEditor
        event={editing}
        groups={editing?.team_id ? pickerGroups(teams.get(editing.kind === 'own_goal' ? (editing.team_id === match.home_team_id ? match.away_team_id ?? '' : match.home_team_id ?? '') : editing.team_id), null) : []}
        busy={!!busy}
        onClose={() => setEditing(null)}
        onSave={saveEdit}
        onDelete={remove}
        playerName={playerName}
      />

      {/* Full time / reopen */}
      <Sheet open={confirm !== null} onClose={() => setConfirm(null)} title={confirm === 'reopen' ? 'Reopen this match?' : 'End the match?'} testId="ref-confirm">
        {confirm === 'end' && (
          <EndConfirm
            homeName={home?.name ?? 'Home'}
            awayName={away?.name ?? 'Away'}
            score={[match.home_score, match.away_score]}
            needsPens={knockout && level && !pensDecided}
            pens={pensDecided ? [match.home_pens!, match.away_pens!] : null}
            busy={!!busy}
            onConfirm={p => doAction('end', p ?? {})}
            onShootout={actions.includes('shootout') ? () => doAction('shootout').then(() => setConfirm(null)) : undefined}
          />
        )}
        {confirm === 'reopen' && (
          <div className="space-y-3">
            <p className="text-sm text-muted">The result is taken back (and out of the next round) and the match is live again, paused. Use it to fix a mistaken full time.</p>
            <button type="button" disabled={!!busy} onClick={() => doAction('reopen')} className="w-full min-h-14 rounded-[12px] bg-warn text-bg font-bold flex items-center justify-center gap-2" data-testid="ref-confirm-reopen">
              <RotateCcw className="w-5 h-5" /> Reopen
            </button>
          </div>
        )}
      </Sheet>
    </div>
  );
};

const EndConfirm: React.FC<{
  homeName: string;
  awayName: string;
  score: [number, number];
  needsPens: boolean;
  pens: [number, number] | null;
  busy: boolean;
  onConfirm: (pens: { home_pens: number; away_pens: number } | null) => void;
  onShootout?: () => void;
}> = ({ homeName, awayName, score, needsPens, pens, busy, onConfirm, onShootout }) => {
  const [hp, setHp] = useState(0);
  const [ap, setAp] = useState(0);
  const pensOk = !needsPens || hp !== ap;
  return (
    <div className="space-y-4">
      <p className="text-center font-mono text-2xl font-bold text-ink">
        {homeName} {score[0]}–{score[1]} {awayName}
      </p>
      {pens && <p className="text-center text-sm text-muted">Penalties {pens[0]}–{pens[1]}</p>}
      {needsPens && (
        <div className="space-y-3">
          <p className="text-sm text-muted">A knockout match needs a winner. Run the shoot-out kick by kick, or enter its score.</p>
          {onShootout && (
            <button type="button" disabled={busy} onClick={onShootout} className="w-full min-h-12 rounded-[12px] border border-line text-ink font-semibold" data-testid="ref-confirm-shootout">
              Start the shoot-out
            </button>
          )}
          <div className="grid grid-cols-2 gap-3">
            {[
              [homeName, hp, setHp],
              [awayName, ap, setAp],
            ].map(([name, v, set], i) => (
              <div key={i} className="flex flex-col items-center gap-2">
                <span className="text-xs text-muted truncate max-w-full">{name as string}</span>
                <MinuteStepperPlain value={v as number} onChange={set as (n: number) => void} testId={i ? 'ref-pens-away' : 'ref-pens-home'} />
              </div>
            ))}
          </div>
        </div>
      )}
      <button
        type="button"
        disabled={busy || !pensOk}
        onClick={() => onConfirm(needsPens ? { home_pens: hp, away_pens: ap } : null)}
        className="w-full min-h-14 rounded-[12px] bg-bad text-bg font-bold disabled:opacity-50"
        data-testid="ref-confirm-end"
      >
        End match
      </button>
    </div>
  );
};

const MinuteStepperPlain: React.FC<{ value: number; onChange: (n: number) => void; testId?: string }> = ({ value, onChange, testId }) => (
  <div className="flex items-center gap-2" data-testid={testId}>
    <button type="button" className="w-11 h-11 rounded-full border border-line text-xl text-ink" onClick={() => onChange(Math.max(0, value - 1))} aria-label="Less">
      −
    </button>
    <span className="font-mono tabular-nums text-2xl font-bold text-ink w-8 text-center">{value}</span>
    <button type="button" className="w-11 h-11 rounded-full border border-line text-xl text-ink" onClick={() => onChange(Math.min(99, value + 1))} aria-label="More">
      +
    </button>
  </div>
);

const EventEditor: React.FC<{
  event: MatchEventRecord | null;
  groups: ReturnType<typeof pickerGroups>;
  busy: boolean;
  onClose: () => void;
  onSave: (e: MatchEventRecord, body: EventBody) => void;
  onDelete: (e: MatchEventRecord) => void;
  playerName: (id: string | null) => string | null;
}> = ({ event, groups, busy, onClose, onSave, onDelete, playerName }) => {
  const [minute, setMinute] = useState(0);
  const [player, setPlayer] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => {
    setMinute(event?.minute ?? 0);
    setPlayer(event?.player_id ?? null);
    setPicking(false);
  }, [event]);
  if (!event) return null;
  return (
    <Sheet open onClose={onClose} title={`${kindLabel(event.kind)}`} testId="ref-edit">
      {picking ? (
        <PlayerPicker
          groups={groups}
          noneLabel="No player"
          onPick={id => {
            setPlayer(id);
            setPicking(false);
          }}
        />
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-sm text-muted">Minute</span>
            <MinuteStepper value={minute} onChange={setMinute} />
          </div>
          {event.team_id && (
            <button type="button" onClick={() => setPicking(true)} className="w-full min-h-12 px-3 rounded-[10px] border border-line text-left flex items-center justify-between" data-testid="ref-edit-player">
              <span className="text-sm text-muted">Player</span>
              <span className="text-ink font-medium">{playerName(player) ?? 'None'}</span>
            </button>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" disabled={busy} onClick={() => onDelete(event)} className="min-h-14 rounded-[12px] border border-bad text-bad font-semibold" data-testid="ref-edit-delete">
              Delete
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onSave(event, { minute, player_id: player, data: minute !== event.minute ? { ...(event.data ?? {}), stoppage: 0 } : event.data })}
              className="min-h-14 rounded-[12px] bg-accent text-accent-ink font-bold"
              data-testid="ref-edit-save"
            >
              Save
            </button>
          </div>
        </div>
      )}
    </Sheet>
  );
};
