import React, { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, Clock, MessageCircle } from 'lucide-react';
import { useTournament } from '@/features/tournament/TournamentContext';
import { getPublicFunding, type PublicFunding } from '@/lib/cloudflare/funding';
import { formatRupees, upiPayLink } from '@/lib/funding/parse';
import { QrCode } from '@/lib/qr/QrCodeSvg';
import { PageHeader } from '@/components/ui/PageHeader';
import { PageLoader } from '@/components/ui/Loader';
import { Panel } from '@/components/ui/Panel';
import { Stat } from '@/components/ui/Stat';

/** How often the page re-reads the total while open (a confirmation shows within this). */
const REFRESH_MS = 20_000;

function verifiedAgo(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/**
 * /t/:slug/fund: the tournament's public fund. A big progress bar towards the goal, how to pay
 * (UPI QR + ID, and the WhatsApp number to send proof to), and every confirmed payment with its
 * masked UTR and the organiser's verification. Nothing pending or unverified is counted.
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
  const pct = goalPaise > 0 ? Math.min(100, (data.raised_paise / goalPaise) * 100) : 0;
  const reached = goalPaise > 0 && data.raised_paise >= goalPaise;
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
            <div className="tf-display text-[48px] sm:text-[72px] leading-none tabular-nums">{formatRupees(data.raised_paise)}</div>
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
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-700 ease-out"
                style={{ width: `${Math.max(pct, data.raised_paise > 0 ? 2 : 0)}%` }}
              />
              <span className="absolute inset-0 flex items-center justify-center tf-display text-[18px] sm:text-[24px] tabular-nums mix-blend-difference text-white">
                {Math.floor(pct)}%
              </span>
            </div>
            <p className="mt-3 text-sm text-muted">
              {reached ? 'Goal reached. Thank you, everyone!' : `${formatRupees(Math.max(0, goalPaise - data.raised_paise))} to go.`}
            </p>
          </div>
        )}

        <div className="grid grid-cols-2 gap-4 mt-6 pt-5 border-t border-line">
          <Stat value={data.donors} label="Verified payments" tone="good" />
          <Stat value={data.pending} label="Awaiting verification" />
        </div>
      </Panel>

      {/* How to pay */}
      {(data.upi_id || waLink) && (
        <Panel title="How to contribute">
          <div className="flex flex-col sm:flex-row gap-6 sm:items-center">
            {data.upi_id && (
              <div className="shrink-0 self-center rounded-lg overflow-hidden">
                <QrCode value={upiPayLink(data.upi_id, data.payee_name, `${tournament.name} fund`)} size={176} title={`Pay ${data.upi_id} with any UPI app`} />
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
              {waLink && (
                <li>
                  Send the screenshot and the 12-digit UTR / UPI transaction ID on WhatsApp to{' '}
                  <a className="underline" href={waLink} target="_blank" rel="noreferrer">
                    {data.whatsapp_display}
                  </a>
                  . Add <span className="font-mono">name: Your Name</span> to choose how you appear, or <span className="font-mono">anonymous</span>.
                </li>
              )}
              <li>Your payment shows below once the organiser has matched it with their bank account.</li>
            </ol>
          </div>
          {data.note && <p className="mt-4 text-sm text-muted whitespace-pre-line">{data.note}</p>}
          {waLink && (
            <a href={waLink} target="_blank" rel="noreferrer" className="tf-btn mt-5 inline-flex items-center gap-2">
              <MessageCircle className="w-4 h-4" /> Send proof on WhatsApp
            </a>
          )}
        </Panel>
      )}

      {/* Proofs */}
      <Panel title="Verified payments" actions={`${data.proofs.length}`} padded={false}>
        {data.proofs.length === 0 ? (
          <p className="p-4 text-sm text-muted">No verified payments yet. Be the first!</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.proofs.map(p => (
              <li key={p.id} className="flex items-center justify-between gap-4 px-4 py-3">
                <div className="min-w-0">
                  <div className="font-medium truncate">{p.name}</div>
                  <div className="text-xs text-muted flex flex-wrap items-center gap-x-3 gap-y-1 mt-0.5">
                    {p.utr && <span className="font-mono">UTR {p.utr}</span>}
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" aria-hidden /> {verifiedAgo(p.verified_at)}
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
