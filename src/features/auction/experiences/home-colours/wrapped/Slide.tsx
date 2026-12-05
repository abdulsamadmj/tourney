import './wrapped.css';
import React from 'react';
import { FitText } from '@/features/auction/wrapped/parts';
import { fmtDuration, fmtMinutes, summaryCells, summarySquads, summaryTotals } from '@/features/auction/wrapped/slides';
import type { WrappedPlayer, WrappedSlideKind, WrappedSlideProps, WrappedStats, WrappedTeam } from '@/features/auction/wrapped/contract';
import { Badge, Bunting, Photo, Scarf, Stand, TournamentBadge, d, fillOf, num, paint, splitName, standHeight } from './bits';

/* ==========================================================================
   Home Colours Wrapped: the auction told from the terrace. Every hero number is held up by the
   stand as a card display (raised cards in the club's colour, the rest dark seats); the club is
   a scarf or a tifo of its stripes; the derby is a half-and-half; the table is a row of scarves
   hung on the barrier; bunting in every club's colours opens and closes the story. One chant
   line per slide in Outfit 900 caps. Graphite ground, no hue of its own, no invented stats.
   ========================================================================== */

const pad2 = (n: number) => String(Math.max(0, n)).padStart(2, '0');

const KICKER: Record<WrappedSlideKind, string> = {
  intro: 'Auction wrapped',
  topSigning: 'Record signing',
  mostCompetitive: 'Most wanted',
  biggestSpender: 'Big spenders',
  mostActive: 'Loudest in the room',
  rivalry: 'The derby',
  bargain: 'Steal of the night',
  biggestJump: 'Biggest jump',
  longestLot: 'The long one',
  squads: 'The table',
  outro: 'Final whistle',
  summary: 'Full-time stats',
};

/** Every club's fill, for the multi-club stand and the bunting. */
function clubColours(s: WrappedStats): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const sq of s.squads) {
    const f = fillOf(sq.team);
    if (!seen.has(f.toLowerCase())) {
      seen.add(f.toLowerCase());
      out.push(f);
    }
  }
  return out.length ? out : ['#FFFFFF'];
}

/** Unit line under the stand: the unit in white, the context muted. */
const UnitLine: React.FC<{
  top: number;
  unit?: string;
  note?: string;
  delay?: number;
}> = ({ top, unit, note, delay = 540 }) =>
  unit || note ? (
    <p className="hcw-unit hcw-label hcw-a-cut" style={{ top, ...d(delay) }}>
      {unit && <span style={{ color: '#FFFFFF' }}>{unit}</span>}
      {unit && note ? '  ·  ' : ''}
      {note}
    </p>
  ) : null;

const Chant: React.FC<{
  top: number;
  height: number;
  text: string;
  max?: number;
  delay?: number;
}> = ({ top, height, text, max = 96, delay = 720 }) => (
  <div className="hcw-abs hcw-pad hcw-a-up" style={{ top, height, display: 'flex', alignItems: 'center', ...d(delay) }}>
    <FitText as="p" className="hcw-chant" max={max} min={40} lines={2} lineHeight={0.95} style={{ textAlign: 'center' }}>
      {text}
    </FitText>
  </div>
);

/* ---------------------------------------------------------------- layouts */

interface PlayerStory {
  player: WrappedPlayer;
  team: WrappedTeam | null;
  value: string;
  unit?: string;
  note?: string;
  chant: string;
  none?: string;
}

const PHOTO_H = 960;
const STAND_TOP = 980;
const STAND_MAX = 306;

const PlayerLayout: React.FC<PlayerStory> = ({ player, team, value, unit, note, chant, none = 'Went unsold' }) => {
  const { first, last } = splitName(player.name);
  const sh = standHeight(value, STAND_MAX);
  const unitTop = STAND_TOP + sh + 20;
  const scarfTop = unitTop + 52;
  const scarfH = 136;
  const fill = fillOf(team);
  return (
    <>
      <Photo player={player} height={PHOTO_H} />
      <div
        className="hcw-abs hcw-pad"
        style={{
          top: 0,
          height: PHOTO_H - 22,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
        }}
      >
        {first && (
          <p className="hcw-first hcw-a-up" style={d(180)}>
            {first}
          </p>
        )}
        <FitText as="h1" className="hcw-big hcw-a-up" max={150} min={64} lines={2} lineHeight={0.9} style={d(240)}>
          {last}
        </FitText>
      </div>
      <Stand text={value} colorAt={() => (team ? fill : '#FFFFFF')} top={STAND_TOP} maxHeight={STAND_MAX} delay={300} />
      <UnitLine top={unitTop} unit={unit} note={note} />
      {team ? (
        <Scarf team={team} top={scarfTop} height={scarfH} delay={600}>
          <Badge team={team} size={96} ring />
          <FitText as="p" className="hcw-scarf-name" max={60} min={30} lines={1} lineHeight={1.3}>
            {team.name}
          </FitText>
        </Scarf>
      ) : (
        <div
          className="hcw-abs hcw-pad hcw-a-chase"
          style={{
            top: scarfTop,
            height: scarfH,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: '#32312F',
            ...d(600),
          }}
        >
          <span className="hcw-label" style={{ color: '#FFFFFF', fontSize: 40 }}>
            {none}
          </span>
        </div>
      )}
      <Chant top={scarfTop + scarfH + 14} height={1640 - (scarfTop + scarfH + 14)} text={chant} max={84} />
    </>
  );
};

