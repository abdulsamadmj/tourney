import React from 'react';
import { STORY_H, STORY_W, fmtTkn } from '@/features/auction/wrapped/contract';
import type { WrappedPlayer, WrappedSkin, WrappedSlideProps, WrappedStats, WrappedTeam } from '@/features/auction/wrapped/contract';
import { Shirt, Hanger } from '../rounds/Shirt';
import { QrCode } from '@/lib/qr/QrCodeSvg';
import { fmtNum, summaryCells, summarySquads, summaryTotals } from '@/features/auction/wrapped/slides';
import { pad2 } from '../shared';
import { WrappedLogo } from '@/features/auction/wrapped/parts';
import { Badge, FitLine, Flash, Photo, asTeam, fit, splitName, teamFill, teamInk } from './parts';
import './wrapped.css';

/**
 * Kit Launch Wrapped: the auction's campaign shoot. Each slide is a "look" from the lookbook on a
 * studio-white cyclorama: a hard-edged block dyed in the club's colour, the player standing on it
 * as the model (or the club's shirt on its hanger), the name running up the side like a fashion
 * spread, one enormous ultramarine number under it and a sentence-case line. Flashbulbs pop on
 * the set. Export-safe: flat fills, gradients, 2D transforms and inline SVG; the entrance (ink
 * shutter, punch, flash) is CSS keyframes that are not attached when `still`.
 */

const num = (n: number) => fmtTkn(n).replace(/\s*TKN$/, '');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clock = (s: number) => {
  const t = Math.max(0, Math.round(s));
  return t < 60 ? { n: String(t), u: t === 1 ? 'second' : 'seconds' } : { n: `${Math.floor(t / 60)}:${pad2(t % 60)}`, u: 'minutes' };
};
const host = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');
const d = (ms: number) => ({ ['--d' as string]: `${ms}ms` }) as React.CSSProperties;

/* ------------------------------------------------------------------ pieces */

const Head: React.FC<{ stats: WrappedStats; index: number; count: number }> = ({ stats, index, count }) => (
  <header className="klw-head klw-in klw-in-fade" style={d(0)}>
    <span className="klw-look">
      Look {pad2(index + 1)}
      <small>/{pad2(count)}</small>
    </span>
    <span className="klw-head-r">
      <b>Auction Wrapped</b>
      <span>{stats.tournament.name || 'The auction'}</span>
    </span>
  </header>
);

const Kicker: React.FC<{ team?: WrappedTeam | null; children: React.ReactNode }> = ({ team, children }) => (
  <div className="klw-kicker klw-in klw-in-fade" style={d(140)}>
    {team && <Badge team={team} size={64} />}
    <span>{children}</span>
  </div>
);

/** The colour block (the set), shutter-opened from its centre line. */
const Block: React.FC<{ fill: string; ink: string; className?: string; children: React.ReactNode }> = ({ fill, ink, className = '', children }) => (
  <div className={`klw-block klw-in klw-in-shutter ${className}`} style={{ ...d(80), background: fill, color: ink }}>
    {children}
  </div>
);

/** First name small, surname huge, running up the right edge of the block. */
const Vertical: React.FC<{ first?: string; big: string }> = ({ first, big }) => {
  const up = big.toUpperCase();
  return (
    <div className="klw-vert klw-in klw-in-punch" style={d(460)}>
      <div className="klw-vert-in">
        {first && <span className="klw-vert-first">{first}</span>}
        <FitLine max={fit(up, 640, 250)} min={Math.min(40, fit(up, 640, 250))} className="klw-vert-big">
          {up}
        </FitLine>
      </div>
    </div>
  );
};

const Hero: React.FC<{ n: string; unit: string; line: React.ReactNode }> = ({ n, unit, line }) => (
  <div className="klw-hero">
    <div className="klw-hero-row klw-in klw-in-punch" style={d(700)}>
      <span className="klw-hero-n" style={{ fontSize: fit(n, 700, 290, 0.5) }}>
        {n}
      </span>
      <span className="klw-hero-u">{unit}</span>
    </div>
    <div className="klw-line klw-in klw-in-fade" style={d(900)}>
      {line}
    </div>
  </div>
);

const Bulbs: React.FC<{ spots?: [number, number, number][] }> = ({ spots = [[720, 570, 240], [96, 1110, 170]] }) => (
  <>
    {spots.map(([x, y, s], i) => (
      <Flash key={i} x={x} y={y} size={s} className="klw-in klw-in-pop" style={d(560 + i * 120)} />
    ))}
    <i className="klw-flash-full" />
  </>
);

