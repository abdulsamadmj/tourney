/**
 * The badminton scenes of the dashboard preview (/dev/tournament, TournamentDevPreview):
 *   bd_board    the idle board (nothing on: next per court, brackets, upcoming, results)
 *   bd_live     the scripted session (mock.ts BD_LIVE_STEPS), one moment per step through the real
 *               feed and queue: starts, rally scores, game point, a game, results, up next, the
 *               final drawn, the champion
 *   bd_moments  one moment on its own, replayed per step: 0 start, 1 game, 2 match, 3 up next,
 *               4 round drawn, 5 champion, 6 the final won (the "Champion" ribbon)
 */
import React, { useMemo } from 'react';
import { AnimatePresence } from 'motion/react';
import { useLiveMatchFeed } from '../useLiveMatchFeed';
import { BadmintonStage } from './BadmintonStage';
import { BadmintonChampionMoment, BadmintonMatchMoment, BadmintonUpNextMoment, type BdMomentShared } from './BadmintonMoment';
import { BadmintonRoundReveal } from './BadmintonRoundReveal';
import { bdContextOf } from './model';
import { BD_LIVE_STEPS, MOCK_BD_PLAYERS, MOCK_BD_SETTINGS, mockBdDone, mockBdFrame, mockBdIdle, mockBdTeamsById } from './mock';

export type BdScene = 'bd_board' | 'bd_live' | 'bd_moments';
export const BD_SCENES: BdScene[] = ['bd_board', 'bd_live', 'bd_moments'];
export const BD_MOMENT_STEPS = 6;
export const BD_MAX_STEP: Record<BdScene, number> = { bd_board: 0, bd_live: BD_LIVE_STEPS - 1, bd_moments: BD_MOMENT_STEPS };
export const BD_SCENE_LABEL: Record<BdScene, string> = { bd_board: 'Badminton board', bd_live: 'Badminton live', bd_moments: 'Badminton moments' };
export const BD_STEP_LABEL: Record<BdScene, string> = { bd_board: '', bd_live: 'moments', bd_moments: '(start · game · match · next · round · champion · final)' };

export const BadmintonDevStage: React.FC<{ scene: BdScene; step: number; now: number; variant: 'stage' | 'phone'; reducedMotion: boolean; nonce: number }> = ({ scene, step, now, variant, reducedMotion, nonce }) => {
  const ctx = useMemo(() => bdContextOf(MOCK_BD_SETTINGS), []);
  const frame = useMemo(() => (scene === 'bd_board' ? mockBdIdle(now) : scene === 'bd_live' ? mockBdFrame(step, now) : mockBdDone(now)), [scene, step, now]);
  const fed = useLiveMatchFeed({ liveMatches: frame.live });
  if (scene !== 'bd_moments')
    return <BadmintonStage variant={variant} live={fed} rawLive={frame.live} matches={frame.matches} loading={false} teamsById={mockBdTeamsById} players={MOCK_BD_PLAYERS} ctx={ctx} reducedMotion={reducedMotion} title="SpaceBar Badminton" />;

  // One moment, from the finished session's data.
  const shared: BdMomentShared = { variant, teamsById: mockBdTeamsById, players: MOCK_BD_PLAYERS, matches: frame.matches, ctx, reducedMotion };
  const xd = mockBdFrame(9, now).live.find(m => m.match_id === 'bm-XD-1-0')!;
  const xdGame = mockBdFrame(4, now).live.find(m => m.match_id === 'bm-XD-1-0')!;
  const msSemi = mockBdFrame(1, now).live.find(m => m.match_id === 'bm-MS-2-0')!;
  const msFinal = frame.live.find(m => m.match_id === 'bm-MS-3-0')!;
  const key = `${step}:${nonce}`;
  let node: React.ReactNode = null;
  switch (Math.max(0, Math.min(BD_MOMENT_STEPS, step))) {
    case 0:
      node = <BadmintonMatchMoment {...shared} kind="start" match={msSemi} event={msSemi.events[0]} momentKey={`dev:start:${key}`} />;
      break;
    case 1:
      node = <BadmintonMatchMoment {...shared} kind="game" match={xdGame} event={xdGame.events.find(e => e.kind === 'custom') ?? null} momentKey={`dev:game:${key}`} />;
      break;
    case 2:
      node = <BadmintonMatchMoment {...shared} kind="match" match={xd} event={xd.events.find(e => e.kind === 'full_time') ?? null} momentKey={`dev:match:${key}`} />;
      break;
    case 3:
      node = <BadmintonUpNextMoment {...shared} match={frame.matches.find(m => m.id === 'bm-XD-1-1')!} momentKey={`dev:next:${key}`} />;
      break;
    case 4:
      node = <BadmintonRoundReveal {...shared} matches={mockBdFrame(10, now).matches} category="MS" round={2} momentKey={`dev:round:${key}`} />;
      break;
    case 5:
      node = <BadmintonChampionMoment {...shared} category="MS" momentKey={`dev:champ:${key}`} />;
      break;
    case 6:
      node = <BadmintonMatchMoment {...shared} kind="match" match={msFinal} event={msFinal.events.find(e => e.kind === 'full_time') ?? null} momentKey={`dev:final:${key}`} />;
      break;
  }
  return (
    <div className="tv-stage" data-tournament-stage="badminton" data-variant={variant}>
      <AnimatePresence>{node && <React.Fragment key={key}>{node}</React.Fragment>}</AnimatePresence>
    </div>
  );
};
