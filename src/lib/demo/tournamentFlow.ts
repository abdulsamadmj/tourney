/**
 * Demo only: fast-forward the seeded tournament to a stage of the tournament flow, to show each
 * screen quickly (DemoDock "Tournament" buttons, or `?stage=<target>` on the big screen / any
 * page with the dock). Uses the same dataService commands as the admin console and scorer
 * (draw_start / draw_auto / draw_end, finalise with penalties), so the result is exactly what a
 * real run would leave. Results are random but valid (a level knockout match gets a shoot-out).
 *
 * The draws are made in one go: screens already open jump to the new stage without replaying
 * the pick reveals (the stage has moved on by the time they reload). The fixtures reveal does play
 * once when the target stops right after a draw (`group_stage` or `knockout` with no results): it
 * starts from the flow's change, like after a live draw_end (FixturesRevealModel fixturesCue).
 * Simulated results are typed in (never live), so the live match board stays for referee matches;
 * `group_stage` leaves every group fixture ready for the referee to kick off (`?as=referee`), and
 * the seeded teams come with default lineups (src/lib/matchday/demoLineups.ts).
 */
import { dataService, seededDemoTournament } from '@/lib/supabase/dataService';
import type { TournamentStage } from '@/lib/tournament/format/contract';
import { isDemoMode, setAutopilotEnabled, type SimResult } from './auctionSimulator';

export const FAST_FORWARD_TARGETS = ['setup', 'group_draw', 'group_stage', 'knockout_draw', 'knockout', 'completed'] as const;
export type FastForwardTarget = (typeof FAST_FORWARD_TARGETS)[number];

export const isFastForwardTarget = (v: string | null | undefined): v is FastForwardTarget => !!v && (FAST_FORWARD_TARGETS as readonly string[]).includes(v);

const ORDER: Record<TournamentStage, number> = { setup: 0, group_draw: 1, group_stage: 2, knockout_draw: 3, knockout: 4, league: 2, completed: 5 };

export interface FastForwardOptions {
  /** group_stage: how many group matches get a result (default 0); later targets play them all. */
  groupResults?: number;
  /** knockout: how many knockout matches get a result, in kick-off order (default 0). */
  knockoutResults?: number;
  /** Random source (tests). */
  random?: () => number;
}

/** A plausible small-sided score: 0-4 goals a side. */
function score(random: () => number): [number, number] {
  const g = () => Math.min(4, Math.floor(-Math.log(1 - random() * 0.97) * 1.3));
  return [g(), g()];
}

async function stageOf(tournamentId: string): Promise<TournamentStage> {
  return (await dataService.getTournamentLive(tournamentId)).flow?.stage ?? 'setup';
}

async function playMatches(tournamentId: string, which: 'group' | 'knockout', limit: number, random: () => number): Promise<number> {
  let played = 0;
  // Knockout matches one at a time: a semi-final fills the final and the losers' final.
  for (let guard = 0; guard < 64 && played < limit; guard++) {
    const live = await dataService.getTournamentLive(tournamentId);
    const next = [...live.matches]
      .filter(m => (which === 'group' ? m.stage === 'group' : m.stage !== 'group') && m.status !== 'completed' && m.home_team_id && m.away_team_id)
      .sort((a, b) => (a.scheduled_at ?? '').localeCompare(b.scheduled_at ?? '') || (a.code ?? '').localeCompare(b.code ?? ''))[0];
    if (!next) break;
    const [h, a] = score(random);
    const level = h === a && which === 'knockout';
    const pens: [number, number] | null = level ? (random() < 0.5 ? [5, 4] : [3, 4]) : null;
    // A result typed in, never played live: it stays off the live match board (no kick-off or
    // full-time moments for a dozen simulated matches on open screens).
    await dataService.finalizeMatchResult(next.id, { home_score: h, away_score: a, home_pens: pens?.[0] ?? null, away_pens: pens?.[1] ?? null });
    played++;
  }
  return played;
}

