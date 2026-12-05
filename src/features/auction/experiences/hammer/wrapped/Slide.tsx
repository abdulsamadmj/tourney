import React from 'react';
import { STORY_H, STORY_W, fmtTkn } from '@/features/auction/wrapped/contract';
import type { WrappedPlayer, WrappedSkin, WrappedSlideProps, WrappedStats, WrappedTeam } from '@/features/auction/wrapped/contract';
import { summaryCells, summarySquads, summaryTotals, fmtNum } from '@/features/auction/wrapped/slides';
import { pad2, posShort } from '../shared';
import { QrCode } from '@/lib/qr/QrCodeSvg';
import { Badge, Fit, FitLine, Gavel, Name, Photo, fit } from './parts';
import './wrapped.css';

/**
 * Hammer Price Wrapped: the results catalogue of the night sale. Every slide is a page of the
 * saleroom at night: a warm spot from the ceiling, the green-baize table with its brass lip and
 * the mahogany rostrum front. The slide is a "lot": an ivory catalogue card stands on the table
 * (the player's photo and name, or the club's crest), the hero figure is carved into the rostrum
 * in Barlow Condensed and the line under it is the auctioneer's aside in Fraunces italic.
 * Export-safe: gradients, borders, shadows, 2D transforms and inline SVG only; entrance motion is
 * CSS keyframes that are simply not attached when `still`.
 */

const num = (n: number) => fmtTkn(n).replace(/\s*TKN$/, '');
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clock = (s: number) => {
  const t = Math.max(0, Math.round(s));
  return t < 60 ? { n: String(t), u: t === 1 ? 'SEC' : 'SECS' } : { n: `${Math.floor(t / 60)}:${pad2(t % 60)}`, u: 'MIN' };
};
const host = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');
const dateLine = (d: string | null) => {
  if (!d) return null;
  const t = new Date(d.length <= 10 ? `${d}T12:00:00` : d);
  return Number.isNaN(t.getTime()) ? null : t.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
};
const d = (ms: number) => ({ ['--d' as string]: `${ms}ms` }) as React.CSSProperties;

/* ------------------------------------------------------------------ pieces */

const Room: React.FC<{ table?: boolean }> = ({ table = true }) => (
  <>
    <div className="hmw-room" />
    <div className="hmw-spot hmw-in hmw-in-light" />
    {table && (
      <>
        <div className="hmw-baize" />
        <div className="hmw-lip" />
        <div className="hmw-fascia" />
      </>
    )}
    <div className="hmw-vignette" />
  </>
);

const Head: React.FC<{ stats: WrappedStats; index: number; count: number }> = ({ stats, index, count }) => (
  <header className="hmw-head hmw-in hmw-in-fade" style={d(0)}>
    <span className="hmw-brass hmw-lot">
      Lot {pad2(index + 1)}
      <small> / {pad2(count)}</small>
    </span>
    <span className="hmw-head-r">
      <b>Results of sale</b>
      <span>{stats.tournament.name || 'The auction'}</span>
    </span>
  </header>
);

const Kicker: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="hmw-kicker hmw-in hmw-in-fade" style={d(120)}>
    {children}
  </div>
);

/** The figure carved into the rostrum front, and the auctioneer's line under it. */
const Hero: React.FC<{ n: string; unit: string; line: React.ReactNode }> = ({ n, unit, line }) => (
  <div className="hmw-hero">
    <div className="hmw-hero-row hmw-in hmw-in-stamp" style={d(620)}>
      <span className="hmw-hero-n" style={{ fontSize: fit(n, 760, 250, 0.46) }}>
        {n}
      </span>
      <span className="hmw-hero-u">{unit}</span>
    </div>
    <div className="hmw-line hmw-in hmw-in-fade" style={d(900)}>
      {line}
    </div>
  </div>
);

/** An ivory lot card standing on the table: the player's photo and name, club badge pinned on. */
const PlayerLot: React.FC<{ player: WrappedPlayer; team: WrappedTeam | null; tag: string }> = ({ player, team, tag }) => {
  const pos = posShort(player.position);
  return (
    <div className="hmw-card hmw-card-player hmw-in hmw-in-drop" style={{ ...d(260), ['--r' as string]: '-2deg' }}>
      <div className="hmw-card-photo-wrap">
        <Photo player={player} team={team} className="hmw-card-photo" />
        {pos && <span className="hmw-chip hmw-brass">{pos}</span>}
        <span className="hmw-card-tag">{tag}</span>
      </div>
      <Name name={player.name} width={500} max={104} />
      {team && <Badge team={team} size={150} className="hmw-card-badge" />}
    </div>
  );
};

