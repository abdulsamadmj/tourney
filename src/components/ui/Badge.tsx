import React from 'react';
import type { PlayerPosition, MatchStatus, AuctionPlayerStatus } from '@/types/database.types';

export type TagTone = 'muted' | 'ink' | 'accent' | 'good' | 'bad' | 'warn';

export interface TagProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: TagTone;
  /** Hide the leading square. */
  plain?: boolean;
  /** Status stamp (rubber-stamp treatment in themes that have one). */
  stamp?: boolean;
}

/** Text tag (`tf-tag`): mono caps with a leading square. Replaces pill badges. */
export const Tag: React.FC<TagProps> = ({ tone = 'muted', plain, stamp, className = '', children, ...rest }) => (
  <span
    className={`tf-tag ${className}`}
    data-tone={tone}
    data-plain={plain ? '' : undefined}
    data-stamp={stamp ? '' : undefined}
    {...rest}
  >
    {children}
  </span>
);

/** Blinking live marker (`tf-live`). */
export const LiveIndicator: React.FC<{ label?: React.ReactNode; className?: string }> = ({ label = 'Live', className = '' }) => (
  <span className={`tf-live ${className}`}>{label}</span>
);

export const POSITION_LABELS: Record<PlayerPosition, string> = {
  GK: 'Goalkeeper',
  DEF: 'Defender',
  MID: 'Midfielder',
  FWD: 'Forward',
  ALL_ROUNDER: 'All-Rounder',
};

const POSITION_SHORT: Record<PlayerPosition, string> = {
  GK: 'GK',
  DEF: 'DEF',
  MID: 'MID',
  FWD: 'FWD',
  ALL_ROUNDER: 'ALL',
};

export const PositionBadge: React.FC<{ position: PlayerPosition; className?: string }> = ({ position, className = '' }) => (
  <Tag tone="ink" title={POSITION_LABELS[position]} className={className}>
    {POSITION_SHORT[position] ?? position}
  </Tag>
);

export const MatchStatusBadge: React.FC<{ status: MatchStatus; minute?: number }> = ({ status, minute }) => {
  if (status === 'live') return <LiveIndicator label={`Live${minute ? ` ${minute}'` : ''}`} />;
  if (status === 'completed') return <Tag tone="ink" stamp>FT</Tag>;
  if (status === 'postponed' || status === 'cancelled') return <Tag tone="warn" stamp>{status}</Tag>;
  return <Tag tone="muted">Scheduled</Tag>;
};

const AUCTION_STATUS: Record<AuctionPlayerStatus, { label: string; tone: TagTone }> = {
  upcoming: { label: 'Upcoming', tone: 'muted' },
  in_ring: { label: 'In ring', tone: 'accent' },
  sold: { label: 'Sold', tone: 'good' },
  unsold: { label: 'Unsold', tone: 'bad' },
  passed: { label: 'Not sold', tone: 'warn' },
};

export const AuctionStatusBadge: React.FC<{ status: AuctionPlayerStatus }> = ({ status }) => {
  const item = AUCTION_STATUS[status] ?? AUCTION_STATUS.upcoming;
  if (status === 'in_ring') return <LiveIndicator label={item.label} className="!text-accent" />;
  return (
    <Tag tone={item.tone} stamp={status !== 'upcoming'}>
      {item.label}
    </Tag>
  );
};
