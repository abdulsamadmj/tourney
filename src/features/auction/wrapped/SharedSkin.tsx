/**
 * The shared Auction Wrapped skin: the default for every theme without its own
 * (`AuctionExperience.wrapped`). Bold and uncluttered (one stat per slide, huge type, the theme's
 * tokens for colour and fonts), so it looks at home in any theme.
 *
 * Notes for skin authors (applies to theme skins too; see contract.ts):
 * - Each slide is a 1080x1920 box. Keep text and faces inside SAFE_TOP / SAFE_BOTTOM / SAFE_X;
 *   backgrounds may bleed to the edges.
 * - `still` is true while exporting: render the final frame, no animation (CSS animations are
 *   switched off under `[data-still]` here).
 * - PNG export (export.ts) serializes the slide into an SVG <foreignObject> with every computed
 *   style inlined, web fonts and images embedded as data URLs. What survives: colours, gradients
 *   (linear / radial / conic), border-radius, box-shadow, text-shadow, transforms, opacity,
 *   clip-path: polygon()/inset()/circle(), CSS filters on elements (blur, drop-shadow, grayscale),
 *   mix-blend-mode, ::before / ::after (copied as generated rules), inline <svg>, <img> (cover /
 *   contain). What does NOT: `backdrop-filter` (dropped by Chrome inside foreignObject),
 *   `mask-image` / `clip-path` / `filter` pointing at url(#id) of an SVG elsewhere in the page,
 *   <canvas> / <video> / WebGL (not serialized: draw them as <img> instead), background-attachment
 *   fixed, and anything that only exists mid-animation. CSS `url()` images other than
 *   background-image (e.g. border-image, list-style-image) are not embedded. Fonts must come from
 *   @font-face rules (Google Fonts links are fine); local-only fonts fall back.
 * - Photos and badges: use <img> (or the Photo / TeamBadge helpers in parts.tsx). Same-origin
 *   `/media/...` URLs and CORS-enabled hosts embed; a host that refuses CORS is replaced by the
 *   theme surface colour in the PNG.
 * - Video export (video/): the slide is rendered animated (`still` false), its CSS animations are
 *   paused and seeked through the Web Animations API, and 4-10 moments of the entrance (up to 3 s)
 *   are serialized as above and crossfaded, then the still is held. So animate entrances with CSS
 *   animations (`@keyframes`, staggered with `animation-delay`), not transitions or JS timers.
 *   Infinite loops stay at their first frame. An entrance driven from JavaScript (a clock in state) must read
 *   `useWrappedFrameClock` (frameClock.ts) and render that slide time when it is set (Solari's
 *   flaps do); otherwise the video shows only the still with the push-in for it.
 */
import React from 'react';
import { QrCode } from '@/lib/qr/QrCodeSvg';
import {
  SAFE_BOTTOM,
  SAFE_TOP,
  SAFE_X,
  STORY_H,
  STORY_W,
  fmtTkn,
  type WrappedSkin,
  type WrappedSlideProps,
  type WrappedStats,
  type WrappedTeam,
} from './contract';
import { FitText, Photo, TeamBadge, TournamentMark, useTeamFill } from './parts';
import { fmtDuration, fmtMinutes, fmtNum, summaryCells, summarySquads, summaryTotals } from './slides';
import './wrapped.css';

const KICKERS: Record<WrappedSlideProps['kind'], string> = {
  intro: 'Auction Wrapped',
  topSigning: 'The big one',
  mostCompetitive: 'Most fought-over',
  biggestSpender: 'Biggest spender',
  mostActive: 'Paddle always up',
  rivalry: 'The rivalry',
  bargain: 'Steal of the night',
  biggestJump: 'Biggest jump',
  longestLot: 'The marathon',
  squads: "Every club's haul",
  outro: "That's a wrap",
  summary: 'All the stats',
};

const shortDate = (iso: string | null) => {
  if (!iso) return null;
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
};

