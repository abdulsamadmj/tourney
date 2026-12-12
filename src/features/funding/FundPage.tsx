import React, { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, Clock, HandCoins, MessageCircle } from 'lucide-react';
import { useTournament } from '@/features/tournament/TournamentContext';
import { getPublicFunding, type PublicFunding } from '@/lib/cloudflare/funding';
import { formatRupees, upiPayLink } from '@/lib/funding/parse';
import { QrCode } from '@/lib/qr/QrCodeSvg';
import { PageHeader } from '@/components/ui/PageHeader';
import { PageLoader } from '@/components/ui/Loader';
import { Panel } from '@/components/ui/Panel';
import { Tag } from '@/components/ui/Badge';

/** How often the page re-reads the total while open (a confirmation shows within this). */
const REFRESH_MS = 20_000;

function verifiedAt(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/** Panel that fills its grid cell, its list scrolling inside it. On phones the tabs name it, so its head is hidden. */
const LIST_PANEL = 'flex flex-col flex-1 min-h-[132px] lg:flex-none lg:min-h-0 [&>.tf-panel-head]:hidden lg:[&>.tf-panel-head]:flex';

type Tab = 'breakdown' | 'payments';

/**
 * /t/:slug/fund: the tournament's public fund, in the tournament's theme, on one screen (FitLayout:
 * no page scroll). The total against the goal (sponsored items count as raised), how to pay (UPI QR
 * + ID, then the screenshot on WhatsApp), what the goal is made of, and every confirmed payment with
 * its masked UTR and the organiser's verification. Nothing pending or unverified is counted.
 * Desktop: three columns. Phones: total, how to pay, then tabs for the breakdown and the payments.
 */
export const FundPage: React.FC = () => {
  const { tournament } = useTournament();
  const [data, setData] = useState<PublicFunding | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('breakdown');

  const load = useCallback(async () => {
    try {
      setData(await getPublicFunding(tournament.id));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [tournament.id]);

  useEffect(() => {
    load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  if (!data && !error) return <PageLoader label="Loading the fund" />;
  if (!data || !data.enabled) {
    return (
      <div className="flex flex-col gap-8">
        <PageHeader title="Fund" description={error ?? 'This tournament is not collecting contributions right now.'} />
      </div>
    );
  }

  const goalPaise = data.goal_rupees * 100;
  const totalPaise = data.raised_paise + data.sponsored_paise;
  const pct = goalPaise > 0 ? Math.min(100, (totalPaise / goalPaise) * 100) : 0;
  const sponsoredPct = goalPaise > 0 ? Math.min(100, (data.sponsored_paise / goalPaise) * 100) : 0;
  const reached = goalPaise > 0 && totalPaise >= goalPaise;
  const toGo = Math.max(0, goalPaise - totalPaise);
  const sponsors = [...new Set(data.breakdown.map(i => i.covered_by).filter((s): s is string => !!s))];
  const waLink = data.whatsapp_display ? `https://wa.me/${data.whatsapp_display.replace(/\D/g, '')}` : null;
  const hasBreakdown = data.breakdown.length > 0;
  // Without a breakdown there is nothing to switch to: the payments fill the space.
  const shown: Tab = hasBreakdown ? tab : 'payments';

  return (
    <div className="h-full flex flex-col gap-3 lg:grid lg:gap-5 lg:grid-cols-3 lg:grid-rows-[auto_minmax(0,1fr)]">
      {/* Total against the goal */}
      <Panel padded={false} bodyClassName="p-3 sm:p-4" className={`shrink-0 lg:col-start-1 lg:row-start-1 ${hasBreakdown ? '' : 'lg:row-span-2'}`}>
        <h1 className="tf-label truncate">{tournament.name} · Community fund</h1>
        <div className="mt-1.5 sm:mt-2 flex items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="tf-display text-[36px] sm:text-[56px] leading-none tabular-nums">{formatRupees(totalPaise)}</div>
            <div className="tf-label mt-1">Raised</div>
          </div>
          {goalPaise > 0 && (
            <div className="text-right shrink-0">
              <div className="tf-display text-[20px] sm:text-[28px] leading-none tabular-nums text-muted">
                <span className="tf-label !text-[10px] mr-1">of</span>
                {formatRupees(goalPaise)}
              </div>
              <div className="mt-1 text-xs sm:text-sm font-medium text-ink">{reached ? 'Goal reached. Thank you!' : `${formatRupees(toGo)} to go`}</div>
            </div>
          )}
        </div>

        {goalPaise > 0 && (
          <div
            className="relative mt-2 sm:mt-3 h-6 sm:h-9 w-full overflow-hidden rounded-full border border-line bg-surface-2"
            role="progressbar"
            aria-label="Raised towards the goal"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(pct)}
          >
            {/* Community contributions on top of the sponsored part */}
            <div className="absolute inset-y-0 left-0 rounded-full bg-accent transition-[width] duration-700 ease-out" style={{ width: `${Math.max(pct, totalPaise > 0 ? 2 : 0)}%` }} />
            {sponsoredPct > 0 && (
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-good transition-[width] duration-700 ease-out"
                style={{ width: `${sponsoredPct}%` }}
                title={`Covered by ${sponsors.join(', ')}`}
              />
            )}
            <span className="absolute inset-0 flex items-center justify-center tf-display text-[15px] sm:text-[18px] tabular-nums mix-blend-difference text-white">
              {Math.floor(pct)}%
            </span>
          </div>
        )}

        <div className="mt-1.5 sm:mt-2 flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs sm:text-sm text-muted">
          {sponsoredPct > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-good" aria-hidden /> {formatRupees(data.sponsored_paise)} {sponsors.join(', ')}
            </span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-accent" aria-hidden /> {formatRupees(data.raised_paise)} community
          </span>
        </div>
      </Panel>

      {/* How to pay */}
      {(data.upi_id || waLink) && (
        <Panel title="How to contribute" padded={false} bodyClassName="p-3 lg:p-4" className="shrink-0 lg:col-start-2 lg:row-start-1 lg:row-span-2 [&>.tf-panel-head]:hidden lg:[&>.tf-panel-head]:flex">
          <div className="flex gap-3 lg:flex-col lg:items-center lg:gap-5">
            {data.upi_id && (
              <div className="shrink-0 self-center rounded-lg overflow-hidden w-[100px] h-[100px] lg:w-[200px] lg:h-[200px] [&>svg]:w-full [&>svg]:h-full">
                <QrCode value={upiPayLink(data.upi_id, data.payee_name, `${tournament.name} fund`)} size={200} title={`Pay ${data.upi_id} with any UPI app`} />
              </div>
            )}
            <div className="min-w-0 flex-1 lg:w-full flex flex-col gap-1.5 lg:gap-4">
              {data.upi_id && (
                <div className="min-w-0 lg:text-center">
                  <div className="tf-label">Pay with any UPI app</div>
                  <div className="font-mono text-sm sm:text-base select-all truncate">{data.upi_id}</div>
                  {data.payee_name && <div className="hidden lg:block text-xs text-muted truncate">{data.payee_name}</div>}
                </div>
              )}
              {waLink && (
                <a href={waLink} target="_blank" rel="noreferrer" className="tf-btn inline-flex items-center justify-center gap-1.5 max-lg:!px-2.5 max-lg:!h-9 max-lg:!text-[13px]">
                  <MessageCircle className="w-4 h-4 shrink-0" /> <span className="truncate">Send screenshot</span>
                </a>
              )}
              <p className="text-[11px] sm:text-xs leading-snug text-muted lg:text-center">
                <span className="hidden lg:inline">
                  Share the payment screenshot on WhatsApp{data.whatsapp_display ? ` (${data.whatsapp_display})` : ''}; the 12-digit UTR helps us match it.{' '}
                </span>
                Add <span className="font-mono">name: Your Name</span> or <span className="font-mono">anonymous</span>
                <span className="lg:hidden"> with the UTR</span>.
                <span className="hidden lg:inline"> It shows under Verified payments once matched with the organiser's bank account.</span>
              </p>
              {data.note && <p className="hidden lg:block text-xs text-muted whitespace-pre-line line-clamp-4 lg:text-center">{data.note}</p>}
            </div>
          </div>
        </Panel>
      )}

      {/* Phones: one list at a time */}
      {hasBreakdown && (
        <div className="tf-seg flex w-full shrink-0 lg:hidden" role="group" aria-label="Show">
          <button type="button" className="tf-seg-btn" aria-pressed={shown === 'breakdown'} onClick={() => setTab('breakdown')}>
            Where it goes <span className="tf-seg-count">{formatRupees(goalPaise)}</span>
          </button>
          <button type="button" className="tf-seg-btn" aria-pressed={shown === 'payments'} onClick={() => setTab('payments')}>
            Verified <span className="tf-seg-count">{data.proofs.length}</span>
          </button>
        </div>
      )}

      {/* What the goal is made of */}
      {hasBreakdown && (
        <Panel
          title="Where the money goes"
          actions={formatRupees(goalPaise)}
          padded={false}
          className={`${LIST_PANEL} lg:col-start-1 lg:row-start-2 ${shown === 'breakdown' ? '' : 'max-lg:hidden'}`}
          bodyClassName="flex-1 min-h-0 overflow-y-auto"
        >
          <ul className="divide-y divide-line">
            {data.breakdown.map(item => (
              <li key={item.label} className="flex items-center justify-between gap-3 px-4 py-1.5">
                <div className="min-w-0 flex items-center gap-2">
                  <span className="font-medium truncate">{item.label}</span>
                  {item.covered_by && (
                    <Tag tone="good" className="shrink-0">
                      {item.covered_by}
                    </Tag>
                  )}
                </div>
                <span className={`tf-display text-[17px] tabular-nums shrink-0 ${item.covered_by ? 'text-muted line-through decoration-2' : ''}`}>
                  {formatRupees(item.amount_rupees * 100)}
                </span>
              </li>
            ))}
            {data.sponsored_paise > 0 && (
              <li className="flex items-center justify-between gap-3 px-4 py-1.5 bg-surface-2">
                <span className="font-medium">Needed from the community</span>
                <span className="tf-display text-[19px] tabular-nums">{formatRupees(goalPaise - data.sponsored_paise)}</span>
              </li>
            )}
          </ul>
        </Panel>
      )}

      {/* Proofs */}
      <Panel
        title="Verified payments"
        actions={`${data.proofs.length}${data.pending ? ` · ${data.pending} awaiting` : ''}`}
        padded={false}
        className={`${LIST_PANEL} lg:col-start-3 lg:row-start-1 lg:row-span-2 ${shown === 'payments' ? '' : 'max-lg:hidden'}`}
        bodyClassName="flex-1 min-h-0 overflow-y-auto"
      >
        {data.proofs.length === 0 ? (
          <p className="p-4 text-sm text-muted inline-flex items-center gap-2">
            <HandCoins className="w-4 h-4" aria-hidden /> No verified payments yet. Be the first!
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {data.proofs.map(p => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-4 py-2">
                <div className="min-w-0">
                  <div className="font-medium truncate">{p.name}</div>
                  <div className="text-[11px] text-muted flex flex-wrap items-center gap-x-3 mt-0.5">
                    {p.utr && <span className="font-mono">UTR {p.utr}</span>}
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" aria-hidden /> {verifiedAt(p.verified_at)}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="tf-display text-[17px] tabular-nums">{formatRupees(p.amount_paise)}</span>
                  <BadgeCheck className="w-4 h-4 text-good" aria-label="Verified: matched with the organiser's bank account" />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
};

export default FundPage;
