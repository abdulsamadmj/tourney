import React, { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, Clock, HandCoins, MessageCircle } from 'lucide-react';
import { useTournament } from '@/features/tournament/TournamentContext';
import { getPublicFunding, type PublicFunding } from '@/lib/cloudflare/funding';
import { formatRupees, upiPayLink } from '@/lib/funding/parse';
import { QrCode } from '@/lib/qr/QrCodeSvg';
import { PageHeader } from '@/components/ui/PageHeader';
import { PageLoader } from '@/components/ui/Loader';
import { Panel } from '@/components/ui/Panel';
import { Stat } from '@/components/ui/Stat';
import { Tag } from '@/components/ui/Badge';

/** How often the page re-reads the total while open (a confirmation shows within this). */
const REFRESH_MS = 20_000;

function verifiedAt(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/**
 * /t/:slug/fund: the tournament's public fund, in the tournament's theme. A big progress bar
 * towards the goal (sponsored items count as raised), what the goal is made of, how to pay (UPI QR
 * + ID, then the screenshot on WhatsApp), and every confirmed payment with its masked UTR and the
 * organiser's verification. Nothing pending or unverified is counted.
 */
export const FundPage: React.FC = () => {
  const { tournament } = useTournament();
  const [data, setData] = useState<PublicFunding | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow={`${tournament.name} · Community fund`}
        title="Fund the tournament"
        description="Every payment below was checked against the organiser's bank account before it counted."
      />

      {/* Progress */}
      <Panel>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="tf-label mb-2">Raised</div>
            <div className="tf-display text-[48px] sm:text-[72px] leading-none tabular-nums">{formatRupees(totalPaise)}</div>
          </div>
          {goalPaise > 0 && (
            <div className="text-right">
              <div className="tf-label mb-2">Goal</div>
              <div className="tf-display text-[28px] sm:text-[36px] leading-none tabular-nums text-muted">{formatRupees(goalPaise)}</div>
            </div>
          )}
        </div>

        {goalPaise > 0 && (
          <div className="mt-6">
            <div
              className="relative h-10 sm:h-14 w-full overflow-hidden rounded-full border border-line bg-surface-2"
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
              <span className="absolute inset-0 flex items-center justify-center tf-display text-[18px] sm:text-[24px] tabular-nums mix-blend-difference text-white">
                {Math.floor(pct)}%
              </span>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted">
              {sponsoredPct > 0 && (
                <span className="inline-flex items-center gap-2">
                  <span className="inline-block w-3 h-3 rounded-full bg-good" aria-hidden /> {formatRupees(data.sponsored_paise)} covered by {sponsors.join(', ')}
                </span>
              )}
              <span className="inline-flex items-center gap-2">
                <span className="inline-block w-3 h-3 rounded-full bg-accent" aria-hidden /> {formatRupees(data.raised_paise)} from the community
              </span>
              <span className="font-medium text-ink">{reached ? 'Goal reached. Thank you, everyone!' : `${formatRupees(toGo)} to go`}</span>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-4 mt-6 pt-5 border-t border-line">
          <Stat value={data.donors} label="Verified payments" tone="good" />
          <Stat value={data.pending} label="Awaiting verification" />
        </div>
      </Panel>

      {/* What the goal is made of */}
      {data.breakdown.length > 0 && (
        <Panel title="Where the money goes" actions={formatRupees(goalPaise)} padded={false}>
          <ul className="divide-y divide-line">
            {data.breakdown.map(item => (
              <li key={item.label} className="flex items-center justify-between gap-4 px-4 py-3">
                <div className="min-w-0 flex items-center gap-3">
                  <span className="font-medium truncate">{item.label}</span>
                  {item.covered_by && (
                    <Tag tone="good" className="shrink-0">
                      Covered by {item.covered_by}
                    </Tag>
                  )}
                </div>
                <span className={`tf-display text-[20px] tabular-nums shrink-0 ${item.covered_by ? 'text-muted line-through decoration-2' : ''}`}>
                  {formatRupees(item.amount_rupees * 100)}
                </span>
              </li>
            ))}
            {data.sponsored_paise > 0 && (
              <li className="flex items-center justify-between gap-4 px-4 py-3 bg-surface-2">
                <span className="font-medium">Needed from the community</span>
                <span className="tf-display text-[22px] tabular-nums">{formatRupees(goalPaise - data.sponsored_paise)}</span>
              </li>
            )}
          </ul>
        </Panel>
      )}

      {/* How to pay */}
      {(data.upi_id || waLink) && (
        <Panel title="How to contribute">
          <div className="flex flex-col sm:flex-row gap-6 sm:items-center">
            {data.upi_id && (
              <div className="shrink-0 self-center">
                <div className="rounded-lg overflow-hidden">
                  <QrCode value={upiPayLink(data.upi_id, data.payee_name, `${tournament.name} fund`)} size={176} title={`Pay ${data.upi_id} with any UPI app`} />
                </div>
                <p className="mt-2 text-center text-xs text-muted">Scan with GPay, PhonePe, Paytm or any UPI app</p>
              </div>
            )}
            <ol className="flex flex-col gap-3 text-sm list-decimal pl-5">
              {data.upi_id && (
                <li>
                  Scan the QR with any UPI app, or pay to <span className="font-mono select-all">{data.upi_id}</span>
                  {data.payee_name ? ` (${data.payee_name})` : ''}.
                </li>
              )}
              <li>
                <strong>Share the payment screenshot</strong> on WhatsApp
                {waLink ? (
                  <>
                    {' '}to{' '}
                    <a className="underline" href={waLink} target="_blank" rel="noreferrer">
                      {data.whatsapp_display}
                    </a>
                  </>
                ) : (
                  ' with the organiser'
                )}
                . Adding the 12-digit UTR / UPI transaction ID helps us match it faster. Add <span className="font-mono">name: Your Name</span> to choose
                how you appear, or <span className="font-mono">anonymous</span>.
              </li>
              <li>Your payment shows below once the organiser has matched it with their bank account.</li>
            </ol>
          </div>
          {data.note && <p className="mt-4 text-sm text-muted whitespace-pre-line">{data.note}</p>}
          {waLink && (
            <a href={waLink} target="_blank" rel="noreferrer" className="tf-btn mt-5 inline-flex items-center gap-2">
              <MessageCircle className="w-4 h-4" /> Share your screenshot on WhatsApp
            </a>
          )}
        </Panel>
      )}

      {/* Proofs */}
      <Panel title="Verified payments" actions={`${data.proofs.length}`} padded={false}>
        {data.proofs.length === 0 ? (
          <p className="p-4 text-sm text-muted inline-flex items-center gap-2">
            <HandCoins className="w-4 h-4" aria-hidden /> No verified payments yet. Be the first!
          </p>
        ) : (
          <ul className="divide-y divide-line">
            {data.proofs.map(p => (
              <li key={p.id} className="flex items-center justify-between gap-4 px-4 py-3">
                <div className="min-w-0">
                  <div className="font-medium truncate">{p.name}</div>
                  <div className="text-xs text-muted flex flex-wrap items-center gap-x-3 gap-y-1 mt-0.5">
                    {p.utr && <span className="font-mono">UTR {p.utr}</span>}
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" aria-hidden /> {verifiedAt(p.verified_at)}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="tf-display text-[20px] tabular-nums">{formatRupees(p.amount_paise)}</span>
                  <span className="inline-flex items-center gap-1 text-xs text-good" title="Matched with the organiser's bank account">
                    <BadgeCheck className="w-4 h-4" aria-hidden /> Verified
                  </span>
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