/** Staggered entrance (off when still). */
const In: React.FC<{ d?: number; className?: string; style?: React.CSSProperties; children: React.ReactNode }> = ({
  d = 0,
  className = '',
  style,
  children,
}) => (
  <div className={`wr-in ${className}`} style={{ ...style, animationDelay: `${d}ms` }}>
    {children}
  </div>
);

/** The slide's big number: as large as fits one line (up to `max` px), in the accent. */
const HeroN: React.FC<{ d?: number; max?: number; children: React.ReactNode }> = ({ d = 0, max = 400, children }) => (
  <In d={d} className="wr-hero-n wr-accent">
    <FitText max={max} min={120} lines={1} lineHeight={0.8}>
      {children}
    </FitText>
  </In>
);

const Price: React.FC<{ value: number; size: number; className?: string }> = ({ value, size, className = '' }) => (
  <div className={`wr-price ${className}`} style={{ fontSize: size }}>
    {fmtNum(value)}
    <span className="wr-price-unit" style={{ fontSize: Math.round(size * 0.3) }}>
      TKN
    </span>
  </div>
);

const TeamLine: React.FC<{ team: WrappedTeam; prefix?: string; extra?: string; size?: number }> = ({ team, prefix, extra, size = 84 }) => (
  <div className="wr-teamline">
    <TeamBadge team={team} size={size} />
    <div className="wr-teamline-text">
      {prefix && <span className="wr-muted">{prefix} </span>}
      <span className="wr-strong">{team.name}</span>
      {extra && <span className="wr-muted"> · {extra}</span>}
    </div>
  </div>
);

function Frame({
  props,
  team,
  children,
}: {
  props: WrappedSlideProps;
  /** The slide's club: its colour tints the stripe and glow (else the theme accent). */
  team?: WrappedTeam | null;
  children: React.ReactNode;
}) {
  const { stats, index, count, kind, still } = props;
  const fill = useTeamFill();
  const accent = fill(team);
  return (
    <div
      className="wr-root"
      data-still={still ? '' : undefined}
      data-kind={kind}
      style={
        {
          width: STORY_W,
          height: STORY_H,
          '--wr-team': accent ?? 'var(--accent)',
          '--wr-safe-top': `${SAFE_TOP}px`,
          '--wr-safe-bottom': `${SAFE_BOTTOM}px`,
          '--wr-safe-x': `${SAFE_X}px`,
        } as React.CSSProperties
      }
    >
      <div className="wr-bg" aria-hidden />
      <div className="wr-safe">
        <header className="wr-head">
          <TournamentMark tournament={stats.tournament} size={64} />
          <span className="wr-head-name">{stats.tournament.name}</span>
          <span className="wr-head-count">
            {String(index + 1).padStart(2, '0')}/{String(count).padStart(2, '0')}
          </span>
        </header>
        <In className="wr-kicker">{KICKERS[kind]}</In>
        <main className="wr-body">{children}</main>
        <footer className="wr-foot">
          <span className="wr-wordmark">Tourney</span>
          <span className="wr-foot-tag">Auction Wrapped</span>
        </footer>
      </div>
    </div>
  );
}

function Intro(p: WrappedSlideProps) {
  const { stats } = p;
  const t = stats.totals;
  const date = shortDate(stats.tournament.date);
  return (
    <Frame props={p}>
      <In d={80}>
        <FitText as="h1" max={190} min={72} lines={2} className="wr-display">
          {stats.tournament.name}
        </FitText>
      </In>
      {date && (
        <In d={140} className="wr-sub">
          {date}
        </In>
      )}
      <div className="wr-grow" />
      <div className="wr-stack">
        <In d={220} className="wr-bigstat">
          <span className="wr-bigstat-n wr-accent">{fmtNum(t.playersSold)}</span>
          <span className="wr-bigstat-l">players sold</span>
        </In>
        <In d={300} className="wr-bigstat">
          <span className="wr-bigstat-n">{fmtNum(t.bids)}</span>
          <span className="wr-bigstat-l">bids</span>
        </In>
        <In d={380} className="wr-bigstat">
          <span className="wr-bigstat-n">{fmtNum(t.spent)}</span>
          <span className="wr-bigstat-l">tokens spent</span>
        </In>
        {t.durationMin !== null && t.durationMin > 0 && (
          <In d={460} className="wr-sub">
            {fmtMinutes(t.durationMin)} of bidding
          </In>
        )}
      </div>
    </Frame>
  );
}

