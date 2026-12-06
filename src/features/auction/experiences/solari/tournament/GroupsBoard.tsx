import React from 'react';
import { motion } from 'motion/react';
import type { StageBoardProps } from '@/lib/tournament/format/contract';
import { boardAttrs, type TeamsById } from '@/features/tournament/live/visuals/shared';
import { firstRoundWord, kickOff, matchBuckets, matchWinner, slotText, tableOf, type BoardMatch } from '@/features/tournament/live/visuals/model';
import { Fit, FlapRow, ReducedCtx, Silk } from '../Flap';
import { AMBER } from '../parts';
import { tilesW } from '../rounds/util';
import { DARK, TCrest, nameOf, two } from './common';
import { Meta, SftHead } from './DrawBoard';
import '../rounds/rounds.css';
import './tournament.css';

/** Score tiles (digits drum: a goal flips one step). */
export const Score: React.FC<{ n: number; label: string; plain?: boolean }> = ({ n, label, plain }) => {
  const t = String(Math.max(0, n));
  if (plain) return <span className="sf-plain" style={{ color: 'var(--ink)' }}>{t}</span>;
  return <FlapRow text={t} length={t.length} kind="digits" weight={7} label={label} />;
};

/** Digits on flaps, or plain type where a tile would be too small to read (under ~20 px). */
export const Digits: React.FC<{ text: string; font: number; ink?: string; bg?: string; label: string }> = ({ text, font, ink, bg, label }) =>
  font < 20 ? (
    <span className="sf-plain" style={{ color: bg ? DARK : ink ?? 'var(--ink)', background: bg, padding: bg ? '0.1em 0.25em' : undefined, borderRadius: 2 }} aria-label={label}>
      {text}
    </span>
  ) : (
    <FlapRow text={text} length={text.length} kind="digits" weight={7} ink={ink} landedBg={bg} landedInk={bg ? DARK : undefined} label={label} />
  );

/**
 * One match as a board row: kick-off on flaps, home and away (crest + name, or the placeholder
 * slot), the score on flaps once it is live or played, the pitch. Phone: the time and pitch on a
 * line above the teams.
 */
export const MatchRow: React.FC<{ m: BoardMatch; teamsById: TeamsById; myTeamId?: string | null; font: number; phone: boolean; showTime?: boolean }> = ({
  m,
  teamsById,
  myTeamId,
  font,
  phone,
  showTime = true,
}) => {
  const home = m.home_team_id ? teamsById[m.home_team_id] : null;
  const away = m.away_team_id ? teamsById[m.away_team_id] : null;
  const played = m.status === 'live' || m.status === 'completed';
  const win = matchWinner(m);
  const ko = kickOff(m.scheduled_at) ?? '--:--';
  const pens = m.home_pens != null && m.away_pens != null;
  const mine = Boolean(myTeamId && (m.home_team_id === myTeamId || m.away_team_id === myTeamId));
  const crest = Math.round(font * 1.15);
  const team = (side: 'home' | 'away') => {
    const t = side === 'home' ? home : away;
    const id = side === 'home' ? m.home_team_id : m.away_team_id;
    const src = side === 'home' ? m.home_source : m.away_source;
    const nm = (
      <span className={`sf-plain sft-name ${t ? '' : 'sft-ph'}`} style={{ color: id && id === myTeamId ? AMBER : undefined }}>
        {t ? nameOf(t, 18) : slotText(src)}
      </span>
    );
    return (
      <span className="sft-m-team" data-side={side} data-lose={win && id && win !== id ? '' : undefined}>
        {side === 'home' ? nm : null}
        <TCrest team={t} size={crest} />
        {side === 'away' ? nm : null}
      </span>
    );
  };
  const score = (
    <span className="sft-m-score">
      {played ? (
        <span className="sft-meta" style={{ gap: '0.2em' }}>
          <Score n={m.home_score} label={`${m.home_score}`} plain={font < 20} />
          <span className="sf-plain sft-muted">-</span>
          <Score n={m.away_score} label={`${m.away_score}`} plain={font < 20} />
        </span>
      ) : (
        <span className="sf-plain sft-muted">v</span>
      )}
      {pens && (
        <span className="sf-plain sft-m-pens" style={{ fontSize: font * 0.5 }}>
          {m.home_pens}-{m.away_pens} pens
        </span>
      )}
    </span>
  );
  const status =
    m.status === 'live' ? (
      phone ? (
        <span className="sf-plain" style={{ background: AMBER, color: DARK, padding: '0.1em 0.3em', borderRadius: 2 }}>LIVE</span>
      ) : (
        <FlapRow text="LIVE" length={4} stagger={30} weight={7} landedBg={AMBER} landedInk={DARK} label="Live" />
      )
    ) : m.status === 'completed' ? (
      <span className="sf-plain sft-muted">FT</span>
    ) : phone ? (
      <span className="sf-plain" style={{ color: 'var(--ink)' }}>{ko}</span>
    ) : (
      <FlapRow text={ko} length={5} kind="digits" stagger={30} weight={7} label={`Kick-off ${ko}`} />
    );

  if (phone) {
    return (
      <div className="sft-match" data-live={m.status === 'live' ? '' : undefined} data-mine={mine ? '' : undefined} style={{ gridTemplateColumns: 'minmax(0,1fr) auto minmax(0,1fr)', rowGap: 6, padding: '10px 0 10px 8px', fontSize: font }}>
        <span style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 10, fontSize: font * 0.85 }}>
          {status}
          <Silk style={{ fontSize: 11 }}>{[m.status === 'scheduled' ? null : ko, m.venue].filter(Boolean).join(' · ')}</Silk>
        </span>
        {team('home')}
        {score}
        {team('away')}
      </div>
    );
  }
  return (
    <div
      className="sft-match"
      data-live={m.status === 'live' ? '' : undefined}
      data-mine={mine ? '' : undefined}
      style={{ gridTemplateColumns: `${showTime ? `${tilesW(5) * font}px ` : ''}minmax(0,1fr) ${font * 3.4}px minmax(0,1fr)`, height: font * (pens ? 2.6 : 2.1), fontSize: font, paddingLeft: 8 }}
    >
      {showTime && <span style={{ display: 'inline-flex' }}>{status}</span>}
      {team('home')}
      {score}
      {team('away')}
    </div>
  );
};

