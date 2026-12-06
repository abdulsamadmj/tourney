import React, { useEffect } from 'react';
import { motion } from 'motion/react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import { useSfxState } from '@/lib/sfx';
import { boardAttrs } from '@/features/tournament/live/visuals/shared';
import { podiumOf } from '@/features/tournament/live/visuals/model';
import { Fit, FlapRow, ReducedCtx, Silk } from '../Flap';
import { AMBER } from '../parts';
import { preloadSolariSamples } from '../sfx';
import { fitTiles } from '../rounds/util';
import { DARK, TCrest, nameOf, paintOfTeam, splitRows } from './common';
import { Meta, SftHead } from './DrawBoard';
import { playSolariChampions } from './sfx';
import '../rounds/rounds.css';
import './tournament.css';

/**
 * The tournament is over: the whole board turns over to the champions. Their crest turns over like
 * a panel, their name lands on their own colours, STATUS: CHAMPIONS in amber with the station
 * ding-dong and applause; the runners-up and third place as the departures under it.
 */
export const SolariChampionsBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, myTeamId, reducedMotion: reduced }) => {
  const phone = variant === 'phone';
  const p = podiumOf(matches);
  const champ = p.champion ? teamsById[p.champion] : null;
  const runner = p.runnerUp ? teamsById[p.runnerUp] : null;
  const third = p.third ? teamsById[p.third] : null;
  const final = matches.find(m => m.code === 'F') ?? null;
  const { on: sound } = useSfxState();
  const mine = Boolean(champ && champ.id === myTeamId);
  const finalId = final?.id ?? champ?.id ?? 'done';

  useEffect(preloadSolariSamples, []);
  useEffect(() => {
    if (!champ) return;
    playSolariChampions(finalId, { sound, vibrate: phone, mine });
  }, [finalId, champ, sound, phone, mine]);

  const name = champ ? nameOf(champ, 16) : 'COMPLETE';
  const paint = champ ? paintOfTeam(champ) : { fill: AMBER, ink: DARK };
  const score = final && final.status === 'completed' ? `${final.home_score}-${final.away_score}` : null;
  const d = (ms: number) => (reduced ? 0 : ms);

  return (
    <ReducedCtx.Provider value={reduced}>
      <div className="sft-board sf-root" {...boardAttrs(variant, 'champions')} data-reduced={reduced ? '' : undefined}>
        <SftHead variant={variant} title="CHAMPIONS">
          {score && (
            <Meta variant={variant} label="Final">
              <span className="sf-plain">{score}</span>
              {final?.home_pens != null && final.away_pens != null && (
                <span className="sf-plain sft-muted" style={{ marginLeft: '0.4em', fontSize: '0.7em' }}>
                  ({final.home_pens}-{final.away_pens} pens)
                </span>
              )}
            </Meta>
          )}
        </SftHead>

        <Fit className="sft-fit">
          {(w, h, vh) => {
            const pad = phone ? 16 : Math.round(w * 0.026);
            const crest = phone ? Math.round(w * 0.5) : Math.round(Math.min(h * 0.62, w * 0.3));
            const col = phone ? w - pad * 2 : w - pad * 3 - crest;
            const rows = phone ? splitRows(name, 10) : [name];
            const len = Math.max(...rows.map(r => r.length));
            const nameF = fitTiles(col, len, (phone ? 9 : 17) * vh);
            const statusF = phone ? fitTiles(col - 76, 9, 6 * vh) : Math.min(7 * vh, fitTiles(col * 0.7, 9, 9 * vh));
            const placeF = phone ? 17 : Math.max(18, Math.min(3.6 * vh, col / 22));
            const silkF = phone ? 12 : Math.max(14, 2.1 * vh);
            const place = (label: string, t: typeof runner) =>
              t ? (
                <div className="sft-place" data-mine={t.id === myTeamId ? '' : undefined} style={{ gridTemplateColumns: `${placeF * 6}px ${placeF * 1.4}px minmax(0,1fr)`, height: placeF * 2.1, fontSize: placeF }}>
                  <Silk style={{ fontSize: silkF }}>{label}</Silk>
                  <TCrest team={t} size={Math.round(placeF * 1.2)} />
                  <span className="sf-plain sft-name" style={{ color: t.id === myTeamId ? AMBER : undefined }}>
                    {nameOf(t, 18)}
                  </span>
                </div>
              ) : null;

            const crestEl = champ ? (
              <motion.div
                className="sft-crest-box"
                style={{ width: crest, height: crest, perspective: 900 }}
                initial={reduced ? { opacity: 0 } : { opacity: 0, rotateX: -90 }}
                animate={{ opacity: 1, rotateX: 0 }}
                transition={reduced ? { duration: 0.15 } : { duration: 0.32, delay: 1.1, ease: [0.3, 0.2, 0.6, 1] }}
              >
                <TCrest team={champ} size={Math.round(crest * 0.94)} box />
              </motion.div>
            ) : null;

            const nameEl = (
              <div className="sft-name-rows">
                {rows.map((r, i) => (
                  <span key={i} style={{ fontSize: nameF }}>
                    <FlapRow text={r} length={r.length} delay={d(350 + i * 300)} stagger={55} steps={6} weight={7} landedBg={paint.fill} landedInk={paint.ink} label={champ?.name ?? 'Tournament complete'} />
                  </span>
                ))}
              </div>
            );

            const statusEl = champ ? (
              <div className="sft-meta" style={{ gap: phone ? 12 : '1.6vw' }}>
                <Silk style={{ fontSize: silkF }}>Status</Silk>
                <span style={{ fontSize: statusF }}>
                  <FlapRow text="CHAMPIONS" length={9} delay={d(1250)} stagger={40} steps={5} weight={7} landedBg={AMBER} landedInk={DARK} label="Champions" />
                </span>
                {mine && (
                  <span className="sf-plain sft-mine" style={{ fontSize: Math.min(statusF * 0.55, 30) }}>
                    Your team
                  </span>
                )}
              </div>
            ) : null;

            const podium =
              runner || third ? (
                <motion.div
                  className="sft-cell"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.15, delay: reduced ? 0 : 2.1, ease: 'linear' }}
                  style={{ borderTop: '4px double var(--line)' }}
                >
                  {place('Runners-up', runner)}
                  {place('Third place', third)}
                </motion.div>
              ) : null;

            return phone ? (
              <div className="sft-cell" style={{ padding: pad, gap: 18, alignItems: 'stretch' }}>
                <Silk style={{ fontSize: silkF, color: AMBER }}>Tournament winners</Silk>
                <div style={{ display: 'flex', justifyContent: 'center' }}>{crestEl}</div>
                {nameEl}
                {statusEl}
                {podium}
              </div>
            ) : (
              <div className="sft-champ-main" style={{ height: '100%', padding: `0 ${pad}px`, columnGap: pad }}>
                {crestEl}
                <div className="sft-cell" style={{ width: col, gap: '3.4vh', justifyContent: 'center' }}>
                  <Silk style={{ fontSize: silkF, color: AMBER }}>Tournament winners</Silk>
                  {nameEl}
                  {statusEl}
                  {podium}
                </div>
              </div>
            );
          }}
        </Fit>
      </div>
    </ReducedCtx.Provider>
  );
};
