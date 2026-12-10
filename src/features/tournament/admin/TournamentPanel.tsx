import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Clapperboard, Dices, FastForward, Flag, Play, RotateCcw, Shuffle, SkipForward, Trophy, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import type { DrawOp, FormatConfig, GroupDrawState, KnockoutDrawState, TournamentLive, TournamentStage } from '@/lib/tournament/format/contract';
import { ConsoleButton } from '@/features/auction/console/HoldButton';
import { TeamCrest } from '@/features/auction/console/TeamCrest';
import { celebrateCommand, drawCommand, saveFormat } from '../live/commands';
import { isPresetBracket, presetPairs } from '@/lib/tournament/format/resolve';
import { beatAt, roadPlan, roadStoryOf, MAX_PARADE, ROAD_MAX_MS, type Beat, type RoadStory } from '../live/visuals/road';
import { currentStepIndex, errorText, formatSummary, groupSizes, sourceLabel, stageSteps } from '../bracket/labels';
import { drawProgress, groupBoard, lastPickText, playedOf } from './drawProgress';
import { WatchingCount } from '@/features/auction/live/WatchingCount';
import { isAutopilotEnabled, isDemoMode, onAutopilotChange, setAutopilotEnabled } from '@/lib/demo/auctionSimulator';

/** Demo only: the shared auction autopilot is switched on (in any tab). */
function useDemoAutopilot(): boolean {
  const [on, setOn] = useState(() => isDemoMode() && isAutopilotEnabled());
  useEffect(() => {
    if (!isDemoMode()) return;
    const sync = () => setOn(isAutopilotEnabled());
    window.addEventListener('storage', sync);
    const off = onAutopilotChange(sync);
    return () => {
      window.removeEventListener('storage', sync);
      off();
    };
  }, []);
  return on;
}

/** Demo: the admin takes over from the auction autopilot (it would keep putting players in the ring). */
function stopDemoAutopilot() {
  if (isDemoMode() && isAutopilotEnabled()) setAutopilotEnabled(false);
}

type TeamLike = { id: string; name: string; logo_url?: string | null; primary_color: string; secondary_color: string; members?: readonly unknown[] };

const Label: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <p className={`font-mono text-[10px] uppercase tracking-widest text-muted ${className}`}>{children}</p>
);

/** Auction → Group draw → Group stage → Knockout draw → Knockout → Champions. */
export const StageStepper: React.FC<{ format: FormatConfig; stage: TournamentStage }> = ({ format, stage }) => {
  const preset = isPresetBracket(format);
  const steps = stageSteps(format.type, { preset });
  const now = currentStepIndex(format.type, stage, { preset });
  return (
    <ol className="flex flex-wrap items-center gap-x-1 gap-y-1 text-[11.5px]" aria-label="Tournament stages" data-testid="stage-stepper">
      {steps.map((s, i) => (
        <li key={s.id} className="flex items-center gap-1" aria-current={i === now ? 'step' : undefined}>
          {i > 0 && <span className="text-muted" aria-hidden>›</span>}
          <span
            className={`inline-flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 ${
              i === now ? 'border border-accent bg-surface-2 font-bold text-ink' : i < now ? 'text-muted' : 'text-muted opacity-60'
            }`}
          >
            {i < now && <Check className="h-3 w-3" aria-hidden />}
            {s.label}
          </span>
        </li>
      ))}
    </ol>
  );
};

const btnLabel = 'text-[clamp(12px,1.05vw,15px)] leading-none';

/**
 * Admin console Tournament panel (docs/design/TOURNAMENT_FORMAT.md section 5): the stage stepper and
 * the next action. Group draw and knockout draw: draw next / draw all / undo / finish (generates the
 * fixtures, confirmed) / reset (group draw, before any match). Errors from the server show inline.
 */
