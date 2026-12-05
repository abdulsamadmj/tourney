import React from 'react';
import type { WrappedPlayer, WrappedSlideProps, WrappedStats, WrappedTeam } from '../../../wrapped/contract';
import { fillOf, inkOn } from '../shared';
import { Badge, Bars, HereWeGo, Photo, Plate, Ticker } from './parts';
import { dateLabel, duration, fitPx, num, percent, plural, splitName, teamColours } from './format';
import { summaryCells, summarySquads, summaryTotals } from '../../../wrapped/slides';
import './wrapped.css';

/**
 * Deadline Day Wrapped: the auction told as transfer-deadline night on a news channel. Every
 * slide is a breaking-news card: BREAKING plate + story tag, one sheared photo or crest panel,
 * the name, ONE hero number on the volt plate, a white strap with the punch line, and the ticker.
 * The clock reads 00:00 on the intro (the window has shut) and HERE WE GO lands on the big deals.
 *
 * Fixed 1080 x 1920; all copy sits inside the Instagram safe area (top 250, bottom 280). Motion is
 * CSS entrance keyframes only, switched off by `still` (data-still) for the PNG export.
 */
export const DeadlineWrappedSlide: React.FC<WrappedSlideProps> = props => {
  const { stats, still, index, count, kind } = props;
  return (
    <div className="ddw" data-still={still ? '' : undefined} data-kind={kind} data-wrapped-slide="">
      <Bars />
      <div className="ddw-safe">
        <header className="ddw-head ddw-a-wipe" style={d(0)}>
          <Plate tone="hot" className="ddw-head-tag">
            <i className="ddw-dot" />
            <span className="ddw-label">Breaking</span>
          </Plate>
          <Plate tone="white" className="ddw-head-tag">
            <span className="ddw-label">{kind === 'longestLot' && !stats.longestLot ? 'Quickest deal' : KICKER[kind]}</span>
          </Plate>
          <span className="ddw-count ddw-mono">
            {pad(index + 1)}
            <small>/{pad(count)}</small>
          </span>
        </header>
        <main className="ddw-body">
          <Body {...props} />
        </main>
        <Ticker text={tickerText(stats)} still={still} />
      </div>
    </div>
  );
};

const KICKER: Record<WrappedSlideProps['kind'], string> = {
  intro: 'Auction wrapped',
  topSigning: 'Record signing',
  mostCompetitive: 'Bidding war',
  biggestSpender: 'Biggest spenders',
  mostActive: 'Busiest phones',
  rivalry: 'The rivalry',
  bargain: 'Steal of the window',
  biggestJump: 'Statement bid',
  longestLot: 'Longest saga',
  squads: 'Window board',
  outro: 'Window closed',
  summary: 'Window in numbers',
};

const pad = (n: number) => String(Math.max(0, n)).padStart(2, '0');
/** Entrance delay (ms) for the CSS keyframes. */
const d = (ms: number): React.CSSProperties => ({ ['--d' as string]: `${ms}ms` });

function tickerText(s: WrappedStats): string {
  const t = s.totals;
  return [s.tournament.name, 'Auction wrapped', plural(t.playersSold, 'deal') + ' done', t.bids > 0 ? plural(t.bids, 'bid') : null, `${num(t.spent)} TKN spent`]
    .filter(Boolean)
    .join('  ·  ');
}

/* ------------------------------------------------------------------ building blocks */

/** The volt hero plate: small stacked label, the number, the unit. */
const Hero: React.FC<{ label: string; value: string; unit?: string; max?: number; delay?: number; tone?: 'volt' | 'white' | 'hot' }> = ({
  label,
  value,
  unit,
  max = 230,
  delay = 260,
  tone = 'volt',
}) => {
  const size = fitPx(value, max, unit ? 560 : 640, 0.5, 80);
  return (
    <div className="ddw-hero ddw-a-wipe" style={d(delay)}>
      <Plate tone={tone} className="ddw-hero-plate">
        <span className="ddw-hero-label ddw-label">{label}</span>
        <span className="ddw-hero-num ddw-display" style={{ fontSize: size }}>
          {value}
        </span>
        {unit && <span className="ddw-hero-unit ddw-display">{unit}</span>}
      </Plate>
    </div>
  );
};

