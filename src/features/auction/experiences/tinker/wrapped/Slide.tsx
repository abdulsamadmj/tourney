import './wrapped.css';
import React from 'react';
import { monogram } from '@/features/auction/live/teamIdentity';
import { FitText, WrappedLogo } from '@/features/auction/wrapped/parts';
import { fmtDuration, fmtMinutes, summaryCells, summarySquads, summaryTotals } from '@/features/auction/wrapped/slides';
import type { WrappedPlayer, WrappedSlideKind, WrappedSlideProps, WrappedStats, WrappedTeam } from '@/features/auction/wrapped/contract';
import { BadgeCard, Crest, HungPhoto, Paper, d, fillOf, num, posShort } from './bits';

/* ==========================================================================
   Tinker Wrapped: each slide is a sheet from the workshop's drawing set. The player (or the club
   badge) is a part pressed onto the schematic: hung at -3deg with pink tape and a hard shadow in
   the team's colour. One hero number in mono on the yellow highlighter, the name in Anton caps,
   one short line. Light paper, a ruler down the edge, crop marks on the safe area, a title block
   in the corner. The intro is the kit box with its dimension lines; the squads slide is the
   parts list. No stats beyond WrappedStats, no ratings.
   ========================================================================== */

const pad2 = (n: number) => String(Math.max(0, n)).padStart(2, '0');

/** Lowercase sheet titles for the title block (labels are lowercase in this theme). */
const SHEET: Record<WrappedSlideKind, string> = {
  intro: 'kit contents',
  topSigning: 'record signing',
  mostCompetitive: 'most wanted',
  biggestSpender: 'biggest spender',
  mostActive: 'busiest hands',
  rivalry: 'the rivalry',
  bargain: 'bargain',
  biggestJump: 'biggest jump',
  longestLot: 'longest lot',
  squads: 'parts list',
  outro: 'that’s a wrap',
  summary: 'spec sheet',
};

/** Font size so `chars` mono-800 glyphs (plus the unit) fit the sheet width. */
const heroSize = (text: string, max = 236, room = 760) => Math.min(max, Math.floor(room / (Math.max(1, text.length) * 0.58)));

const Hero: React.FC<{
  value: string;
  unit?: string;
  delay?: number;
  max?: number;
}> = ({ value, unit, delay = 360, max }) => (
  <div className="tkw-hero">
    <span className="tkw-num tkw-a-swipe" style={{ fontSize: heroSize(value, max, unit ? 760 : 900), ...d(delay) }}>
      <span className="tkw-a-fade" style={d(delay)}>
        {value}
      </span>
    </span>
    {unit && (
      <span className="tkw-unit tkw-a-fade" style={d(delay + 180)}>
        {unit}
      </span>
    )}
  </div>
);

const TeamLine: React.FC<{
  team: WrappedTeam | null;
  pre?: string;
  none?: string;
  delay?: number;
}> = ({ team, pre, none = 'went unsold', delay = 540 }) => (
  <div className="tkw-team tkw-a-up" style={d(delay)}>
    {team ? (
      <>
        {pre && <span className="tkw-team-pre">{pre}</span>}
        <Crest team={team} size={72} />
        <span className="tkw-team-name">{team.name}</span>
      </>
    ) : (
      <span className="tkw-team-pre">{none}</span>
    )}
  </div>
);

/* ---------------------------------------------------------------- layouts */

interface PlayerSheet {
  kicker: string;
  line: string;
  player: WrappedPlayer;
  team: WrappedTeam | null;
  pre?: string;
  none?: string;
  value: string;
  unit?: string;
}

const PlayerLayout: React.FC<PlayerSheet> = ({ kicker, line, player, team, pre, none, value, unit }) => (
  <>
    <div className="tkw-top">
      <div className="tkw-top-left">
        {posShort(player.position) && (
          <span className="tkw-a-fade" style={d(270)}>
            <span className="tkw-tag">{posShort(player.position)}</span>
          </span>
        )}
        <FitText as="h2" className="tkw-kicker tkw-a-up" max={112} min={56} lines={3} lineHeight={0.92} style={d(90)}>
          {kicker}
        </FitText>
        <p className="tkw-line tkw-a-up" style={d(180)}>
          {line}
        </p>
      </div>
      <HungPhoto player={player} team={team} width={470} delay={0} />
    </div>
    <div className="tkw-bottom">
      <FitText as="h1" className="tkw-name tkw-a-up" max={128} min={60} lines={2} lineHeight={0.94} style={d(270)}>
        {player.name}
      </FitText>
      <Hero value={value} unit={unit} />
      <TeamLine team={team} pre={pre} none={none} />
    </div>
  </>
);