const PlayerLook: React.FC<{ player: WrappedPlayer; team: WrappedTeam | null }> = ({ player, team }) => {
  const { first, last } = splitName(player.name);
  return (
    <Block fill={teamFill(team)} ink={teamInk(team)}>
      <Photo player={player} team={team} className="klw-model klw-in klw-in-rise" style={d(300)} />
      <Vertical first={first} big={last || 'Player'} />
    </Block>
  );
};

const ClubLook: React.FC<{ team: WrappedTeam }> = ({ team }) => (
  <Block fill={teamFill(team)} ink={teamInk(team)}>
    <div className="klw-rig klw-in klw-in-rise" style={d(300)}>
      <Hanger className="klw-hanger" />
      <Shirt team={asTeam(team)} face="front" className="klw-shirt" />
    </div>
    <Vertical big={team.name || 'Club'} />
  </Block>
);

/* ------------------------------------------------------------------ slides */

function body(p: WrappedSlideProps): React.ReactNode {
  const { stats: s, kind } = p;
  switch (kind) {
    case 'intro': {
      const rail = s.squads.slice(0, 5).map(x => x.team);
      const name = (s.tournament.name || 'The auction').toUpperCase();
      return (
        <>
          <Block fill="#142BF5" ink="#FFFFFF" className="klw-cover">
            <i className="klw-rail" />
            <div className="klw-rail-row" data-n={Math.max(1, rail.length)}>
              {(rail.length ? rail : [null]).map((t, i) => (
                <div className="klw-rail-item klw-in klw-in-swing" key={t?.id ?? i} style={d(300 + i * 90)}>
                  <Hanger className="klw-hanger" />
                  <Shirt team={t ? asTeam(t) : null} face="front" className="klw-shirt" />
                </div>
              ))}
            </div>
            {s.tournament.logoUrl && <WrappedLogo src={s.tournament.logoUrl} size={140} wide={1.8} align="start" className="klw-cover-logo" />}
            <div className="klw-cover-name klw-in klw-in-punch" style={d(620)}>
              <FitLine max={fit(name, 936, 170)} min={Math.min(48, fit(name, 936, 170))}>
                {name}
              </FitLine>
            </div>
            <div className="klw-cover-sub">The auction collection</div>
          </Block>
          <Bulbs spots={[[930, 560, 260], [1000, 1010, 150]]} />
          <Hero n={String(s.totals.playersSold)} unit={s.totals.playersSold === 1 ? 'player signed' : 'players signed'} line="Lights up. Here is how it went." />
        </>
      );
    }
    case 'topSigning': {
      const x = s.topSigning;
      if (!x) return null;
      return (
        <>
          <Kicker team={x.team}>The cover star · signed for {x.team.name || 'a club'}</Kicker>
          <PlayerLook player={x.player} team={x.team} />
          <Bulbs />
          <Hero n={num(x.price)} unit="tkn" line="The biggest fee of the night." />
        </>
      );
    }
    case 'mostCompetitive': {
      const x = s.mostCompetitive;
      if (!x) return null;
      return (
        <>
          <Kicker team={x.team}>Most wanted{x.team ? ` · signed for ${x.team.name || 'a club'}` : ''}</Kicker>
          <PlayerLook player={x.player} team={x.team} />
          <Bulbs />
          <Hero n={String(x.bids)} unit={x.bids === 1 ? 'bid' : 'bids'} line={<>{plural(x.clubs, 'club')} wanted the shirt.</>} />
        </>
      );
    }
    case 'biggestSpender': {
      const x = s.biggestSpender;
      if (!x) return null;
      return (
        <>
          <Kicker team={x.team}>Biggest spender</Kicker>
          <ClubLook team={x.team} />
          <Bulbs />
          <Hero n={num(x.spent)} unit="tkn" line={x.share != null && x.share > 0 ? <>{plural(x.signings, 'new signing')}. {Math.round(x.share * 100)}% of all the money spent.</> : <>{plural(x.signings, 'new signing')}. Full wardrobe.</>} />
        </>
      );
    }
    case 'mostActive': {
      const x = s.mostActive;
      if (!x) return null;
      return (
        <>
          <Kicker team={x.team}>Most bids placed</Kicker>
          <ClubLook team={x.team} />
          <Bulbs />
          <Hero n={String(x.bids)} unit={x.bids === 1 ? 'bid' : 'bids'} line={<>In for {plural(x.lotsBidOn, 'player')}. Always in shot.</>} />
        </>
      );
    }
    case 'rivalry': {
      const x = s.rivalry;
      if (!x) return null;
      return (
        <>
          <Kicker>The rivalry</Kicker>
          <div className="klw-split klw-in klw-in-shutter" style={d(80)}>
            {[x.a, x.b].map((t, i) => {
              const nm = (t.name || 'Club').toUpperCase();
              return (
                <div className="klw-half" key={i} style={{ background: teamFill(t), color: teamInk(t) }}>
                  <div className="klw-half-rig klw-in klw-in-rise" style={d(300 + i * 140)}>
                    <Hanger className="klw-hanger" />
                    <Shirt team={asTeam(t)} face="front" className="klw-shirt" />
                  </div>
                  <div className="klw-half-name">
                    <FitLine max={fit(nm, 440, 96)} min={Math.min(32, fit(nm, 440, 96))}>
                      {nm}
                    </FitLine>
                  </div>
                </div>
              );
            })}
            <span className="klw-vs klw-in klw-in-punch" style={d(620)}>
              vs
            </span>
          </div>
          <Bulbs spots={[[540, 560, 260]]} />
          <Hero n={String(x.lots)} unit={x.lots === 1 ? 'player fought over' : 'players fought over'} line={<>{plural(x.bidsBetween, 'bid')} back and forth.</>} />
        </>
      );
    }
    case 'bargain': {
      const x = s.bargain;
      if (!x) return null;
      return (
        <>
          <Kicker team={x.team}>Steal of the season · {x.team.name || 'a club'}</Kicker>
          <PlayerLook player={x.player} team={x.team} />
          <Bulbs />
          <Hero n={num(x.price)} unit="tkn" line="Off the rack, best buy of the day." />
        </>
      );
    }
    case 'biggestJump': {
      const x = s.biggestJump;
      if (!x) return null;
      return (
        <>
          <Kicker team={x.team}>Biggest jump · {x.team.name || 'a club'}</Kicker>
          <PlayerLook player={x.player} team={x.team} />
          <Bulbs />
          <Hero n={`+${num(x.to - x.from)}`} unit="tkn" line={<>From {num(x.from)} to {num(x.to)} in one bid.</>} />
        </>
      );
    }
    case 'longestLot': {
      const x = s.longestLot;
      const q = s.quickestSale;
      if (x) {
        const c = clock(x.seconds);
        return (
          <>
            <Kicker team={x.team}>Longest on the catwalk{x.team ? ` · ${x.team.name || 'a club'}` : ''}</Kicker>
            <PlayerLook player={x.player} team={x.team} />
            <Bulbs />
            <Hero n={c.n} unit={c.u} line="First bid to last. The longest look of the day." />
          </>
        );
      }
      if (!q) return null;
      const c = clock(q.seconds);
      return (
        <>
          <Kicker team={q.team}>Quickest sale · {q.team.name || 'a club'}</Kicker>
          <PlayerLook player={q.player} team={q.team} />
          <Bulbs />
          <Hero n={c.n} unit={c.u} line={<>Gone for {num(q.price)} tkn. One flash and done.</>} />
        </>
      );
    }
    case 'squads':
      return <Collection stats={s} />;
    case 'summary':
      return <RunningOrder stats={s} />;
    case 'outro':
      return (
        <>
          <Block fill="#0D0E16" ink="#FFFFFF" className="klw-cover klw-outro">
            <div className="klw-wrap-word klw-in klw-in-punch" style={d(420)}>
              That&rsquo;s
              <br />a wrap.
            </div>
            {p.shareUrl && (
              <span className="klw-qr">
                <QrCode value={p.shareUrl} size={232} ecc="M" title="Auction Wrapped link" />
              </span>
            )}
            <div className="klw-cover-sub">{p.shareUrl ? `See yours · ${host(p.shareUrl)}` : 'Auction Wrapped'}</div>
          </Block>
          <Bulbs spots={[[860, 560, 300], [990, 1150, 140]]} />
          <Hero n={num(s.totals.spent)} unit="tkn spent" line={<>{plural(s.totals.playersSold, 'player')} signed. {plural(s.totals.bids, 'bid')}.</>} />
        </>
      );
    default:
      return null;
  }
}