/** The white strap: the punch line, optionally with a crest chip. */
const Strap: React.FC<{ text: string; delay?: number; tag?: string; tagTone?: 'volt' | 'hot' }> = ({ text, delay = 420, tag, tagTone = 'volt' }) => (
  <div className="ddw-strap ddw-a-wipe" style={d(delay)}>
    {tag && (
      <Plate tone={tagTone} className="ddw-strap-tag">
        <span className="ddw-display">{tag}</span>
      </Plate>
    )}
    <Plate tone="white" className="ddw-strap-plate">
      <span className="ddw-strap-text ddw-display" style={{ fontSize: fitPx(text, 58, tag ? 900 - 52 - tag.length * 25 - 60 : 840, 0.37, 30) }}>
        {text}
      </span>
    </Plate>
  </div>
);

const Name: React.FC<{ player: WrappedPlayer; delay?: number }> = ({ player, delay = 160 }) => {
  const { first, last } = splitName(player.name);
  return (
    <div className="ddw-name ddw-a-wipe" style={d(delay)}>
      {first && <span className="ddw-name-first ddw-display">{first}</span>}
      <span className="ddw-name-last ddw-display" style={{ fontSize: fitPx(last, 172, 930, 0.44, 72) }}>
        {last}
      </span>
    </div>
  );
};

/** Photo in a sheared team-colour frame, crest and team name in the side column. */
const PlayerPanel: React.FC<{ player: WrappedPlayer; team: WrappedTeam | null; side: string; stamp?: boolean }> = ({ player, team, side, stamp }) => {
  const fill = fillOf(teamColours(team));
  return (
    <div className="ddw-pp">
      <div className="ddw-pp-frame ddw-a-rise" style={{ ...d(60), ['--t-fill' as string]: fill }}>
        <div className="ddw-pp-in">
          <Photo player={player} team={team} />
        </div>
      </div>
      <div className="ddw-pp-side">
        <Badge team={team} size={220} className="ddw-a-slam" style={d(240)} />
        <span className="ddw-pp-sidelabel ddw-label ddw-a-wipe" style={d(320)}>
          {side}
        </span>
        <span className="ddw-pp-team ddw-display ddw-a-wipe" style={{ ...d(360), fontSize: fitPx(longestWord(team?.name ?? 'Unsold'), 64, 260, 0.46, 34) }}>
          {team?.name ?? 'Unsold'}
        </span>
      </div>
      {stamp && <HereWeGo className="ddw-pp-stamp ddw-a-stamp" size={92} />}
    </div>
  );
};

const longestWord = (s: string) => s.split(/\s+/).reduce((a, b) => (b.length > a.length ? b : a), '');

/** A club's crest on a big sheared panel of its colour. */
const ClubPanel: React.FC<{ team: WrappedTeam }> = ({ team }) => {
  const c = teamColours(team);
  const fill = fillOf(c);
  return (
    <div className="ddw-cp ddw-a-rise" style={{ ...d(60), ['--t-fill' as string]: fill, ['--t-2' as string]: c.secondary_color, color: inkOn(fill) }}>
      <div className="ddw-cp-stripes" />
      <Badge team={team} size={430} className="ddw-cp-badge ddw-a-slam" style={d(220)} />
    </div>
  );
};

const TeamName: React.FC<{ team: WrappedTeam; delay?: number }> = ({ team, delay = 160 }) => (
  <div className="ddw-name ddw-a-wipe" style={d(delay)}>
    <span className="ddw-name-last ddw-display" style={{ fontSize: fitPx(team.name, 170, 930, 0.44, 64) }}>
      {team.name}
    </span>
  </div>
);

/* ------------------------------------------------------------------ slides */