const TeamLayout: React.FC<{
  kicker: string;
  line: string;
  team: WrappedTeam;
  value: string;
  unit?: string;
}> = ({ kicker, line, team, value, unit }) => (
  <>
    <div className="tkw-top">
      <div className="tkw-top-left">
        <FitText as="h2" className="tkw-kicker tkw-a-up" max={112} min={56} lines={3} lineHeight={0.92} style={d(90)}>
          {kicker}
        </FitText>
        <p className="tkw-line tkw-a-up" style={d(180)}>
          {line}
        </p>
      </div>
      <BadgeCard team={team} size={520} />
    </div>
    <div className="tkw-bottom">
      <FitText as="h1" className="tkw-name tkw-a-up" max={128} min={60} lines={2} lineHeight={0.94} style={d(270)}>
        {team.name}
      </FitText>
      <Hero value={value} unit={unit} />
    </div>
  </>
);

/** Empty sheet for a slide whose stat is missing (the page skips these; never crash). */
const Blank: React.FC<{ kicker: string }> = ({ kicker }) => (
  <div className="tkw-top" style={{ gridTemplateColumns: '1fr' }}>
    <div className="tkw-top-left">
      <h2 className="tkw-kicker" style={{ fontSize: 112 }}>
        {kicker}
      </h2>
      <p className="tkw-line">Nothing on this sheet yet.</p>
    </div>
  </div>
);

/* ---------------------------------------------------------------- intro */

const KitBox: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const t = stats.tournament;
  const [broken, setBroken] = React.useState(false);
  const ink = '#000';
  // Oblique kit box: front 180..680 x 300..600, depth (+150, -110).
  const front = 'M180 300H680V600H180Z';
  const side = 'M680 300L830 190V490L680 600Z';
  const backRim = 'M180 300L330 190H830';
  const flapL = 'M180 300L330 190L250 120L96 226Z';
  const flapR = 'M680 300L830 190L900 262L752 372Z';
  const flapB = 'M330 190H830L790 86H292Z';
  const tape = 'M405 300H455V600H405Z';
  return (
    <div className="tkw-box" aria-hidden>
      <svg viewBox="0 0 936 640">
        <path d={flapB} fill="#fafafa" stroke={ink} strokeWidth="3" strokeLinejoin="round" className="tkw-a-draw" style={d(0)} />
        <path d={backRim} fill="none" stroke={ink} strokeWidth="3" strokeLinejoin="round" className="tkw-a-draw" style={d(0)} />
        <path d={side} fill="#f2f2f2" stroke={ink} strokeWidth="3" strokeLinejoin="round" className="tkw-a-draw" style={d(90)} />
        <path d={front} fill="#ffffff" stroke={ink} strokeWidth="3" strokeLinejoin="round" className="tkw-a-draw" style={d(90)} />
        <path d={tape} fill="#F79CFF" fillOpacity="0.85" className="tkw-a-fade" style={d(540)} />
        <path d={flapL} fill="#ffffff" stroke={ink} strokeWidth="3" strokeLinejoin="round" className="tkw-a-draw" style={d(180)} />
        <path d={flapR} fill="#ffffff" stroke={ink} strokeWidth="3" strokeLinejoin="round" className="tkw-a-draw" style={d(180)} />
        {/* width dimension under the front face */}
        <g className="tkw-a-fade" style={d(630)} stroke={ink} strokeWidth="2" fill="none">
          <path d="M180 618V650M680 618V650M180 636H680" />
          <path d="M180 636l18 -8v16zM680 636l-18 -8v16z" fill={ink} stroke="none" />
        </g>
        {/* callout from the box to the bids label */}
        <g className="tkw-a-fade" style={d(720)} stroke={ink} strokeWidth="2" fill="none">
          <circle cx="560" cy="140" r="7" fill={ink} stroke="none" />
          <path d="M560 140L640 40H720" />
        </g>
      </svg>
      {/* tournament label on the front face */}
      <span className="tkw-box-label tkw-a-fade" style={{ left: 490, top: 370, width: 160, height: 160, ...d(450) }}>
        {t.logoUrl && !broken ? (
          <WrappedLogo src={t.logoUrl} size={150} wide={1} onError={() => setBroken(true)} />
        ) : (
          <span
            className="tkw-crest"
            style={{
              width: 160,
              height: 160,
              fontSize: 74,
              background: '#FFE816',
            }}
          >
            {monogram(t.name)}
          </span>
        )}
      </span>
      <span
        className="tkw-dimlabel tkw-a-fade"
        style={{
          left: 430,
          top: 636,
          transform: 'translate(-50%, -50%)',
          ...d(630),
        }}
      >
        {num(stats.totals.playersSold)} players
      </span>
      <span className="tkw-dimlabel tkw-a-fade" style={{ left: 730, top: 22, ...d(720) }}>
        {num(stats.totals.bids)} bids
      </span>
    </div>
  );
};

