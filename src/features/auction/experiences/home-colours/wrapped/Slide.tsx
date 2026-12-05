import './wrapped.css';
import React from 'react';
import { FitText } from '@/features/auction/wrapped/parts';
import { fmtMinutes, summaryCells, summarySquads, summaryTotals } from '@/features/auction/wrapped/slides';
import type { WrappedPlayer, WrappedSlideKind, WrappedSlideProps, WrappedStats, WrappedTeam } from '@/features/auction/wrapped/contract';
import { posShort } from '../shared';
import { BigNum, Crest, HC_LINE, HC_MUTED, HC_S2, Photo, TournamentCrest, bandOf, clock, d, num, splitName, stripeOf } from './bits';

/* ==========================================================================
   Home Colours Wrapped: every slide is a still of the Home Colours stage in its portrait layout
   (DESIGN.md). Graphite ground, no hue of its own: the board turns the colour of the club the
   stat belongs to. The hero number is the stage's bid number (Outfit 900 in fixed digit slots)
   on the hero band with the leader row under it; lists are the stage's bid rows; secondary
   numbers sit in purse-ribbon cells; the top signing is the sold ceremony.
   Entrance: the stage's own beats (12-step chase, cuts, the photo settling), all CSS, done by
   ~1.2s, none when `still`.
   ========================================================================== */

const pad2 = (n: number) => String(Math.max(0, n)).padStart(2, '0');
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

const KICKER: Record<WrappedSlideKind, string> = {
  intro: 'Auction wrapped',
  topSigning: 'Top signing',
  mostCompetitive: 'Most fought-over',
  biggestSpender: 'Biggest spender',
  mostActive: 'Most active',
  rivalry: 'Rivalry',
  bargain: 'Bargain',
  biggestJump: 'Biggest jump',
  longestLot: 'Longest lot',
  squads: 'The squads',
  outro: 'Full time',
  summary: 'Full-time stats',
};

/* Portrait stage geometry (px on the 1080 x 1920 story). Text stays in y 250..1640, x 72..1008. */
const PHOTO_TOP = 0;
const BAND_TOP = 1010;
const BAND_H = 420;
const BELOW = BAND_TOP + BAND_H + 28;
const X = 72;
const INNER = 1080 - 2 * X;

/* ---------------------------------------------------------------- stage pieces */

/** The hero band: graphite underneath, the club's colour chasing across it in 12 steps. */
const Band: React.FC<{
  top: number;
  height: number;
  bg: string;
  ink: string;
  delay?: number;
  frac?: number | null;
  children: React.ReactNode;
}> = ({ top, height, bg, ink, delay = 60, frac, children }) => (
  <section className="hcw-band" style={{ top, height }}>
    <div className="hcw-band-fill hcw-a-chase" style={{ background: bg, color: ink, ...d(delay) }}>
      <div className="hcw-band-in">{children}</div>
      {frac != null && (
        <div className="hcw-timebar" aria-hidden="true">
          <div className="hcw-timebar-in" style={{ transform: `scaleX(${Math.max(0.02, Math.min(1, frac))})` }} />
        </div>
      )}
    </div>
  </section>
);

interface HeroSpec {
  value: string;
  /** Unit beside the number ("TKN", "BIDS"); its label sits above it. */
  unit?: string;
  label?: string;
  /** The stage timer's face (Geist Mono) instead of the bid number. */
  timer?: boolean;
  /** Timer in its last-seconds state (white box, red digits). */
  warn?: boolean;
  max?: number;
}

/** Bid number + its side column (label, unit), or the timer face. */
const Hero: React.FC<HeroSpec & { delay?: number; budget?: number }> = ({ value, unit, label, timer, warn, max = 270, delay = 200, budget = INNER - (timer ? 330 : 230) }) => (
  <div className="hcw-bid">
    {timer ? (
      <span className="hcw-timer hcw-a-pop" data-warn={warn ? '' : undefined} style={{ fontSize: Math.floor(Math.min(max * 0.86, budget / (0.62 * value.length + (warn ? 0.28 : 0)))), ...d(delay) }}>
        <span className="hcw-timer-box">{value}</span>
      </span>
    ) : (
      <BigNum value={value} max={max} budget={budget} className="hcw-a-pop" style={d(delay)} />
    )}
    {(label || unit) && (
      <span className="hcw-side hcw-a-cut" style={d(delay + 60)}>
        {label && <span className="hcw-label hcw-side-label">{label}</span>}
        {unit && <span className="hcw-unit">{unit}</span>}
      </span>
    )}
  </div>
);