/**
 * The group stage as the station board: each group a table of departures (rank on a flap, amber
 * for the qualifying places, a double amber line under the last one; points on flaps), and the
 * matches: live now, the next departures (kick-off on flaps), the latest arrivals (results).
 */
export const SolariGroupsBoard: React.FC<StageBoardProps> = ({ variant, stage, groups, standings, matches, teamsById, format, myTeamId, reducedMotion }) => {
  const phone = variant === 'phone';
  const league = stage === 'league' || format.type === 'league';
  const advance = league ? 0 : format.advancePerGroup;
  const tables = groups.length
    ? groups
    : Object.keys(standings).map((id, i) => ({
        id,
        name: Object.keys(standings).length > 1 ? String.fromCharCode(65 + i) : '',
        teams: standings[id].map((r, k) => ({ team_id: r.team_id, position: k + 1 })),
      }));
  const own = matches.filter(m => !m.code || /^(G|L)-/.test(m.code) || m.stage === 'group');
  const b = matchBuckets(own, { next: phone ? 2 : 4, recent: phone ? 2 : 3 });
  const played = own.filter(m => m.status === 'completed').length;
  const pitch = own.find(m => m.venue)?.venue ?? null;

  return (
    <ReducedCtx.Provider value={reducedMotion}>
      <motion.div className="sft-board sf-root" {...boardAttrs(variant, 'groups')} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.15, ease: 'linear' }}>
        <SftHead variant={variant} title={league ? 'LEAGUE' : 'GROUP STAGE'}>
          <Meta variant={variant} label="Played">
            <FlapRow text={two(played)} length={2} kind="digits" weight={7} label={`${played} played`} />
            <span className="sf-plain sft-muted">/{two(own.length)}</span>
          </Meta>
          {advance > 0 && (
            <span className="sft-meta">
              <i style={{ width: 4, height: phone ? 14 : '2.4vh', background: AMBER, display: 'inline-block' }} aria-hidden />
              <Silk style={{ fontSize: phone ? 11 : 'max(13px, 2vh)' }}>
                Top {advance} to the {firstRoundWord(advance * tables.length)}
              </Silk>
            </span>
          )}
        </SftHead>

        <Fit className="sft-fit">
          {(w, h, vh) => {
            const pad = phone ? 14 : Math.round(w * 0.022);
            const gap = phone ? 22 : Math.round(w * 0.025);
            const tablesW = phone ? w - pad * 2 : Math.round((w - pad * 2 - gap) * 0.56);
            const matchesW = phone ? w - pad * 2 : w - pad * 2 - gap - tablesW;
            const units = tables.reduce((n, g) => n + g.teams.length + 2.4, 0) + 0.4 * (tables.length - 1);
            const font = phone ? 17 : Math.floor(Math.min(((h - pad * 2) / units) * 0.46, tablesW / 21, 4.4 * vh));
            const rowH = phone ? 40 : Math.min(font * 2.3, (h - pad * 2) / units);
            const cols = phone
              ? `${font * 1.3}px ${font * 1.4}px minmax(0,1fr) ${font * 1.8}px ${font * 2.2}px ${tilesW(2) * font + 4}px`
              : `${font * 1.4}px ${font * 1.5}px minmax(0,1fr) repeat(4, ${font * 1.6}px) ${font * 2.2}px ${tilesW(2) * font + 6}px`;
            const heads = phone ? ['P', 'GD', 'Pts'] : ['P', 'W', 'D', 'L', 'GD', 'Pts'];
            const mFont = phone ? 15 : Math.floor(Math.min(2.9 * vh, matchesW / 27.5));

            const tablesEl = (
              <section className="sft-cell" style={{ justifyContent: 'center', gap: phone ? 22 : rowH * 0.4 }}>
                {tables.map(g => {
                  const rows = tableOf(g, standings, advance);
                  return (
                    <div className="sft-group" key={g.id}>
                      {g.name && (
                        <div className="sft-group-h" style={{ height: rowH * 1.1, fontSize: font * 1.1, borderBottom: 0 }}>
                          <span className="sft-meta" style={{ gap: '0.3em' }}>
                            <span className="sf-plain">{league ? 'Table' : 'Group'}</span>
                            {!league && <FlapRow text={g.name} length={g.name.length} weight={7} landedBg={AMBER} landedInk={DARK} label={`Group ${g.name}`} />}
                          </span>
                        </div>
                      )}
                      <div className="sft-row sft-rows-head" style={{ gridTemplateColumns: cols, height: rowH * 0.7, fontSize: font }}>
                        <span />
                        <span />
                        <Silk style={{ fontSize: Math.max(11, font * 0.42) }}>Team</Silk>
                        {heads.map(x => (
                          <Silk key={x} style={{ fontSize: Math.max(11, font * 0.42), textAlign: 'center' }}>
                            {x}
                          </Silk>
                        ))}
                      </div>
                      {rows.map(r => {
                        const team = teamsById[r.team_id];
                        const q = r.qualifies || (advance > 0 && r.rank <= advance);
                        const nums = phone ? [r.played, r.gd > 0 ? `+${r.gd}` : r.gd] : [r.played, r.won, r.drawn, r.lost, r.gd > 0 ? `+${r.gd}` : r.gd];
                        return (
                          <div
                            key={r.team_id}
                            className="sft-row"
                            data-q={q ? '' : undefined}
                            data-cut={advance > 0 && r.rank === advance && rows.length > advance ? '' : undefined}
                            data-mine={r.team_id === myTeamId ? '' : undefined}
                            style={{ gridTemplateColumns: cols, height: rowH, fontSize: font, paddingLeft: 8 }}
                          >
                            <Digits text={String(r.rank)} font={font} bg={q ? AMBER : undefined} label={`Position ${r.rank}`} />
                            <TCrest team={team} size={Math.round(font * 1.2)} />
                            <span className="sf-plain sft-name">{nameOf(team, 18)}</span>
                            {nums.map((n, i) => (
                              <span key={i} className="sf-plain sft-num">
                                {n}
                              </span>
                            ))}
                            <span style={{ justifySelf: 'end' }}>
                              <Digits text={phone ? String(r.points) : two(r.points)} font={font} ink={q ? AMBER : undefined} label={`${r.points} points`} />
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </section>
            );

            const bucket = (title: string, list: BoardMatch[], color?: string) =>
              list.length ? (
                <div className="sft-cell" style={{ gap: 0 }}>
                  <div className="sft-group-h" style={{ height: mFont * 2.2, fontSize: mFont }}>
                    <span className="sft-meta">
                      {title === 'Live now' && !phone && (
                        <span style={{ fontSize: mFont }}>
                          <FlapRow text="LIVE" length={4} stagger={30} weight={7} landedBg={AMBER} landedInk={DARK} label="Live" />
                        </span>
                      )}
                      <Silk style={{ fontSize: Math.max(12, mFont * 0.7), color }}>{title === 'Live now' && !phone ? 'Now' : title}</Silk>
                    </span>
                    {!phone && title !== 'Live now' && pitch && <Silk style={{ fontSize: Math.max(11, mFont * 0.55) }}>{pitch}</Silk>}
                  </div>
                  {list.map(m => (
                    <MatchRow
                      key={m.id}
                      m={m}
                      teamsById={teamsById}
                      myTeamId={myTeamId}
                      font={m.status === 'live' && !phone ? Math.round(mFont * 1.25) : mFont}
                      phone={phone}
                      showTime={m.status !== 'live'}
                    />
                  ))}
                </div>
              ) : null;

            const matchesEl = (
              <aside className="sft-cell" style={{ justifyContent: phone ? 'flex-start' : 'center', gap: phone ? 20 : mFont * 1.4 }} aria-label="Matches">
                {bucket('Live now', b.live, AMBER)}
                {bucket('Departures · next up', b.next)}
                {bucket('Arrivals · results', b.recent)}
                {!b.live.length && !b.next.length && !b.recent.length && <Silk>Fixtures coming up</Silk>}
              </aside>
            );

            return (
              <div className="sft-grid" style={{ gridTemplateColumns: phone ? '1fr' : `${tablesW}px minmax(0,1fr)`, gap, padding: pad, alignContent: phone ? 'start' : 'center' }}>
                {phone ? (
                  <>
                    {matchesEl}
                    {tablesEl}
                  </>
                ) : (
                  <>
                    {tablesEl}
                    {matchesEl}
                  </>
                )}
              </div>
            );
          }}
        </Fit>
      </motion.div>
    </ReducedCtx.Provider>
  );
};