const Intro: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const mins = stats.totals.durationMin;
  return (
    <>
      <KitBox stats={stats} />
      <div className="tkw-bottom" style={{ gap: 26 }}>
        <h1
          className="tkw-title tkw-a-up"
          style={{
            fontSize: 196,
            lineHeight: 0.92,
            marginBottom: 18,
            ...d(360),
          }}
        >
          Auction
          <br />
          <span className="tkw-swipe">Wrapped</span>
        </h1>
        <FitText as="p" className="tkw-a-up" max={52} min={30} lines={2} lineHeight={1.1} style={{ fontWeight: 600, width: '100%', margin: 0, ...d(450) }}>
          {stats.tournament.name}
        </FitText>
        <p className="tkw-sub tkw-a-up" style={{ margin: 0, ...d(540) }}>
          <em>contents:</em> {num(stats.totals.playersSold)} players, {num(stats.totals.bids)} bids
          {mins != null ? `, ${fmtMinutes(mins)}` : ''}
        </p>
      </div>
    </>
  );
};

/* ---------------------------------------------------------------- outro */

const Outro: React.FC<{ stats: WrappedStats; shareUrl: string }> = ({ stats, shareUrl }) => {
  const t = stats.tournament;
  const [broken, setBroken] = React.useState(false);
  const url = shareUrl.replace(/^https?:\/\//, '');
  return (
    <>
      <div className="tkw-outro-top">
        <h2 className="tkw-title tkw-a-up" style={{ fontSize: 220, lineHeight: 0.9, ...d(90) }}>
          That’s
          <br />a wrap.
        </h2>
        {t.logoUrl && !broken ? (
          // The tournament logo as it is: no card, tape or shadow.
          <WrappedLogo src={t.logoUrl} size={220} wide={1.4} className="tkw-a-fade" style={{ position: 'absolute', right: 12, top: -14, ...d(0) }} onError={() => setBroken(true)} />
        ) : (
          <div
            className="tkw-hang tkw-hang-card tkw-a-press"
            style={
              {
                position: 'absolute',
                right: 12,
                top: -24,
                width: 240,
                height: 240,
                ['--team' as string]: '#000',
                ...d(0),
              } as React.CSSProperties
            }
            aria-hidden
          >
            <span
              className="tkw-crest"
              style={{
                width: 176,
                height: 176,
                fontSize: 80,
                background: '#FFE816',
              }}
            >
              {monogram(t.name)}
            </span>
            <span className="tkw-tape tkw-a-tape" style={d(540)} />
          </div>
        )}
      </div>
      <div className="tkw-bottom">
        <p className="tkw-label tkw-a-up" style={{ margin: 0, ...d(270) }}>
          spent across the whole auction
        </p>
        <Hero value={num(stats.totals.spent)} unit="TKN" />
        <p className="tkw-sub tkw-a-up" style={{ margin: 0, ...d(540) }}>
          {num(stats.totals.playersSold)} players <em>·</em> {num(stats.totals.bids)} bids
          {stats.totals.durationMin != null ? (
            <>
              {' '}
              <em>·</em> {fmtMinutes(stats.totals.durationMin)}
            </>
          ) : null}
        </p>
        {url && (
          <div className="tkw-share tkw-a-up" style={d(720)}>
            <span>see yours</span>
            <span>{url}</span>
          </div>
        )}
      </div>
    </>
  );
};

/* ---------------------------------------------------------------- squads */

const Squads: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const rows = stats.squads.slice(0, 12);
  const more = stats.squads.length - rows.length;
  const rowH = Math.max(66, Math.min(118, Math.floor(1000 / Math.max(1, rows.length + (more > 0 ? 1 : 0)))));
  const crest = Math.min(64, rowH - 20);
  const top = rows.reduce((m, r) => Math.max(m, r.spent), 0);
  return (
    <>
      <h2 className="tkw-kicker tkw-a-up" style={{ fontSize: 132, marginTop: 56, ...d(90) }}>
        The parts list
      </h2>
      <div className="tkw-bom">
        <div className="tkw-bom-head tkw-a-fade" style={d(180)}>
          <span>no.</span>
          <span>club</span>
          <span style={{ textAlign: 'right' }}>signed</span>
          <span style={{ textAlign: 'right' }}>spent</span>
        </div>
        {rows.map((r, i) => (
          <div key={r.team.id} className="tkw-bom-row tkw-a-up" style={{ height: rowH, ...d(270 + i * 90) }}>
            <span className="tkw-bom-no">{pad2(i + 1)}</span>
            <span className="tkw-bom-team">
              <Crest team={r.team} size={crest} />
              <span className="tkw-bom-name">{r.team.name}</span>
            </span>
            <span className="tkw-bom-qty">×{r.signings}</span>
            <span className="tkw-bom-amt">{r.spent === top && top > 0 ? <b>{num(r.spent)}</b> : num(r.spent)}</span>
          </div>
        ))}
        {more > 0 && (
          <div className="tkw-bom-row" style={{ height: rowH }}>
            <span />
            <span className="tkw-bom-no">+ {more} more clubs</span>
            <span />
            <span />
          </div>
        )}
      </div>
    </>
  );
};

