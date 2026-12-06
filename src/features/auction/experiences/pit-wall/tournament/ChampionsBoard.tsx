import React, { useEffect } from 'react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import { useSfxState } from '@/lib/sfx';
import { podiumOf } from '@/features/tournament/live/visuals/model';
import { playChampions } from '@/features/tournament/live/visuals/sfx';
import { glue, inkOn, nameK } from '../shared';
import { BoardRoot } from './DrawBoard';
import { TChip, fillT, tickOf } from './parts';
import '../rounds/rounds.css';
import './tournament.css';

/**
 * The chequered flag: the flag waves across the top, the champions' panel opens in their colours
 * with the crest beside it, and the podium is the final classification (P1 the white row, P2, P3).
 */
export const PitWallChampionsBoard: React.FC<StageBoardProps> = ({ variant, matches, teamsById, myTeamId, reducedMotion }) => {
  const p = podiumOf(matches);
  const champ = p.champion ? teamsById[p.champion] : null;
  const runner = p.runnerUp ? teamsById[p.runnerUp] : null;
  const third = p.third ? teamsById[p.third] : null;
  const { on: sound } = useSfxState();
  const mine = Boolean(champ && champ.id === myTeamId);
  const finalId = matches.find(m => m.code === 'F')?.id ?? champ?.id ?? 'done';
  const fill = fillT(champ);
  const ink = inkOn(fill);

  useEffect(() => {
    if (!champ) return;
    playChampions(finalId, { sound, vibrate: variant === 'phone', mine });
  }, [finalId, champ, sound, variant, mine]);

  const podium = [
    { p: 'P1', label: 'Champions', team: champ },
    { p: 'P2', label: 'Runners-up', team: runner },
    { p: 'P3', label: 'Third place', team: third },
  ].filter(x => x.team);

  return (
    <BoardRoot variant={variant} reduced={reducedMotion} kind="champions" className="pwt-ch">
      <div className="pwr-cell pwt-ch-flag" style={{ '--i': 0 } as React.CSSProperties}>
        <div className="pwr-in">
          <i className="pwt-cheq" aria-hidden />
          <span className="pwt-ch-flag-txt">Chequered flag</span>
        </div>
      </div>

      <div className="pwr-cell pwt-ch-main" style={{ '--i': 1 } as React.CSSProperties}>
        <div className="pwr-in">
          {champ ? (
            <>
              <div className="pwt-ch-panel" style={{ background: fill, color: ink }}>
                <span className="pwt-ch-p1" aria-hidden>
                  P1
                </span>
                <span className="pwt-ch-k" style={{ color: ink }}>
                  Champions
                </span>
                <span className="pwt-ch-name" style={{ '--k': nameK(champ.name, 10, 14) } as React.CSSProperties}>
                  {champ.name}
                </span>
                {mine && <span className="pwt-mine">Your team</span>}
                <div className="pw-rule pwt-ch-rule">
                  <i />
                </div>
              </div>
              <div className="pwt-ch-crest">
                <TChip team={champ} className="pwt-ch-chip" />
              </div>
            </>
          ) : (
            <div className="pwt-ch-none">Tournament complete</div>
          )}
        </div>
      </div>

      {podium.length > 0 && (
        <div className="pwr-cell pwt-ch-podium" style={{ '--i': 2 } as React.CSSProperties}>
          <div className="pwr-in">
            <span className="pw-label">Final classification</span>
            <div className="pwt-ch-rows">
              {podium.map((x, i) => (
                <div className="pwt-ch-row" key={x.p} data-lead={i === 0 ? '' : undefined} data-mine={x.team?.id === myTeamId ? '' : undefined}>
                  <span className="pwr-trow-slot">{x.p}</span>
                  <div className="pwt-row-in">
                    <span className="pw-tick" style={{ background: tickOf(x.team) }} />
                    <TChip team={x.team} />
                    <span className="pwt-row-name">{glue(x.team?.name ?? '')}</span>
                    <span className="pwt-row-tag">{x.label}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </BoardRoot>
  );
};
