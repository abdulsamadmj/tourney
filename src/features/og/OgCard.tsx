/**
 * The 1200x630 link preview cards of a tournament, in-app (docs/design/LINK_PREVIEWS.md): the live
 * preview in Settings > Link previews (private tournaments, images not drawn yet) and /dev/og. The
 * images links show are drawn on the server from the same markup and og.css
 * (src/lib/og/cardHtml.ts): change both together and bump OG_TEMPLATE_VERSION. One template,
 * themed through the tournament theme's CSS variables (`data-theme` on the card itself, so it renders
 * in the tournament's theme whatever the page shows), with light per-theme accents in og.css.
 *
 * - Readable as a WhatsApp thumbnail: huge name, few words, everything important inside the central
 *   ~1000x520 (OG_SAFE_X / OG_SAFE_Y); backgrounds bleed to the edges.
 * - Logos are shown as they are (max width / height, natural aspect, never cropped or enclosed);
 *   a monogram only when there is no logo.
 * - Export-safe CSS (see src/features/auction/wrapped/SharedSkin.tsx): no backdrop-filter, no
 *   url(#id) references outside the card, images as <img>.
 * `/dev/og?kind=&theme=` previews a card at 1:1.
 */
import React, { useState } from 'react';
import { FitText } from '@/features/auction/wrapped/parts';
import { monogram } from '@/features/auction/live/teamIdentity';
import { OG_H, OG_W, type OgKind } from '@/lib/og/contract';
import { fmtRupees, fundPercent, ogFeaturesChip, ogSportKicker, ogTeamsChip, type OgCardData, type OgTeam } from '@/lib/og/inputs';
import type { WrappedPlayer } from '@/features/auction/wrapped/contract';
import './og.css';

export const OG_SAFE_X = 100;
export const OG_SAFE_Y = 55;

const fmtNum = (n: number) => Math.round(n).toLocaleString('en-IN');
const plural = (n: number, one: string, many = `${one}s`) => `${fmtNum(n)} ${n === 1 ? one : many}`;