/** The club's catalogue card: crest big, name under it. */
const ClubLot: React.FC<{ team: WrappedTeam; tag: string; className?: string; r?: string; delay?: number; width?: number }> = ({ team, tag, className = '', r = '-2deg', delay = 260, width = 500 }) => {
  const name = (team.name || 'Club').toUpperCase();
  return (
    <div className={`hmw-card hmw-card-club hmw-in hmw-in-drop ${className}`} style={{ ...d(delay), ['--r' as string]: r }}>
      <span className="hmw-card-tag hmw-card-tag-top">{tag}</span>
      <div className="hmw-card-crest">
        <Badge team={team} size={Math.round(width * 0.62)} />
      </div>
      <Fit text={name} width={width} max={96} className="hmw-club-name" />
    </div>
  );
};

/* ------------------------------------------------------------------ slides */

function body(p: WrappedSlideProps): React.ReactNode {
  const { stats: s, kind } = p;
  switch (kind) {
    case 'intro': {
      const date = dateLine(s.tournament.date);
      const name = (s.tournament.name || 'The auction').toUpperCase();
      return (
        <>
          <Room />
          <div className="hmw-cover hmw-in hmw-in-drop" style={{ ...d(200), ['--r' as string]: '-1.5deg' }}>
            <span className="hmw-cover-eyebrow">Auction Wrapped</span>
            <span className="hmw-cover-title">The Evening Sale</span>
            <i className="hmw-rule" />
            {s.tournament.logoUrl ? (
              <span className="hmw-cover-logo">
                <img src={s.tournament.logoUrl} alt="" draggable={false} />
              </span>
            ) : (
              <Gavel raised className="hmw-cover-gavel" />
            )}
            <Fit text={name} width={600} max={118} className="hmw-cover-name" />
            {date && <span className="hmw-cover-date">{date}</span>}
          </div>
          <Hero n={String(s.totals.playersSold)} unit={s.totals.playersSold === 1 ? 'LOT SOLD' : 'LOTS SOLD'} line="Going once. Going twice. Wrapped." />
        </>
      );
    }
    case 'topSigning': {
      const x = s.topSigning;
      if (!x) return null;
      return (
        <>
          <Room />
          <Kicker>The top lot of the night</Kicker>
          <PlayerLot player={x.player} team={x.team} tag="Top lot" />
          <Hero n={num(x.price)} unit="TKN" line={<>Hammer down. Sold to {x.team.name || 'the room'}.</>} />
        </>
      );
    }
    case 'mostCompetitive': {
      const x = s.mostCompetitive;
      if (!x) return null;
      return (
        <>
          <Room />
          <Kicker>The most contested lot</Kicker>
          <PlayerLot player={x.player} team={x.team} tag="Contested" />
          <Hero n={String(x.bids)} unit={x.bids === 1 ? 'BID' : 'BIDS'} line={<>{plural(x.clubs, 'paddle')} in the air for him.</>} />
        </>
      );
    }
    case 'biggestSpender': {
      const x = s.biggestSpender;
      if (!x) return null;
      return (
        <>
          <Room />
          <Kicker>The biggest buyer</Kicker>
          <ClubLot team={x.team} tag="Buyer" />
          <Hero n={num(x.spent)} unit="TKN" line={x.share != null && x.share > 0 ? <>{plural(x.signings, 'lot')}. {Math.round(x.share * 100)}% of all the money in the room.</> : <>{plural(x.signings, 'lot')} on one account.</>} />
        </>
      );
    }
    case 'mostActive': {
      const x = s.mostActive;
      if (!x) return null;
      return (
        <>
          <Room />
          <Kicker>The busiest paddle</Kicker>
          <ClubLot team={x.team} tag="Paddle" />
          <Hero n={String(x.bids)} unit={x.bids === 1 ? 'BID' : 'BIDS'} line={<>Up on {plural(x.lotsBidOn, 'lot')}. Never sat still.</>} />
        </>
      );
    }
    case 'rivalry': {
      const x = s.rivalry;
      if (!x) return null;
      return (
        <>
          <Room />
          <Kicker>The feud of the floor</Kicker>
          <ClubLot team={x.a} tag="Paddle A" className="hmw-rival-a" r="-5deg" delay={240} width={330} />
          <ClubLot team={x.b} tag="Paddle B" className="hmw-rival-b" r="4deg" delay={420} width={330} />
          <span className="hmw-versus hmw-in hmw-in-stamp" style={d(560)}>
            v.
          </span>
          <Hero n={String(x.lots)} unit={x.lots === 1 ? 'LOT FOUGHT OVER' : 'LOTS FOUGHT OVER'} line={<>{plural(x.bidsBetween, 'bid')} traded, paddle for paddle.</>} />
        </>
      );
    }
    case 'bargain': {
      const x = s.bargain;
      if (!x) return null;
      return (
        <>
          <Room />
          <Kicker>The steal of the sale</Kicker>
          <PlayerLot player={x.player} team={x.team} tag="Bargain" />
          <Hero n={num(x.price)} unit="TKN" line={<>Knocked down to {x.team.name || 'a quiet bidder'}.</>} />
        </>
      );
    }
    case 'biggestJump': {
      const x = s.biggestJump;
      if (!x) return null;
      return (
        <>
          <Room />
          <Kicker>The biggest leap</Kicker>
          <PlayerLot player={x.player} team={x.team} tag="Jump bid" />
          <Hero n={`+${num(x.to - x.from)}`} unit="TKN" line={<>{num(x.from)} to {num(x.to)} in one raise.</>} />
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
            <Room />
            <Kicker>The longest lot</Kicker>
            <PlayerLot player={x.player} team={x.team} tag="Marathon" />
            <Hero n={c.n} unit={c.u} line={x.team ? <>First bid to last, then to {x.team.name || 'a buyer'}.</> : <>First bid to last. The room would not let go.</>} />
          </>
        );
      }
      if (!q) return null;
      const c = clock(q.seconds);
      return (
        <>
          <Room />
          <Kicker>The quickest sale</Kicker>
          <PlayerLot player={q.player} team={q.team} tag="Quick sale" />
          <Hero n={c.n} unit={c.u} line={<>Hammer down at {num(q.price)}. No time to blink.</>} />
        </>
      );
    }
    case 'squads':
      return <Squads stats={s} />;
    case 'summary':
      return <SaleReport stats={s} />;
    case 'outro': {
      const url = host(p.shareUrl);
      return (
        <>
          <Room />
          <div className="hmw-cover hmw-cover-outro hmw-in hmw-in-drop" style={{ ...d(200), ['--r' as string]: '1.2deg' }}>
            <span className="hmw-cover-eyebrow">Auction Wrapped</span>
            <span className="hmw-cover-title">Sale closed</span>
            <i className="hmw-rule" />
            {p.shareUrl ? (
              <>
                <span className="hmw-qr">
                  <QrCode value={p.shareUrl} size={300} ecc="M" title="Auction Wrapped link" />
                </span>
                <span className="hmw-cover-date">Scan for the full results</span>
                <span className="hmw-qr-url">{url}</span>
              </>
            ) : (
              <span className="hmw-cover-meta">
                {plural(s.totals.playersSold, 'lot')} · {plural(s.totals.bids, 'bid')}
              </span>
            )}
          </div>
          <Hero n={num(s.totals.spent)} unit="TKN" line={<>The night&rsquo;s takings. {plural(s.totals.playersSold, 'lot')}, {plural(s.totals.bids, 'bid')}.</>} />
        </>
      );
    }
    default:
      return null;
  }
}

