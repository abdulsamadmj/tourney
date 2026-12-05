/**
 * Entry points to Auction Wrapped (`/t/:slug/wrapped`) and the auction replay (`/t/:slug/replay`):
 * buttons for the admin console, a subtle QR badge for the big screen once the auction is over,
 * and the predicates that decide when they show (the auction is finished, and it made at least
 * one real sale).
 */
import React from 'react';
import { Link } from 'react-router-dom';
import { History, Sparkles } from 'lucide-react';
import type { Auction, AuctionPlayer } from '@/types/database.types';
import { QrCode } from '@/lib/qr/QrCodeSvg';
import { stageLayoutOf } from '../live/useStageSize';

/** The auction is over: status `completed`, or the rounds reached `done`. */
export function auctionFinished(auction: Pick<Auction, 'status' | 'phase'> | null | undefined): boolean {
  return !!auction && (auction.status === 'completed' || auction.phase === 'done');
}

/** At least one real sale (randomiser placements do not count). */
export function hasRealSale(rows: Pick<AuctionPlayer, 'status' | 'allocation' | 'winning_team_id'>[]): boolean {
  return rows.some(r => r.status === 'sold' && r.allocation !== 'random' && !!r.winning_team_id);
}

/**
 * Where the big screen shows the Wrapped QR once the auction is over with a real sale: in the
 * final squads board's header (rounds `done`), top-right over the idle board (no rounds run), and
 * nowhere during the randomiser round or the squad reveal (full-screen ceremonies).
 */
export function wrappedQrPlacement(
  auction: Pick<Auction, 'status' | 'phase'> | null | undefined,
  rows: Pick<AuctionPlayer, 'status' | 'allocation' | 'winning_team_id'>[],
): 'header' | 'corner' | null {
  if (!auction || !auctionFinished(auction) || !hasRealSale(rows)) return null;
  const phase = auction.phase ?? 'auction';
  return phase === 'done' ? 'header' : phase === 'auction' ? 'corner' : null;
}

/** "Auction Wrapped" button (admin console, public pages). Opens in a new tab from the console. */
export const WrappedButton: React.FC<{ to: string; className?: string; newTab?: boolean; label?: string }> = ({
  to,
  className = '',
  newTab = false,
  label = 'Auction Wrapped',
}) => (
  <Link
    to={to}
    className={className}
    target={newTab ? '_blank' : undefined}
    rel={newTab ? 'noopener' : undefined}
    data-wrapped-link=""
  >
    <Sparkles size={16} aria-hidden />
    <span>{label}</span>
  </Link>
);

/** "Replay" button: the finished auction played back on the big-screen stage. */
export const ReplayButton: React.FC<{ to: string; className?: string; newTab?: boolean; label?: string }> = ({
  to,
  className = '',
  newTab = false,
  label = 'Replay',
}) => (
  <Link
    to={to}
    className={className}
    target={newTab ? '_blank' : undefined}
    rel={newTab ? 'noopener' : undefined}
    data-replay-link=""
  >
    <History size={16} aria-hidden />
    <span>{label}</span>
  </Link>
);

/**
 * On a phone (portrait, or landscape and short) the screen IS the phone: scanning a QR on it makes
 * no sense, so the big screen shows WrappedLink (a 44 px "Auction Wrapped →" tap target) in the
 * QR's place, same placement rule (wrappedQrPlacement).
 */
export function wrappedAsLink(vw: number, vh: number): boolean {
  return stageLayoutOf(vw, vh) !== 'desk' && Math.min(vw, vh) < 700;
}
/** Height of WrappedLink: `--wq-h` on the stage root while it shows. */
export const WRAPPED_LINK_H = 44;

/**
 * Height of the big-screen badge (CSS `--wq-h` on the stage root, src/index.css), in px for a
 * viewport height; WRAPPED_LINK_H when the phone link shows instead (`link`, see wrappedAsLink).
 */
export function wrappedQrHeight(vh: number, link = false): number {
  if (link) return WRAPPED_LINK_H;
  return Math.min(136, Math.max(74, vh * 0.094));
}

/**
 * The phone's version of WrappedQrBadge: a link to the story, `--wq-h` (44 px) tall, in the squads
 * board header like the badge, or (`corner`) top-right: under the sound toggles on a phone held
 * upright, beside them on a phone on its side (`beside`), where the stage has no room below.
 */
export const WrappedLink: React.FC<{ to: string; corner?: boolean; beside?: boolean }> = ({ to, corner = false, beside = false }) => (
  <Link
    to={to}
    className={`wq-badge wq-link ${corner ? 'absolute right-3 z-[65]' : ''}`}
    style={
      corner
        ? {
            top: beside ? 'calc(0.5rem + env(safe-area-inset-top, 0px))' : 'calc(3.75rem + env(safe-area-inset-top, 0px))',
            right: beside ? 'calc(7rem + env(safe-area-inset-right, 0px))' : 'calc(0.75rem + env(safe-area-inset-right, 0px))',
          }
        : undefined
    }
    data-wrapped-qr={corner ? 'corner' : 'header'}
    data-wrapped-link-phone=""
  >
    <span className="wq-badge-title font-display">Auction Wrapped</span>
    <span aria-hidden className="wq-link-arrow font-mono">→</span>
  </Link>
);

/**
 * Big-screen badge: a QR to the Wrapped page beside "Auction Wrapped · Scan for your story", black
 * on white for the camera whatever the theme. `--wq-h` tall (≈ 100 px on a 1080p screen, so the
 * QR itself is ≈ 82 px). On the final squads board each theme places it in its own header
 * (SquadsBoardProps.headerAside), right-aligned, never over the squads; elsewhere (`corner`) it
 * floats top-right, under the sound toggles.
 */
export const WrappedQrBadge: React.FC<{ url: string; corner?: boolean; className?: string }> = ({ url, corner = false, className = '' }) => (
  <div
    className={`wq-badge ${corner ? 'absolute right-3 top-12 z-[65]' : ''} ${className}`}
    data-wrapped-qr={corner ? 'corner' : 'header'}
  >
    <div className="wq-badge-code">
      <QrCode value={url} size={84} ecc="M" title="Auction Wrapped" className="wq-badge-svg" />
    </div>
    <div className="wq-badge-text">
      <div className="wq-badge-title font-display">Auction Wrapped</div>
      <div className="wq-badge-sub font-mono">Scan for your story</div>
    </div>
  </div>
);