/** "Sat 5 Dec 2026" from YYYY-MM-DD (calendar date, no time zone shift). */
export function ogDate(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** A logo as it is (bounded box, natural aspect), else the monogram tile. */
const Logo: React.FC<{ url: string | null; name: string; max: number; className?: string; mono?: React.CSSProperties }> = ({ url, name, max, className = '', mono }) => {
  const [broken, setBroken] = useState(false);
  if (url && !broken) {
    return (
      <img
        className={`og-logo-img ${className}`}
        src={url}
        alt=""
        draggable={false}
        crossOrigin="anonymous"
        onError={() => setBroken(true)}
        style={{ maxWidth: max, maxHeight: max }}
      />
    );
  }
  return (
    <span className={`og-mono ${className}`} style={{ width: max, height: max, fontSize: Math.round(max * 0.4), ...mono }}>
      {monogram(name)}
    </span>
  );
};

const TeamLogo: React.FC<{ team: Pick<OgTeam, 'name' | 'logoUrl' | 'primary' | 'secondary'>; size: number }> = ({ team, size }) => (
  <Logo
    url={team.logoUrl}
    name={team.name}
    max={size}
    className="og-team"
    mono={team.primary ? { background: team.primary, color: team.secondary && team.secondary !== team.primary ? team.secondary : '#fff' } : undefined}
  />
);

const Photo: React.FC<{ player: WrappedPlayer }> = ({ player }) => {
  const [broken, setBroken] = useState(false);
  if (player.photoUrl && !broken) {
    return <img className="og-photo-img" src={player.photoUrl} alt="" draggable={false} crossOrigin="anonymous" onError={() => setBroken(true)} />;
  }
  return <span className="og-photo-mono">{monogram(player.name)}</span>;
};

const Brand: React.FC = () => (
  <span className="og-brand" aria-hidden="true">
    <span className="og-brand-dot" />
    Tourney
  </span>
);

const KICKER: Record<OgKind, (d: OgCardData) => string> = {
  tournament: ogSportKicker,
  auction: d => (d.auction === 'after' ? 'Auction results' : 'Live player auction'),
  wrapped: d => (d.auction === 'after' ? 'Auction Wrapped' : 'Auction Wrapped · so far'),
  replay: () => 'Watch the auction again',
  fund: () => 'Community fund',
};

function metaLine(d: OgCardData): string | null {
  return [ogDate(d.tournament.date), d.tournament.venue].filter(Boolean).join('  ·  ') || null;
}

/** Name + logo + kicker + date / venue: the head every card shares. */
const Head: React.FC<{ d: OgCardData; kind: OgKind; logo: number; nameMax: number; nameMin?: number }> = ({ d, kind, logo, nameMax, nameMin = 48 }) => {
  const meta = metaLine(d);
  return (
    <div className="og-head">
      {logo > 0 && (
        <div className="og-logo" style={{ width: logo, height: logo }}>
          <Logo url={d.tournament.logoUrl} name={d.tournament.name} max={logo} />
        </div>
      )}
      <div className="og-head-text">
        <div className="og-kicker">
          {kind === 'auction' && d.auction === 'live' && <span className="og-live-dot" />}
          <span>{KICKER[kind](d)}</span>
        </div>
        <FitText as="h1" className="og-name" max={nameMax} min={nameMin} lines={2} lineHeight={0.95}>
          {d.tournament.name}
        </FitText>
        {meta && <div className="og-meta">{meta}</div>}
      </div>
    </div>
  );
};

const TeamsRow: React.FC<{ teams: OgTeam[]; size?: number; max?: number }> = ({ teams, size = 66, max = 8 }) => {
  if (!teams.length) return null;
  const shown = teams.slice(0, max);
  const more = teams.length - shown.length;
  return (
    <div className="og-teams">
      {shown.map(t => (
        <span key={t.id} className="og-teams-item" style={{ width: size, height: size }}>
          <TeamLogo team={t} size={size} />
        </span>
      ))}
      {more > 0 && <span className="og-teams-more">+{more}</span>}
    </div>
  );
};

const TournamentBody: React.FC<{ d: OgCardData }> = ({ d }) => {
  const count = ogTeamsChip(d);
  return (
    <>
      <Head d={d} kind="tournament" logo={210} nameMax={112} />
      <div className="og-foot">
        <div className="og-chips">
          {count && <span className="og-chip og-chip-strong">{count}</span>}
          <span className="og-chip">{ogFeaturesChip(d)}</span>
        </div>
        <Brand />
      </div>
    </>
  );
};

const AuctionBody: React.FC<{ d: OgCardData }> = ({ d }) => {
  const w = d.wrapped;
  return (
    <>
      <Head d={d} kind="auction" logo={190} nameMax={104} />
      <div className="og-foot">
        <div className="og-foot-main">
          <TeamsRow teams={d.teams} />
          {d.auction === 'after' && w && w.totals.playersSold > 0 && (
            <div className="og-stat-line">
              {plural(w.totals.playersSold, 'player')} sold · {fmtNum(w.totals.spent)} TKN
            </div>
          )}
        </div>
        <Brand />
      </div>
    </>
  );
};

const WrappedBody: React.FC<{ d: OgCardData }> = ({ d }) => {
  const w = d.wrapped;
  const top = w?.topSigning ?? null;
  const spender = w?.biggestSpender ?? null;
  const meta = metaLine(d);
  return (
    <div className="og-wrapped">
      <div className="og-photo">
        {top && <Photo player={top.player} />}
        {top && <div className="og-price">{fmtNum(top.price)} TKN</div>}
      </div>
      <div className="og-wrapped-text">
        <div className="og-wrapped-head">
          <div className="og-logo og-logo-sm" style={{ width: 84, height: 84 }}>
            <Logo url={d.tournament.logoUrl} name={d.tournament.name} max={84} />
          </div>
          <div className="og-wrapped-title">
            <div className="og-kicker">{KICKER.wrapped(d)}</div>
            <FitText className="og-name og-name-sm" max={52} min={30} lines={1} lineHeight={1}>
              {d.tournament.name}
            </FitText>
          </div>
        </div>
        {top && (
          <div className="og-top">
            <div className="og-label">Top signing</div>
            <FitText className="og-player" max={84} min={44} lines={2} lineHeight={0.95}>
              {top.player.name}
            </FitText>
            <div className="og-club">
              <TeamLogo team={top.team} size={48} />
              <span>to {top.team.name}</span>
            </div>
          </div>
        )}
        {spender && (
          <div className="og-spender">
            <span className="og-label">Biggest spender</span>
            <TeamLogo team={spender.team} size={40} />
            <span className="og-spender-name">{spender.team.name}</span>
            <span className="og-spender-amt">{fmtNum(spender.spent)} TKN</span>
          </div>
        )}
        <div className="og-wrapped-foot">
          {meta ? <span className="og-meta og-meta-sm">{meta}</span> : <span />}
          <Brand />
        </div>
      </div>
    </div>
  );
};

const ReplayBody: React.FC<{ d: OgCardData }> = ({ d }) => {
  const t = d.wrapped?.totals;
  const cells = t
    ? [
        [fmtNum(t.playersSold), t.playersSold === 1 ? 'player' : 'players'],
        [fmtNum(t.spent), 'TKN spent'],
        [fmtNum(t.bids), t.bids === 1 ? 'bid' : 'bids'],
        ...(t.durationMin ? [[fmtNum(t.durationMin), 'minutes']] : []),
      ]
    : [];
  return (
    <>
      <div className="og-replay-head">
        <div className="og-play" aria-hidden="true">
          <svg viewBox="0 0 100 100" width="150" height="150">
            <circle cx="50" cy="50" r="48" className="og-play-disc" />
            <path d="M40 30 L72 50 L40 70 Z" className="og-play-tri" />
          </svg>
        </div>
        <Head d={d} kind="replay" logo={0} nameMax={100} />
      </div>
      <div className="og-foot">
        <div className="og-totals">
          {d.tournament.logoUrl && (
            <span className="og-totals-logo">
              <Logo url={d.tournament.logoUrl} name={d.tournament.name} max={72} />
            </span>
          )}
          {cells.map(([n, l]) => (
            <span key={l} className="og-total">
              <b>{n}</b> {l}
            </span>
          ))}
        </div>
        <Brand />
      </div>
    </>
  );
};

/** Same markup as the server card (src/lib/og/cardHtml.ts BODIES.fund). */
const FundBody: React.FC<{ d: OgCardData }> = ({ d }) => {
  const f = d.fund;
  if (!f) return <TournamentBody d={d} />;
  const pct = fundPercent(f);
  return (
    <>
      <Head d={d} kind="fund" logo={150} nameMax={80} nameMin={40} />
      <div className="og-fund">
        <div className="og-fund-amounts">
          <span className="og-fund-raised">{fmtRupees(f.raisedPaise)}</span>
          {f.goalRupees > 0 && <span className="og-fund-goal">of {fmtRupees(f.goalRupees * 100)}</span>}
        </div>
        {f.goalRupees > 0 && (
          <div className="og-fund-bar">
            <div className="og-fund-fill" style={{ width: `${Math.max(pct, f.raisedPaise > 0 ? 2 : 0).toFixed(1)}%` }} />
            <span className="og-fund-pct">{Math.floor(pct)}%</span>
          </div>
        )}
      </div>
      <div className="og-foot">
        <div className="og-chips">
          <span className="og-chip">{f.donors > 0 ? plural(f.donors, 'verified contribution') : 'Be the first to chip in'}</span>
        </div>
        <Brand />
      </div>
    </>
  );
};

const BODIES: Record<OgKind, React.FC<{ d: OgCardData }>> = {
  tournament: TournamentBody,
  auction: AuctionBody,
  wrapped: WrappedBody,
  replay: ReplayBody,
  fund: FundBody,
};

/** One card at 1:1 (OG_W x OG_H CSS pixels). `theme`: the tournament's theme id. */
export const OgCard = React.forwardRef<HTMLDivElement, { kind: OgKind; data: OgCardData; theme: string }>(({ kind, data, theme }, ref) => {
  const Body = BODIES[kind];
  return (
    <div ref={ref} className={`og-card og-k-${kind}`} data-theme={theme} data-og-kind={kind} style={{ width: OG_W, height: OG_H }}>
      <div className="og-bg" />
      <div className="og-deco" />
      <div className="og-safe" style={{ inset: `${OG_SAFE_Y}px ${OG_SAFE_X}px` }}>
        <Body d={data} />
      </div>
    </div>
  );
});
OgCard.displayName = 'OgCard';