/* ---------------------------------------------------------------- rivalry */

const Rivalry: React.FC<{ r: NonNullable<WrappedStats['rivalry']> }> = ({ r }) => (
  <>
    <h2 className="tkw-kicker tkw-a-up" style={{ fontSize: 132, marginTop: 56, ...d(90) }}>
      The rivalry
    </h2>
    <div className="tkw-vs">
      <div className="tkw-vs-side">
        <BadgeCard team={r.a} size={370} delay={0} />
        <FitText className="tkw-vs-name tkw-a-up" max={54} min={30} lines={2} lineHeight={0.96} style={d(360)}>
          {r.a.name}
        </FitText>
      </div>
      <span className="tkw-vs-x tkw-a-fade" style={d(270)}>
        vs
      </span>
      <div className="tkw-vs-side">
        <BadgeCard team={r.b} size={370} delay={180} />
        <FitText className="tkw-vs-name tkw-a-up" max={54} min={30} lines={2} lineHeight={0.96} style={d(450)}>
          {r.b.name}
        </FitText>
      </div>
    </div>
    <div className="tkw-dim tkw-a-fade" style={d(540)} aria-hidden>
      <svg viewBox="0 0 936 40" preserveAspectRatio="none">
        <path d="M1 4V36M935 4V36M1 20H935" stroke="#000" strokeWidth="2" fill="none" />
        <path d="M1 20l18 -8v16zM935 20l-18 -8v16z" fill="#000" />
      </svg>
      <span>head to head</span>
    </div>
    <div className="tkw-bottom">
      <p className="tkw-line tkw-a-up" style={d(450)}>
        {num(r.bidsBetween)} bids traded between them.
      </p>
      <Hero value={num(r.lots)} unit={r.lots === 1 ? 'LOT' : 'LOTS'} />
    </div>
  </>
);

/* ---------------------------------------------------------------- summary */

/**
 * The spec sheet: every stat on one drawing. The totals in a ruled title-block strip, the
 * headline stats as numbered part callouts (ink box, hard shadow in the club's colour), then a
 * compact parts list with each club's top buy. Fewer stats: two columns and bigger figures.
 */
