import React from 'react';
import type { WrappedPlayer, WrappedSlideProps, WrappedStats, WrappedTeam } from '../../../wrapped/contract';
import { Crest, PressPhoto, Stamp } from './parts';
import { dateline, durationHero, durationWords, fitPx, num, percent, plural, shortName, twoLines } from './format';
import { summaryCells, summarySquads, summaryTotals } from '../../../wrapped/slides';
import './wrapped.css';

/**
 * Matchday Press Wrapped: the auction as the late edition of a printed matchday paper. Every slide
 * is a page: the masthead, a serif kicker, a wide black headline, one halftone photo (or a crest
 * sticker), ONE hero number in the vermilion box, a short serif standfirst, and a rubber stamp
 * where the story earns one. The club hauls are the back page's league table.
 *
 * Fixed 1080 x 1920; all copy sits inside the Instagram safe area (top 250, bottom 280). Motion is
 * CSS "printing" keyframes only, switched off by `still` (data-still) for the PNG export.
 */
export const PressWrappedSlide: React.FC<WrappedSlideProps> = props => {
  const { stats, still, index, count, kind } = props;
  const story = storyFor(props);
  const date = dateline(stats.tournament.date);
  return (
    <div className="mpw" data-still={still ? '' : undefined} data-kind={kind} data-wrapped-slide="">
      <div className="mpw-fold" aria-hidden />
      <div className="mpw-safe">
        <header className="mpw-mast mpw-a-print" style={d(0)}>
          <div className="mpw-mast-top mpw-mono">
            <span>No. {index + 1} of {count}</span>
            <span>Late edition</span>
            <span>{date ?? 'Auction night'}</span>
          </div>
          <div className="mpw-wordmark">
            <span className="mpw-serif">The</span>
            <span>Matchday Press</span>
          </div>
          <div className="mpw-mast-bot mpw-mono">
            <span>Auction special</span>
            <span className="mpw-verm">{stats.tournament.name}</span>
          </div>
        </header>
        <div className="mpw-headline mpw-a-print" style={d(140)}>
          <span className="mpw-kicker mpw-serif">{story.kicker}</span>
          {story.headline.map((l, i) => (
            <span key={i} className="mpw-hl" style={{ fontSize: fitPx(l, story.hlMax ?? 150, 930, 0.73, 60) }}>
              {l}
            </span>
          ))}
        </div>
        <main className="mpw-body">{story.body}</main>
        <footer className="mpw-foot mpw-mono">
          <span>Auction Wrapped</span>
          <span>{index + 1 < count ? 'Continued overleaf ›' : 'Late final'}</span>
        </footer>
      </div>
    </div>
  );
};

/** Entrance delay (ms) for the CSS keyframes. */
const d = (ms: number): React.CSSProperties => ({ ['--d' as string]: `${ms}ms` });

interface Story {
  kicker: string;
  headline: string[];
  hlMax?: number;
  body: React.ReactNode;
}

/* ------------------------------------------------------------------ building blocks */

/** The vermilion box: the one hero number on the page. */
const Figure: React.FC<{ label: string; value: string; unit?: string; box?: number; max?: number; delay?: number }> = ({ label, value, unit, box = 330, max = 200, delay = 360 }) => (
  <div className="mpw-fig mpw-a-stamp" style={d(delay)}>
    <span className="mpw-fig-label mpw-serif">{label}</span>
    <span className="mpw-fig-box">
      <b style={{ fontSize: fitPx(value, max, box, 0.56, 60) }}>{value}</b>
      {unit && <small className="mpw-mono">{unit}</small>}
    </span>
  </div>
);

const Standfirst: React.FC<{ children: React.ReactNode; delay?: number; size?: number }> = ({ children, delay = 460, size = 44 }) => (
  <p className="mpw-stand mpw-serif mpw-a-print" style={{ ...d(delay), fontSize: size }}>
    {children}
  </p>
);

const TeamLine: React.FC<{ team: WrappedTeam | null; label?: string; delay?: number }> = ({ team, label, delay = 420 }) => (
  <div className="mpw-teamline mpw-a-print" style={d(delay)}>
    <Crest team={team} size={104} />
    <div className="mpw-teamline-text">
      {label && <span className="mpw-mono mpw-muted">{label}</span>}
      <span className="mpw-teamline-name" style={{ fontSize: fitPx(longestWord(team?.name ?? 'Unsold'), 46, 190, 0.84, 24) }}>
        {team?.name ?? 'Unsold'}
      </span>
    </div>
  </div>
);

