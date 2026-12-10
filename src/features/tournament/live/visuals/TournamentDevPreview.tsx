/**
 * Dev / demo-build preview of the tournament dashboard screens: `/dev/tournament`. Steps through the
 * sample tournament (src/features/tournament/live/mock.ts) on the real TournamentStage: the group
 * draw ball by ball (each "Next ball" plays the reveal), the groups board, the knockout draw, the
 * bracket and the champions, in the big-screen (`stage`) or captain-phone (`phone`) variant, in any
 * theme. URL options (also set by the panel):
 *   ?scene=group_draw|group_stage|knockout_draw|knockout|completed|fixtures_reveal|live_match|live_multi|shootout   &step=<n>
 *   fixtures_reveal: step 0 = the group fixtures, 1 = the knockout matches; &t=<ms> joins the reveal
 *   that many ms in (a screen opened mid-way; also for screenshots of each beat)
 *   (live_*: the live match screen, one scripted event per step: every moment plays; shootout: kick by kick)
 *   &variant=stage|phone   &team=<team id> (phone: own team)   &theme=<id>   &motion=reduce
 *   &ui=0 (no panel, for screenshots)   &play=1 (reveal the next pick on load)
 * Champions (scene=completed): &road=1 plays the Road to the Final on load, &at=<ms> starts it that
 * far in (a beat), &pens=1 makes the final a shoot-out, &squad=<n> the parade's size (0 = none).
 * The panel has Play / Skip, a button per beat and a timeline scrubber;
 * window.__roadJump(ms) jumps there (scripted screenshots).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTheme } from '@/theme/ThemeProvider';
import { usePrefersReducedMotion } from '@/features/auction/live/useReducedMotion';
import { SoundToggle } from '@/lib/sfx';
import { NarratorToggle, useMatchNarration } from '@/lib/announcer';
import { MOCK_GROUP_DRAW_PICKS, MOCK_SCENES as BOARD_SCENES, MOCK_TEAMS, mockLive, mockSquads, type MockScene as BoardScene } from '../mock';
import { MATCH_A_STEPS, MOCK_LIVE_PLAYERS, SHOOTOUT_STEPS, mockLiveMatches, type LiveMockScene } from '@/features/matchday/live/mock';
import { useLiveMatchFeed } from '@/features/matchday/live/useLiveMatchFeed';
import { TournamentStage } from './TournamentStage';
import { useTournamentVisuals } from './useTournamentVisuals';
import { beatAt, roadPlan, roadStoryOf } from './road';
import { setStagePaused, stageNow } from '@/features/auction/live/stageClock';
import { BD_MAX_STEP, BD_SCENES, BD_SCENE_LABEL, BD_STEP_LABEL, BadmintonDevStage, type BdScene } from '@/features/matchday/live/badminton/BadmintonDevStage';

type MockScene = BoardScene | LiveMockScene | BdScene;
const LIVE_SCENES: LiveMockScene[] = ['live_match', 'live_multi', 'shootout'];
const MOCK_SCENES: MockScene[] = [...BOARD_SCENES, ...LIVE_SCENES, ...BD_SCENES];
const isBdScene = (s: MockScene): s is BdScene => (BD_SCENES as string[]).includes(s);
const isLiveScene = (s: MockScene): s is LiveMockScene => (LIVE_SCENES as string[]).includes(s);

const MAX_STEP: Record<MockScene, number> = {
  group_draw: MOCK_GROUP_DRAW_PICKS,
  group_stage: 12,
  knockout_draw: 4,
  knockout: 2,
  completed: 0,
  fixtures_reveal: 1,
  live_match: MATCH_A_STEPS,
  live_multi: MATCH_A_STEPS,
  shootout: SHOOTOUT_STEPS,
  ...BD_MAX_STEP,
};
const SCENE_LABEL: Record<MockScene, string> = {
  group_draw: 'Group draw',
  group_stage: 'Groups board',
  knockout_draw: 'Knockout draw',
  knockout: 'Bracket',
  completed: 'Champions',
  fixtures_reveal: 'Fixtures reveal',
  live_match: 'Live match',
  live_multi: 'Multi pitch',
  shootout: 'Shoot-out',
  ...BD_SCENE_LABEL,
};
const STEP_LABEL: Record<MockScene, string> = {
  group_draw: 'balls drawn',
  group_stage: 'matches played',
  knockout_draw: 'balls drawn',
  knockout: 'round',
  completed: '',
  fixtures_reveal: '(0 group · 1 knockout)',
  live_match: 'events',
  live_multi: 'events',
  shootout: 'kicks',
  ...BD_STEP_LABEL,
};

function param(name: string): string | null {
  return new URLSearchParams(window.location.search).get(name);
}

function setParams(changes: Record<string, string | null>) {
  const url = new URL(window.location.href);
  for (const [k, v] of Object.entries(changes)) {
    if (v === null) url.searchParams.delete(k);
    else url.searchParams.set(k, v);
  }
  window.history.replaceState(null, '', url);
}

export const TournamentDevPreview: React.FC = () => {
  const { themeId, experiences } = useTheme();
  const osReduced = usePrefersReducedMotion();
  const initialScene = (MOCK_SCENES as string[]).includes(param('scene') ?? '') ? (param('scene') as MockScene) : 'group_draw';
  const [scene, setScene] = useState<MockScene>(initialScene);
  const [step, setStep] = useState(() => Math.max(0, Math.min(MAX_STEP[initialScene], Number(param('step') ?? 0) || 0)));
  const [now, setNow] = useState(() => Date.now());
  const [variant, setVariant] = useState<'stage' | 'phone'>(param('variant') === 'phone' ? 'phone' : 'stage');
  const [team, setTeam] = useState<string | null>(param('team'));
  const [reduced, setReduced] = useState(osReduced);
  const [auto, setAuto] = useState(false);
  const [open, setOpen] = useState(true);
  const ui = param('ui') !== '0';
  const [nonce, setNonce] = useState(0);
  // fixtures_reveal: join the reveal this many ms in (first load only; any change starts it over).
  const [revealT, setRevealT] = useState(() => Math.max(0, Number(param('t') ?? 0) || 0));

  const pens = param('pens') === '1';
  const squadSize = param('squad') === null ? 10 : Math.max(0, Number(param('squad')) || 0);
  const squads = useMemo(() => mockSquads(squadSize), [squadSize]);
  // The celebration's start (flow.celebrate_at) in the champions scene: Play / a beat / the scrubber.
  const [celebrateAt, setCelebrateAt] = useState<string | null>(() =>
    initialScene === 'completed' && param('road') === '1' ? new Date(Date.now() - (Number(param('at')) || 0)).toISOString() : null,
  );
  const base = useMemo(
    () => (isLiveScene(scene) || isBdScene(scene) ? mockLive(scene === 'shootout' ? 'knockout' : 'group_stage', scene === 'shootout' ? 1 : 8, now) : mockLive(scene, step, now, revealT)),
    [scene, step, now, revealT],
  );
  const live = useMemo(() => {
    if (scene !== 'completed') return base;
    const matches = pens
      ? base.matches.map(m => (m.code === 'F' ? { ...m, home_score: 2, away_score: 2, home_pens: 4, away_pens: 5 } : m))
      : base.matches;
    return { ...base, matches, flow: base.flow ? { ...base.flow, celebrate_at: celebrateAt } : base.flow };
  }, [base, scene, pens, celebrateAt]);
  const roadInfo = useMemo(() => {
    if (scene !== 'completed') return null;
    const story = roadStoryOf(live);
    if (!story) return null;
    const champ = squads[story.champion] ?? [];
    return roadPlan(story, champ.length, reduced);
  }, [scene, live, squads, reduced]);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!celebrateAt) return;
    const t = window.setInterval(() => setTick(x => x + 1), 250);
    return () => window.clearInterval(t);
  }, [celebrateAt]);
  const roadT = celebrateAt ? stageNow() - Date.parse(celebrateAt) : null;
  void tick;
  const jump = useCallback((ms: number | null) => {
    // Stage time (the scripted screenshots pause it), which is the wall clock otherwise.
    setCelebrateAt(ms === null ? null : new Date(stageNow() - ms).toISOString());
    setParams({ road: ms === null ? null : '1', at: ms === null ? null : String(Math.round(ms)) });
  }, []);
  useEffect(() => {
    const w = window as unknown as { __roadJump?: (ms: number | null) => void; __roadPlan?: unknown; __roadPause?: (p: boolean) => void };
    w.__roadJump = jump;
    w.__roadPause = setStagePaused;
    w.__roadPlan = roadInfo;
  }, [jump, roadInfo]);
  // Live match scenes: the scripted matches through the real feed (a finished match is held a while).
  const rawLive = useMemo(() => (isLiveScene(scene) ? mockLiveMatches(scene, step, now) : null), [scene, step, now]);
  const fed = useLiveMatchFeed({ liveMatches: rawLive ?? [] });
  const liveMatches = isLiveScene(scene) ? fed : undefined;
  // The match-day narrator (the public screen's), so the preview speaks too.
  const visuals = useTournamentVisuals();
  useMatchNarration({ context: 'screen', teamsById: live.teamsById, players: MOCK_LIVE_PLAYERS, tournament: live, liveMatches: liveMatches ?? [], flavour: visuals.matchAnnouncer });
  const drawScene = scene === 'group_draw' || scene === 'knockout_draw' || isLiveScene(scene) || scene === 'bd_live';
  const max = MAX_STEP[scene];

  const go = useCallback((s: MockScene, n: number) => {
    setScene(s);
    setStep(n);
    setNow(Date.now());
    setRevealT(0);
    setNonce(x => x + 1);
    setParams({ scene: s, step: String(n), t: null });
  }, []);
  const next = useCallback(() => {
    setStep(s => {
      const n = Math.min(MAX_STEP[scene], s + 1);
      setParams({ step: String(n), t: null });
      return n;
    });
    setNow(Date.now());
    setRevealT(0);
  }, [scene]);

  // Draw everything left, one ball every ~4.4 s (like draw_auto).
  useEffect(() => {
    if (!auto) return;
    if (step >= max) {
      setAuto(false);
      return;
    }
    const t = window.setTimeout(next, step === 0 ? 300 : isLiveScene(scene) ? 6600 : 4400);
    return () => window.clearTimeout(t);
  }, [auto, step, max, next, scene]);

  // Scripted screenshots: window.__tournamentPreviewNext() draws the next ball.
  useEffect(() => {
    (window as unknown as { __tournamentPreviewNext?: () => void }).__tournamentPreviewNext = next;
  }, [next]);

  useEffect(() => {
    if (param('play') !== '1') return;
    const t = window.setTimeout(next, 600);
    return () => window.clearTimeout(t);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="h-dvh w-full overflow-hidden bg-bg text-ink" data-screen="tournament-preview">
      {/* `key`: a scene change starts a fresh dashboard (a reload: nothing replays). */}
      {isBdScene(scene) ? (
        <BadmintonDevStage key={`${scene}:${scene === 'bd_moments' ? 0 : nonce}`} scene={scene} step={step} now={now} variant={variant} reducedMotion={reduced} nonce={nonce} />
      ) : (
      <TournamentStage
        key={`${scene}:${nonce}`}
        variant={variant}
        live={live}
        teamsById={live.teamsById}
        myTeamId={team}
        reducedMotion={reduced}
        liveMatches={liveMatches}
        players={MOCK_LIVE_PLAYERS}
        squads={squads}
      />
      )}

      {ui && (
        <div
          className="fixed left-2 bottom-2 z-[120] max-w-[calc(100vw-1rem)] rounded-card-sm border border-line bg-bg/95 text-ink shadow-lg font-mono text-[11px]"
          data-dev-panel=""
        >
          <div className="flex items-center gap-2 px-2 py-1 border-b border-line">
            <b className="uppercase tracking-widest">Tournament preview</b>
            <span className="ml-auto" />
            <NarratorToggle size={22} />
            <SoundToggle size={22} />
            <button type="button" className="px-1.5 underline" onClick={() => setOpen(o => !o)}>
              {open ? 'hide' : 'show'}
            </button>
          </div>
          {open && (
            <div className="p-2 flex flex-col gap-2">
              <div className="flex flex-wrap gap-1">
                {MOCK_SCENES.map(s => (
                  <button
                    key={s}
                    type="button"
                    className={`px-2 py-1 border rounded-card-sm ${s === scene ? 'bg-accent text-accent-ink border-accent' : 'border-line'}`}
                    onClick={() => go(s, s === 'knockout' ? 1 : s === 'group_stage' ? 7 : s === 'live_match' || s === 'live_multi' ? 1 : 0)}
                  >
                    {SCENE_LABEL[s]}
                  </button>
                ))}
              </div>
              {max > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <button type="button" className="px-2 py-1 border border-line rounded-card-sm" disabled={step <= 0} onClick={() => go(scene, step - 1)}>
                    ◀
                  </button>
                  <span className="px-1 tabular-nums">
                    {step} / {max} {STEP_LABEL[scene]}
                  </span>
                  <button
                    type="button"
                    className="px-2 py-1 border border-line rounded-card-sm"
                    disabled={step >= max}
                    onClick={next}
                    data-testid="preview-next"
                  >
                    {isLiveScene(scene) || isBdScene(scene) ? 'Next event ▶' : drawScene ? 'Next ball ▶' : '▶'}
                  </button>
                  {drawScene && (
                    <button type="button" className="px-2 py-1 border border-line rounded-card-sm" disabled={step >= max} onClick={() => setAuto(a => !a)}>
                      {auto ? 'Stop' : isLiveScene(scene) || isBdScene(scene) ? 'Play all' : 'Draw all'}
                    </button>
                  )}
                  <button type="button" className="px-2 py-1 border border-line rounded-card-sm" onClick={() => go(scene, 0)}>
                    Reset
                  </button>
                  {scene === 'fixtures_reveal' && (
                    <button type="button" className="px-2 py-1 border border-line rounded-card-sm" onClick={() => go(scene, step)} data-testid="preview-replay">
                      Replay
                    </button>
                  )}
                </div>
              )}
              {scene === 'completed' && roadInfo && (
                <div className="flex flex-col gap-1" data-road-panel="">
                  <div className="flex flex-wrap items-center gap-1">
                    <button type="button" className="px-2 py-1 border rounded-card-sm bg-accent text-accent-ink border-accent" onClick={() => jump(0)} data-testid="road-play">
                      Play road to the final ▶
                    </button>
                    <button type="button" className="px-2 py-1 border border-line rounded-card-sm" onClick={() => jump(null)}>
                      Skip to champions
                    </button>
                    <span className="px-1 tabular-nums">
                      {roadT !== null && roadT < roadInfo.total
                        ? `${(roadT / 1000).toFixed(1)} / ${(roadInfo.total / 1000).toFixed(1)} s · ${beatAt(roadInfo, roadT)?.kind ?? ''}`
                        : `${(roadInfo.total / 1000).toFixed(1)} s`}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {roadInfo.beats.map((b, i) => (
                      <button key={i} type="button" className="px-1.5 py-0.5 border border-line rounded-card-sm" onClick={() => jump(b.start)}>
                        {b.kind}
                        {b.kind === 'match' || b.kind === 'tie' ? ` ${b.index + 1}` : ''}
                      </button>
                    ))}
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={roadInfo.total}
                    step={100}
                    value={roadT !== null ? Math.min(roadInfo.total, Math.max(0, roadT)) : 0}
                    onChange={e => jump(Number(e.target.value))}
                    aria-label="Road to the final timeline"
                  />
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-1">
                  variant
                  <select
                    className="bg-bg border border-line"
                    value={variant}
                    onChange={e => {
                      const v = e.target.value === 'phone' ? 'phone' : 'stage';
                      setVariant(v);
                      setParams({ variant: v });
                    }}
                  >
                    <option value="stage">stage (big screen)</option>
                    <option value="phone">phone (captain)</option>
                  </select>
                </label>
                <label className="flex items-center gap-1">
                  my team
                  <select
                    className="bg-bg border border-line"
                    value={team ?? ''}
                    onChange={e => {
                      const v = e.target.value || null;
                      setTeam(v);
                      setParams({ team: v });
                    }}
                  >
                    <option value="">none</option>
                    {MOCK_TEAMS.map(t => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1">
                  theme
                  <select
                    className="bg-bg border border-line"
                    value={themeId}
                    onChange={e => {
                      setParams({ theme: e.target.value });
                      window.location.reload();
                    }}
                  >
                    {experiences.map(x => (
                      <option key={x.meta.id} value={x.meta.id}>
                        {x.meta.id}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex items-center gap-1">
                  <input type="checkbox" checked={reduced} onChange={e => setReduced(e.target.checked)} />
                  reduced motion
                </label>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default TournamentDevPreview;