function TopSigning(p: WrappedSlideProps) {
  const s = p.stats.topSigning!;
  return (
    <Frame props={p} team={s.team}>
      <In d={60} className="wr-sub">
        The most expensive signing
      </In>
      <In d={120} className="wr-photo-hero">
        <Photo player={s.player} className="wr-photo-fill" />
      </In>
      <In d={200}>
        <FitText as="h2" max={130} min={56} lines={2} className="wr-display">
          {s.player.name}
        </FitText>
      </In>
      <In d={260}>
        <Price value={s.price} size={230} className="wr-accent" />
      </In>
      <In d={320}>
        <TeamLine team={s.team} prefix="to" extra={s.bids === 1 ? '1 bid' : `${s.bids} bids`} />
      </In>
    </Frame>
  );
}

function MostCompetitive(p: WrappedSlideProps) {
  const s = p.stats.mostCompetitive!;
  return (
    <Frame props={p} team={s.team}>
      <In d={60} className="wr-sub">
        The lot with the most bids
      </In>
      <HeroN d={120}>{fmtNum(s.bids)}</HeroN>
      <In d={180} className="wr-hero-l">
        bids
      </In>
      <In d={220} className="wr-sub">
        {s.clubs} {s.clubs === 1 ? 'club' : 'clubs'} in the race
      </In>
      <div className="wr-grow" />
      <In d={260} className="wr-card">
        <Photo player={s.player} className="wr-card-photo" />
        <div className="wr-card-text">
          <FitText max={88} min={44} lines={2} className="wr-display">
            {s.player.name}
          </FitText>
          {s.startPrice !== null && s.price !== null && (
            <div className="wr-card-line">
              {fmtNum(s.startPrice)} <span className="wr-accent">→</span> {fmtTkn(s.price)}
            </div>
          )}
          {s.team ? (
            <div className="wr-card-team">
              <TeamBadge team={s.team} size={56} />
              <span>{s.team.name}</span>
            </div>
          ) : (
            <div className="wr-card-line wr-muted">Went unsold</div>
          )}
        </div>
      </In>
    </Frame>
  );
}

function BiggestSpender(p: WrappedSlideProps) {
  const s = p.stats.biggestSpender!;
  const ofPurse = s.purse ? Math.min(1, s.spent / s.purse) : null;
  return (
    <Frame props={p} team={s.team}>
      <In d={60} className="wr-sub">
        The club that spent the most
      </In>
      <In d={120} className="wr-badge-hero">
        <TeamBadge team={s.team} size={340} />
      </In>
      <In d={190}>
        <FitText as="h2" max={150} min={64} lines={2} className="wr-display">
          {s.team.name}
        </FitText>
      </In>
      <In d={250}>
        <Price value={s.spent} size={230} className="wr-accent" />
      </In>
      <In d={310} className="wr-sub">
        {s.signings} {s.signings === 1 ? 'signing' : 'signings'}
        {s.share !== null && ` · ${Math.round(s.share * 100)}% of all spending`}
      </In>
      {ofPurse !== null && (
        <In d={370} className="wr-meter">
          <div className="wr-meter-bar">
            <div className="wr-meter-fill" style={{ width: `${Math.round(ofPurse * 100)}%` }} />
          </div>
          <span className="wr-meter-l">{Math.round(ofPurse * 100)}% of the purse</span>
        </In>
      )}
    </Frame>
  );
}

