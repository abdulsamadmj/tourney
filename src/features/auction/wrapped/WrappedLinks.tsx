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

/** Height of the big-screen badge (CSS `--wq-h` on the stage root, src/index.css), in px for a viewport height. */
export function wrappedQrHeight(vh: number): number {
  return Math.min(136, Math.max(74, vh * 0.094));
}

/**
 * Big-screen badge: a QR to the Wrapped page beside "Auction Wrapped · Scan for your story", black
 * on white for the camera whatever the theme. `--wq-h` tall (≈ 100 px on a 1080p screen, so the
 * QR itself is ≈ 82 px). On the final squads board each theme places it in its own header
 * (SquadsBoardProps.headerAside), right-aligned, never over the squads; elsewhere (`corner`) it
 * floats top-right, under the sound toggles.
 */
export const WrappedQrBadge: React.FC<{ url: string; corner?: boolean; className?: string }> = ({ url, corner = false, className = '' }) => (
  <div
    className={`wq-badge ${corner ? 'absolute right-3 top-11 z-[65]' : ''} ${className}`}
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
