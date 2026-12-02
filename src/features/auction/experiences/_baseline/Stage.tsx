import React from 'react';
import type { StageProps } from '../types';
import type { Team } from '@/types/database.types';
import { memberCount, monogram, readableInk, useCountdown, walletLeft } from '../../live';

const STREAM_ROWS = 10;

const Crest: React.FC<{ team: Team | null | undefined; size?: string }> = ({ team, size = '2.2em' }) => (
  <span
    className="inline-flex items-center justify-center rounded-card-sm font-display font-bold shrink-0"
    style={{
      width: size,
      height: size,
      background: team?.primary_color ?? 'var(--surface-2)',
      color: team ? readableInk(team.primary_color) : 'var(--muted)',
      fontSize: '0.8em',
    }}
  >
    {team ? monogram(team.name) : '–'}
  </span>
);

const Clock: React.FC<{ endsAt: number | null; total: number }> = ({ endsAt, total }) => {
  const left = useCountdown(endsAt);
  if (left == null) return <span className="text-muted">—</span>;
  const frac = total > 0 ? left / total : 0;
  const tone = left <= 5 ? 'bg-bad' : left <= 10 ? 'bg-warn' : 'bg-accent';
  return (
    <div className="flex items-center gap-3 w-full">
      <span className="font-mono tabular-nums text-ink" style={{ fontSize: 'clamp(16px, 3.2vh, 34px)' }}>
        {Math.ceil(left)}s
      </span>
      <div className="flex-1 h-2 rounded-full bg-surface-2 overflow-hidden">
        <div className={`h-full ${tone}`} style={{ width: `${frac * 100}%` }} />
      </div>
    </div>
  );
};