function MostActive(p: WrappedSlideProps) {
  const s = p.stats.mostActive!;
  return (
    <Frame props={p} team={s.team}>
      <In d={60} className="wr-sub">
        The club that bid the most
      </In>
      <In d={120} className="wr-badge-hero">
        <TeamBadge team={s.team} size={220} />
      </In>
      <In d={180}>
        <FitText as="h2" max={120} min={56} lines={2} className="wr-display">
          {s.team.name}
        </FitText>
      </In>
      <div className="wr-grow" />
      <HeroN d={240} max={320}>{fmtNum(s.bids)}</HeroN>
      <In d={300} className="wr-hero-l">
        bids
      </In>
      <In d={340} className="wr-sub">
        across {s.lotsBidOn} {s.lotsBidOn === 1 ? 'lot' : 'lots'}
      </In>
    </Frame>
  );
}

function Rivalry(p: WrappedSlideProps) {
  const s = p.stats.rivalry!;
  return (
    <Frame props={p}>
      <In d={60} className="wr-sub">
        The two clubs that clashed most
      </In>
      <div className="wr-vs">
        <In d={120} className="wr-vs-side">
          <TeamBadge team={s.a} size={230} />
          <FitText max={68} min={36} lines={2} className="wr-display wr-center">
            {s.a.name}
          </FitText>
        </In>
        <In d={180} className="wr-vs-mark">
          vs
        </In>
        <In d={240} className="wr-vs-side">
          <TeamBadge team={s.b} size={230} />
          <FitText max={68} min={36} lines={2} className="wr-display wr-center">
            {s.b.name}
          </FitText>
        </In>
      </div>
      <div className="wr-grow" />
      <HeroN d={300}>{fmtNum(s.lots)}</HeroN>
      <In d={360} className="wr-hero-l">
        {s.lots === 1 ? 'lot' : 'lots'} head to head
      </In>
      <In d={400} className="wr-sub">
        {fmtNum(s.bidsBetween)} bids traded between them
      </In>
    </Frame>
  );
}

function Bargain(p: WrappedSlideProps) {
  const s = p.stats.bargain!;
  return (
    <Frame props={p} team={s.team}>
      <In d={60} className="wr-sub">
        The cheapest signing
      </In>
      <In d={120} className="wr-photo-hero">
        <Photo player={s.player} className="wr-photo-fill" />
      </In>
      <In d={200}>
        <FitText as="h2" max={130} min={56} lines={2} className="wr-display">
          {s.player.name}
        </FitText>
      </In>
      <In d={260}>
        <Price value={s.price} size={230} className="wr-accent" />
      </In>
      <In d={320}>
        <TeamLine team={s.team} prefix="to" />
      </In>
    </Frame>
  );
}

function BiggestJump(p: WrappedSlideProps) {
  const s = p.stats.biggestJump!;
  return (
    <Frame props={p} team={s.team}>
      <In d={60} className="wr-sub">
        The biggest raise in one bid
      </In>
      <HeroN d={120}>+{fmtNum(s.to - s.from)}</HeroN>
      <In d={180} className="wr-hero-l">
        {fmtNum(s.from)} → {fmtTkn(s.to)}
      </In>
      <div className="wr-grow" />
      <In d={260} className="wr-card">
        <Photo player={s.player} className="wr-card-photo" />
        <div className="wr-card-text">
          <FitText max={88} min={44} lines={2} className="wr-display">
            {s.player.name}
          </FitText>
          <div className="wr-card-team">
            <TeamBadge team={s.team} size={56} />
            <span>{s.team.name}</span>
          </div>
        </div>
      </In>
    </Frame>
  );
}

