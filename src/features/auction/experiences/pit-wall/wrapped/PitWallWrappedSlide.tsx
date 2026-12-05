import React from 'react';
import type { WrappedPlayer, WrappedSlideProps, WrappedStats, WrappedTeam } from '../../../wrapped/contract';
import { COL_W, Cell, Chip, Head, HeroCell, Photo, Plate, Roll, Session } from './parts';
import { PW_BG, PW_INK, PW_MUTED, SECTOR, SESSION, type Sector, gapTo, lapTime, num, pct, raceTime, shortClub, teamPaint, towerName } from './timing';
import './wrapped.css';

/* =============================================================================
   Pit Wall Wrapped: the finished auction told as a race weekend on the timing screens.
   Every slide is one screen of carbon cells: the session (POLE POSITION, WHEEL TO WHEEL,
   LONGEST STINT...) with a sector-colour tick, one short line, the driver's photo or the
   team's chip, a timing-tower row, and one hero number in a timing cell in the sector colour
   (purple = a record, green = a good one, yellow = a slow one, red = a fight). The squads
   slide is the classification with gaps to the leader; the intro is the start gantry.
   ============================================================================= */

interface DriverSpec {
  kind: keyof typeof SESSION;
  line: React.ReactNode;
  player: WrappedPlayer;
  team: WrappedTeam | null;
  plate?: { text: string; lead?: boolean } | null;
  hero: { label: string; value: string; unit?: string };
  /** Extra timing row under the driver (the fastest lap on the longest-stint slide). */
  extra?: React.ReactNode;
}

const POS: Record<string, string> = { GOALKEEPER: 'GK', ALL_ROUNDER: 'ALL' };
const posPlate = (p: string | null) => (p ? (POS[p] ?? p.replace(/_/g, ' ').slice(0, 3)).toUpperCase() : null);