/**
 * The auction is over once the draws start: every player still without a team joins the smallest
 * squad (free, like an admin assignment), so the lineups, the live match board and the player
 * stats have whole squads to show.
 */
async function fillSquads(tournamentId: string): Promise<void> {
  const [teams, players] = await Promise.all([dataService.getTeams(tournamentId), dataService.getPlayers(tournamentId)]);
  if (!teams.length) return;
  const size = new Map(teams.map(t => [t.id, (t.members ?? []).length]));
  const taken = new Set(teams.flatMap(t => (t.members ?? []).map(m => m.player_id)));
  for (const p of players) {
    if (taken.has(p.id)) continue;
    const team = [...size.entries()].sort((a, b) => a[1] - b[1])[0];
    try {
      await dataService.assignPlayer(tournamentId, p.id, team[0], 0);
      size.set(team[0], team[1] + 1);
    } catch {
      // squad full or locked: leave them out
    }
  }
}

/** Move the seeded demo tournament forward to `target` (a target behind it reseeds first). */
export async function fastForwardDemo(target: FastForwardTarget, opts: FastForwardOptions = {}): Promise<SimResult> {
  if (!isDemoMode()) return { ok: false, message: 'Demo mode only' };
  const random = opts.random ?? Math.random;
  // The admin takes over: no autopilot putting players in the ring.
  setAutopilotEnabled(false);
  let { tournament } = seededDemoTournament();
  const id = () => tournament.id;
  try {
    if (target === 'setup' || ORDER[await stageOf(id())] > ORDER[target]) {
      dataService.resetDemoData({ seededOnly: true });
      ({ tournament } = seededDemoTournament());
      if (target === 'setup') return { ok: true, message: 'Demo reset: the auction is on' };
    }
    // Clear the ring (the group draw waits for it).
    const auction = await dataService.getAuctionSession(id());
    if (auction?.current_player_id) await dataService.markPlayerUnsold(id(), auction.current_player_id);

    let stage = await stageOf(id());
    if (stage === 'setup') {
      await fillSquads(id());
      await dataService.drawCommand(id(), 'draw_start', { kind: 'group' });
      stage = 'group_draw';
    }
    if (target === 'group_draw') return { ok: true, message: 'Group draw ready: press Draw next in the console' };
    if (stage === 'group_draw') {
      const s = (await dataService.getTournamentLive(id())).flow?.draw_state;
      if (s && !s.done) await dataService.drawCommand(id(), 'draw_auto');
      await dataService.drawCommand(id(), 'draw_end');
      stage = 'group_stage';
    }
    if (stage === 'group_stage') {
      const n = await playMatches(id(), 'group', target === 'group_stage' ? (opts.groupResults ?? 0) : Infinity, random);
      if (target === 'group_stage') return { ok: true, message: `Group stage: ${n} result${n === 1 ? '' : 's'} in` };
      await dataService.drawCommand(id(), 'draw_start', { kind: 'knockout' });
      stage = 'knockout_draw';
    }
    if (target === 'knockout_draw') return { ok: true, message: 'Knockout draw ready: press Draw next in the console' };
    if (stage === 'knockout_draw') {
      const s = (await dataService.getTournamentLive(id())).flow?.draw_state;
      if (s && !s.done) await dataService.drawCommand(id(), 'draw_auto');
      await dataService.drawCommand(id(), 'draw_end');
      stage = 'knockout';
    }
    if (stage === 'knockout') {
      const n = await playMatches(id(), 'knockout', target === 'knockout' ? (opts.knockoutResults ?? 0) : Infinity, random);
      if (target === 'knockout') return { ok: true, message: `Knockout: ${n} result${n === 1 ? '' : 's'} in` };
    }
    if ((await stageOf(id())) !== 'completed') return { ok: true, message: 'Done' };
    // Every open screen plays the Road to the Final (the final whistle starts it too; this also
    // replays it when the tournament was already complete).
    await dataService.celebrateCommand(id(), 'play');
    return { ok: true, message: 'Tournament complete: the road to the final is playing' };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}
