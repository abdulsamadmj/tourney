import React from 'react';
import type { WrappedPlayer, WrappedSlideProps, WrappedStats, WrappedTeam } from '../../../wrapped/contract';
import { SF_AMBER, SF_BG, SF_INK, SF_MUTED, boardClub, boardDuration, boardSurname, boardText, boardTime, firstNames, fitTiles, num, pct, teamPaint, tilesEm, two } from './board';
import { BoardRow, useBoardClock } from './flaps';
import { Badge, BoardHead, COL_W, Label, SlatPhoto, Status } from './parts';
import { SummaryBoard } from './summary';
import './wrapped.css';

/* =============================================================================
   Solari Wrapped: the finished auction told as a station departures board.
   Every slide is one board: a status word in amber flaps (NOW BOARDING, FINAL CALL,
   DELAYED...), one short line, the player on slats or the club's crest, and one hero
   number on big flaps. Players are passengers, clubs are destinations, prices are fares,
   the squads slide is the departures table. All 1080x1920, content inside the safe area.
   ============================================================================= */

const UNTIL = 3600;

/** Hero number on big flaps with its unit and an amber sweep under it. */
const Hero: React.FC<{ label: string; value: string; unit?: string; t: number; still: boolean; delay?: number; max?: number }> = ({
  label,
  value,
  unit,
  t,
  still,
  delay = 700,
  max = 168,
}) => {
  const unitEm = unit ? 0.25 + unit.length * 0.26 : 0;
  const size = fitTiles(COL_W, value.length, max, unitEm);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18, flex: 'none' }}>
      <Label>{label}</Label>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: size * 0.2 }}>
        <BoardRow text={value} size={size} t={t} delay={delay} steps={9} stagger={45} />
        {unit && (
          <span className="sfw-cond" style={{ fontSize: Math.min(64, size * 0.4), color: SF_AMBER, letterSpacing: '0.04em', paddingBottom: size * 0.04 }}>
            {unit}
          </span>
        )}
      </div>
      <div className="sfw-sweep" data-anim={still ? undefined : ''} style={{ width: Math.min(COL_W, tilesEm(value.length) * size), animationDelay: still ? undefined : `${delay + 600}ms` }} />
    </div>
  );
};

/** Short punchy line (plain text, fades in). */
const Line: React.FC<{ children: React.ReactNode; still: boolean; style?: React.CSSProperties }> = ({ children, still, style }) => (
  <p className={`sfw-line ${still ? '' : 'sfw-in'}`} style={{ margin: 0, flex: 'none', ...style, animationDelay: still ? undefined : '250ms' }}>
    {children}
  </p>
);

/** "TO [crest] CLUB" destination row, the club name on team-colour flaps. */
const Destination: React.FC<{ team: WrappedTeam | null; t: number; delay?: number; size?: number; prefix?: string }> = ({ team, t, delay = 500, size = 64, prefix = 'To' }) => {
  const paint = teamPaint(team);
  const club = team ? boardClub(team.name, 14) : 'NO SALE';
  const f = Math.min(size, fitTiles(COL_W - 200, club.length, size));
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 22, flex: 'none' }}>
      <Label style={{ fontSize: 34, width: 56 }}>{prefix}</Label>
      {team && <Badge team={team} size={f} />}
      <BoardRow text={club} size={f} t={t} delay={delay} steps={4} stagger={30} bg={team ? paint.fill : undefined} ink={team ? paint.ink : SF_MUTED} noSeam={Boolean(team) && paint.ink === SF_BG} label={team?.name ?? 'No sale'} />
    </div>
  );
};

/** Passenger block: surname flaps and first names under them. */
const Passenger: React.FC<{ player: WrappedPlayer; t: number; delay?: number }> = ({ player, t, delay = 400 }) => {
  const sur = boardSurname(player.name, 12);
  const first = firstNames(player.name);
  const size = fitTiles(COL_W, sur.length, 118);
  // first names sit beside the surname when they fit, else under it
  const inline = first.length > 0 && tilesEm(sur.length) * size + 28 + first.length * 19 <= COL_W;
  return (
    <div style={{ display: 'flex', flexDirection: inline ? 'row' : 'column', alignItems: inline ? 'flex-end' : 'flex-start', gap: inline ? 28 : 16, flex: 'none' }}>
      <BoardRow text={sur} size={size} t={t} delay={delay} steps={6} stagger={35} label={player.name} />
      {first && (
        <span className="sfw-silk" style={{ fontSize: 36, color: SF_INK, letterSpacing: '0.06em', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: COL_W, paddingBottom: inline ? 4 : 0 }}>
          {first}
        </span>
      )}
    </div>
  );
};