export const TournamentPanel: React.FC<{
  tournamentId: string;
  live: TournamentLive;
  teams: TeamLike[];
  /** Links into the admin pages. */
  path: (sub: string) => string;
  /** The auction is still running (the group draw waits for it). */
  auctionRunning?: boolean;
  /** A player is in the auction ring: the group draw is refused until they are sold or unsold. */
  ringBusy?: boolean;
}> = ({ tournamentId, live, teams, path, auctionRunning = false, ringBusy = false }) => {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | 'finish' | 'reset'>(null);
  const autopilot = useDemoAutopilot();
  const teamsById = Object.fromEntries(teams.map(t => [t.id, t]));
  const nameOf = (id: string) => teamsById[id]?.name ?? 'Team';
  const { format } = live;
  const stage: TournamentStage = live.flow?.stage ?? 'setup';
  const state = live.flow?.draw_state ?? null;
  const progress = drawProgress(state);
  const group = playedOf(live.matches, 'group');
  const ko = playedOf(live.matches, 'knockout');

  const run = async (op: DrawOp, body?: { kind?: 'group' | 'knockout' }) => {
    try {
      setBusy(true);
      setProblem(null);
      if (op === 'draw_start') stopDemoAutopilot();
      // Kick-off times are local to the venue: a format never saved has no UTC offset yet (the
      // server would read 09:00 as UTC), so record this browser's before the fixtures are made.
      if (op === 'draw_start' && format.schedule.utcOffsetMinutes === undefined) await saveFormat(tournamentId, {}).catch(() => undefined);
      const data = await drawCommand(tournamentId, op, body);
      setConfirm(null);
      // The fixtures are made but do not fit in the match days (Settings shows the plan).
      if (typeof data.warning === 'string' && data.warning) setProblem(`Fixtures made, but they do not fit: ${data.warning}`);
    } catch (err) {
      setProblem(errorText(err));
      setConfirm(null);
    } finally {
      setBusy(false);
    }
  };

  const runCelebrate = async (action: 'play' | 'skip') => {
    try {
      setBusy(true);
      setProblem(null);
      await celebrateCommand(tournamentId, action);
    } catch (err) {
      setProblem(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const drawing = stage === 'group_draw' || stage === 'knockout_draw';
  const kind: 'group' | 'knockout' = stage === 'knockout_draw' ? 'knockout' : 'group';
  const last = lastPickText(state, nameOf);
  const finalFinal = live.matches.find(m => m.code === 'F' || m.stage === 'final');
  const champion = stage === 'completed' && finalFinal?.winner_team_id ? teamsById[finalFinal.winner_team_id] : undefined;
  const preset = isPresetBracket(format);
  const modeText =
    format.bracket === 'drawn' ? 'Drawn live' : preset ? `Preset · ${presetPairs(format).map(([h, a]) => `${h} v ${a}`).join(', ')}` : 'Fixed crossover · A1 v B2';
  // Every screen plays the fixtures reveal again from now (FixturesReveal; op fixtures_replay).
  const replay = (
    <ConsoleButton
      label={
        <span className="inline-flex items-center gap-2">
          <Clapperboard className="h-4 w-4 shrink-0" />
          Replay fixtures reveal
        </span>
      }
      sub="on the big screen and every phone"
      disabled={busy}
      onClick={() => void run('fixtures_replay')}
      className="!h-14 shrink-0"
      labelClass={btnLabel}
      data-testid="fixtures-replay"
    />
  );
  // Every screen plays the group draw again, pick by pick (op draw_replay).
  const replayDraw = live.groups.some(g => g.teams.length > 0) && (
    <ConsoleButton
      label={
        <span className="inline-flex items-center gap-2">
          <Shuffle className="h-4 w-4 shrink-0" />
          Replay group draw
        </span>
      }
      sub="pick by pick, on every screen"
      disabled={busy}
      onClick={() => void run('draw_replay')}
      className="!h-14 shrink-0"
      labelClass={btnLabel}
      data-testid="draw-replay"
    />
  );

  let body: React.ReactNode;
  if (stage === 'setup') {
    const first = format.type === 'groups_knockout' ? 'group' : format.type === 'knockout' ? 'knockout' : null;
    body = (
      <>
        <div className="min-w-0">
          <Label>Next</Label>
          <p className="mt-1 font-display text-[clamp(20px,3.4vh,34px)] font-bold leading-tight">
            {first === 'group' ? 'Group draw' : first === 'knockout' ? 'Knockout draw' : 'League fixtures'}
          </p>
          <p className="mt-1 text-sm text-muted" data-testid="tournament-summary">
            {formatSummary(format, teams.length)}
          </p>
        </div>
        {first ? (
          <ConsoleButton
            tone="accent"
            label={
              <span className="inline-flex items-center gap-2">
                <Dices className="h-5 w-5 shrink-0" />
                Start {first} draw
              </span>
            }
            sub={ringBusy ? 'a player is in the ring' : auctionRunning ? 'the auction is still open' : first === 'group' ? `${teams.length} teams into ${format.groups} groups, live on the big screen` : modeText}
            disabled={busy || teams.length < 2 || ringBusy}
            onClick={() => void run('draw_start', { kind: first })}
            className="!h-16 shrink-0"
            labelClass={btnLabel}
            data-testid="draw-start"
          />
        ) : null}
        {first && autopilot && (
          <p className="text-sm text-muted" data-testid="draw-autopilot">
            The demo autopilot is running the auction.{' '}
            <button type="button" className="font-semibold text-ink underline underline-offset-4" onClick={stopDemoAutopilot} data-testid="autopilot-stop">
              Stop it
            </button>{' '}
            to take over.
          </p>
        )}
        {first && ringBusy && (
          <p className="text-sm text-muted" data-testid="draw-blocked">
            A player is still in the auction ring. Sell them or mark them unsold on the In ring tab, then start the draw.
          </p>
        )}
        {!first && (
          <p className="text-sm">
            Generate the league fixtures on the{' '}
            <Link to={path('/admin/fixtures')} className="underline underline-offset-4">
              Fixtures page
            </Link>
            .
          </p>
        )}
      </>
    );
  } else if (drawing) {
    body = (
      <>
        <div className="min-w-0">
          <Label>{kind === 'group' ? 'Group draw' : `Knockout draw · ${modeText}`}</Label>
          <p className="mt-1 font-display text-[clamp(20px,3.4vh,34px)] font-bold leading-tight tabular-nums" data-testid="draw-progress">
            {progress.made} of {progress.total} drawn
          </p>
          <p className="mt-1 truncate text-sm text-muted" data-testid="draw-last">
            {last ? `Last: ${last}` : 'No pick yet: press Draw next.'}
          </p>
        </div>
        <div className="grid shrink-0 auto-rows-[3.75rem] grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2">
          <ConsoleButton
            tone={progress.done ? 'quiet' : 'accent'}
            label={
              <span className="inline-flex items-center gap-2">
                <Dices className="h-5 w-5 shrink-0" />
                Draw next
              </span>
            }
            sub={progress.done ? 'all drawn' : `${progress.left} left`}
            disabled={busy || progress.done}
            onClick={() => void run('draw_next')}
            className="h-full"
            labelClass={btnLabel}
            data-testid="draw-next"
          />
          <ConsoleButton
            label={
              <span className="inline-flex items-center gap-1.5">
                <FastForward className="h-4 w-4 shrink-0" />
                Draw all
              </span>
            }
            sub="one by one"
            disabled={busy || progress.done}
            onClick={() => void run('draw_auto')}
            className="h-full"
            labelClass={btnLabel}
            data-testid="draw-auto"
          />
          <ConsoleButton
            label={
              <span className="inline-flex items-center gap-1.5">
                <Undo2 className="h-4 w-4 shrink-0" />
                Undo
              </span>
            }
            sub="last pick"
            disabled={busy || progress.made === 0 || state?.done === true}
            onClick={() => void run('draw_undo')}
            className="h-full"
            labelClass={btnLabel}
            data-testid="draw-undo"
          />
        </div>
        <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] gap-2">
          <ConsoleButton
            tone={progress.done ? 'accent' : 'quiet'}
            label={
              <span className="inline-flex items-center gap-2">
                <Flag className="h-4 w-4 shrink-0" />
                Finish draw
              </span>
            }
            sub={kind === 'group' ? 'creates the group fixtures' : `creates the ${format.thirdPlace ? 'semis, losers’ final and final' : 'knockout matches'}`}
            disabled={busy || !progress.done}
            onClick={() => setConfirm('finish')}
            className="!h-14"
            labelClass={btnLabel}
            data-testid="draw-finish"
          />
          {kind === 'group' && (
            <ConsoleButton
              label={
                <span className="inline-flex items-center gap-1.5 text-bad">
                  <RotateCcw className="h-4 w-4 shrink-0" />
                  Reset
                </span>
              }
              sub="start over"
              disabled={busy}
              onClick={() => setConfirm('reset')}
              className="!h-14 w-28"
              labelClass={btnLabel}
              data-testid="draw-reset"
            />
          )}
        </div>
        {state?.kind === 'group_draw' && <GroupDrawBoard state={state} teamsById={teamsById} teamCount={teams.length} />}
        {state?.kind === 'knockout_draw' && <KnockoutDrawBoard state={state} teamsById={teamsById} />}
      </>
    );
  } else if (stage === 'group_stage' || stage === 'league') {
    body = (
      <>
        <div className="min-w-0">
          <Label>{stage === 'league' ? 'League' : 'Group stage'}</Label>
          <p className="mt-1 font-display text-[clamp(20px,3.4vh,34px)] font-bold leading-tight tabular-nums" data-testid="group-played">
            {group.played} of {group.total} played
          </p>
          <p className="mt-1 text-sm text-muted">
            {live.groupStageComplete
              ? stage === 'league'
                ? 'Every match is played: the table decides.'
                : 'Every group match is played: the tables are final.'
              : 'Results come in from the match scorer.'}
          </p>
        </div>
        {stage === 'group_stage' && preset && (
          <p className="text-sm" data-testid="knockout-preset">
            Knockout fixtures are set ({modeText.replace(/^Preset · /, '')}): the teams fill in when the last group match is finalised.
          </p>
        )}
        {stage === 'group_stage' && !preset && (
          <ConsoleButton
            tone={live.groupStageComplete ? 'accent' : 'quiet'}
            label={
              <span className="inline-flex items-center gap-2">
                <Dices className="h-5 w-5 shrink-0" />
                Start knockout draw
              </span>
            }
            sub={live.groupStageComplete ? modeText : `after the last group match · ${modeText}`}
            disabled={busy || !live.groupStageComplete}
            onClick={() => void run('draw_start', { kind: 'knockout' })}
            className="!h-16 shrink-0"
            labelClass={btnLabel}
            data-testid="knockout-start"
          />
        )}
        {group.total > 0 && replay}
        {replayDraw}
        {stage === 'group_stage' && group.played === 0 && (
          <button type="button" className="self-start text-xs text-bad underline underline-offset-4" disabled={busy} onClick={() => setConfirm('reset')} data-testid="draw-reset">
            Reset the group draw (no match played yet)
          </button>
        )}
      </>
    );
  } else if (stage === 'knockout') {
    body = (
      <>
        <div className="min-w-0">
          <Label>Knockout</Label>
          <p className="mt-1 font-display text-[clamp(20px,3.4vh,34px)] font-bold leading-tight tabular-nums" data-testid="knockout-played">
            {ko.played} of {ko.total} played
          </p>
          <p className="mt-1 text-sm text-muted">Winners move on as each result is finalised{format.thirdPlace ? '; semi-final losers meet in the losers’ final' : ''}.</p>
        </div>
        {ko.total > 0 && replay}
        {format.type !== 'knockout' && replayDraw}
      </>
    );
  } else {
    body = (
      <>
        <div className="flex min-w-0 items-center gap-4" data-testid="champions">
          {champion ? <TeamCrest team={champion} size={64} /> : <Trophy className="h-12 w-12 text-accent" aria-hidden />}
          <div className="min-w-0">
            <Label>Champions</Label>
            <p className="mt-1 truncate font-display text-[clamp(24px,4.4vh,44px)] font-bold uppercase leading-[0.95]">{champion?.name ?? 'Tournament complete'}</p>
          </div>
        </div>
        <CelebrationControls live={live} teamsById={teamsById} busy={busy} onRun={action => void runCelebrate(action)} />
      </>
    );
  }

  return (
    <section className="tf-panel flex min-h-0 min-w-0 flex-col overflow-hidden" aria-label="Tournament" data-testid="tournament-panel">
      <header className="tf-panel-head">
        <span>Tournament</span>
        <span className="flex items-center gap-3">
          <WatchingCount className="text-muted normal-case" />
          {drawing ? <span className="tf-live">Draw live</span> : stage === 'completed' ? <span className="tf-tag" data-tone="good">Done</span> : null}
        </span>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain p-4">
        <StageStepper format={format} stage={stage} />
        {body}
        {problem && (
          <p className="text-sm text-bad" role="alert" data-testid="tournament-error">
            {problem}
          </p>
        )}
        <nav className="mt-auto flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-2 text-xs" aria-label="Tournament pages">
          <Link to={path('/admin/fixtures')} className="underline underline-offset-4">
            Fixtures
          </Link>
          <Link to={path('/admin/matches')} className="underline underline-offset-4">
            Match scorer
          </Link>
          <Link to={path('/admin/standings')} className="underline underline-offset-4">
            Standings
          </Link>
          <Link to={path('/admin/settings')} className="text-muted underline underline-offset-4">
            Format
          </Link>
        </nav>
      </div>

      <Modal isOpen={confirm === 'finish'} onClose={() => setConfirm(null)} title={kind === 'group' ? 'Finish the group draw' : 'Finish the knockout draw'} maxWidth="sm">
        <div className="space-y-4 text-sm">
          {kind === 'group' ? (
            <p>
              This creates the group fixtures with kick-off times ({format.schedule.matchMinutes} min matches, {format.schedule.pitches} pitch
              {format.schedule.pitches === 1 ? '' : 'es'}). You can still reset the draw until the first match is played.
            </p>
          ) : (
            <p>This creates the {format.thirdPlace ? 'semi-finals, the losers’ final and the final' : 'knockout matches'}, linked so winners move on automatically.</p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void run('draw_end')} isLoading={busy} data-testid="draw-finish-confirm">
              <Flag className="h-4 w-4" />
              Finish draw
            </Button>
          </div>
        </div>
      </Modal>
      <Modal isOpen={confirm === 'reset'} onClose={() => setConfirm(null)} title="Reset the group draw" maxWidth="sm">
        <div className="space-y-4 text-sm">
          <p>This clears the groups, the group fixtures and every pick. Only possible before any match is played.</p>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void run('draw_reset')} isLoading={busy} data-testid="draw-reset-confirm">
              <RotateCcw className="h-4 w-4" />
              Reset draw
            </Button>
          </div>
        </div>
      </Modal>
    </section>
  );
};

/** The beat on the screens, in words ("Group A · Round 2"). */
function beatWords(b: Beat, story: RoadStory): string {
  switch (b.kind) {
    case 'open':
      return 'Cold open';
    case 'draw':
      return 'The draw';
    case 'match':
      return story.matches[b.index]?.label ?? 'Group match';
    case 'table':
      return story.table?.name ? `${story.table.name} table` : 'The table';
    case 'tie':
      return story.ties[b.index]?.label ?? 'Knockout';
    case 'final':
      return 'The final';
    case 'champions':
      return 'Champions!';
    case 'squad':
      return 'Team photo';
  }
}

/**
 * Completed stage: the Road to the Final on every screen (big screen and captain phones, synced by
 * flow.celebrate_at): Play / Replay, Skip to champions, and which beat the screens are on.
 */
const CelebrationControls: React.FC<{ live: TournamentLive; teamsById: Record<string, TeamLike>; busy: boolean; onRun: (a: 'play' | 'skip') => void }> = ({
  live,
  teamsById,
  busy,
  onRun,
}) => {
  const story = React.useMemo(() => roadStoryOf(live), [live]);
  const squad = story ? Math.min(MAX_PARADE, teamsById[story.champion]?.members?.length ?? 0) : 0;
  const plan = React.useMemo(() => (story ? roadPlan(story, squad, false) : null), [story, squad]);
  const at = live.flow?.celebrate_at ? Date.parse(live.flow.celebrate_at) : NaN;
  const [now, setNow] = useState(() => Date.now());
  const elapsed = Number.isFinite(at) ? now - at : Infinity;
  const playing = Boolean(plan) && elapsed >= 0 && elapsed < Math.min(ROAD_MAX_MS, plan?.total ?? 0);
  useEffect(() => {
    if (!playing && !(Number.isFinite(at) && Date.now() - at < 2000)) return;
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(t);
  }, [playing, at]);
  if (!story || !plan) return null;
  const beat = playing ? beatAt(plan, Math.max(0, elapsed)) : null;
  return (
    <div className="flex flex-col gap-2 border-t border-line pt-3" data-testid="road-controls">
      <div className="min-w-0">
        <Label>Road to the Final · on every screen</Label>
        <p className="mt-1 text-sm" data-testid="road-status" data-playing={playing ? '' : undefined}>
          {beat ? (
            <>
              <span className="tf-live mr-2">Playing</span>
              <b>{beatWords(beat, story)}</b>{' '}
              <span className="tabular-nums text-muted">
                {Math.floor(elapsed / 1000)} / {Math.round(plan.total / 1000)} s
              </span>
            </>
          ) : (
            <span className="text-muted">Screens show the champions board ({Math.round(plan.total / 1000)} s sequence).</span>
          )}
        </p>
      </div>
      <div className="grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] gap-2">
        <ConsoleButton
          tone={playing ? 'quiet' : 'accent'}
          label={
            <span className="inline-flex items-center gap-2">
              <Play className="h-4 w-4 shrink-0" />
              {Number.isFinite(at) || playing ? 'Replay' : 'Play road to the final'}
            </span>
          }
          sub="restarts on every screen"
          disabled={busy}
          onClick={() => onRun('play')}
          className="!h-14"
          labelClass={btnLabel}
          data-testid="road-play"
        />
        <ConsoleButton
          label={
            <span className="inline-flex items-center gap-1.5">
              <SkipForward className="h-4 w-4 shrink-0" />
              Skip to champions
            </span>
          }
          sub="the board at rest"
          disabled={busy || !playing}
          onClick={() => onRun('skip')}
          className="!h-14"
          labelClass={btnLabel}
          data-testid="road-skip"
        />
      </div>
    </div>
  );
};

const GroupDrawBoard: React.FC<{ state: GroupDrawState; teamsById: Record<string, TeamLike>; teamCount: number }> = ({
  state,
  teamsById,
  teamCount,
}) => {
  const board = groupBoard(state, groupSizes(teamCount, state.groups.length));
  const next = state.done ? null : state.groups[state.next_group_index]?.id;
  return (
    <div className="grid min-h-0 shrink-0 grid-cols-2 gap-2 border-t border-line pt-2" data-testid="draw-board">
      {board.map(g => (
        <div key={g.id} className={`min-w-0 rounded-[4px] border px-2 py-1.5 ${g.id === next ? 'border-accent' : 'border-line'}`}>
          <Label className="pb-1">
            Group {g.name}
            {g.id === next ? ' · next' : ''}
          </Label>
          <ol className="flex flex-col gap-1">
            {g.slots.map((id, i) => (
              <li key={i} className="flex min-w-0 items-center gap-1.5 text-[12px]">
                <span className="w-3 font-mono text-[10px] tabular-nums text-muted">{i + 1}</span>
                {id ? <TeamCrest team={teamsById[id]} size={16} /> : <span className="w-4" aria-hidden />}
                <span className={`min-w-0 truncate ${id ? 'font-semibold' : 'text-muted'}`}>{id ? teamsById[id]?.name ?? 'Team' : '-'}</span>
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
};

const KnockoutDrawBoard: React.FC<{ state: KnockoutDrawState; teamsById: Record<string, TeamLike> }> = ({ state, teamsById }) => (
  <ol className="flex shrink-0 flex-col gap-1.5 border-t border-line pt-2" data-testid="draw-board">
    {state.ties.map(t => (
      <li key={t.code} className="flex min-w-0 items-center gap-2 text-[12.5px]">
        <span className="w-8 shrink-0 font-mono text-[10.5px] text-muted">{t.code}</span>
        {(['home', 'away'] as const).map((side, i) => {
          const s = t[side];
          return (
            <React.Fragment key={side}>
              {i === 1 && <span className="text-muted">v</span>}
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                {s ? <TeamCrest team={teamsById[s.team_id]} size={16} /> : null}
                <span className={`min-w-0 truncate ${s ? 'font-semibold' : 'text-muted'}`}>{s ? teamsById[s.team_id]?.name ?? sourceLabel(s.slot) : 'to draw'}</span>
              </span>
            </React.Fragment>
          );
        })}
      </li>
    ))}
  </ol>
);