const TeamLayout: React.FC<{
  team: WrappedTeam;
  value: string;
  unit?: string;
  note?: string;
  chant: string;
}> = ({ team, value, unit, note, chant }) => {
  const p = paint(team);
  const sh = standHeight(value, STAND_MAX);
  const standTop = 1060;
  const unitTop = standTop + sh + 20;
  return (
    <>
      <div className="hcw-tifo" style={{ height: 900, ...p.style }}>
        <div className="hcw-tifo-stripes hcw-a-chase" style={d(0)} />
        <div className="hcw-tifo-fade" />
        <div
          className="hcw-tifo-crest hcw-a-rise"
          style={{
            top: 330,
            width: 440,
            height: 440,
            marginLeft: -220,
            ...d(240),
          }}
        >
          <Badge team={team} size={440} ring />
        </div>
      </div>
      <div className="hcw-abs hcw-pad" style={{ top: 900, height: 140, display: 'flex', alignItems: 'center' }}>
        <FitText as="h1" className="hcw-big hcw-a-up" max={124} min={56} lines={1} lineHeight={1.3} style={{ textAlign: 'center', ...d(360) }}>
          {team.name}
        </FitText>
      </div>
      <Stand text={value} colorAt={() => p.fill} top={standTop} maxHeight={STAND_MAX} delay={420} />
      <UnitLine top={unitTop} unit={unit} note={note} />
      <Chant top={unitTop + 60} height={1640 - (unitTop + 60)} text={chant} max={110} />
    </>
  );
};

const Blank: React.FC<{ kind: WrappedSlideKind }> = ({ kind }) => (
  <div className="hcw-abs hcw-pad" style={{ top: 700, height: 400, display: 'flex', alignItems: 'center' }}>
    <p className="hcw-chant" style={{ fontSize: 90, lineHeight: 0.95, textAlign: 'center' }}>
      {KICKER[kind]}: nothing to sing about yet
    </p>
  </div>
);

/* ---------------------------------------------------------------- derby */

type Paint = ReturnType<typeof paint>;

/** One half of the derby: flat club colour, badge, name. */
const Half: React.FC<{
  team: WrappedTeam;
  p: Paint;
  side: 'l' | 'r';
  delay: number;
}> = ({ team, p, side, delay }) => (
  <div
    className="hcw-half hcw-a-chase"
    style={{
      [side === 'l' ? 'left' : 'right']: 0,
      background: p.fill,
      paddingTop: 300,
      ...p.style,
      ...d(delay),
    }}
  >
    <Badge team={team} size={300} ring />
    <div
      style={{
        height: 150,
        width: '100%',
        display: 'flex',
        alignItems: 'flex-start',
      }}
    >
      <FitText as="p" className="hcw-half-name" max={64} min={32} lines={2} lineHeight={0.95}>
        {team.name}
      </FitText>
    </div>
  </div>
);

const Derby: React.FC<{ r: NonNullable<WrappedStats['rivalry']> }> = ({ r }) => {
  const a = paint(r.a);
  const b = paint(r.b);
  const value = num(r.lots);
  const standTop = 960;
  const sh = standHeight(value, STAND_MAX);
  const unitTop = standTop + sh + 20;
  return (
    <>
      <div className="hcw-abs" style={{ top: 0, height: 900 }}>
        <Half team={r.a} p={a} side="l" delay={0} />
        <Half team={r.b} p={b} side="r" delay={180} />
        <div className="hcw-tifo-fade" />
        <div className="hcw-vs hcw-a-cut" style={{ top: 375, ...d(420) }}>
          VS
        </div>
      </div>
      <Stand text={value} colorAt={(c, cols) => (c < cols / 2 ? a.fill : b.fill)} top={standTop} maxHeight={STAND_MAX} delay={480} />
      <UnitLine top={unitTop} unit={r.lots === 1 ? 'Lot' : 'Lots'} note={`${num(r.bidsBetween)} bids between them`} />
      <Chant top={unitTop + 60} height={1640 - (unitTop + 60)} text="No love lost" max={130} />
    </>
  );
};