const Body: React.FC<WrappedSlideProps> = ({ kind, stats, shareUrl }) => {
  const t = stats.totals;
  switch (kind) {
    case 'intro': {
      const date = dateLabel(stats.tournament.date);
      return (
        <div className="ddw-col ddw-intro">
          <div className="ddw-clock ddw-a-slam" style={d(80)}>
            <span className="ddw-clock-tag ddw-label">Deadline</span>
            <span className="ddw-clock-digits ddw-mono">00:00</span>
          </div>
          <div className="ddw-intro-closed ddw-a-wipe" style={d(200)}>
            <span className="ddw-display">The window</span>
            <span className="ddw-display ddw-volt">has shut</span>
          </div>
          <div className="ddw-intro-t ddw-a-wipe" style={d(300)}>
            {stats.tournament.logoUrl && <Badge team={{ id: stats.tournament.id, name: stats.tournament.name, logoUrl: stats.tournament.logoUrl, primary: null, secondary: null }} size={120} />}
            <div className="ddw-intro-tname">
              <span className="ddw-display" style={{ fontSize: fitPx(stats.tournament.name, 96, stats.tournament.logoUrl ? 760 : 930, 0.44, 44) }}>
                {stats.tournament.name}
              </span>
              {date && <span className="ddw-label ddw-muted">{date}</span>}
            </div>
          </div>
          <Hero label="Deals done" value={num(t.playersSold)} delay={380} />
          <Strap
            delay={480}
            text={[t.bids > 0 ? plural(t.bids, 'bid') : null, `${num(t.spent)} TKN spent`, t.durationMin != null ? `${num(t.durationMin)} min` : null].filter(Boolean).join(' · ')}
          />
        </div>
      );
    }
    case 'topSigning': {
      const s = stats.topSigning!;
      return (
        <div className="ddw-col">
          <PlayerPanel player={s.player} team={s.team} side="Joins" stamp />
          <Name player={s.player} />
          <Hero label="Record fee" value={num(s.price)} unit="TKN" />
          <Strap tag="Done deal" text={s.bids > 1 ? `Nobody paid more. ${plural(s.bids, 'bid')} to land him.` : 'Nobody paid more all window.'} />
        </div>
      );
    }
    case 'mostCompetitive': {
      const s = stats.mostCompetitive!;
      const sold = s.team != null && s.price != null;
      return (
        <div className="ddw-col">
          <PlayerPanel player={s.player} team={s.team} side={sold ? 'Won by' : 'No deal'} />
          <Name player={s.player} />
          <Hero label="On one player" value={num(s.bids)} unit={s.bids === 1 ? 'BID' : 'BIDS'} />
          <Strap
            tag={sold ? 'Done deal' : 'Collapsed'}
            tagTone={sold ? 'volt' : 'hot'}
            text={sold ? `${num(s.clubs)} clubs fought. Sold for ${num(s.price!)} TKN.` : `${num(s.clubs)} clubs fought. Nobody landed him.`}
          />
        </div>
      );
    }
    case 'biggestSpender': {
      const s = stats.biggestSpender!;
      const pct = percent(s.share);
      return (
        <div className="ddw-col">
          <ClubPanel team={s.team} />
          <TeamName team={s.team} />
          <Hero label="Total spent" value={num(s.spent)} unit="TKN" />
          <Strap
            text={pct != null ? `${plural(s.signings, 'signing')}. ${pct}% of all the money spent.` : `${plural(s.signings, 'signing')}. The chequebook never closed.`}
            tag="Splashed"
          />
        </div>
      );
    }
    case 'mostActive': {
      const s = stats.mostActive!;
      return (
        <div className="ddw-col">
          <ClubPanel team={s.team} />
          <TeamName team={s.team} />
          <Hero label="Bids placed" value={num(s.bids)} unit={s.bids === 1 ? 'BID' : 'BIDS'} />
          <Strap tag="Hotline" text={`In for ${plural(s.lotsBidOn, 'player')}. Never hung up.`} />
        </div>
      );
    }
    case 'rivalry': {
      const s = stats.rivalry!;
      return (
        <div className="ddw-col">
          <div className="ddw-rv">
            {[s.a, s.b].map((team, i) => {
              const c = teamColours(team);
              const fill = fillOf(c);
              return (
                <div key={team.id + i} className="ddw-rv-side ddw-a-rise" style={{ ...d(60 + i * 120), ['--t-fill' as string]: fill, color: inkOn(fill) }}>
                  <div className="ddw-rv-panel">
                    <Badge team={team} size={300} wide={1.1} className="ddw-a-slam" style={d(240 + i * 120)} />
                  </div>
                  <span className="ddw-rv-name ddw-display" style={{ fontSize: fitPx(longestWord(team.name), 84, 420, 0.44, 40) }}>
                    {team.name}
                  </span>
                </div>
              );
            })}
            <Plate tone="volt" className="ddw-rv-vs ddw-a-stamp">
              <span className="ddw-display">VS</span>
            </Plate>
          </div>
          <Hero label="Players fought over" value={num(s.lots)} delay={360} />
          <Strap tag="Head to head" tagTone="hot" text={`${plural(s.bidsBetween, 'bid')} traded between them.`} delay={460} />
        </div>
      );
    }
    case 'bargain': {
      const s = stats.bargain!;
      return (
        <div className="ddw-col">
          <PlayerPanel player={s.player} team={s.team} side="Joins" />
          <Name player={s.player} />
          <Hero label="Snapped up for" value={num(s.price)} unit="TKN" />
          <Strap tag="Steal" text={`Cheapest deal of the window.`} />
        </div>
      );
    }
    case 'biggestJump': {
      const s = stats.biggestJump!;
      return (
        <div className="ddw-col">
          <PlayerPanel player={s.player} team={s.team} side="Raise by" />
          <Name player={s.player} />
          <Hero label="One raise" value={`+${num(s.to - s.from)}`} unit="TKN" />
          <Strap tag="Statement" text={`${num(s.from)} to ${num(s.to)} in a single bid.`} />
        </div>
      );
    }
    case 'longestLot': {
      const s = stats.longestLot;
      const q = stats.quickestSale;
      if (!s) {
        // Only the quickest sale is known: tell that one instead.
        const [qv, qu] = duration(q!.seconds);
        return (
          <div className="ddw-col">
            <PlayerPanel player={q!.player} team={q!.team} side="Joins" stamp />
            <Name player={q!.player} />
            <Hero label="Done and dusted in" value={qv} unit={qu} />
            <Strap tag="Done deal" text={`Quickest deal of the window. ${num(q!.price)} TKN.`} />
          </div>
        );
      }
      const [v, u] = duration(s.seconds);
      return (
        <div className="ddw-col">
          <PlayerPanel player={s.player} team={s.team} side={s.team ? 'Finally joins' : 'No deal'} />
          <Name player={s.player} />
          <Hero label="On the clock" value={v} unit={u} />
          <Strap
            tag={s.team ? 'Done deal' : 'Collapsed'}
            tagTone={s.team ? 'volt' : 'hot'}
            text={q && q.player.id !== s.player.id ? `Quickest deal: ${q.player.name}, ${duration(q.seconds).join(' ').toLowerCase()}.` : s.team ? 'The saga is finally over.' : 'The saga ended with no deal.'}
          />
        </div>
      );
    }
    case 'squads':
      return <Board stats={stats} />;
    case 'summary':
      return <StatSheet stats={stats} />;
    case 'outro': {
      const url = shareUrl.replace(/^https?:\/\//, '');
      return (
        <div className="ddw-col ddw-outro">
          <div className="ddw-outro-words">
            <div className="ddw-outro-word ddw-a-wipe" style={d(80)}>
              <span className="ddw-display">That's the</span>
              <span className="ddw-display">window</span>
              <span className="ddw-display ddw-volt">shut</span>
            </div>
            <HereWeGo className="ddw-outro-stamp ddw-a-stamp" size={104} />
          </div>
          <Hero label="Spent in total" value={num(t.spent)} unit="TKN" delay={360} />
          <Strap tag="Yours" text={`See it all at ${url}`} delay={460} />
        </div>
      );
    }
  }
};

/** The window board: every club's haul as a row of the transfer board, most spent first. */
const Board: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const MAX = 10;
  const rows = stats.squads.slice(0, MAX);
  const more = stats.squads.length - rows.length;
  const h = Math.min(116, Math.floor((990 - (more ? 50 : 0)) / Math.max(1, rows.length)) - 12);
  /** Width left for the club name once rank, crest, signings and spend (all sized in em of h) are set. */
  const nameBox = 900 - 4.7 * h;
  return (
    <div className="ddw-col ddw-board" data-few={rows.length <= 4 ? '' : undefined}>
      <div className="ddw-board-title ddw-a-wipe" style={d(60)}>
        <span className="ddw-display">Who signed what</span>
        <span className="ddw-label ddw-muted">Spent, TKN</span>
      </div>
      <div className="ddw-board-rows">
        {rows.map((r, i) => (
          <div key={r.team.id + i} className="ddw-row ddw-a-wipe" data-top={i === 0 ? '' : undefined} style={{ ...d(120 + i * 60), height: h, fontSize: h }}>
            <Plate tone={i === 0 ? 'volt' : 'navy'} className="ddw-row-plate">
              <span className="ddw-row-rank ddw-mono">{pad(i + 1)}</span>
              <Badge team={r.team} size={Math.round(h * 0.62)} className="ddw-row-badge" />
              <span className="ddw-row-name ddw-display" style={{ fontSize: Math.min(h * 0.52, fitPx(r.team.name, 999, nameBox, 0.43, 20)) }}>
                {r.team.name}
              </span>
              <span className="ddw-row-in ddw-display">
                {r.signings}
                <small>in</small>
              </span>
              <span className="ddw-row-spent ddw-mono">{num(r.spent)}</span>
            </Plate>
          </div>
        ))}
        {more > 0 && <div className="ddw-board-more ddw-label ddw-muted">+ {plural(more, 'more club')}</div>}
      </div>
    </div>
  );
};