export const BaselineStage: React.FC<StageProps> = ({ live, activeEvent, kiosk }) => {
  const { auction, currentPlayer: player, currentBidderTeam: leader, tournament } = live;
  const stream = live.bids.slice(0, STREAM_ROWS);
  const stats = player ? Object.entries(player.stats ?? {}).filter(([, v]) => typeof v === 'number' && v > 0) : [];
  const dim = activeEvent?.type === 'sold' || activeEvent?.type === 'unsold';

  return (
    <div
      className="h-full w-full grid bg-bg text-ink font-body"
      style={{ gridTemplateRows: kiosk ? '1fr auto' : 'auto 1fr auto' }}
    >
      {!kiosk && (
        <header className="min-h-0 flex items-center justify-between px-[2vw] py-[1.2vh] border-b border-line">
          <span className="font-display font-bold tracking-wide" style={{ fontSize: 'clamp(14px, 2.2vh, 24px)' }}>
            {tournament?.name ?? 'Live auction'}
          </span>
          <span className="flex items-center gap-2 text-xs font-mono uppercase text-muted">
            <span className={`w-2 h-2 rounded-full ${auction?.status === 'active' ? 'bg-good animate-live-dot' : 'bg-warn'}`} />
            {auction?.status ?? 'no session'} · {live.upcoming.length} to go · {live.sold.length} sold
          </span>
        </header>
      )}

      <main
        className="min-h-0 min-w-0 grid gap-[1.5vw] p-[1.5vw] transition-opacity"
        style={{ gridTemplateColumns: 'minmax(0, 28fr) minmax(0, 72fr)', opacity: dim ? 0.35 : 1 }}
      >
        {/* Bid stream: fixed rows, no scrollbar */}
        <section className="min-h-0 flex flex-col rounded-card bg-surface border border-line overflow-hidden">
          <h2 className="px-4 py-2 text-xs font-mono uppercase text-muted border-b border-line">Bids</h2>
          <ol className="flex-1 min-h-0 grid" style={{ gridTemplateRows: `repeat(${STREAM_ROWS}, minmax(0, 1fr))` }}>
            {Array.from({ length: STREAM_ROWS }).map((_, i) => {
              const b = stream[i];
              return (
                <li
                  key={b?.id ?? `empty-${i}`}
                  className={`min-h-0 flex items-center gap-3 px-4 border-b border-line last:border-b-0 ${i === 0 && b ? 'bg-surface-2' : ''}`}
                  style={{ fontSize: 'clamp(11px, 1.7vh, 18px)' }}
                >
                  {b ? (
                    <>
                      <Crest team={b.team} />
                      <span className="flex-1 truncate">{b.team?.name ?? 'Team'}</span>
                      <span className="font-mono tabular-nums font-bold">{b.amount}</span>
                    </>
                  ) : (
                    <span className="text-muted/50">·</span>
                  )}
                </li>
              );
            })}
          </ol>
        </section>

        {/* Player in the ring */}
        <section className="min-h-0 min-w-0 grid gap-[1.5vw]" style={{ gridTemplateColumns: 'minmax(0, 40fr) minmax(0, 60fr)' }}>
          {player ? (
            <>
              <div className="min-h-0 rounded-card overflow-hidden bg-surface-2 border border-line">
                {player.photo_url ? (
                  <img src={player.photo_url} alt={player.full_name} className="w-full h-full object-cover object-top" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center font-display text-muted" style={{ fontSize: '12vh' }}>
                    {player.full_name.charAt(0)}
                  </div>
                )}
              </div>
              <div className="min-h-0 min-w-0 flex flex-col gap-[1.6vh] overflow-hidden">
                <div className="flex items-center gap-3 font-mono text-muted text-sm uppercase">
                  <span className="px-2 py-0.5 border border-line rounded-card-sm">{player.position}</span>
                  <span>{player.rating} OVR</span>
                  {player.player_number != null && <span>#{player.player_number}</span>}
                </div>
                <h1 className="font-display font-bold leading-[0.95]" style={{ fontSize: 'clamp(28px, 7vh, 84px)' }}>
                  {player.full_name}
                </h1>
                {player.nickname && <p className="text-accent font-display" style={{ fontSize: 'clamp(14px, 2.6vh, 30px)' }}>“{player.nickname}”</p>}
                {player.notes && <p className="text-muted line-clamp-2" style={{ fontSize: 'clamp(12px, 1.8vh, 20px)' }}>{player.notes}</p>}

                {stats.length > 0 && (
                  <div className="grid grid-cols-5 gap-2">
                    {stats.slice(0, 5).map(([k, v]) => (
                      <div key={k} className="min-w-0">
                        <div className="text-[10px] font-mono uppercase text-muted truncate">{k}</div>
                        <div className="h-1.5 rounded-full bg-surface-2 overflow-hidden">
                          <div className="h-full bg-accent-2" style={{ width: `${v}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="mt-auto rounded-card bg-surface border border-line p-[2vh] flex flex-col gap-[1.4vh]">
                  <div className="flex items-end justify-between gap-4">
                    <div>
                      <div className="text-xs font-mono uppercase text-muted">Current bid</div>
                      <div className="font-display font-bold tabular-nums text-accent leading-none" style={{ fontSize: 'clamp(36px, 10vh, 120px)' }}>
                        {auction?.current_bid ?? 0}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 min-w-0" style={{ fontSize: 'clamp(13px, 2.2vh, 24px)' }}>
                      {leader ? (
                        <>
                          <Crest team={leader} />
                          <span className="font-semibold truncate">{leader.name}</span>
                        </>
                      ) : (
                        <span className="text-warn">Awaiting opening bid</span>
                      )}
                    </div>
                  </div>
                  <Clock endsAt={live.timerEndsAt} total={auction?.timer_seconds ?? 0} />
                </div>
              </div>
            </>
          ) : (
            <div className="col-span-2 min-h-0 flex flex-col items-center justify-center text-center gap-3">
              <div className="font-display font-bold" style={{ fontSize: 'clamp(24px, 6vh, 64px)' }}>
                {live.upcoming.length ? 'Next player coming up' : 'Auction pool complete'}
              </div>
              {live.upcoming[0]?.player && <div className="text-muted">Up next: {live.upcoming[0].player.full_name}</div>}
            </div>
          )}
        </section>
      </main>

      {/* Budgets */}
      <footer className="min-h-0 grid gap-[1vw] px-[1.5vw] pb-[1.5vw]" style={{ gridTemplateColumns: `repeat(${Math.max(1, live.teams.length)}, minmax(0, 1fr))` }}>
        {live.teams.map(t => (
          <div
            key={t.id}
            className={`min-w-0 flex items-center gap-2 rounded-card-sm border px-3 py-[1vh] bg-surface ${t.id === leader?.id ? 'border-accent' : 'border-line'}`}
            style={{ fontSize: 'clamp(11px, 1.6vh, 16px)' }}
          >
            <Crest team={t} />
            <div className="min-w-0">
              <div className="truncate font-semibold">{t.name}</div>
              <div className="font-mono tabular-nums text-muted">
                {walletLeft(t)} left · {memberCount(t)}/{live.settings?.max_squad_size ?? 10}
              </div>
            </div>
          </div>
        ))}
      </footer>
    </div>
  );
};