/* ---------------------------------------------------------------- the table */

const Table: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const rows = stats.squads.slice(0, 12);
  const top = 360;
  const room = 1640 - top;
  const gap = 12;
  const rowH = Math.max(60, Math.min(130, Math.floor((room - gap * (rows.length - 1)) / Math.max(1, rows.length))));
  const end = top + rows.length * rowH + gap * Math.max(0, rows.length - 1);
  return (
    <>
      <p className="hcw-unit hcw-label hcw-a-cut" style={{ top: end + 26, ...d(120 + rows.length * 90) }}>
        × Signings · <span style={{ color: '#FFFFFF' }}>TKN</span> spent
      </p>
      <div className="hcw-table" style={{ top }}>
        {rows.map((sq, i) => {
          const p = paint(sq.team);
          return (
            <div key={sq.team.id} className="hcw-row hcw-a-chase" style={{ height: rowH, ...p.style, ...d(120 + i * 90) }}>
              <Badge team={sq.team} size={Math.round(rowH * 0.66)} ring />
              <span className="hcw-row-name" style={{ fontSize: Math.round(rowH * 0.34) }}>
                {sq.team.name}
              </span>
              <span className="hcw-row-n" style={{ fontSize: Math.round(rowH * 0.24) }}>
                ×{sq.signings}
              </span>
              <span className="hcw-row-amt" style={{ fontSize: Math.round(rowH * 0.32) }}>
                {num(sq.spent)}
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
};

/* ---------------------------------------------------------------- intro / outro */

const Intro: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const pal = clubColours(stats);
  const value = num(stats.totals.bids);
  const standTop = 950;
  const sh = standHeight(value, 324);
  const unitTop = standTop + sh + 20;
  const mins = stats.totals.durationMin;
  return (
    <>
      <Bunting colors={pal} top={30} delay={0} />
      <div
        className="hcw-abs hcw-a-rise"
        style={{
          top: 360,
          display: 'flex',
          justifyContent: 'center',
          ...d(180),
        }}
      >
        <TournamentBadge name={stats.tournament.name} logoUrl={stats.tournament.logoUrl} size={230} />
      </div>
      <div className="hcw-abs hcw-pad" style={{ top: 630, height: 280, display: 'flex', alignItems: 'center' }}>
        <FitText as="h1" className="hcw-big hcw-a-up" max={150} min={60} lines={2} lineHeight={0.92} style={{ textAlign: 'center', ...d(300) }}>
          {stats.tournament.name}
        </FitText>
      </div>
      <Stand text={value} colorAt={(_c, _n, g) => pal[Math.max(0, g) % pal.length]} top={standTop} maxHeight={324} delay={420} />
      <UnitLine
        top={unitTop}
        unit={stats.totals.bids === 1 ? 'Bid' : 'Bids'}
        note={`${num(stats.totals.playersSold)} players sold${mins != null ? ` in ${fmtMinutes(mins)}` : ''}`}
      />
      <Chant top={unitTop + 60} height={1640 - (unitTop + 60)} text="Scarves up!" max={150} />
    </>
  );
};

const Outro: React.FC<{ stats: WrappedStats; shareUrl: string }> = ({ stats, shareUrl }) => {
  const pal = clubColours(stats);
  const value = num(stats.totals.spent);
  const standTop = 790;
  const sh = standHeight(value, 300);
  const unitTop = standTop + sh + 20;
  const url = shareUrl.replace(/^https?:\/\//, '');
  const bandTop = unitTop + 74;
  return (
    <>
      <div
        className="hcw-abs hcw-pad"
        style={{
          top: 360,
          height: 400,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'center',
          gap: 22,
        }}
      >
        <h1
          className="hcw-big hcw-a-up"
          style={{
            fontSize: 176,
            lineHeight: 0.88,
            textAlign: 'center',
            ...d(120),
          }}
        >
          Full time
        </h1>
        <FitText as="p" className="hcw-label hcw-a-cut" max={34} min={22} lines={1} lineHeight={1.3} style={{ textAlign: 'center', width: '100%', ...d(300) }}>
          {stats.tournament.name}
        </FitText>
      </div>
      <Stand text={value} colorAt={(_c, _n, g) => pal[Math.max(0, g) % pal.length]} top={standTop} maxHeight={300} delay={360} />
      <UnitLine top={unitTop} unit="TKN spent" note={`${num(stats.totals.playersSold)} players · ${num(stats.totals.bids)} bids`} />
      {url && (
        <div className="hcw-band hcw-a-chase" style={{ top: bandTop, height: 120, ...d(720) }}>
          <b>See yours</b>
          <span>{url}</span>
        </div>
      )}
      <Chant top={bandTop + 130} height={1640 - (bandTop + 130)} text="See you next season" max={120} delay={900} />
      <Bunting colors={pal} top={1690} delay={900} />
    </>
  );
};

/* ---------------------------------------------------------------- summary */

/**
 * Full-time stats: the whole night on one board. The totals on the white band, every headline
 * stat as a dark tile hemmed with its club's scarf stripes, then the table as a stack of thin
 * scarves (with each club's top buy) and one chant line in whatever room is left.
 */
const Summary: React.FC<{ stats: WrappedStats }> = ({ stats }) => {
  const totals = summaryTotals(stats);
  const cells = summaryCells(stats);
  // bunting in every club's colours (from the stats' clubs when no squad signed anyone)
  const cellFills = [...new Set(cells.flatMap(c => (c.team ? [fillOf(c.team)] : [])))];
  const pal = stats.squads.length || !cellFills.length ? clubColours(stats) : cellFills;
  const roomy = cells.length <= 4;
  // table lines that fit under the tiles (3 rows of 3, 2 rows of 3, 2 rows of 2, 1 row of 2)
  const maxLines = cells.length > 6 ? 8 : cells.length > 4 ? 11 : cells.length > 2 ? 5 : 10;
  const { rows, more } = summarySquads(stats, maxLines);
  const lines = rows.length + (more > 0 ? 1 : 0);
  const rowH = lines <= 4 && cells.length <= 2 ? 80 : lines <= 8 ? 44 : 42;
  // the spent column fits the longest figure (mono, ~0.62em a glyph) so big numbers never collide
  const amtW = Math.max(96, Math.ceil(Math.max(3, ...rows.map(r => num(r.spent).length)) * (roomy ? 30 : 25) * 0.62) + 10);
  return (
    <>
      <div className="hcw-sum" data-roomy={roomy ? '1' : '0'}>
        <div className="hcw-sum-band hcw-a-chase" style={{ gridTemplateColumns: `repeat(${totals.length}, minmax(0, 1fr))`, ...d(120) }}>
          {totals.map(t => (
            <div key={t.key} className="hcw-sum-total">
              <FitText className="hcw-sum-total-n" max={roomy ? 64 : 52} min={24} lines={1} lineHeight={1.05}>
                {t.value}
              </FitText>
              <span className="hcw-sum-total-l">{t.label}</span>
            </div>
          ))}
        </div>
        {cells.length > 0 && (
          <div className="hcw-sum-grid hcw-pad" data-cols={cells.length === 1 ? 1 : roomy ? 2 : 3}>
            {cells.map((c, i) => (
              <div key={c.key} className="hcw-sum-tile hcw-a-up" style={{ ...paint(c.team).style, ...d(240 + i * 45) }}>
                <span className="hcw-sum-tile-l">{c.label}</span>
                <FitText className="hcw-sum-tile-n" max={roomy ? 96 : 58} min={28} lines={1} lineHeight={1.05}>
                  {c.value}
                </FitText>
                <span className="hcw-sum-tile-d">{c.detail}</span>
              </div>
            ))}
          </div>
        )}
        {rows.length > 0 && (
          <div className="hcw-sum-table" style={{ ['--amt-w' as string]: `${amtW}px` } as React.CSSProperties}>
            <div className="hcw-sum-row hcw-sum-th hcw-a-cut" style={d(240 + cells.length * 45)}>
              <span />
              <span>Club</span>
              <span>Signed</span>
              <span>Spent</span>
              <span>Top buy</span>
            </div>
            {rows.map((r, i) => (
              <div
                key={r.team.id}
                className="hcw-sum-row hcw-sum-scarf hcw-a-chase"
                style={{ height: rowH, ...paint(r.team).style, ...d(300 + cells.length * 45 + i * 60) }}
              >
                <Badge team={r.team} size={Math.round(rowH * 0.72)} ring />
                <span className="hcw-sum-club">{r.team.name}</span>
                <span className="hcw-sum-n">×{num(r.signings)}</span>
                <span className="hcw-sum-amt">{num(r.spent)}</span>
                <span className="hcw-sum-top">{r.topBuy ? r.topBuy.player.name : '–'}</span>
              </div>
            ))}
            {more > 0 && (
              <p className="hcw-sum-more hcw-label hcw-a-cut" style={{ height: rowH, ...d(300 + cells.length * 45 + rows.length * 60) }}>
                + {more} more {more === 1 ? 'club' : 'clubs'}
              </p>
            )}
          </div>
        )}
        <div className="hcw-sum-chant hcw-a-up" style={d(900)}>
          <FitText as="p" className="hcw-chant" max={roomy ? 130 : 64} min={40} lines={1} lineHeight={1} style={{ textAlign: 'center' }}>
            What a night!
          </FitText>
        </div>
      </div>
      <Bunting colors={pal} top={1690} delay={900} />
    </>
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
      return s.squads.length ? <Table stats={s} /> : <Blank kind={kind} />;
    case 'rivalry':
      return s.rivalry ? <Derby r={s.rivalry} /> : <Blank kind={kind} />;
    case 'summary':
      return <Summary stats={s} />;
    case 'topSigning': {
      const x = s.topSigning;
      if (!x) return <Blank kind={kind} />;
      const last = splitName(x.player.name).last;
      return (
        <PlayerLayout
          player={x.player}
          team={x.team}
          value={num(x.price)}
          unit="TKN"
          note={x.bids > 0 ? `${num(x.bids)} ${x.bids === 1 ? 'bid' : 'bids'} to land him` : undefined}
          chant={`${last}! ${last}!`}
        />
      );
    }
    case 'mostCompetitive': {
      const x = s.mostCompetitive;
      if (!x) return <Blank kind={kind} />;
      return (
        <PlayerLayout
          player={x.player}
          team={x.team}
          value={num(x.bids)}
          unit={x.bids === 1 ? 'Bid' : 'Bids'}
          note={`${num(x.clubs)} ${x.clubs === 1 ? 'club' : 'clubs'} in`}
          chant={x.team ? 'Everybody wanted him' : 'Everybody wanted him. Nobody got him'}
        />
      );
    }
    case 'biggestSpender': {
      const x = s.biggestSpender;
      if (!x) return <Blank kind={kind} />;
      const share = x.share != null ? ` · ${Math.round(x.share * 100)}% of all spending` : '';
      return (
        <TeamLayout
          team={x.team}
          value={num(x.spent)}
          unit="TKN"
          note={`${num(x.signings)} ${x.signings === 1 ? 'signing' : 'signings'}${share}`}
          chant="Spend, spend, spend!"
        />
      );
    }
    case 'mostActive': {
      const x = s.mostActive;
      if (!x) return <Blank kind={kind} />;
      return (
        <TeamLayout
          team={x.team}
          value={num(x.bids)}
          unit={x.bids === 1 ? 'Bid' : 'Bids'}
          note={`on ${num(x.lotsBidOn)} ${x.lotsBidOn === 1 ? 'lot' : 'lots'}`}
          chant="Never sat down"
        />
      );
    }
    case 'bargain': {
      const x = s.bargain;
      if (!x) return <Blank kind={kind} />;
      return <PlayerLayout player={x.player} team={x.team} value={num(x.price)} unit="TKN" chant="Daylight robbery!" />;
    }
    case 'biggestJump': {
      const x = s.biggestJump;
      if (!x) return <Blank kind={kind} />;
      return (
        <PlayerLayout
          player={x.player}
          team={x.team}
          value={`+${num(x.to - x.from)}`}
          unit="TKN"
          note={`${num(x.from)} → ${num(x.to)} in one bid`}
          chant="Did he just say that?"
        />
      );
    }
    case 'longestLot': {
      const x = s.longestLot;
      if (x) {
        return <PlayerLayout player={x.player} team={x.team} value={fmtDuration(x.seconds)} note="first bid to last" chant="Nobody backed down" />;
      }
      const q = s.quickestSale;
      if (!q) return <Blank kind={kind} />;
      return (
        <PlayerLayout player={q.player} team={q.team} value={fmtDuration(q.seconds)} note={`quickest sale · ${num(q.price)} TKN`} chant="Gone in a flash" />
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
    <div className="hcw-head">
      <span className="hcw-flag hcw-a-chase" style={d(60)}>
        {kickerFor(kind, stats)}
      </span>
      <span className="hcw-mark hcw-a-cut" style={d(0)}>
        {pad2(index + 1)}/{pad2(count)}
      </span>
    </div>
  </div>
);