function LongestLot(p: WrappedSlideProps) {
  const l = p.stats.longestLot;
  const q = p.stats.quickestSale;
  return (
    <Frame props={p} team={l?.team}>
      {l && (
        <>
          <In d={60} className="wr-sub">
            The longest lot, first bid to last
          </In>
          <HeroN d={120} max={q ? 300 : 400}>{fmtDuration(l.seconds)}</HeroN>
          <In d={180} className="wr-card wr-card-sm">
            <Photo player={l.player} className="wr-card-photo" />
            <div className="wr-card-text">
              <FitText max={80} min={40} lines={2} className="wr-display">
                {l.player.name}
              </FitText>
              {l.team ? (
                <div className="wr-card-team">
                  <TeamBadge team={l.team} size={52} />
                  <span>{l.team.name}</span>
                </div>
              ) : (
                <div className="wr-card-line wr-muted">Went unsold</div>
              )}
            </div>
          </In>
        </>
      )}
      <div className="wr-grow" />
      {q && (
        <In d={260} className="wr-quick">
          <div className="wr-quick-k">Quickest sale</div>
          <div className="wr-quick-row">
            <span className="wr-quick-n">{fmtDuration(q.seconds)}</span>
            <div className="wr-quick-text">
              <FitText max={64} min={36} lines={2} className="wr-display">
                {q.player.name}
              </FitText>
              <div className="wr-muted">
                {fmtTkn(q.price)} · {q.team.name}
              </div>
            </div>
          </div>
        </In>
      )}
    </Frame>
  );
}

function Squads(p: WrappedSlideProps) {
  const fill = useTeamFill();
  const rows = p.stats.squads.slice(0, 12);
  const max = Math.max(1, ...rows.map(r => r.spent));
  const rowH = Math.min(140, Math.floor(960 / Math.max(rows.length, 1)));
  const badge = Math.round(rowH * 0.56);
  return (
    <Frame props={p}>
      <In d={60} className="wr-sub">
        Most spent first
      </In>
      <div className="wr-squads">
        {rows.map((r, i) => (
          <In key={r.team.id} d={100 + i * 50} className="wr-squad" style={{ height: rowH, ['--wr-row' as string]: fill(r.team) }}>
            <TeamBadge team={r.team} size={badge} />
            <div className="wr-squad-main">
              <div className="wr-squad-top">
                <span className="wr-squad-name" style={{ fontSize: Math.round(rowH * 0.32) }}>
                  {r.team.name}
                </span>
                <span className="wr-squad-spent" style={{ fontSize: Math.round(rowH * 0.32) }}>
                  {fmtNum(r.spent)}
                </span>
              </div>
              <div className="wr-squad-bar">
                <div className="wr-squad-fill" style={{ width: `${Math.max(2, Math.round((r.spent / max) * 100))}%` }} />
              </div>
              <div className="wr-squad-sub" style={{ fontSize: Math.round(rowH * 0.19) }}>
                {r.signings} {r.signings === 1 ? 'signing' : 'signings'}
                {r.topBuy && ` · top buy ${r.topBuy.player.name} (${fmtNum(r.topBuy.price)})`}
              </div>
            </div>
          </In>
        ))}
      </div>
    </Frame>
  );
}