/** The leader row: ringed roundel + club name, or the muted "no bids yet" line. */
const Leader: React.FC<{ team: WrappedTeam | null; empty?: string; delay?: number; crest?: number; max?: number }> = ({
  team,
  empty = '',
  delay = 360,
  crest = 108,
  max = 66,
}) => (
  <div className="hcw-leader hcw-a-cut" style={d(delay)} data-empty={team ? undefined : ''}>
    {team ? (
      <>
        <Crest team={team} size={crest} ring className="hcw-a-crest" style={d(delay)} />
        <FitText as="p" className="hcw-leader-name" max={max} min={30} lines={2} lineHeight={0.95}>
          {team.name}
        </FitText>
      </>
    ) : (
      <FitText as="p" className="hcw-leader-empty" max={max} min={30} lines={1} lineHeight={1}>
        {empty}
      </FitText>
    )}
  </div>
);

/** Position, first name, surname: cut in line by line above the band. */
const NameBlock: React.FC<{ player: WrappedPlayer; bottom: number; dim?: boolean; pos?: boolean }> = ({ player, bottom, dim, pos = true }) => {
  const { first, last } = splitName(player.name);
  const p = pos ? posShort(player.position) : '';
  return (
    <div className="hcw-name" data-dim={dim ? '' : undefined} style={{ top: bottom - 440, height: 440 }}>
      {p && (
        <span className="hcw-label hcw-pos hcw-a-cut" style={d(120)}>
          {p}
        </span>
      )}
      {first && (
        <span className="hcw-first hcw-a-cut" style={d(200)}>
          {first}
        </span>
      )}
      <FitText as="h1" className="hcw-sur hcw-a-cut" max={150} min={60} lines={2} lineHeight={0.86} style={d(280)}>
        {last || player.name}
      </FitText>
    </div>
  );
};

interface RowSpec {
  key: string;
  /** The row's club; null draws the empty roundel ("–"), undefined no roundel at all. */
  team?: WrappedTeam | null;
  title: string;
  amount: string;
  top?: boolean;
}

/** Bid rows ("Latest bids"): roundel, caps name, mono amount; the top row white, the rest muted. */
const Rows: React.FC<{ top: number; rows: RowSpec[]; label?: string; h?: number; delay?: number }> = ({ top, rows, label, h = 84, delay = 480 }) => (
  <div className="hcw-rows" style={{ top }}>
    {label && (
      <span className="hcw-label hcw-rows-label hcw-a-cut" style={d(delay - 60)}>
        {label}
      </span>
    )}
    {rows.map((r, i) => (
      <div key={r.key} className={i === 0 ? 'hcw-row hcw-a-drop' : 'hcw-row hcw-a-cut'} data-top={r.top ? '' : undefined} style={{ height: h, fontSize: Math.round(h * 0.5), ...d(delay + i * 90) }}>
        {r.team !== undefined && <Crest team={r.team} size={Math.round(h * 0.66)} />}
        <span className="hcw-row-name">{r.title}</span>
        <span className="hcw-row-amt">{r.amount}</span>
      </div>
    ))}
  </div>
);

interface CellSpec {
  key: string;
  label: string;
  value: string;
}