const longestWord = (s: string) => s.split(/\s+/).reduce((a, b) => (b.length > a.length ? b : a), '');

/** Photo column (halftone, ink frame, misregistered vermilion edge, caption) + the story column. */
const PlayerStory: React.FC<{
  player: WrappedPlayer;
  team?: WrappedTeam | null;
  stamp?: string;
  side: React.ReactNode;
}> = ({ player, stamp, side }) => (
  <div className="mpw-story">
    <figure className="mpw-fig-photo">
      <div className="mpw-frame mpw-a-rise" style={d(220)}>
        <PressPhoto player={player} />
      </div>
      <figcaption className="mpw-caption mpw-mono mpw-a-print" style={d(320)}>
        Pictured: {player.name}
        {player.position ? ` (${player.position.replace(/_/g, ' ')})` : ''}
      </figcaption>
      {stamp && <Stamp text={stamp} size={70} className="mpw-photo-stamp mpw-a-strike" />}
    </figure>
    <div className="mpw-side">{side}</div>
  </div>
);

/** A club story: crest sticker on a halftone panel + the story column. */
const ClubStory: React.FC<{ team: WrappedTeam; stamp?: string; side: React.ReactNode }> = ({ team, stamp, side }) => (
  <div className="mpw-story">
    <figure className="mpw-fig-photo">
      <div className="mpw-frame mpw-frame--club mpw-a-rise" style={d(220)}>
        <Crest team={team} size={380} wide={1.3} className="mpw-a-slap" style={d(320)} />
      </div>
      <figcaption className="mpw-caption mpw-mono mpw-a-print" style={d(320)}>
        Club crest: {team.name}
      </figcaption>
      {stamp && <Stamp text={stamp} size={64} className="mpw-photo-stamp mpw-a-strike" />}
    </figure>
    <div className="mpw-side">{side}</div>
  </div>
);

/* ------------------------------------------------------------------ the pages */

