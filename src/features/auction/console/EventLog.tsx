import React from 'react';
import type { Bid } from '@/types/database.types';
import type { AuctionEvent } from '../live';
import { clock, tkn } from './format';

interface Line {
  id: string;
  at: number | string;
  tag: string;
  tone: string;
  text: string;
  value?: string;
  history?: boolean;
}

function lineFor(e: AuctionEvent): Line {
  switch (e.type) {
    case 'nominated':
      return {
        id: e.id,
        at: e.at,
        tag: 'NOM',
        tone: 'text-accent-2',
        text: `${e.player.full_name} · ${e.player.position}`,
        value: `start ${tkn(e.startingBid)}`,
      };
    case 'bid':
      return {
        id: e.id,
        at: e.at,
        tag: 'BID',
        tone: 'text-ink',
        text: e.team?.name ?? 'Team',
        value: `${tkn(e.amount)}${e.delta ? ` +${e.delta}` : ''}`,
      };
    case 'sold':
      return {
        id: e.id,
        at: e.at,
        tag: 'SOLD',
        tone: 'text-good',
        text: `${e.player.full_name} → ${e.team?.name ?? 'team'}`,
        value: tkn(e.price),
      };
    case 'unsold':
      return { id: e.id, at: e.at, tag: 'UNSLD', tone: 'text-bad', text: e.player.full_name };
    case 'status':
      return {
        id: e.id,
        at: e.at,
        tag: 'STATE',
        tone: 'text-warn',
        text: `${e.from ?? '—'} → ${e.to}`,
      };
  }
}

/**
 * One-line monospace log of live events, newest first, fixed row count (spec 0.7).
 * Until enough events arrive, recent bids from the snapshot fill the rest (dimmed).
 */
export const EventLog: React.FC<{ events: AuctionEvent[]; history: Bid[]; rows?: number }> = ({ events, history, rows = 6 }) => {
  const lines: Line[] = [...events].reverse().slice(0, rows).map(lineFor);
  if (lines.length < rows) {
    const seen = new Set(events.filter(e => e.type === 'bid').map(e => (e.type === 'bid' ? e.bid.id : '')));
    for (const b of history) {
      if (lines.length >= rows) break;
      if (seen.has(b.id)) continue;
      lines.push({ id: 'h-' + b.id, at: b.created_at, tag: 'BID', tone: 'text-muted', text: b.team?.name ?? 'Team', value: tkn(b.amount), history: true });
    }
  }
  return (
    <ol className="grid h-full min-h-0 font-mono text-[12px] leading-none" style={{ gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}>
      {Array.from({ length: rows }, (_, i) => {
        const l = lines[i];
        if (!l) return <li key={'empty-' + i} className="flex items-center text-muted opacity-40">{i === 0 && lines.length === 0 ? '-- waiting for events' : ''}</li>;
        return (
          <li key={l.id} className={`flex min-w-0 items-center gap-3 ${l.history ? 'opacity-55' : ''} ${i === 0 && !l.history ? 'font-bold' : ''}`}>
            <span className="shrink-0 tabular-nums text-muted">{clock(l.at)}</span>
            <span className={`w-12 shrink-0 ${l.tone}`}>{l.tag}</span>
            <span className="min-w-0 flex-1 truncate text-ink">{l.text}</span>
            {l.value && <span className="shrink-0 tabular-nums text-ink">{l.value}</span>}
          </li>
        );
      })}
    </ol>
  );
};