const Summary: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const totals = summaryTotals(stats);
  const cells = summaryCells(stats);
  const roomy = cells.length <= 4;
  // lines of the parts list that fit under the callouts (3 rows of 3, 2 rows of 3, 2 rows of 2, 1 row of 2)
  const maxLines = cells.length > 6 ? 8 : cells.length > 4 ? 11 : cells.length > 2 ? 5 : 10;
  const { rows, more } = summarySquads(stats, maxLines);
  const lines = rows.length + (more > 0 ? 1 : 0);
  const rowH = lines <= 4 ? 64 : lines <= 8 ? 48 : 44;
  const top = rows.reduce((m, r) => Math.max(m, r.spent), 0);
  // the spent column fits the longest figure (mono 26px, ~0.62em a glyph) so big numbers never collide
  const amtW = Math.max(100, Math.ceil(Math.max(3, ...rows.map(r => num(r.spent).length)) * 26 * 0.62) + 10);
  return (
    <div className="tkw-sum" data-roomy={roomy ? '1' : '0'}>
      <h2 className="tkw-kicker tkw-sum-kicker tkw-a-up" style={d(90)}>
        The full spec
      </h2>
      <div className="tkw-sum-totals tkw-a-fade" style={{ gridTemplateColumns: `repeat(${totals.length}, minmax(0, 1fr))`, ...d(180) }}>
        {totals.map((t, i) => (
          <div key={t.key} className="tkw-sum-total">
            <FitText className="tkw-sum-total-n" max={roomy ? 52 : 44} min={22} lines={1} lineHeight={1}>
              {i === 0 ? <span className="tkw-sum-hl">{t.value}</span> : t.value}
            </FitText>
            <span className="tkw-sum-total-l">{t.label}</span>
          </div>
        ))}
      </div>
      {cells.length > 0 && (
        <div className="tkw-sum-grid" data-cols={cells.length === 1 ? 1 : roomy ? 2 : 3}>
          {cells.map((c, i) => (
            <div key={c.key} className="tkw-sum-cell tkw-a-up" style={{ ['--team' as string]: fillOf(c.team), ...d(270 + i * 45) } as React.CSSProperties}>
              <span className="tkw-sum-cell-l">
                <span className="tkw-sum-ball">{i + 1}</span>
                {c.label}
              </span>
              <FitText className="tkw-sum-cell-n" max={roomy ? 84 : 52} min={28} lines={1} lineHeight={1}>
                {c.value}
              </FitText>
              <span className="tkw-sum-cell-d">{c.detail}</span>
            </div>
          ))}
        </div>
      )}
      {rows.length > 0 && (
        <div className="tkw-sum-bom tkw-a-fade" style={{ ['--amt-w' as string]: `${amtW}px`, ...d(270 + cells.length * 45) } as React.CSSProperties}>
          <div className="tkw-sum-tr tkw-sum-th">
            <span>no.</span>
            <span>club</span>
            <span className="tkw-sum-r">signed</span>
            <span className="tkw-sum-r">spent</span>
            <span>top buy</span>
          </div>
          {rows.map((r, i) => (
            <div key={r.team.id} className="tkw-sum-tr" style={{ height: rowH }}>
              <span className="tkw-sum-no">{pad2(i + 1)}</span>
              <span className="tkw-sum-club">
                <Crest team={r.team} size={rowH - 18} />
                <span className="tkw-sum-name">{r.team.name}</span>
              </span>
              <span className="tkw-sum-r tkw-sum-qty">×{num(r.signings)}</span>
              <span className="tkw-sum-r tkw-sum-amt">{r.spent === top && top > 0 ? <b>{num(r.spent)}</b> : num(r.spent)}</span>
              <span className="tkw-sum-top">{r.topBuy ? r.topBuy.player.name : '–'}</span>
            </div>
          ))}
          {more > 0 && (
            <div className="tkw-sum-tr tkw-sum-more" style={{ height: rowH }}>
              <span />
              <span>
                + {more} more {more === 1 ? 'club' : 'clubs'}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/* ---------------------------------------------------------------- slide */

function body(kind: WrappedSlideKind, s: WrappedStats, shareUrl: string): React.ReactNode {
  switch (kind) {
    case 'intro':
      return <Intro stats={s} />;
    case 'outro':
      return <Outro stats={s} shareUrl={shareUrl} />;
    case 'squads':
      return s.squads.length ? <Squads stats={s} /> : <Blank kicker="The parts list" />;
    case 'topSigning': {
      const x = s.topSigning;
      if (!x) return <Blank kicker="Record signing" />;
      return (
        <PlayerLayout
          kicker="Record signing"
          line={x.bids > 0 ? `${num(x.bids)} ${x.bids === 1 ? 'bid' : 'bids'} to land him. Nobody cost more.` : 'Nobody cost more.'}
          player={x.player}
          team={x.team}
          pre="to"
          value={num(x.price)}
          unit="TKN"
        />
      );
    }
    case 'mostCompetitive': {
      const x = s.mostCompetitive;
      if (!x) return <Blank kicker="Most wanted" />;
      return (
        <PlayerLayout
          kicker="Most wanted"
          line={`${num(x.clubs)} ${x.clubs === 1 ? 'club' : 'clubs'} went for him.`}
          player={x.player}
          team={x.team}
          pre="won by"
          value={num(x.bids)}
          unit={x.bids === 1 ? 'BID' : 'BIDS'}
        />
      );
    }
    case 'biggestSpender': {
      const x = s.biggestSpender;
      if (!x) return <Blank kicker="Biggest spender" />;
      const share = x.share != null ? ` ${Math.round(x.share * 100)}% of all the money spent.` : '';
      return (
        <TeamLayout
          kicker="Biggest spender"
          line={`${num(x.signings)} ${x.signings === 1 ? 'signing' : 'signings'}.${share}`}
          team={x.team}
          value={num(x.spent)}
          unit="TKN"
        />
      );
    }
    case 'mostActive': {
      const x = s.mostActive;
      if (!x) return <Blank kicker="Busiest hands" />;
      return (
        <TeamLayout
          kicker="Busiest hands"
          line={`In on ${num(x.lotsBidOn)} ${x.lotsBidOn === 1 ? 'lot' : 'lots'}. Paddle never went down.`}
          team={x.team}
          value={num(x.bids)}
          unit={x.bids === 1 ? 'BID' : 'BIDS'}
        />
      );
    }
    case 'rivalry':
      return s.rivalry ? <Rivalry r={s.rivalry} /> : <Blank kicker="The rivalry" />;
    case 'summary':
      return <Summary stats={s} />;
    case 'bargain': {
      const x = s.bargain;
      if (!x) return <Blank kicker="Bargain" />;
      return (
        <PlayerLayout kicker="Bargain buy" line="Smallest price tag in the box." player={x.player} team={x.team} pre="to" value={num(x.price)} unit="TKN" />
      );
    }
    case 'biggestJump': {
      const x = s.biggestJump;
      if (!x) return <Blank kicker="Biggest jump" />;
      return (
        <PlayerLayout
          kicker="Biggest jump"
          line={`${num(x.from)} to ${num(x.to)} in one bid.`}
          player={x.player}
          team={x.team}
          pre="by"
          value={`+${num(x.to - x.from)}`}
          unit="TKN"
        />
      );
    }
    case 'longestLot': {
      const x = s.longestLot;
      if (x) {
        return (
          <PlayerLayout
            kicker="Longest lot"
            line="First bid to last. Nobody would let go."
            player={x.player}
            team={x.team}
            pre="won by"
            value={fmtDuration(x.seconds)}
          />
        );
      }
      const q = s.quickestSale;
      if (!q) return <Blank kicker="Longest lot" />;
      return (
        <PlayerLayout
          kicker="Quickest sale"
          line={`Gone for ${num(q.price)} TKN before anyone blinked.`}
          player={q.player}
          team={q.team}
          pre="to"
          value={fmtDuration(q.seconds)}
        />
      );
    }
    default:
      return null;
  }
}

export const TinkerWrappedSlide: React.FC<WrappedSlideProps> = ({ kind, stats, index, count, still, shareUrl }) => (
  <div className="tkw" data-still={still ? '1' : '0'} data-kind={kind}>
    <Paper />
    <div className="tkw-safe">
      <div className="tkw-head tkw-a-fade" style={d(0)}>
        <span className="tkw-word">
          {stats.tournament.name} <span>wrapped</span>
        </span>
        <span className="tkw-sheet">
          {pad2(index + 1)} / {pad2(count)}
        </span>
      </div>
      {body(kind, stats, shareUrl)}
    </div>
    <div className="tkw-tblock" aria-hidden>
      <span>
        <b>tourney</b>
      </span>
      <span>{SHEET[kind]}</span>
      <span>
        sheet {pad2(index + 1)}/{pad2(count)}
      </span>
    </div>
  </div>
);