function storyFor({ kind, stats, shareUrl }: WrappedSlideProps): Story {
  const t = stats.totals;
  switch (kind) {
    case 'intro':
      return {
        kicker: 'stop press: the auction is over',
        headline: twoLines(stats.tournament.name.toUpperCase()),
        hlMax: 160,
        body: (
          <div className="mpw-intro">
            <div className="mpw-band mpw-a-print" style={d(220)}>
              <span>Stop press</span>
              <span className="mpw-serif">every deal, every bid</span>
            </div>
            <div className="mpw-intro-main">
              <div className="mpw-intro-fig mpw-a-stamp" style={d(320)}>
                <b style={{ fontSize: fitPx(num(t.playersSold), 420, 520, 0.6, 160) }}>{num(t.playersSold)}</b>
                <span className="mpw-serif">{t.playersSold === 1 ? 'player signed' : 'players signed'}</span>
              </div>
              <div className="mpw-intro-side">
                {stats.tournament.logoUrl && (
                  <Crest team={{ id: stats.tournament.id, name: stats.tournament.name, logoUrl: stats.tournament.logoUrl, primary: null, secondary: null }} size={200} className="mpw-a-slap" style={d(380)} />
                )}
                <Stamp text={t.unsold === 0 && t.playersSold > 0 ? 'Sold out' : 'Extra!'} size={84} angle={-10} className="mpw-a-strike" />
              </div>
            </div>
            <Standfirst size={50}>
              {t.bids > 0 ? `${plural(t.bids, 'bid')}, ` : ''}
              {num(t.spent)} TKN spent
              {t.durationMin != null ? ` and ${plural(t.durationMin, 'minute')} of hammer` : ''}. Here is how the night was won.
            </Standfirst>
          </div>
        ),
      };
    case 'topSigning': {
      const s = stats.topSigning!;
      return {
        kicker: 'the record signing',
        headline: [s.team.name.toUpperCase(), 'BREAK THE BANK'],
        body: (
          <PlayerStory
            player={s.player}
            team={s.team}
            stamp="Signed"
            side={
              <>
                <Figure label="the fee" value={num(s.price)} unit="TKN" max={240} />
                <TeamLine team={s.team} label="signs for" />
                <Standfirst>
                  {s.bids > 1 ? `${s.player.name} goes after ${plural(s.bids, 'bid')}.` : `${s.player.name} signs.`} Nobody paid more all night.
                </Standfirst>
              </>
            }
          />
        ),
      };
    }
    case 'mostCompetitive': {
      const s = stats.mostCompetitive!;
      const sold = s.team != null && s.price != null;
      return {
        kicker: 'the bidding war',
        headline: ['ALL-OUT', 'BIDDING WAR'],
        body: (
          <PlayerStory
            player={s.player}
            team={s.team}
            stamp={sold ? 'Sold' : 'No deal'}
            side={
              <>
                <Figure label="bids for one man" value={num(s.bids)} unit={s.bids === 1 ? 'BID' : 'BIDS'} />
                <TeamLine team={s.team} label={sold ? 'won by' : 'went to'} />
                <Standfirst>
                  {plural(s.clubs, 'club')} chased {shortName(s.player.name)}.{' '}
                  {sold ? `${s.team!.name} won him for ${num(s.price!)} TKN.` : 'Nobody landed him.'}
                </Standfirst>
              </>
            }
          />
        ),
      };
    }
    case 'biggestSpender': {
      const s = stats.biggestSpender!;
      const pct = percent(s.share);
      return {
        kicker: 'the big spenders',
        headline: [s.team.name.toUpperCase(), 'SPLASH THE CASH'],
        body: (
          <ClubStory
            team={s.team}
            stamp="Big spenders"
            side={
              <>
                <Figure label="spent on the night" value={num(s.spent)} unit="TKN" />
                <Standfirst>
                  {plural(s.signings, 'signing')}
                  {pct != null ? `, and ${pct}% of every token spent at the auction.` : '. The chequebook never closed.'}
                </Standfirst>
              </>
            }
          />
        ),
      };
    }
    case 'mostActive': {
      const s = stats.mostActive!;
      return {
        kicker: 'the busiest table',
        headline: [s.team.name.toUpperCase(), 'NEVER OFF THE PHONE'],
        body: (
          <ClubStory
            team={s.team}
            side={
              <>
                <Figure label="bids placed" value={num(s.bids)} unit={s.bids === 1 ? 'BID' : 'BIDS'} />
                <Standfirst>In for {plural(s.lotsBidOn, 'player')}, paddle up all night.</Standfirst>
              </>
            }
          />
        ),
      };
    }
    case 'rivalry': {
      const s = stats.rivalry!;
      return {
        kicker: 'the rivalry',
        headline: ['DERBY', 'OF THE NIGHT'],
        body: (
          <div className="mpw-rv">
            <div className="mpw-rv-crests">
              {[s.a, s.b].map((team, i) => (
                <div key={team.id + i} className="mpw-rv-side">
                  <Crest team={team} size={300} className="mpw-a-slap" style={d(240 + i * 140)} />
                  <span className="mpw-rv-name mpw-a-print" style={{ ...d(340 + i * 140), fontSize: fitPx(longestWord(team.name), 54, 360, 0.84, 26) }}>
                    {team.name}
                  </span>
                </div>
              ))}
              <span className="mpw-rv-v mpw-serif mpw-a-print" style={d(300)}>
                v
              </span>
            </div>
            <div className="mpw-rv-foot">
              <Figure label="players fought over" value={num(s.lots)} box={300} delay={480} />
              <Standfirst delay={560}>
                {s.a.name} and {s.b.name} traded {plural(s.bidsBetween, 'bid')}, head to head.
              </Standfirst>
            </div>
          </div>
        ),
      };
    }
    case 'bargain': {
      const s = stats.bargain!;
      return {
        kicker: 'the steal of the night',
        headline: ['DAYLIGHT', 'ROBBERY'],
        body: (
          <PlayerStory
            player={s.player}
            team={s.team}
            stamp="Steal"
            side={
              <>
                <Figure label="snapped up for" value={num(s.price)} unit="TKN" />
                <TeamLine team={s.team} label="signs for" />
                <Standfirst>The cheapest fee of the night. Someone will be asking questions.</Standfirst>
              </>
            }
          />
        ),
      };
    }
    case 'biggestJump': {
      const s = stats.biggestJump!;
      return {
        kicker: 'the statement bid',
        headline: ['ONE PADDLE,', 'ONE BIG RAISE'],
        body: (
          <PlayerStory
            player={s.player}
            team={s.team}
            side={
              <>
                <Figure label="in a single bid" value={`+${num(s.to - s.from)}`} unit="TKN" />
                <TeamLine team={s.team} label="raised by" />
                <Standfirst>
                  From {num(s.from)} to {num(s.to)} for {shortName(s.player.name)}. The room went quiet.
                </Standfirst>
              </>
            }
          />
        ),
      };
    }
    case 'longestLot': {
      const s = stats.longestLot;
      const q = stats.quickestSale;
      if (!s) {
        const [v, u] = durationHero(q!.seconds);
        return {
          kicker: 'the quickest deal',
          headline: ['DONE IN', 'A FLASH'],
          body: (
            <PlayerStory
              player={q!.player}
              team={q!.team}
              stamp="Sold"
              side={
                <>
                  <Figure label="from first bid to sold" value={v} unit={u} />
                  <TeamLine team={q!.team} label="signs for" />
                  <Standfirst>The fastest deal of the night: {num(q!.price)} TKN, no questions asked.</Standfirst>
                </>
              }
            />
          ),
        };
      }
      const [v, u] = durationHero(s.seconds);
      return {
        kicker: 'the longest saga',
        headline: ['THE SAGA', 'THAT WOULD NOT END'],
        body: (
          <PlayerStory
            player={s.player}
            team={s.team}
            stamp={s.team ? undefined : 'No deal'}
            side={
              <>
                <Figure label="on the block for" value={v} unit={u} />
                <TeamLine team={s.team} label={s.team ? 'finally to' : 'went to'} />
                <Standfirst>
                  {s.team ? `${s.team.name} got their man in the end.` : 'And still nobody got him.'}
                  {q && q.player.id !== s.player.id ? ` Quickest deal: ${shortName(q.player.name)}, ${durationWords(q.seconds)}.` : ''}
                </Standfirst>
              </>
            }
          />
        ),
      };
    }
    case 'squads':
      return { kicker: "every club's haul", headline: ['THE BACK PAGE'], hlMax: 160, body: <Table stats={stats} /> };
    case 'summary': {
      // A thin edition (few stats, few clubs) gets the big two-line headline; a full one needs the room.
      const thin = summaryCells(stats).length <= 4 && summarySquads(stats, 99).rows.length <= 4;
      return {
        kicker: 'the full results page',
        headline: thin ? ['BY THE', 'NUMBERS'] : ['BY THE NUMBERS'],
        hlMax: thin ? 150 : 96,
        body: <Results stats={stats} tall={!thin} />,
      };
    }
    case 'outro': {
      const url = shareUrl.replace(/^https?:\/\//, '');
      return {
        kicker: "that's the lot",
        headline: ['HAMMER DOWN.', 'PRESSES STOP.'],
        body: (
          <div className="mpw-outro">
            <div className="mpw-outro-main">
              <Figure label="spent in one night" value={num(t.spent)} unit="TKN" box={820} max={300} delay={260} />
              <Stamp text="Late final" size={80} angle={-7} className="mpw-outro-stamp mpw-a-strike" />
            </div>
            <div className="mpw-outro-read mpw-a-print" style={d(480)}>
              <span className="mpw-serif">Read the whole edition at</span>
              <b style={{ fontSize: fitPx(url, 48, 900, 0.62, 22) }}>{url}</b>
            </div>
          </div>
        ),
      };
    }
  }
}

/** The back page: every club's haul as a typeset league table, most spent first. */
const Table: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const MAX = 10;
  const rows = stats.squads.slice(0, MAX);
  const more = stats.squads.length - rows.length;
  const h = Math.min(rows.length <= 4 ? 150 : 118, Math.floor((900 - (more ? 50 : 0)) / Math.max(1, rows.length)));
  const showBuy = h >= 96;
  return (
    <div className="mpw-table" data-few={rows.length <= 4 ? '' : undefined}>
      <div className="mpw-tr mpw-th mpw-mono">
        <span>Pos</span>
        <span>Club</span>
        <span>Signed</span>
        <span>Spent</span>
      </div>
      {rows.map((r, i) => (
        <div key={r.team.id + i} className="mpw-tr mpw-a-print" data-top={i === 0 ? '' : undefined} style={{ ...d(200 + i * 70), height: h }}>
          <span className="mpw-td-pos">{i + 1}</span>
          <span className="mpw-td-club">
            <Crest team={r.team} size={Math.round(h * 0.6)} />
            <span className="mpw-td-names">
              <b style={{ fontSize: Math.min(h * 0.36, fitPx(r.team.name, 999, 380, 0.88, 18)) }}>{r.team.name}</b>
              {showBuy && r.topBuy && (
                <i className="mpw-serif">
                  top buy: {shortName(r.topBuy.player.name)}, {num(r.topBuy.price)}
                </i>
              )}
            </span>
          </span>
          <span className="mpw-td-n">{r.signings}</span>
          <span className="mpw-td-spent mpw-mono">{num(r.spent)}</span>
        </div>
      ))}
      {more > 0 && <div className="mpw-table-more mpw-mono">and {plural(more, 'more club')}</div>}
    </div>
  );
};