/** Results by buyer: the catalogue's last page, one row per club, most spent first. */
const Squads: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const all = stats.squads;
  const cap = 8;
  const rows = all.length > cap ? all.slice(0, cap - 1) : all;
  const more = all.length - rows.length;
  const n = rows.length + (more > 0 ? 1 : 0);
  const rowH = Math.min(n <= 3 ? 190 : 132, Math.floor(1060 / Math.max(1, n)));
  return (
    <>
      <Room table={false} />
      <div className="hmw-page hmw-in hmw-in-drop" style={{ ...d(160), ['--r' as string]: '-0.6deg' }}>
        <div className="hmw-page-head">
          <span className="hmw-page-title">Results by buyer</span>
          <span className="hmw-page-sub">{stats.tournament.name}</span>
        </div>
        <i className="hmw-rule" />
        {rows.length === 0 && <div className="hmw-page-empty">No lots were sold.</div>}
        {rows.map((r, i) => {
          const name = (r.team.name || 'Club').toUpperCase();
          return (
            <div className="hmw-row hmw-in hmw-in-fade" key={r.team.id || i} style={{ ...d(380 + i * 70), height: rowH }}>
              <span className="hmw-row-i">{pad2(i + 1)}</span>
              <Badge team={r.team} size={Math.round(rowH * 0.56)} />
              <span className="hmw-row-mid">
                <Fit text={name} width={420} max={Math.min(58, Math.round(rowH * 0.42))} min={24} className="hmw-row-name" />
                <span className="hmw-row-sub">{plural(r.signings, 'lot')}</span>
              </span>
              <span className="hmw-row-spent" style={{ fontSize: Math.min(64, rowH * 0.48) }}>
                {num(r.spent)}
                <small>TKN</small>
              </span>
            </div>
          );
        })}
        {more > 0 && (
          <div className="hmw-row hmw-row-more" style={{ height: rowH }}>
            and {plural(more, 'more buyer')}
          </div>
        )}
      </div>
    </>
  );
};

