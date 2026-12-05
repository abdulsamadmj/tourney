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
 * Big-screen badge: a small QR to the Wrapped page with one line of text, bottom-right, over the
 * final squads board, lifted above the band where themes put their tickers / footers. Black on
 * white for the camera, whatever the theme.
 */
export const WrappedQrBadge: React.FC<{ url: string }> = ({ url }) => (
  <div
    className="absolute right-3 bottom-[calc(clamp(62px,10.5vh,120px)+12px)] z-[65] flex items-center gap-2.5 rounded-card-sm bg-surface/90 p-2 pr-3 text-ink shadow-card border border-line"
    data-wrapped-qr=""
  >
    <div className="rounded-[4px] bg-white p-1 leading-none">
      <QrCode value={url} size={84} ecc="M" title="Auction Wrapped" />
    </div>
    <div className="leading-tight">
      <div className="font-display text-sm font-extrabold uppercase tracking-wide">Auction Wrapped</div>
      <div className="font-mono text-[10px] uppercase tracking-widest text-muted">Scan for your story</div>
    </div>
  </div>
);