/** "480 TKN" -> ["480", "TKN"]; "+130" / "2:22" stay whole (the unit is set small, the number as given). */
const splitUnit = (v: string): [string, string | null] => {
  const m = /^(.*\S)\s+([A-Za-z]+)$/.exec(v);
  return m ? [m[1], m[2]] : [v, null];
};

/**
 * The results page (summary): every number of the night, typeset like the paper's stats page. The
 * totals print in the vermilion band, the nine headline stats as column briefs between ink rules
 * (serif kicker, the figure, a serif line of who), then the back-page table in agate size. The
 * table gets the lines the briefs leave (summarySquads counts its "and N more" line).
 */
const Results: React.FC<{ stats: WrappedStats; tall: boolean }> = ({ stats, tall }) => {
  const totals = summaryTotals(stats);
  const cells = summaryCells(stats);
  const roomy = cells.length <= 4;
  const cols = roomy ? 2 : 3;
  const cellH = roomy ? 210 : 156; // roomy briefs size to their content (~210 with two-line details)
  const gridRows = Math.ceil(cells.length / cols);
  const gridH = gridRows ? gridRows * cellH + 3 : 0;
  // the body is 935px under a one-line headline, ~750 under two: band 96 + gaps 18 + briefs +
  // table head 34 + lines at a 36px pitch
  const body = tall ? 935 : 750;
  const budget = body - 96 - 18 - (gridH ? gridH + 18 : 0) - 34;
  const { rows, more } = summarySquads(stats, Math.max(2, Math.min(14, Math.floor(budget / 36))));
  const cellW = 936 / cols - 44;
  const totW = 936 / Math.max(1, totals.length) - 40;
  return (
    <div className="mpw-res" data-roomy={roomy ? '' : undefined}>
      <div className="mpw-res-band mpw-a-print" style={d(220)}>
        {totals.map(t => (
          <div key={t.key} className="mpw-res-total">
            <b style={{ fontSize: fitPx(t.value, 58, totW, 0.56, 30) }}>{t.value}</b>
            <span className="mpw-mono">{t.label}</span>
          </div>
        ))}
      </div>
      {cells.length > 0 && (
        <div className="mpw-res-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {cells.map((c, i) => {
            const [n, unit] = splitUnit(c.value);
            return (
              <div key={c.key} className="mpw-res-cell mpw-a-print" style={{ ...d(300 + i * 50), height: roomy ? undefined : cellH }}>
                <span className="mpw-res-l mpw-serif">{c.label.toLowerCase()}</span>
                <span className="mpw-res-n" style={{ fontSize: fitPx(c.value, roomy ? 96 : 56, cellW, 0.56, 36) }}>
                  {n}
                  {unit && <small className="mpw-mono">{unit}</small>}
                </span>
                <span className="mpw-res-d mpw-serif">{c.detail}</span>
              </div>
            );
          })}
        </div>
      )}
      {rows.length > 0 && (
        <div className="mpw-res-table mpw-a-print" style={d(760)}>
          <div className="mpw-res-tr mpw-res-th mpw-mono">
            <span>Pos</span>
            <span>Club</span>
            <span className="mpw-res-r">Signed</span>
            <span className="mpw-res-r">Spent</span>
            <span>Top buy</span>
          </div>
          {rows.map((r, i) => (
            <div key={r.team.id + i} className="mpw-res-tr" data-top={i === 0 ? '' : undefined}>
              <span className="mpw-res-pos">{i + 1}</span>
              <span className="mpw-res-club">
                <Crest team={r.team} size={26} />
                <b style={{ fontSize: fitPx(r.team.name, 24, 340, 0.84, 20) }}>{r.team.name}</b>
              </span>
              <span className="mpw-res-r mpw-res-signed">{num(r.signings)}</span>
              <span className="mpw-res-r mpw-res-spent mpw-mono">{num(r.spent)}</span>
              <span className="mpw-res-buy mpw-serif">{r.topBuy ? r.topBuy.player.name : '–'}</span>
            </div>
          ))}
          {more > 0 && <div className="mpw-res-more mpw-mono">and {plural(more, 'more club')}</div>}
        </div>
      )}
    </div>
  );
};

export default PressWrappedSlide;