/** The collection: every club's haul as a rail of shirts, most spent first. */
const Collection: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const all = stats.squads;
  const cap = 8;
  const cells = all.length > cap ? all.slice(0, cap - 1) : all;
  const more = all.length - cells.length;
  return (
    <>
      <div className="klw-coll-head klw-in klw-in-punch" style={d(120)}>
        The collection
      </div>
      <div className="klw-grid" data-few={cells.length > 0 && cells.length <= 3 ? '' : undefined}>
        {cells.length === 0 && <div className="klw-grid-empty">No signings this time.</div>}
        {cells.map((c, i) => {
          const nm = c.team.name || 'Club';
          return (
            <div className="klw-cell klw-in klw-in-rise" key={c.team.id || i} style={d(260 + i * 70)}>
              <div className="klw-cell-shirt">
                <Shirt team={asTeam(c.team)} face="front" className="klw-shirt" />
              </div>
              <div className="klw-cell-text">
                <FitLine max={cells.length <= 3 ? 64 : 40} min={24} className="klw-cell-name">
                  {nm}
                </FitLine>
                <span className="klw-cell-n">
                  {num(c.spent)}
                  <small>tkn</small>
                </span>
                <span className="klw-cell-sub">{plural(c.signings, 'signing')}</span>
              </div>
            </div>
          );
        })}
        {more > 0 && (
          <div className="klw-cell klw-cell-more">
            <b>+{more}</b>
            <span>more clubs</span>
          </div>
        )}
      </div>
    </>
  );
};