/** Purse-ribbon cells: surface, hairline dividers, a label over a Geist Mono figure. */
const Purses: React.FC<{ top: number; cells: CellSpec[]; h?: number; delay?: number }> = ({ top, cells, h = 156, delay = 520 }) =>
  cells.length ? (
    <div className="hcw-purses hcw-a-chase" style={{ top, height: h, gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))`, ...d(delay) }}>
      {cells.map(c => (
        <div key={c.key} className="hcw-purse">
          <span className="hcw-label">{c.label}</span>
          <FitText className="hcw-purse-tok" max={60} min={28} lines={1} lineHeight={1.1}>
            {c.value}
          </FitText>
        </div>
      ))}
    </div>
  ) : null;

/* ---------------------------------------------------------------- boards */

/** A live lot, frozen: photo + name above, the hero band in the club's colour, bid rows below. */
const PlayerBoard: React.FC<{
  player: WrappedPlayer;
  team: WrappedTeam | null;
  hero: HeroSpec;
  empty?: string;
  unsold?: boolean;
  rows?: RowSpec[];
  rowsLabel?: string;
}> = ({ player, team, hero, empty, unsold, rows, rowsLabel }) => {
  const band = unsold ? { bg: HC_LINE, ink: HC_MUTED } : bandOf(team);
  return (
    <>
      <Photo player={player} top={PHOTO_TOP} height={BAND_TOP - PHOTO_TOP} dim={unsold} />
      <NameBlock player={player} bottom={BAND_TOP - 22} dim={unsold} />
      <Band top={BAND_TOP} height={BAND_H} bg={band.bg} ink={band.ink}>
        <Hero {...hero} />
        <Leader team={unsold ? null : team} empty={empty} />
      </Band>
      {rows && rows.length > 0 && <Rows top={BELOW} rows={rows} label={rowsLabel} />}
    </>
  );
};

/** A club's board: its roundel where the photo stands, the band in its colour, purse cells below. */
const TeamBoard: React.FC<{ team: WrappedTeam; hero: HeroSpec; cells: CellSpec[]; frac?: number | null }> = ({ team, hero, cells, frac }) => {
  const band = bandOf(team);
  return (
    <>
      <div className="hcw-panel" style={{ top: 0, height: BAND_TOP }}>
        <Crest team={team} size={460} ring className="hcw-a-crest" style={{ position: 'absolute', left: 310, top: 400, ...d(120) }} />
      </div>
      <Band top={BAND_TOP} height={BAND_H} bg={band.bg} ink={band.ink} frac={frac}>
        <Hero {...hero} />
        <Leader team={team} />
      </Band>
      <Purses top={BELOW} cells={cells} />
    </>
  );
};

/* ---------------------------------------------------------------- the sold ceremony */

const FIELD_TOP = 24;
const SOLD_PHOTO_H = 940;
const PRICE_TOP = 1390;
const PRICE_H = 250;

/**
 * THE PICK IS IN, as a still: the club's colour fills the screen, its second colour across the
 * top, the player full width, "Sold to" + roundel + club, and the white price band.
 */
const Ceremony: React.FC<{ player: WrappedPlayer; team: WrappedTeam; price: number; side?: { label: string; value: string } }> = ({ player, team, price, side }) => {
  const band = bandOf(team);
  const { first, last } = splitName(player.name);
  const teamTop = FIELD_TOP + SOLD_PHOTO_H + 46;
  return (
    <div className="hcw-field hcw-a-rise" style={{ background: band.bg, color: band.ink }}>
      <div className="hcw-stripe hcw-a-chase" style={{ background: stripeOf(team), ...d(300) }} />
      <div className="hcw-sold-photo hcw-a-cut" style={{ top: FIELD_TOP, height: SOLD_PHOTO_H, ...d(380) }}>
        <Photo player={player} top={0} height={SOLD_PHOTO_H} full delay={380} />
        <div className="hcw-sold-name">
          {first && <span className="hcw-first">{first}</span>}
          <FitText as="h1" className="hcw-sur" max={140} min={60} lines={2} lineHeight={0.86}>
            {last || player.name}
          </FitText>
        </div>
      </div>
      <div className="hcw-sold-team" style={{ top: teamTop }}>
        <span className="hcw-sold-label hcw-a-cut" style={d(620)}>
          Sold to
        </span>
        <div className="hcw-sold-club">
          <Crest team={team} size={150} ring className="hcw-a-crest" style={d(620)} />
          <FitText as="p" className="hcw-sold-teamname hcw-a-cut" max={78} min={36} lines={2} lineHeight={0.92} style={d(680)}>
            {team.name}
          </FitText>
        </div>
      </div>
      <div className="hcw-price hcw-a-chase" style={{ top: PRICE_TOP, height: PRICE_H, ...d(800) }}>
        <div className="hcw-price-num">
          <BigNum value={num(price)} max={230} budget={side ? 600 : 760} className="hcw-a-pop" style={d(880)} />
          <span className="hcw-price-unit">TKN</span>
        </div>
        {side && (
          <div className="hcw-price-side hcw-a-cut" style={d(1080)}>
            <span className="hcw-label">{side.label}</span>
            <span className="hcw-price-side-num">{side.value}</span>
          </div>
        )}
      </div>
    </div>
  );
};

/* ---------------------------------------------------------------- rivalry: two bands */

const Derby: React.FC<{ r: NonNullable<WrappedStats['rivalry']> }> = ({ r }) => {
  const A = bandOf(r.a);
  const B = bandOf(r.b);
  const top = 760;
  const h = 300;
  const clubRow = (team: WrappedTeam) => (
    <div className="hcw-derby-club">
      <Crest team={team} size={150} ring />
      <FitText as="p" className="hcw-leader-name" max={76} min={34} lines={2} lineHeight={0.95}>
        {team.name}
      </FitText>
    </div>
  );
  return (
    <>
      <div className="hcw-abs" style={{ top: 380, height: 330, padding: `0 ${X}px`, display: 'flex', alignItems: 'flex-end' }}>
        <Hero value={num(r.lots)} unit={r.lots === 1 ? 'Lot' : 'Lots'} label="Head to head" max={300} delay={120} />
      </div>
      <Band top={top} height={h} bg={A.bg} ink={A.ink} delay={200}>
        {clubRow(r.a)}
      </Band>
      <Band top={top + h} height={h} bg={B.bg} ink={B.ink} delay={380}>
        {clubRow(r.b)}
      </Band>
      <span className="hcw-tag hcw-a-cut" style={{ top: top + h, ...d(640) }}>
        Outbid
      </span>
      <Rows top={top + 2 * h + 40} rows={[{ key: 'between', title: 'Bids between them', amount: num(r.bidsBetween), top: true }]} delay={700} />
    </>
  );
};

/* ---------------------------------------------------------------- squads: the bid rows as a table */

const Table: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const rows = stats.squads.slice(0, 12);
  const top = 400;
  const rowH = Math.max(72, Math.min(124, Math.floor((1636 - top) / Math.max(1, rows.length))));
  const fs = Math.min(42, Math.round(rowH * 0.38));
  const amtW = Math.max(150, Math.ceil(Math.max(...rows.map(r => num(r.spent).length)) * fs * 0.62) + 8);
  const cols = `${Math.round(rowH * 0.64)}px minmax(0, 1fr) 128px ${amtW}px`;
  return (
    <div className="hcw-table" style={{ top: top - 50 }}>
      <div className="hcw-trow hcw-th hcw-a-cut" style={{ gridTemplateColumns: cols, ...d(120) }}>
        <span />
        <span className="hcw-label">Club</span>
        <span className="hcw-label">Signed</span>
        <span className="hcw-label">Spent</span>
      </div>
      {rows.map((sq, i) => {
        const lead = i === 0;
        const b = bandOf(sq.team);
        return (
          <div
            key={sq.team.id}
            className={lead ? 'hcw-trow hcw-a-chase' : 'hcw-trow hcw-a-cut'}
            data-lead={lead ? '' : undefined}
            style={{ height: rowH, fontSize: fs, gridTemplateColumns: cols, ...(lead ? { background: b.bg, color: b.ink } : null), ...d(200 + i * 70) }}
          >
            <Crest team={sq.team} size={Math.round(rowH * 0.64)} ring={lead} />
            <span className="hcw-trow-name">{sq.team.name}</span>
            <span className="hcw-trow-n">{num(sq.signings)}</span>
            <span className="hcw-trow-amt">{num(sq.spent)}</span>
          </div>
        );
      })}
    </div>
  );
};

/* ---------------------------------------------------------------- intro / outro: the idle board */

const ClubCells: React.FC<{ stats: WrappedStats; top: number }> = ({ stats, top }) => {
  const teams = stats.squads.map(s => s.team);
  if (!teams.length) return null;
  const cols = teams.length <= 4 ? teams.length : teams.length <= 8 ? 4 : 5;
  const shown = teams.slice(0, cols * 2);
  return (
    <div className="hcw-purses hcw-clubs hcw-a-chase" style={{ top, gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridAutoRows: 92, ...d(520) }}>
      {shown.map(t => (
        <div key={t.id} className="hcw-purse hcw-purse-crest">
          <Crest team={t} size={60} />
        </div>
      ))}
    </div>
  );
};

/** The board before the first lot: tournament roundel where the photo goes, its name, the band. */
const TournamentPanel: React.FC<{ stats: WrappedStats; label: string }> = ({ stats, label }) => (
  <>
    <div className="hcw-panel" style={{ top: 0, height: BAND_TOP }}>
      <span className="hcw-a-crest" style={{ position: 'absolute', left: 380, top: 350, ...d(120) }}>
        <TournamentCrest name={stats.tournament.name} logoUrl={stats.tournament.logoUrl} size={320} />
      </span>
    </div>
    <div className="hcw-name" style={{ top: BAND_TOP - 22 - 360, height: 360 }}>
      <span className="hcw-label hcw-pos hcw-a-cut" style={d(160)}>
        {label}
      </span>
      <FitText as="h1" className="hcw-sur hcw-a-cut" max={124} min={56} lines={2} lineHeight={0.88} style={d(240)}>
        {stats.tournament.name}
      </FitText>
    </div>
  </>
);

const Intro: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const t = stats.totals;
  const sold = `${plural(t.playersSold, 'player')} sold${t.durationMin != null && t.durationMin > 0 ? ` in ${fmtMinutes(t.durationMin)}` : ''}`;
  return (
    <>
      <TournamentPanel stats={stats} label={dateLabel(stats.tournament.date) ?? 'The auction'} />
      <Band top={BAND_TOP} height={BAND_H} bg={HC_S2} ink="#FFFFFF">
        <Hero value={num(t.bids)} unit={t.bids === 1 ? 'Bid' : 'Bids'} label="In the room" />
        <Leader team={null} empty={sold} max={58} />
      </Band>
      <ClubCells stats={stats} top={BELOW} />
    </>
  );
};

const Outro: React.FC<{ stats: WrappedStats; shareUrl: string }> = ({ stats, shareUrl }) => {
  const t = stats.totals;
  const url = shareUrl.replace(/^https?:\/\//, '');
  const priceTop = BAND_TOP;
  const rowsTop = priceTop + 260 + 30;
  const rows: RowSpec[] = [
    { key: 'bids', title: 'Bids', amount: num(t.bids), top: true },
    ...(t.averagePrice != null && Number.isFinite(t.averagePrice) ? [{ key: 'avg', title: 'Average price', amount: num(t.averagePrice) }] : []),
  ];
  return (
    <>
      <TournamentPanel stats={stats} label="Auction complete" />
      <div className="hcw-price hcw-a-chase" style={{ top: priceTop, height: 260, ...d(80) }}>
        <div className="hcw-price-num">
          <BigNum value={num(t.spent)} max={230} budget={600} className="hcw-a-pop" style={d(200)} />
          <span className="hcw-price-unit">TKN</span>
        </div>
        <div className="hcw-price-side hcw-a-cut" style={d(380)}>
          <span className="hcw-label">{t.playersSold === 1 ? 'Player' : 'Players'}</span>
          <span className="hcw-price-side-num">{num(t.playersSold)}</span>
        </div>
      </div>
      <Rows top={rowsTop} rows={rows} delay={460} />
      {url && (
        <div className="hcw-share hcw-a-cut" style={{ top: rowsTop + rows.length * 84 + 30, ...d(700) }}>
          <span className="hcw-label">See yours</span>
          <FitText as="p" className="hcw-share-url" max={40} min={22} lines={1} lineHeight={1.2}>
            {url}
          </FitText>
        </div>
      )}
    </>
  );
};

function dateLabel(date: string | null): string | null {
  if (!date) return null;
  const t = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(t.getTime())) return null;
  return t.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/* ---------------------------------------------------------------- summary: the whole board */

/**
 * Full-time stats on one board: the totals as purse cells, every headline stat as a bid row
 * (the first one lit in its club's colour like the leading purse), the squads as the purse grid.
 */
const Summary: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const totals = summaryTotals(stats);
  const cells = summaryCells(stats);
  const roomy = cells.length <= 4;
  const { rows: squads, more } = summarySquads(stats, 8);
  const rowH = roomy ? 124 : cells.length > 6 ? 72 : 90;
  const statsTop = 600;
  const gridTop = statsTop + cells.length * rowH + (cells.length ? 84 : 0);
  const sqCols = squads.length + (more ? 1 : 0) > 1 ? 2 : 1;
  const sqH = roomy ? 84 : 72;
  const longest = Math.max(0, ...squads.map(r => num(r.spent).length));
  const sqFs = longest >= 8 ? 24 : longest >= 6 ? 26 : 30;
  return (
    <div className="hcw-sum" data-roomy={roomy ? '1' : '0'}>
      <div className="hcw-abs" style={{ top: 330, height: 90, padding: `0 ${X}px`, display: 'flex', alignItems: 'flex-end' }}>
        <FitText as="h1" className="hcw-sur hcw-a-cut" max={76} min={40} lines={1} lineHeight={1} style={d(80)}>
          {stats.tournament.name}
        </FitText>
      </div>
      <div className="hcw-purses hcw-a-chase" style={{ top: 448, height: 124, gridTemplateColumns: `repeat(${totals.length}, minmax(0, 1fr))`, ...d(140) }}>
        {totals.map(t => (
          <div key={t.key} className="hcw-purse">
            <span className="hcw-label">{t.label}</span>
            <FitText className="hcw-purse-tok" max={50} min={24} lines={1} lineHeight={1.1}>
              {t.value}
            </FitText>
          </div>
        ))}
      </div>
      {cells.length > 0 && (
        <div className="hcw-sum-stats" style={{ top: statsTop }}>
          {cells.map((c, i) => {
            const lead = i === 0 && !!c.team;
            const b = bandOf(c.team);
            return (
              <div
                key={c.key}
                className={lead ? 'hcw-sum-stat hcw-a-chase' : 'hcw-sum-stat hcw-a-cut'}
                data-lead={lead ? '' : undefined}
                style={{ height: rowH, ...(lead ? { background: b.bg, color: b.ink } : null), ...d(240 + i * 60) }}
              >
                <Crest team={c.team} size={Math.round(rowH * (roomy ? 0.6 : 0.66))} ring={lead} />
                <span className="hcw-sum-txt">
                  <span className="hcw-label hcw-sum-l">{c.label}</span>
                  <span className="hcw-sum-d">{c.detail}</span>
                </span>
                <span className="hcw-sum-v">{c.value}</span>
              </div>
            );
          })}
        </div>
      )}
      {squads.length > 0 && (
        <>
          <span className="hcw-label hcw-sum-gl hcw-a-cut" style={{ top: gridTop - 46, ...d(760) }}>
            Squads · spent · signed
          </span>
          <div className="hcw-purses hcw-sum-grid hcw-a-chase" style={{ top: gridTop, gridTemplateColumns: `repeat(${sqCols}, minmax(0, 1fr))`, gridAutoRows: sqH, ...d(800) }}>
            {squads.map(r => (
              <div key={r.team.id} className="hcw-purse hcw-sum-sq">
                <Crest team={r.team} size={Math.round(sqH * 0.56)} />
                <span className="hcw-sum-sq-name">{r.team.name}</span>
                <span className="hcw-sum-sq-tok" style={{ fontSize: sqFs }}>{num(r.spent)}</span>
                <span className="hcw-sum-sq-n">{num(r.signings)}</span>
              </div>
            ))}
            {more > 0 && (
              <div className="hcw-purse hcw-sum-sq hcw-sum-more">
                <span className="hcw-label">
                  + {more} more {more === 1 ? 'club' : 'clubs'}
                </span>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};

/* ---------------------------------------------------------------- empty: the unsold band */

const Blank: React.FC = () => (
  <Band top={BAND_TOP - 200} height={BAND_H} bg={HC_LINE} ink={HC_MUTED}>
    <span className="hcw-blank">Not this time</span>
  </Band>
);

/* ---------------------------------------------------------------- slide */

function body(kind: WrappedSlideKind, s: WrappedStats, shareUrl: string): React.ReactNode {
  switch (kind) {
    case 'intro':
      return <Intro stats={s} />;
    case 'outro':
      return <Outro stats={s} shareUrl={shareUrl} />;
    case 'squads':
      return s.squads.length ? <Table stats={s} /> : <Blank />;
    case 'rivalry':
      return s.rivalry ? <Derby r={s.rivalry} /> : <Blank />;
    case 'summary':
      return <Summary stats={s} />;
    case 'topSigning': {
      const x = s.topSigning;
      if (!x) return <Blank />;
      return <Ceremony player={x.player} team={x.team} price={x.price} side={x.bids > 0 ? { label: x.bids === 1 ? 'Bid' : 'Bids', value: num(x.bids) } : undefined} />;
    }
    case 'mostCompetitive': {
      const x = s.mostCompetitive;
      if (!x) return <Blank />;
      const rows: RowSpec[] = [];
      if (x.price != null) rows.push({ key: 'sold', team: x.team, title: x.team ? 'Sold' : 'Final bid', amount: num(x.price), top: true });
      if (x.startPrice != null) rows.push({ key: 'open', team: null, title: 'Opening bid', amount: num(x.startPrice) });
      return (
        <PlayerBoard
          player={x.player}
          team={x.team}
          unsold={!x.team}
          hero={{ value: num(x.bids), unit: x.bids === 1 ? 'Bid' : 'Bids', label: plural(x.clubs, 'club') }}
          empty="Went unsold"
          rows={rows}
        />
      );
    }
    case 'biggestSpender': {
      const x = s.biggestSpender;
      if (!x) return <Blank />;
      const cells: CellSpec[] = [{ key: 'signings', label: x.signings === 1 ? 'Signing' : 'Signings', value: num(x.signings) }];
      if (x.purse != null) cells.push({ key: 'purse', label: 'Purse', value: num(x.purse) });
      if (x.share != null) cells.push({ key: 'share', label: 'Of all spend', value: `${Math.round(x.share * 100)}%` });
      return <TeamBoard team={x.team} hero={{ value: num(x.spent), unit: 'TKN', label: 'Spent' }} cells={cells} frac={x.purse ? x.spent / x.purse : null} />;
    }
    case 'mostActive': {
      const x = s.mostActive;
      if (!x) return <Blank />;
      return (
        <TeamBoard
          team={x.team}
          hero={{ value: num(x.bids), unit: x.bids === 1 ? 'Bid' : 'Bids', label: 'Placed' }}
          cells={[
            { key: 'lots', label: x.lotsBidOn === 1 ? 'Lot bid on' : 'Lots bid on', value: num(x.lotsBidOn) },
            ...(x.lotsBidOn > 0 ? [{ key: 'per', label: 'Bids a lot', value: (x.bids / x.lotsBidOn).toFixed(1).replace(/\.0$/, '') }] : []),
          ]}
        />
      );
    }
    case 'bargain': {
      const x = s.bargain;
      if (!x) return <Blank />;
      const avg = s.totals.averagePrice;
      return (
        <PlayerBoard
          player={x.player}
          team={x.team}
          hero={{ value: num(x.price), unit: 'TKN', label: 'Sold for' }}
          rows={avg != null && Number.isFinite(avg) && avg > x.price ? [{ key: 'avg', title: 'Average price', amount: num(avg) }] : undefined}
        />
      );
    }
    case 'biggestJump': {
      const x = s.biggestJump;
      if (!x) return <Blank />;
      return (
        <PlayerBoard
          player={x.player}
          team={x.team}
          hero={{ value: `+${num(x.to - x.from)}`, unit: 'TKN', label: 'One bid' }}
          rows={[
            { key: 'to', team: x.team, title: x.team.name, amount: num(x.to), top: true },
            { key: 'from', team: null, title: 'Bid before', amount: num(x.from) },
          ]}
        />
      );
    }
    case 'longestLot': {
      const x = s.longestLot;
      if (x) {
        return <PlayerBoard player={x.player} team={x.team} unsold={!x.team} hero={{ value: clock(x.seconds), timer: true, label: 'First bid to last' }} empty="Went unsold" />;
      }
      const q = s.quickestSale;
      if (!q) return <Blank />;
      return (
        <PlayerBoard
          player={q.player}
          team={q.team}
          hero={{ value: clock(q.seconds), timer: true, warn: true, label: 'First bid to sold' }}
          rows={[{ key: 'price', team: q.team, title: 'Sold', amount: num(q.price), top: true }]}
        />
      );
    }
    default:
      return null;
  }
}

function kickerFor(kind: WrappedSlideKind, s: WrappedStats): string {
  if (kind === 'longestLot' && !s.longestLot && s.quickestSale) return 'Quickest sale';
  return KICKER[kind];
}

export const HomeColoursWrappedSlide: React.FC<WrappedSlideProps> = ({ kind, stats, index, count, still, shareUrl }) => (
  <div className="hcw" data-still={still ? '1' : '0'} data-kind={kind}>
    {body(kind, stats, shareUrl)}
    <header className="hcw-head hcw-a-cut" style={d(0)}>
      <span className="hcw-word">T</span>
      <span className="hcw-kicker">{kickerFor(kind, stats)}</span>
      <span className="hcw-label hcw-mark">
        {pad2(index + 1)}/{pad2(count)}
      </span>
    </header>
  </div>
);