interface PlayerSlideSpec {
  status: string;
  line: React.ReactNode;
  player: WrappedPlayer;
  team: WrappedTeam | null;
  hero: { label: string; value: string; unit?: string };
}

const PlayerBoard: React.FC<{ spec: PlayerSlideSpec; t: number; still: boolean }> = ({ spec, t, still }) => (
  <>
    <Status text={spec.status} t={t} style={{ marginTop: 40 }} />
    <Line still={still} style={{ marginTop: 22 }}>
      {spec.line}
    </Line>
    <SlatPhoto player={spec.player} still={still} delay={150} style={{ flex: '1 1 0', minHeight: 0, marginTop: 34 }} />
    <div style={{ marginTop: 30, display: 'flex', flexDirection: 'column', gap: 26 }}>
      <Passenger player={spec.player} t={t} />
      <Destination team={spec.team} t={t} />
    </div>
    <div style={{ marginTop: 36 }}>
      <Hero {...spec.hero} t={t} still={still} max={150} />
    </div>
  </>
);

/** Club panel: the crest big on a flap-coloured panel. */
const ClubPanel: React.FC<{ team: WrappedTeam; still: boolean }> = ({ team, still }) => (
  <div
    className={still ? '' : 'sfw-in'}
    style={{ flex: '1 1 0', minHeight: 0, marginTop: 34, background: '#151310', border: '1px solid #2B2822', borderRadius: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', animationDelay: still ? undefined : '150ms' }}
  >
    <Badge team={team} size={440} />
  </div>
);

interface ClubSlideSpec {
  status: string;
  line: React.ReactNode;
  team: WrappedTeam;
  hero: { label: string; value: string; unit?: string };
}

const ClubBoard: React.FC<{ spec: ClubSlideSpec; t: number; still: boolean }> = ({ spec, t, still }) => {
  const paint = teamPaint(spec.team);
  const club = boardClub(spec.team.name, 14);
  return (
    <>
      <Status text={spec.status} t={t} style={{ marginTop: 40 }} />
      <Line still={still} style={{ marginTop: 22 }}>
        {spec.line}
      </Line>
      <ClubPanel team={spec.team} still={still} />
      <div style={{ marginTop: 30, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Label>Destination</Label>
        <BoardRow text={club} size={fitTiles(COL_W, club.length, 112)} t={t} delay={400} steps={5} stagger={35} bg={paint.fill} ink={paint.ink} noSeam={paint.ink === SF_BG} label={spec.team.name} />
      </div>
      <div style={{ marginTop: 36 }}>
        <Hero {...spec.hero} t={t} still={still} max={150} />
      </div>
    </>
  );
};

// ------------------------------------------------------------------ slides

function IntroBoard({ stats, t, still }: { stats: WrappedStats; t: number; still: boolean }) {
  const name = stats.tournament.name;
  const big = fitTiles(COL_W, 7, 176);
  const logoTeam: WrappedTeam = { id: stats.tournament.id, name, logoUrl: stats.tournament.logoUrl, primary: '#FFC20A', secondary: null };
  return (
    <>
      <Status text="NOW BOARDING" t={t} style={{ marginTop: 40 }} />
      <div style={{ marginTop: 70, display: 'flex', flexDirection: 'column', gap: big * 0.12 }}>
        <BoardRow text="AUCTION" size={big} t={t} delay={300} steps={7} stagger={50} />
        <BoardRow text="WRAPPED" size={big} t={t} delay={550} steps={7} stagger={50} ink={SF_AMBER} />
      </div>
      <div className={still ? '' : 'sfw-in'} style={{ marginTop: 64, display: 'flex', alignItems: 'center', gap: 32, animationDelay: still ? undefined : '900ms' }}>
        {stats.tournament.logoUrl && <Badge team={logoTeam} size={150} />}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
          <span className="sfw-cond" style={{ fontSize: name.length > 26 ? 60 : 76, color: SF_INK, overflowWrap: 'anywhere' }}>{name}</span>
          {stats.tournament.date && <span className="sfw-mono" style={{ fontSize: 26, color: SF_MUTED }}>{fmtDate(stats.tournament.date)}</span>}
        </div>
      </div>
      <div style={{ flex: '1 1 0' }} />
      <Line still={still} style={{ marginBottom: 40 }}>
        The auction has closed. Here is how it departed.
      </Line>
      <Hero label="Players sold" value={two(stats.totals.playersSold)} t={t} still={still} delay={1000} max={170} />
    </>
  );
}

function SquadsBoard({ stats, t, still }: { stats: WrappedStats; t: number; still: boolean }) {
  const MAX_ROWS = 12;
  const rows = stats.squads.slice(0, MAX_ROWS);
  const more = stats.squads.length - rows.length;
  const L = Math.max(6, ...rows.map(r => boardClub(r.team.name, 12).length));
  const FL = Math.max(3, ...rows.map(r => num(r.spent).length));
  const PL = Math.max(2, ...rows.map(r => String(r.signings).length));
  // available height: 1362 column - head (86) - status/line (~210) - table head (60) - "more" line
  const avail = 1362 - 86 - 230 - 60 - (more > 0 ? 60 : 0);
  const rowH = Math.min(118, Math.floor(avail / Math.max(1, rows.length)));
  const gapEm = 0.32;
  // crest + gap + name tiles, then three column gaps (name | spacer | pax | fare), pax and fare tiles
  const em = 1 + gapEm + tilesEm(L) + 3 * gapEm * 2 + 0.3 + tilesEm(PL) + tilesEm(FL);
  const f = Math.max(14, Math.floor(Math.min(rowH * 0.6, COL_W / em)));
  const nameW = (1 + gapEm + tilesEm(L)) * f;
  const paxW = tilesEm(PL) * f;
  const fareW = tilesEm(FL) * f;
  return (
    <>
      <Status text="DEPARTURES" t={t} max={96} style={{ marginTop: 40 }} />
      <Line still={still} style={{ marginTop: 22 }}>
        Every club, where the money went.
      </Line>
      <div className="sfw-table" style={{ marginTop: 40 }}>
        <div className="sfw-tr sfw-th" style={{ borderBottom: '4px double #2B2822', gap: f * gapEm * 2 }}>
          <Label style={{ width: nameW, fontSize: 26 }}>Destination</Label>
          <span style={{ flex: 1 }} />
          <Label style={{ width: paxW, fontSize: 26, textAlign: 'right' }}>Pax</Label>
          <Label style={{ width: fareW, fontSize: 26, textAlign: 'right' }}>Fare TKN</Label>
        </div>
        {rows.map((r, i) => {
          const d = 200 + i * 110;
          return (
            <div key={r.team.id} className="sfw-tr" style={{ height: rowH, gap: f * gapEm * 2 }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: f * gapEm, width: nameW }}>
                <Badge team={r.team} size={f} style={{ boxShadow: undefined }} />
                <BoardRow text={boardClub(r.team.name, 12)} length={L} size={f} t={t} delay={d} steps={4} stagger={22} label={r.team.name} />
              </span>
              <span style={{ flex: 1 }} />
              <BoardRow text={String(r.signings)} length={PL} align="right" size={f} t={t} delay={d + 150} steps={5} stagger={22} label={`${r.signings} signings`} />
              <BoardRow text={num(r.spent)} length={FL} align="right" size={f} t={t} delay={d + 200} steps={6} stagger={22} ink={i === 0 ? SF_AMBER : SF_INK} label={`${num(r.spent)} tokens`} />
            </div>
          );
        })}
        {rows.length === 0 && (
          <div className="sfw-tr" style={{ height: 120 }}>
            <Label>No departures today</Label>
          </div>
        )}
      </div>
      {more > 0 && <Label style={{ marginTop: 26 }}>+ {more} more {more === 1 ? 'club' : 'clubs'}</Label>}
    </>
  );
}

function OutroBoard({ stats, t, still, shareUrl }: { stats: WrappedStats; t: number; still: boolean; shareUrl: string }) {
  const big = fitTiles(COL_W, 10, 124);
  const extra = [stats.totals.bids ? `${num(stats.totals.bids)} bids` : null, stats.totals.durationMin != null ? boardDuration(stats.totals.durationMin) : null].filter(Boolean).join('  ·  ');
  return (
    <>
      <Status text="ARRIVED" t={t} style={{ marginTop: 40 }} />
      <div style={{ marginTop: 60, display: 'flex', flexDirection: 'column', gap: big * 0.12 }}>
        <BoardRow text="THANK YOU" length={10} size={big} t={t} delay={250} steps={6} stagger={45} />
        <BoardRow text="FOR FLYING" length={10} size={big} t={t} delay={500} steps={6} stagger={45} />
      </div>
      <span className={`sfw-cond ${still ? '' : 'sfw-in'}`} style={{ marginTop: 44, fontSize: 72, color: SF_AMBER, overflowWrap: 'anywhere', animationDelay: still ? undefined : '900ms' }}>
        {stats.tournament.name}
      </span>
      <div style={{ flex: '1 1 0' }} />
      <Hero label="Total fares" value={num(stats.totals.spent)} unit="TKN" t={t} still={still} delay={1000} max={150} />
      {extra && (
        <span className="sfw-silk" style={{ marginTop: 26, fontSize: 34, color: SF_INK }}>
          {extra}
        </span>
      )}
      <div className="sfw-dbl" style={{ marginTop: 40 }} />
      <div style={{ marginTop: 26, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <span className="sfw-mono" style={{ fontSize: 24, color: SF_AMBER }}>See yours at</span>
        <span className="sfw-mono" style={{ fontSize: 26, color: SF_INK, letterSpacing: '0.04em', textTransform: 'none', whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.3 }}>
          {shareUrl.replace(/^https?:\/\//, '')}
        </span>
      </div>
    </>
  );
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return boardText(iso);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();
}

/** Seconds as the hero: "4:12" in minutes, or "42" seconds. */
const timeHero = (s: number) => (s >= 60 ? { value: boardTime(s), unit: undefined, label: 'Minutes on the board' } : { value: two(s), unit: 'SEC', label: 'On the board' });

function body(props: WrappedSlideProps, t: number): React.ReactNode {
  const { kind, stats, still } = props;
  switch (kind) {
    case 'intro':
      return <IntroBoard stats={stats} t={t} still={still} />;
    case 'topSigning': {
      const s = stats.topSigning;
      if (!s) return null;
      return (
        <PlayerBoard
          t={t}
          still={still}
          spec={{ status: 'RECORD FARE', line: s.bids > 0 ? `The biggest ticket of the night, sealed after ${s.bids} ${s.bids === 1 ? 'bid' : 'bids'}.` : 'The biggest ticket of the night.', player: s.player, team: s.team, hero: { label: 'Fare', value: num(s.price), unit: 'TKN' } }}
        />
      );
    }
    case 'mostCompetitive': {
      const s = stats.mostCompetitive;
      if (!s) return null;
      const line = s.clubs > 1 ? `${s.clubs} clubs queued at the gate.` : 'The longest queue at the gate.';
      return (
        <PlayerBoard
          t={t}
          still={still}
          spec={{ status: 'FINAL CALL', line: s.price != null ? `${line} Went for ${num(s.price)}.` : line, player: s.player, team: s.team, hero: { label: 'Bids', value: two(s.bids) } }}
        />
      );
    }
    case 'biggestSpender': {
      const s = stats.biggestSpender;
      if (!s) return null;
      const share = s.share != null ? ` ${pct(s.share)}% of all tokens.` : '';
      return (
        <ClubBoard
          t={t}
          still={still}
          spec={{ status: 'FIRST CLASS', line: `${s.signings} ${s.signings === 1 ? 'signing' : 'signings'}, the biggest spend.${share}`, team: s.team, hero: { label: 'Spent', value: num(s.spent), unit: 'TKN' } }}
        />
      );
    }
    case 'mostActive': {
      const s = stats.mostActive;
      if (!s) return null;
      return (
        <ClubBoard
          t={t}
          still={still}
          spec={{ status: 'FREQUENT FLYER', line: `Hand up on ${s.lotsBidOn} ${s.lotsBidOn === 1 ? 'lot' : 'lots'}. Nobody bid more.`, team: s.team, hero: { label: 'Bids placed', value: two(s.bids) } }}
        />
      );
    }
    case 'rivalry': {
      const s = stats.rivalry;
      if (!s) return null;
      return <RivalryBoard a={s.a} b={s.b} lots={s.lots} bidsBetween={s.bidsBetween} t={t} still={still} />;
    }
    case 'bargain': {
      const s = stats.bargain;
      if (!s) return null;
      return <PlayerBoard t={t} still={still} spec={{ status: 'ECONOMY', line: 'The cheapest seat on the board.', player: s.player, team: s.team, hero: { label: 'Fare', value: num(s.price), unit: 'TKN' } }} />;
    }
    case 'biggestJump': {
      const s = stats.biggestJump;
      if (!s) return null;
      return (
        <PlayerBoard
          t={t}
          still={still}
          spec={{ status: 'UPGRADE', line: `From ${num(s.from)} to ${num(s.to)} in a single bid.`, player: s.player, team: s.team, hero: { label: 'One raise', value: `+${num(s.to - s.from)}`, unit: 'TKN' } }}
        />
      );
    }
    case 'longestLot': {
      const s = stats.longestLot;
      if (!s) return null;
      return <PlayerBoard t={t} still={still} spec={{ status: 'DELAYED', line: 'The longest wait at the gate.', player: s.player, team: s.team, hero: timeHero(s.seconds) }} />;
    }
    case 'squads':
      return <SquadsBoard stats={stats} t={t} still={still} />;
    case 'outro':
      return <OutroBoard stats={stats} t={t} still={still} shareUrl={props.shareUrl} />;
    case 'summary':
      return <SummaryBoard stats={stats} t={t} />;
    default:
      return null;
  }
}

function RivalryBoard({ a, b, lots, bidsBetween, t, still }: { a: WrappedTeam; b: WrappedTeam; lots: number; bidsBetween: number; t: number; still: boolean }) {
  const na = boardClub(a.name, 13);
  const nb = boardClub(b.name, 13);
  const L = Math.max(na.length, nb.length);
  const f = fitTiles(COL_W, L, 92, 1.3);
  const pa = teamPaint(a);
  const pb = teamPaint(b);
  return (
    <>
      <Status text="CONNECTING" t={t} style={{ marginTop: 40 }} />
      <p className={`sfw-line ${still ? '' : 'sfw-in'}`} style={{ margin: '22px 0 0' }}>
        Same gate, lot after lot. {bidsBetween} bids between them.
      </p>
      <div
        className={still ? '' : 'sfw-in'}
        style={{ flex: '1 1 0', minHeight: 0, marginTop: 34, background: '#151310', border: '1px solid #2B2822', borderRadius: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 44 }}
      >
        <Badge team={a} size={330} />
        <span className="sfw-cond" style={{ fontSize: 96, color: SF_AMBER }}>×</span>
        <Badge team={b} size={330} />
      </div>
      <div style={{ marginTop: 30, display: 'flex', flexDirection: 'column', gap: 18 }}>
        {[
          { team: a, name: na, paint: pa, d: 400 },
          { team: b, name: nb, paint: pb, d: 600 },
        ].map(r => (
          <div key={r.team.id} style={{ display: 'flex', alignItems: 'center', gap: f * 0.3 }}>
            <Badge team={r.team} size={f} />
            <BoardRow text={r.name} size={f} t={t} delay={r.d} steps={5} stagger={30} bg={r.paint.fill} ink={r.paint.ink} noSeam={r.paint.ink === SF_BG} label={r.team.name} />
          </div>
        ))}
      </div>
      <div style={{ marginTop: 36 }}>
        <Hero label="Lots fought over" value={two(lots)} t={t} still={still} max={150} />
      </div>
    </>
  );
}

/** One Wrapped slide of any kind, 1080x1920, as a Solari departures board. */
export const SolariWrappedSlide: React.FC<WrappedSlideProps> = props => {
  const { stats, index, count, still } = props;
  const t = useBoardClock(still, UNTIL);
  return (
    <div className="sfw" data-kind={props.kind} data-still={still ? '' : undefined}>
      <div className="sfw-housing">
        <div className="sfw-housing-in" />
      </div>
      <div className="sfw-col">
        <BoardHead tournament={stats.tournament.name} index={index} count={count} t={t} />
        {body(props, t)}
      </div>
    </div>
  );
};