/**
 * The running order: the whole show on one sheet. The totals are printed in white on an
 * ultramarine band run edge to edge (the set), the nine looks are white cards with a strip dyed in
 * the club's colour, the number in ultramarine and the who under it, and the clubs hang on a rail
 * under them (a small shirt per club, signings, spend, top buy). With four looks or fewer the cards
 * go two-up with bigger numbers, and the stack sits centred on the cyc.
 */
const RunningOrder: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const totals = summaryTotals(stats);
  const cells = summaryCells(stats);
  const cols = cells.length <= 4 ? 2 : 3;
  const gridRows = Math.ceil(cells.length / cols);
  const tall = Array.from({ length: gridRows }, (_, r) => cells.slice(r * cols, r * cols + cols)).filter(row => row.some(c => c.detail.length > (cols === 2 ? 52 : 44))).length;
  const { rows, more } = summarySquads(stats, ([15, 12, 10, 8][gridRows] ?? 8) - tall);
  return (
    <div className="klw-sum">
      <div className="klw-sum-band klw-in klw-in-shutter" style={d(80)}>
        <div className="klw-sum-title">The full running order</div>
        <div className="klw-sum-totals" data-n={totals.length}>
          {totals.map(t => (
            <div key={t.key} className="klw-sum-total">
              <span className="klw-sum-total-n">{t.value}</span>
              <span className="klw-sum-total-l">{t.label}</span>
            </div>
          ))}
        </div>
        <Flash x={968} y={52} size={104} className="klw-in klw-in-pop" style={d(520)} />
      </div>
      {cells.length > 0 && (
        <div className="klw-sum-grid" data-cols={cols}>
          {cells.map((c, i) => (
            <div key={c.key} className="klw-sum-cell klw-in klw-in-rise" style={{ ...d(240 + i * 50), ['--dye' as string]: teamFill(c.team) }}>
              <span className="klw-sum-cell-l">
                <span>{c.label}</span>
                <small>{pad2(i + 1)}</small>
              </span>
              <FitLine max={cols === 2 ? 112 : 66} min={34} className="klw-sum-cell-n">
                {c.value}
              </FitLine>
              <span className="klw-sum-cell-d">{c.detail}</span>
            </div>
          ))}
        </div>
      )}
      {rows.length > 0 && (
        <div className="klw-sum-rail klw-in klw-in-fade" style={d(720)}>
          <div className="klw-sum-tr klw-sum-th">
            <span />
            <span>Club</span>
            <span className="klw-sum-num">Signed</span>
            <span className="klw-sum-num">Spent</span>
            <span>Top buy</span>
          </div>
          {rows.map((r, i) => (
            <div key={r.team.id || i} className="klw-sum-tr">
              <Shirt team={asTeam(r.team)} face="front" className="klw-sum-shirt" />
              <span className="klw-sum-club">{r.team.name || 'Club'}</span>
              <span className="klw-sum-num">{fmtNum(r.signings)}</span>
              <span className="klw-sum-num klw-sum-spent">{fmtNum(r.spent)}</span>
              <span className="klw-sum-top">{r.topBuy ? r.topBuy.player.name || 'Unnamed' : '–'}</span>
            </div>
          ))}
          {more > 0 && (
            <div className="klw-sum-more">
              +{more} more {more === 1 ? 'club' : 'clubs'}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const KitWrappedSlide: React.FC<WrappedSlideProps> = props => {
  const { kind, stats, index, count, still } = props;
  return (
    <div key={kind} className="klw" data-kind={kind} data-anim={still ? undefined : ''} style={{ width: STORY_W, height: STORY_H }}>
      <div className="klw-cyc" />
      {body(props)}
      <Head stats={stats} index={index} count={count} />
    </div>
  );
};

export const kitLaunchWrapped: WrappedSkin = { Slide: KitWrappedSlide };
export default kitLaunchWrapped;