/**
 * The sale report: the catalogue's back page with the whole night on one ivory sheet. The
 * takings in a ruled strip, the nine lot notes (the auctioneer's italic label, the figure in
 * condensed caps, the who under it) and the results by buyer as a ruled index. With few notes
 * the sheet drops to two columns, the figures grow and the sheet sits centred on the dark room.
 */
const SaleReport: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const totals = summaryTotals(stats);
  const cells = summaryCells(stats);
  const cols = cells.length <= 4 ? 2 : 3;
  const gridRows = Math.ceil(cells.length / cols);
  // Lines left for the buyers' index once the notes have their rows (8 with three rows of notes),
  // one fewer for each row of notes whose longest detail may run to a third line.
  const tall = Array.from({ length: gridRows }, (_, r) => cells.slice(r * cols, r * cols + cols)).filter(row => row.some(c => c.detail.length > (cols === 2 ? 52 : 44))).length;
  const { rows, more } = summarySquads(stats, ([16, 13, 11, 8][gridRows] ?? 8) - tall);
  return (
    <>
      <Room table={false} />
      <div className="hmw-sheet-box">
        <div className="hmw-sheet hmw-in hmw-in-drop" data-cols={cols} style={{ ...d(160), ['--r' as string]: '-0.4deg' }}>
          <div className="hmw-sheet-head">
            <span className="hmw-sheet-title">The sale in full</span>
            <span className="hmw-sheet-sub">{stats.tournament.name || 'The auction'}</span>
          </div>
          <i className="hmw-rule" />
          <div className="hmw-sheet-totals" data-n={totals.length}>
            {totals.map(t => (
              <div key={t.key} className="hmw-sheet-total">
                <span className="hmw-sheet-total-n">{t.value}</span>
                <span className="hmw-sheet-total-l">{t.label}</span>
              </div>
            ))}
          </div>
          {cells.length > 0 && (
            <div className="hmw-notes" data-cols={cols}>
              {cells.map((c, i) => (
                <div key={c.key} className="hmw-note hmw-in hmw-in-fade" style={d(360 + i * 50)}>
                  <span className="hmw-note-top">
                    <span className="hmw-note-l">{c.label}</span>
                    <span className="hmw-note-i">{pad2(i + 1)}</span>
                  </span>
                  <FitLine max={cols === 2 ? 104 : 66} min={34} className="hmw-note-n">
                    {c.value}
                  </FitLine>
                  <span className="hmw-note-d">{c.detail}</span>
                </div>
              ))}
            </div>
          )}
          {rows.length > 0 && (
            <div className="hmw-index hmw-in hmw-in-fade" style={d(860)}>
              <div className="hmw-ix hmw-ix-th">
                <span />
                <span>Buyer</span>
                <span className="hmw-ix-num">Lots</span>
                <span className="hmw-ix-num">Spent</span>
                <span>Top lot</span>
              </div>
              {rows.map((r, i) => (
                <div key={r.team.id || i} className="hmw-ix">
                  <Badge team={r.team} size={30} />
                  <span className="hmw-ix-club">{(r.team.name || 'Club').toUpperCase()}</span>
                  <span className="hmw-ix-num">{fmtNum(r.signings)}</span>
                  <span className="hmw-ix-num hmw-ix-spent">{fmtNum(r.spent)}</span>
                  <span className="hmw-ix-top">{r.topBuy ? r.topBuy.player.name || 'Unnamed' : '–'}</span>
                </div>
              ))}
              {more > 0 && <div className="hmw-ix-more">and {plural(more, 'more buyer')}</div>}
            </div>
          )}
        </div>
      </div>
    </>
  );
};

export const HammerWrappedSlide: React.FC<WrappedSlideProps> = props => {
  const { kind, stats, index, count, still } = props;
  return (
    <div
      key={kind}
      className="hmw"
      data-kind={kind}
      data-anim={still ? undefined : ''}
      style={{ width: STORY_W, height: STORY_H }}
    >
      {body(props)}
      <Head stats={stats} index={index} count={count} />
    </div>
  );
};

export const hammerWrapped: WrappedSkin = { Slide: HammerWrappedSlide };
export default hammerWrapped;