/** "480 TKN" -> ["480", "TKN"]; "+130" / "2:22" stay whole (the unit is set smaller, the number as given). */
const splitUnit = (v: string): [string, string | null] => {
  const m = /^(.*\S)\s+([A-Za-z]+)$/.exec(v);
  return m ? [m[1], m[2]] : [v, null];
};

/**
 * The stat sheet: the whole window on one broadcast graphic. A strip of total plates (the first on
 * volt), the nine headline stats as sheared plates with a club-colour edge (the record signing on
 * volt), then the window board shrunk to a compact table. The table gets whatever height the grid
 * leaves (summarySquads counts the "+N more" line), so 9 stats and 8 clubs fit in the 1200px body.
 */
const StatSheet: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const totals = summaryTotals(stats);
  const cells = summaryCells(stats);
  const roomy = cells.length <= 4;
  const cols = roomy ? 2 : 3;
  const cellH = roomy ? 236 : 188;
  const gridRows = Math.ceil(cells.length / cols);
  const gridH = gridRows ? gridRows * cellH + (gridRows - 1) * 12 : 0;
  // With a short grid there is room for the board-style title (~140px with its gap).
  const titled = gridRows <= 2;
  // body 1200 = [title 140] + totals 112 + gaps 22 + grid + table head 40 + lines at a 50px pitch
  const budget = 1200 - (titled ? 140 : 0) - 112 - 22 - (gridH ? gridH + 22 : 0) - 40;
  const { rows, more } = summarySquads(stats, Math.max(2, Math.min(12, Math.floor((budget + 6) / 50))));
  const cellW = (936 - (cols - 1) * 14) / cols - 56;
  const totW = (936 - (totals.length - 1) * 12) / Math.max(1, totals.length) - 44;
  return (
    <div className="ddw-col ddw-sum" data-roomy={roomy ? '' : undefined}>
      {titled && (
        <div className="ddw-board-title ddw-a-wipe" style={d(30)}>
          <span className="ddw-display">The whole window</span>
          <span className="ddw-label ddw-muted">All the stats</span>
        </div>
      )}
      <div className="ddw-sum-totals ddw-a-wipe" style={d(60)}>
        {totals.map((t, i) => (
          <Plate key={t.key} tone={i === 0 ? 'volt' : 'navy'} className="ddw-sum-total">
            <span className="ddw-sum-total-n ddw-display" style={{ fontSize: fitPx(t.value, 66, totW, 0.42, 34) }}>
              {t.value}
            </span>
            <span className="ddw-label">{t.label}</span>
          </Plate>
        ))}
      </div>
      {cells.length > 0 && (
        <div className="ddw-sum-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {cells.map((c, i) => {
            const [n, unit] = splitUnit(c.value);
            const size = fitPx(c.value, roomy ? 104 : 74, cellW, 0.4, 40);
            return (
              <Plate
                key={c.key}
                tone={c.key === 'topSigning' ? 'volt' : 'navy'}
                className="ddw-sum-cell ddw-a-wipe"
                style={{ ...d(140 + i * 50), height: cellH, ['--t-fill' as string]: fillOf(teamColours(c.team)) }}
              >
                <span className="ddw-sum-cell-l ddw-label">{c.label}</span>
                <span className="ddw-sum-cell-n ddw-display" style={{ fontSize: size }}>
                  {n}
                  {unit && <small>{unit}</small>}
                </span>
                <span className="ddw-sum-cell-d">{c.detail}</span>
              </Plate>
            );
          })}
        </div>
      )}
      {rows.length > 0 && (
        <div className="ddw-sum-table ddw-a-wipe" style={d(620)}>
          <div className="ddw-sum-th ddw-label ddw-muted">
            <span className="ddw-sum-club">Club</span>
            <span className="ddw-sum-in">In</span>
            <span className="ddw-sum-spent">Spent</span>
            <span className="ddw-sum-buy">Top buy</span>
          </div>
          {rows.map((r, i) => (
            <Plate key={r.team.id + i} tone={i === 0 ? 'volt' : 'navy'} className="ddw-sum-tr">
              <span className="ddw-sum-rank ddw-mono">{pad(i + 1)}</span>
              <Badge team={r.team} size={30} className="ddw-sum-badge" />
              <span className="ddw-sum-club ddw-display" style={{ fontSize: fitPx(r.team.name, 32, 330, 0.43, 22) }}>
                {r.team.name}
              </span>
              <span className="ddw-sum-in ddw-display">{num(r.signings)}</span>
              <span className="ddw-sum-spent ddw-mono">{num(r.spent)}</span>
              <span className="ddw-sum-buy">{r.topBuy ? r.topBuy.player.name : '–'}</span>
            </Plate>
          ))}
          {more > 0 && <div className="ddw-sum-more ddw-label ddw-muted">+ {plural(more, 'more club')}</div>}
        </div>
      )}
    </div>
  );
};

export default DeadlineWrappedSlide;