/** Timing-tower row for a driver: plate, team tick, chip, surname big, team under it. */
const DriverRow: React.FC<{ player: WrappedPlayer; team: WrappedTeam | null; plate?: { text: string; lead?: boolean } | null; still: boolean; i?: number }> = ({ player, team, plate, still, i = 3 }) => {
  const n = towerName(player.name);
  const paint = teamPaint(team);
  return (
    <Cell i={i} still={still} style={{ height: 150 }} inStyle={{ display: 'flex', alignItems: 'center', gap: 24, padding: '0 30px 0 36px' }}>
      <span className="pww-tick" style={{ background: team ? paint.tick : '#383D42' }} />
      {plate && <Plate text={plate.text} lead={plate.lead} size={96} />}
      <div style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <span className="pww-name" style={{ fontSize: 68 * n.k, overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {n.initial && <small style={{ fontSize: '0.55em', color: PW_MUTED, marginRight: '0.3em', fontWeight: 700 }}>{n.initial}</small>}
          {n.last}
        </span>
        <span className="pww-label" style={{ fontSize: 24, color: team ? PW_INK : PW_MUTED, overflow: 'hidden', textOverflow: 'ellipsis' }}>
          {team ? team.name : 'No sale'}
        </span>
      </div>
      {team && <Chip team={team} size={96} />}
    </Cell>
  );
};

const DriverScreen: React.FC<{ spec: DriverSpec; still: boolean }> = ({ spec, still }) => {
  const s = SESSION[spec.kind];
  return (
    <>
      <Session title={s.title} sector={s.sector} line={spec.line} still={still} />
      <Cell i={2} still={still} style={{ flex: '1 1 0', minHeight: 0 }}>
        <Photo player={spec.player} team={spec.team} still={still} />
      </Cell>
      <DriverRow player={spec.player} team={spec.team} plate={spec.plate} still={still} />
      {spec.extra}
      <HeroCell {...spec.hero} sector={s.sector} still={still} height={spec.extra ? 260 : 290} />
    </>
  );
};

/** Team screen: the chip big on the team's panel, the team name row, the hero cell. */
const TeamScreen: React.FC<{ kind: keyof typeof SESSION; line: React.ReactNode; team: WrappedTeam; sub: string; hero: { label: string; value: string; unit?: string }; still: boolean }> = ({
  kind,
  line,
  team,
  sub,
  hero,
  still,
}) => {
  const s = SESSION[kind];
  const paint = teamPaint(team);
  const name = shortClub(team.name).toUpperCase();
  const k = name.length > 18 ? 0.62 : name.length > 13 ? 0.76 : 1;
  return (
    <>
      <Session title={s.title} sector={s.sector} line={line} still={still} />
      <Cell i={2} still={still} style={{ flex: '1 1 0', minHeight: 0 }} inStyle={{ display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#1A1C1E' }}>
        <span className="pww-tick" style={{ background: paint.tick }} />
        <Speedlines color={paint.fill} />
        <Chip team={team} size={420} style={{ position: 'relative' }} />
      </Cell>
      <Cell i={3} still={still} style={{ height: 150 }} inStyle={{ display: 'flex', alignItems: 'center', gap: 24, padding: '0 30px 0 36px' }}>
        <span className="pww-tick" style={{ background: paint.tick }} />
        <div style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <span className="pww-name" style={{ fontSize: 68 * k, overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</span>
          <span className="pww-label" style={{ fontSize: 24, color: PW_INK }}>{sub}</span>
        </div>
      </Cell>
      <HeroCell {...hero} sector={s.sector} still={still} />
    </>
  );
};

/** Three slanted bands in the team colour behind a chip (inline SVG, export-safe). */
const Speedlines: React.FC<{ color: string }> = ({ color }) => (
  <svg viewBox="0 0 936 600" preserveAspectRatio="none" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} aria-hidden="true">
    <polygon points="0,600 220,0 330,0 110,600" fill={color} opacity="0.9" />
    <polygon points="150,600 370,0 410,0 190,600" fill={color} opacity="0.55" />
    <polygon points="240,600 460,0 480,0 260,600" fill={color} opacity="0.3" />
  </svg>
);

// ------------------------------------------------------------------ intro: the start gantry

function IntroScreen({ stats, still }: { stats: WrappedStats; still: boolean }) {
  const name = stats.tournament.name;
  return (
    <>
      <Cell i={1} still={still} style={{ height: 'auto' }} inStyle={{ display: 'flex', gap: 10, padding: 14, background: '#1A1C1E' }}>
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="pww-pod">
            <span className="pww-bulb" data-on="" data-anim={still ? undefined : ''} style={still ? undefined : { animationDelay: `${600 + i * 380}ms` }} />
            <span className="pww-bulb" data-on="" data-anim={still ? undefined : ''} style={still ? undefined : { animationDelay: `${600 + i * 380}ms` }} />
          </div>
        ))}
      </Cell>
      <div style={{ marginTop: 50, display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span className="pww-wide" style={{ fontSize: 150, lineHeight: 0.9 }}>Auction</span>
        <span className="pww-wide" style={{ fontSize: 150, lineHeight: 0.9, color: SECTOR.red }}>Wrapped</span>
      </div>
      <div style={{ marginTop: 40, display: 'flex', alignItems: 'center', gap: 28 }}>
        {stats.tournament.logoUrl && <Chip team={{ id: stats.tournament.id, name, logoUrl: stats.tournament.logoUrl, primary: null, secondary: null }} size={120} />}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
          <span className="pww-name" style={{ fontSize: name.length > 24 ? 50 : 64, whiteSpace: 'normal', lineHeight: 1.02 }}>{name}</span>
          {stats.tournament.date && <span className="pww-label">{fmtDate(stats.tournament.date)}</span>}
        </div>
      </div>
      <div style={{ flex: '1 1 0' }} />
      <p className="pww-line" style={{ marginBottom: 24 }}>Lights out and away we go. This is how the auction finished.</p>
      <HeroCell label="Players signed" value={String(stats.totals.playersSold)} sector="red" still={still} delay={2600} height={280} />
    </>
  );
}

// ------------------------------------------------------------------ squads: the classification

function ClassificationScreen({ stats, still }: { stats: WrappedStats; still: boolean }) {
  const MAX = 12;
  const rows = stats.squads.slice(0, MAX);
  const more = stats.squads.length - rows.length;
  const s = SESSION.squads;
  const leader = rows[0]?.spent ?? 0;
  const avail = 1362 - 104 - 236 - 56 - (more ? 50 : 0);
  const rowH = Math.min(112, Math.floor((avail - rows.length * 6) / Math.max(1, rows.length)));
  const f = Math.max(18, Math.round(rowH * 0.36));
  const spentW = Math.max(...rows.map(r => num(r.spent).length), 4) * f * 0.62 * 1.05;
  const gapW = Math.max(...rows.map((r, i) => gapTo(leader, r.spent, i).length), 6) * f * 0.62 * 0.62;
  return (
    <>
      <Session title={s.title} sector={s.sector} line="Every team, by tokens spent." still={still} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 18, padding: '18px 0 8px', height: 56 }}>
        <span className="pww-label" style={{ width: rowH * 0.8 + 18 }}>Pos</span>
        <span className="pww-label" style={{ flex: 1 }}>Team</span>
        <span className="pww-label" style={{ width: spentW, textAlign: 'right' }}>Spent</span>
        <span className="pww-label" style={{ width: gapW + 24, textAlign: 'right', paddingRight: 24 }}>Gap</span>
      </div>
      {rows.map((r, i) => {
        const lead = i === 0;
        const paint = teamPaint(r.team);
        const name = shortClub(r.team.name).toUpperCase();
        const k = name.length > 20 ? 0.66 : name.length > 15 ? 0.8 : 1;
        return (
          <div key={r.team.id} className="pww-cell" style={{ height: rowH }}>
            <div
              className="pww-in pww-trow"
              data-lead={lead ? '' : undefined}
              data-anim={still ? undefined : ''}
              style={{ '--i': i + 2, height: '100%', gap: 18, paddingRight: 24 } as React.CSSProperties}
            >
              <span className="pww-plate" style={{ width: rowH * 0.8, alignSelf: 'stretch', fontSize: f * 1.05, background: lead ? '#D5DAE0' : '#26282C', color: lead ? PW_BG : PW_INK, borderRadius: '4px 0 0 4px' }}>
                {i + 1}
              </span>
              <span style={{ width: 10, alignSelf: 'stretch', background: paint.tick, flex: 'none' }} />
              <Chip team={r.team} size={rowH * 0.6} />
              <div style={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span className="pww-name" style={{ fontSize: f * k, overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</span>
                <span className="pww-label" style={{ fontSize: Math.max(16, f * 0.5), color: lead ? '#4A5058' : PW_MUTED }}>
                  {r.signings} {r.signings === 1 ? 'signing' : 'signings'}
                </span>
              </div>
              <span className="pww-mono" style={{ fontSize: f, width: spentW, textAlign: 'right', color: lead ? PW_BG : PW_INK }}>{num(r.spent)}</span>
              <span className="pww-mono" style={{ fontSize: f * 0.62, width: gapW, textAlign: 'right', fontWeight: 700, color: lead ? SECTOR.purple : PW_MUTED, textTransform: 'uppercase' }}>
                {gapTo(leader, r.spent, i)}
              </span>
            </div>
          </div>
        );
      })}
      {rows.length === 0 && (
        <Cell still={still} style={{ height: 120 }} inStyle={{ display: 'flex', alignItems: 'center', padding: '0 36px' }}>
          <span className="pww-label">No classified finishers</span>
        </Cell>
      )}
      {more > 0 && <span className="pww-label" style={{ marginTop: 14 }}>+{more} more {more === 1 ? 'team' : 'teams'}</span>}
    </>
  );
}

// ------------------------------------------------------------------ rivalry: two teams side by side

function RivalryScreen({ a, b, lots, bidsBetween, still }: { a: WrappedTeam; b: WrappedTeam; lots: number; bidsBetween: number; still: boolean }) {
  const s = SESSION.rivalry;
  const row = (t: WrappedTeam, i: number) => {
    const paint = teamPaint(t);
    const name = shortClub(t.name).toUpperCase();
    const k = name.length > 18 ? 0.62 : name.length > 13 ? 0.78 : 1;
    return (
      <Cell key={t.id} i={3 + i} still={still} style={{ height: 112 }} inStyle={{ display: 'flex', alignItems: 'center', gap: 22, padding: '0 30px 0 36px' }}>
        <span className="pww-tick" style={{ background: paint.tick }} />
        <Chip team={t} size={72} />
        <span className="pww-name" style={{ fontSize: 56 * k, flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</span>
      </Cell>
    );
  };
  const pa = teamPaint(a);
  const pb = teamPaint(b);
  return (
    <>
      <Session title={s.title} sector={s.sector} line={`${num(bidsBetween)} bids traded, wheel to wheel, lot after lot.`} still={still} />
      <Cell i={2} still={still} style={{ flex: '1 1 0', minHeight: 0 }} inStyle={{ display: 'flex' }}>
        <div style={{ flex: 1, background: pa.fill, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Chip team={a} size={300} style={{ boxShadow: '0 0 0 6px rgba(17,18,19,0.35)' }} />
        </div>
        <div style={{ flex: 1, background: pb.fill, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Chip team={b} size={300} style={{ boxShadow: '0 0 0 6px rgba(17,18,19,0.35)' }} />
        </div>
        <span
          className="pww-wide"
          style={{ position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', fontSize: 64, background: PW_BG, color: PW_INK, padding: '18px 22px 14px', borderRadius: 4 }}
        >
          VS
        </span>
      </Cell>
      {row(a, 0)}
      {row(b, 1)}
      <HeroCell label="Lots fought over" value={String(lots)} sector={s.sector} still={still} height={260} />
    </>
  );
}

// ------------------------------------------------------------------ outro: the chequered flag

const Chequer: React.FC<{ w: number; h: number; sq: number }> = ({ w, h, sq }) => {
  const cols = Math.ceil(w / sq);
  const rows = Math.ceil(h / sq);
  const cells: React.ReactNode[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) if ((r + c) % 2 === 0) cells.push(<rect key={`${r}-${c}`} x={c * sq} y={r * sq} width={sq} height={sq} fill={PW_INK} />);
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={{ display: 'block' }} aria-hidden="true">
      <rect width={w} height={h} fill={PW_BG} />
      {cells}
    </svg>
  );
};

function OutroScreen({ stats, still, shareUrl }: { stats: WrappedStats; still: boolean; shareUrl: string }) {
  const s = SESSION.outro;
  return (
    <>
      <Cell i={1} still={still} style={{ height: 156 }} inStyle={{ background: PW_BG }}>
        <Chequer w={COL_W} h={156} sq={52} />
      </Cell>
      <Session i={2} title={s.title} sector="red" line={`That's the auction. Thanks for racing in ${stats.tournament.name}.`} still={still} />
      <div style={{ flex: '1 1 0' }} />
      <HeroCell i={3} label="Total spend" value={num(stats.totals.spent)} unit="TKN" sector="purple" still={still} height={280} />
      <div style={{ display: 'flex', gap: 6 }}>
        {stats.totals.bids > 0 && (
          <Cell i={4} still={still} style={{ flex: 1, height: 150 }} inStyle={{ padding: '28px 34px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <span className="pww-label">Bids</span>
            <Roll text={num(stats.totals.bids)} still={still} delay={700} className="pww-mono" style={{ fontSize: 64 }} />
          </Cell>
        )}
        {stats.totals.durationMin != null && (
          <Cell i={5} still={still} style={{ flex: 1, height: 150 }} inStyle={{ padding: '28px 34px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
            <span className="pww-label">Race time</span>
            <Roll text={raceTime(stats.totals.durationMin)} still={still} delay={800} className="pww-mono" style={{ fontSize: 64 }} />
          </Cell>
        )}
      </div>
      <Cell i={6} still={still} style={{ height: 'auto' }} inStyle={{ padding: '26px 34px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <span className="pww-label" style={{ color: SECTOR.red }}>See yours at</span>
        <span className="pww-mono" style={{ fontSize: 28, fontWeight: 500, letterSpacing: 0, whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.3 }}>
          {shareUrl.replace(/^https?:\/\//, '')}
        </span>
      </Cell>
    </>
  );
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

const plural = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;

function screen(props: WrappedSlideProps): React.ReactNode {
  const { kind, stats, still } = props;
  switch (kind) {
    case 'intro':
      return <IntroScreen stats={stats} still={still} />;
    case 'topSigning': {
      const s = stats.topSigning;
      if (!s) return null;
      return (
        <DriverScreen
          still={still}
          spec={{ kind, line: s.bids > 0 ? `Top of the timesheet after ${plural(s.bids, 'bid', 'bids')}.` : 'Top of the timesheet.', player: s.player, team: s.team, plate: { text: 'P1', lead: true }, hero: { label: 'Signing price', value: num(s.price), unit: 'TKN' } }}
        />
      );
    }
    case 'mostCompetitive': {
      const s = stats.mostCompetitive;
      if (!s) return null;
      const won = s.price != null && s.team ? ` Won for ${num(s.price)}.` : '';
      return (
        <DriverScreen
          still={still}
          spec={{ kind, line: `${plural(s.clubs, 'team', 'teams')} went for the gap.${won}`, player: s.player, team: s.team, plate: posPlate(s.player.position) ? { text: posPlate(s.player.position)! } : null, hero: { label: 'Bids on one lot', value: String(s.bids) } }}
        />
      );
    }
    case 'biggestSpender': {
      const s = stats.biggestSpender;
      if (!s) return null;
      const share = s.share != null ? ` ${pct(s.share)}% of all the spending.` : '';
      return <TeamScreen kind={kind} still={still} team={s.team} line={`Flat out in the auction.${share}`} sub={plural(s.signings, 'signing', 'signings')} hero={{ label: 'Spent', value: num(s.spent), unit: 'TKN' }} />;
    }
    case 'mostActive': {
      const s = stats.mostActive;
      if (!s) return null;
      return <TeamScreen kind={kind} still={still} team={s.team} line="Never off the throttle. Nobody bid more." sub={`Bid on ${plural(s.lotsBidOn, 'lot', 'lots')}`} hero={{ label: 'Bids placed', value: num(s.bids) }} />;
    }
    case 'rivalry': {
      const s = stats.rivalry;
      if (!s) return null;
      return <RivalryScreen a={s.a} b={s.b} lots={s.lots} bidsBetween={s.bidsBetween} still={still} />;
    }
    case 'bargain': {
      const s = stats.bargain;
      if (!s) return null;
      return (
        <DriverScreen
          still={still}
          spec={{ kind, line: 'The cheapest signing of the auction.', player: s.player, team: s.team, plate: posPlate(s.player.position) ? { text: posPlate(s.player.position)! } : null, hero: { label: 'Signing price', value: num(s.price), unit: 'TKN' } }}
        />
      );
    }
    case 'biggestJump': {
      const s = stats.biggestJump;
      if (!s) return null;
      return (
        <DriverScreen
          still={still}
          spec={{ kind, line: `From ${num(s.from)} to ${num(s.to)} in a single bid.`, player: s.player, team: s.team, plate: posPlate(s.player.position) ? { text: posPlate(s.player.position)! } : null, hero: { label: 'One raise', value: `+${num(s.to - s.from)}`, unit: 'TKN' } }}
        />
      );
    }
    case 'longestLot': {
      const s = stats.longestLot;
      if (!s) return null;
      const q = stats.quickestSale;
      const extra = q ? <FastestLap player={q.player} seconds={q.seconds} still={still} /> : undefined;
      return (
        <DriverScreen
          still={still}
          spec={{ kind, line: 'The longest lot on the board, first bid to last.', player: s.player, team: s.team, plate: posPlate(s.player.position) ? { text: posPlate(s.player.position)! } : null, hero: { label: 'Lot time', value: lapTime(s.seconds) }, extra }}
        />
      );
    }
    case 'squads':
      return <ClassificationScreen stats={stats} still={still} />;
    case 'outro':
      return <OutroScreen stats={stats} still={still} shareUrl={props.shareUrl} />;
    default:
      return null;
  }
}

/** The quickest sale as a purple fastest-lap row. */
const FastestLap: React.FC<{ player: WrappedPlayer; seconds: number; still: boolean }> = ({ player, seconds, still }) => {
  const n = towerName(player.name);
  return (
    <Cell i={4} still={still} style={{ height: 96 }} inStyle={{ display: 'flex', alignItems: 'center', gap: 22, padding: '0 34px 0 40px' }}>
      <span className="pww-tick" style={{ background: SECTOR.purple }} />
      <span className="pww-label" style={{ color: SECTOR.purple, fontWeight: 700 }}>Fastest lap</span>
      <span className="pww-name" style={{ fontSize: 40 * Math.max(0.75, n.k), flex: '1 1 auto', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{n.last}</span>
      <span className="pww-mono" style={{ fontSize: 48, color: SECTOR.purple }}>{lapTime(seconds)}</span>
    </Cell>
  );
};

/** One Wrapped slide of any kind, 1080x1920, as a Pit Wall timing screen. */
export const PitWallWrappedSlide: React.FC<WrappedSlideProps> = props => {
  const { stats, index, count, still, kind } = props;
  const sector: Sector = SESSION[kind]?.sector ?? 'red';
  return (
    <div className="pww" data-kind={kind} data-still={still ? '' : undefined} style={{ '--pww-sector': SECTOR[sector] } as React.CSSProperties}>
      <div className="pww-col">
        <Head tournament={stats.tournament.name} index={index} count={count} still={still} />
        {screen(props)}
      </div>
    </div>
  );
};