function Outro(p: WrappedSlideProps) {
  const { stats, shareUrl } = p;
  const t = stats.totals;
  const shown = shareUrl.replace(/^https?:\/\//, '');
  return (
    <Frame props={p}>
      <In d={80}>
        <FitText as="h1" max={170} min={64} lines={2} className="wr-display">
          {stats.tournament.name}
        </FitText>
      </In>
      <In d={150} className="wr-outro-lines">
        <div>
          <span className="wr-accent">{fmtNum(t.playersSold)}</span> players.
        </div>
        <div>
          <span className="wr-accent">{fmtNum(t.bids)}</span> bids.
        </div>
        <div>
          <span className="wr-accent">{fmtNum(t.spent)}</span> tokens.
        </div>
      </In>
      <div className="wr-grow" />
      {shareUrl && (
        <In d={260} className="wr-qr">
          <div className="wr-qr-code">
            <QrCode value={shareUrl} size={220} ecc="M" title="Auction Wrapped link" />
          </div>
          <div className="wr-qr-text">
            <div className="wr-strong">Relive the auction</div>
            <div className="wr-muted wr-qr-url">{shown}</div>
          </div>
        </In>
      )}
    </Frame>
  );
}

/** The stat sheet: every stat at once (totals strip, a 3-column grid of the headline stats, squads table). */
function Summary(p: WrappedSlideProps) {
  const fill = useTeamFill();
  const totals = summaryTotals(p.stats);
  const cells = summaryCells(p.stats);
  const { rows, more } = summarySquads(p.stats, cells.length > 6 ? 8 : 11);
  const rowH = rows.length + (more ? 1 : 0) <= 5 ? 54 : 42;
  return (
    <Frame props={p}>
      <In d={60} className="wr-sum-totals">
        {totals.map(t => (
          <div key={t.key} className="wr-sum-total">
            <span className="wr-sum-total-n">{t.value}</span>
            <span className="wr-sum-total-l">{t.label}</span>
          </div>
        ))}
      </In>
      {cells.length > 0 && (
        <div className="wr-sum-grid" data-cols={cells.length <= 4 ? 2 : 3}>
          {cells.map((c, i) => (
            <In key={c.key} d={100 + i * 40} className="wr-sum-cell" style={{ ['--wr-row' as string]: fill(c.team) ?? 'var(--accent)' }}>
              <span className="wr-sum-cell-l">{c.label}</span>
              <FitText max={60} min={30} lines={1} lineHeight={1} className="wr-sum-cell-n">
                {c.value}
              </FitText>
              <span className="wr-sum-cell-d">{c.detail}</span>
            </In>
          ))}
        </div>
      )}
      {rows.length > 0 && (
        <In d={480} className="wr-sum-table">
          <div className="wr-sum-tr wr-sum-th">
            <span />
            <span>Club</span>
            <span className="wr-sum-num">Signed</span>
            <span className="wr-sum-num">Spent</span>
            <span>Top buy</span>
          </div>
          {rows.map(r => (
            <div key={r.team.id} className="wr-sum-tr" style={{ height: rowH }}>
              <TeamBadge team={r.team} size={rowH - 14} wide={1} />
              <span className="wr-sum-club">{r.team.name}</span>
              <span className="wr-sum-num">{fmtNum(r.signings)}</span>
              <span className="wr-sum-num wr-sum-spent">{fmtNum(r.spent)}</span>
              <span className="wr-sum-top">{r.topBuy ? r.topBuy.player.name : '–'}</span>
            </div>
          ))}
          {more > 0 && <div className="wr-sum-more">+{more} more {more === 1 ? 'club' : 'clubs'}</div>}
        </In>
      )}
    </Frame>
  );
}

const SLIDES: Record<WrappedSlideProps['kind'], (p: WrappedSlideProps) => React.ReactElement> = {
  intro: Intro,
  topSigning: TopSigning,
  mostCompetitive: MostCompetitive,
  biggestSpender: BiggestSpender,
  mostActive: MostActive,
  rivalry: Rivalry,
  bargain: Bargain,
  biggestJump: BiggestJump,
  longestLot: LongestLot,
  squads: Squads,
  outro: Outro,
  summary: Summary,
};

/** Renders one slide; a slide whose stat is missing renders the intro instead of crashing. */
export const SharedSlide: React.FC<WrappedSlideProps> = props => {
  const S = SLIDES[props.kind];
  const ok = (k: WrappedSlideProps['kind'], st: WrappedStats) =>
    k === 'intro' || k === 'outro' || k === 'squads' || k === 'summary' || (k === 'longestLot' ? !!(st.longestLot || st.quickestSale) : st[k] !== null);
  return ok(props.kind, props.stats) ? <S {...props} /> : <Intro {...props} />;
};

export const sharedWrappedSkin: WrappedSkin = { Slide: SharedSlide };
export default sharedWrappedSkin;
