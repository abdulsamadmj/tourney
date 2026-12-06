import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, Image, Plus, RotateCcw, Save, Send, Trash2, X } from 'lucide-react';
import { useTournament } from '@/features/tournament/TournamentContext';
import {
  decideDonation,
  editDonation,
  fundingAvailable,
  getAdminFunding,
  newTelegramLink,
  saveFundingSettings,
  screenshotUrl,
  unlinkTelegram,
  type AdminDonation,
  type DonationStatus,
  type FundingSettings,
  type SettingsInput,
} from '@/lib/cloudflare/funding';
import { formatRupees } from '@/lib/funding/parse';
import { breakdownGoal, sponsoredRupees, FUND_ITEMS_MAX, type FundItem } from '@/lib/funding/breakdown';
import { Button } from '@/components/ui/Button';
import { PageLoader } from '@/components/ui/Loader';
import { Panel } from '@/components/ui/Panel';
import { Tag } from '@/components/ui/Badge';
import { useToast } from '@/components/ui/Toast';

const STATUS_TONE: Record<DonationStatus, 'warn' | 'good' | 'bad'> = { pending: 'warn', confirmed: 'good', rejected: 'bad' };

const Field: React.FC<{ label: string; hint?: string; className?: string; children: React.ReactNode }> = ({ label, hint, className = '', children }) => (
  <label className={`flex flex-col gap-1.5 ${className}`}>
    <span className="tf-label">{label}</span>
    {children}
    {hint && <span className="text-xs text-muted">{hint}</span>}
  </label>
);

const toInput = (s: FundingSettings): SettingsInput => ({
  enabled: s.enabled,
  goal_rupees: s.goal_rupees,
  upi_id: s.upi_id,
  payee_name: s.payee_name,
  whatsapp_display: s.whatsapp_display,
  note: s.note,
  breakdown: s.breakdown,
  wa_phone_number_id: s.wa_phone_number_id,
});

/**
 * /t/:slug/admin/funding: the fund page settings, the Telegram link for claim notifications, and
 * every WhatsApp payment claim with Confirm / Reject (the same actions as the Telegram buttons).
 */
export const AdminFundingPage: React.FC = () => {
  const { tournament, path } = useTournament();
  const toast = useToast();
  const [settings, setSettings] = useState<FundingSettings | null>(null);
  const [form, setForm] = useState<SettingsInput | null>(null);
  const [donations, setDonations] = useState<AdminDonation[]>([]);
  const [filter, setFilter] = useState<DonationStatus | 'all'>('pending');
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await getAdminFunding(tournament.id);
    setSettings(r.settings);
    setForm(f => f ?? toInput(r.settings));
    setDonations(r.donations);
  }, [tournament.id]);

  useEffect(() => {
    if (!fundingAvailable) return;
    load().catch(e => toast.error('Could not load funding', e instanceof Error ? e.message : String(e)));
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') load().catch(() => undefined);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [load, toast]);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toast.error('That did not work', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  if (!fundingAvailable) return <Panel>The fund page needs the Cloudflare backend.</Panel>;
  if (!settings || !form) return <PageLoader label="Loading funding" />;

  const set = <K extends keyof SettingsInput>(k: K, v: SettingsInput[K]) => setForm({ ...form, [k]: v });
  const replace = (d: AdminDonation) => setDonations(list => list.map(x => (x.id === d.id ? d : x)));
  const shown = filter === 'all' ? donations : donations.filter(d => d.status === filter);
  const count = (s: DonationStatus) => donations.filter(d => d.status === s).length;
  const confirmedPaise = donations.filter(d => d.status === 'confirmed').reduce((n, d) => n + (d.amount_paise ?? 0), 0);
  const tg = settings.telegram;
  const tgLink = tg.link_code && tg.bot_username ? `https://t.me/${tg.bot_username}?start=${tg.link_code}` : null;
  const publicUrl = `${window.location.origin}${path('/fund')}`;
  const items = form.breakdown;
  const setItem = (i: number, patch: Partial<FundItem>) => set('breakdown', items.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(publicUrl);
      toast.success('Link copied', publicUrl);
    } catch {
      toast.info('Copy this link', publicUrl);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Panel title="Public fund page" actions={settings.enabled ? <Tag tone="good">Live</Tag> : <Tag tone="warn">Off</Tag>}>
        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
          <a href={publicUrl} target="_blank" rel="noreferrer" className="font-mono text-sm underline break-all min-w-0 flex-1">
            {publicUrl}
          </a>
          <div className="flex gap-2 shrink-0">
            <Button size="sm" variant="secondary" onClick={copyLink}>
              <Copy className="w-4 h-4" /> Copy link
            </Button>
            <a href={publicUrl} target="_blank" rel="noreferrer" className="tf-btn tf-btn-sm inline-flex items-center gap-1.5">
              <ExternalLink className="w-4 h-4" /> Open
            </a>
          </div>
        </div>
        {!settings.enabled && <p className="mt-2 text-xs text-muted">Tick “Collect contributions” below and save to make it public.</p>}
      </Panel>

      {(!settings.platform.whatsapp || !settings.platform.telegram) && (
        <Panel>
          <p className="text-sm">
            <strong>Platform setup missing:</strong> {!settings.platform.whatsapp && 'WhatsApp Cloud API secrets '}
            {!settings.platform.whatsapp && !settings.platform.telegram && 'and '}
            {!settings.platform.telegram && 'Telegram bot secrets '}
            are not set on the Worker, so claims cannot arrive yet. See docs/cloudflare/FUNDING.md.
          </p>
        </Panel>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
        <Panel title="Fund settings">
          <form
            className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3.5"
            onSubmit={e => {
              e.preventDefault();
              run('save', async () => {
                const s = await saveFundingSettings(tournament.id, form);
                setSettings(s);
                setForm(toInput(s));
                toast.success('Saved', s.enabled ? 'The fund page is live.' : 'The fund page is off.');
              });
            }}
          >
            <label className="flex items-center gap-2 sm:col-span-2">
              <input type="checkbox" checked={form.enabled} onChange={e => set('enabled', e.target.checked)} />
              <span>Collect contributions (shows the public fund page)</span>
            </label>
            <Field label="Goal (₹)" hint={items.length ? 'The total of the breakdown below.' : undefined}>
              <input
                type="number"
                min={0}
                step={1}
                className="tf-input w-full tabular-nums"
                disabled={items.length > 0}
                value={items.length ? breakdownGoal(items) : form.goal_rupees}
                onChange={e => set('goal_rupees', Math.max(0, Math.floor(Number(e.target.value) || 0)))}
              />
            </Field>
            <Field label="UPI ID" hint="Shown with a QR code. name@bank">
              <input className="tf-input w-full font-mono" value={form.upi_id ?? ''} onChange={e => set('upi_id', e.target.value || null)} />
            </Field>
            <Field label="Payee name">
              <input className="tf-input w-full" value={form.payee_name ?? ''} onChange={e => set('payee_name', e.target.value || null)} />
            </Field>
            <Field label="WhatsApp number for proofs" hint="+919876543210">
              <input className="tf-input w-full font-mono" value={form.whatsapp_display ?? ''} onChange={e => set('whatsapp_display', e.target.value || null)} />
            </Field>
            <Field label="WhatsApp phone number ID" hint="From Meta (WhatsApp Manager → API setup). Routes incoming claims to this tournament." className="sm:col-span-2">
              <input className="tf-input w-full font-mono" value={form.wa_phone_number_id ?? ''} onChange={e => set('wa_phone_number_id', e.target.value || null)} />
            </Field>
            <div className="sm:col-span-2 flex flex-col gap-2">
              <span className="tf-label">Breakdown (shown on the page)</span>
              {items.map((item, i) => (
                <div key={i} className="grid grid-cols-[1fr_7rem_9rem_auto] gap-2 items-center">
                  <input className="tf-input w-full" placeholder="Item, e.g. Football" value={item.label} onChange={e => setItem(i, { label: e.target.value })} />
                  <input
                    className="tf-input w-full tabular-nums"
                    type="number"
                    min={1}
                    placeholder="₹"
                    value={item.amount_rupees || ''}
                    onChange={e => setItem(i, { amount_rupees: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
                  />
                  <input
                    className="tf-input w-full"
                    placeholder="Covered by (sponsor)"
                    value={item.covered_by ?? ''}
                    onChange={e => setItem(i, { covered_by: e.target.value || null })}
                  />
                  <button type="button" className="tf-btn tf-btn-sm tf-btn-quiet !px-2" aria-label={`Remove ${item.label || 'item'}`} onClick={() => set('breakdown', items.filter((_, j) => j !== i))}>
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  type="button"
                  size="sm"
                  variant="quiet"
                  disabled={items.length >= FUND_ITEMS_MAX}
                  onClick={() => set('breakdown', [...items, { label: '', amount_rupees: 0, covered_by: null }])}
                >
                  <Plus className="w-4 h-4" /> Add item
                </Button>
                {items.length > 0 && (
                  <span className="text-xs text-muted">
                    Goal {formatRupees(breakdownGoal(items) * 100)}
                    {sponsoredRupees(items) > 0 && ` · ${formatRupees(sponsoredRupees(items) * 100)} covered by sponsors, counted as raised`}
                  </span>
                )}
              </div>
            </div>
            <Field label="Note on the page" className="sm:col-span-2">
              <textarea rows={3} className="tf-input w-full" value={form.note ?? ''} onChange={e => set('note', e.target.value || null)} />
            </Field>
            <div className="sm:col-span-2">
              <Button type="submit" isLoading={busy === 'save'}>
                <Save className="w-4 h-4" /> Save
              </Button>
            </div>
          </form>
        </Panel>

        <div className="flex flex-col gap-4">
          <Panel title="Telegram notifications" actions={tg.linked ? <Tag tone="good">Linked</Tag> : <Tag tone="warn">Not linked</Tag>}>
            {tg.linked ? (
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span>New claims arrive in your Telegram chat with Confirm / Reject buttons.</span>
                <Button variant="quiet" size="sm" isLoading={busy === 'unlink'} onClick={() => run('unlink', async () => setSettings(await unlinkTelegram(tournament.id)))}>
                  Unlink
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-3 text-sm">
                <p>Link the chat that should get each payment claim with its screenshot.</p>
                {tgLink ? (
                  <a href={tgLink} target="_blank" rel="noreferrer" className="tf-btn tf-btn-primary inline-flex items-center gap-2 self-start">
                    <Send className="w-4 h-4" /> Open the bot and press Start
                  </a>
                ) : (
                  <Button
                    className="self-start"
                    isLoading={busy === 'link'}
                    disabled={!settings.platform.telegram || !tg.bot_username}
                    onClick={() => run('link', async () => setSettings(await newTelegramLink(tournament.id)))}
                  >
                    <Send className="w-4 h-4" /> Make a link
                  </Button>
                )}
                {tgLink && (
                  <Button variant="quiet" size="sm" className="self-start" onClick={() => load()}>
                    I pressed Start, check again
                  </Button>
                )}
              </div>
            )}
          </Panel>

          <Panel title="Totals">
            <div className="grid grid-cols-3 gap-4 text-sm">
              <div>
                <div className="tf-label">Confirmed</div>
                <div className="tf-display text-[24px] tabular-nums">{formatRupees(confirmedPaise)}</div>
              </div>
              <div>
                <div className="tf-label">Pending</div>
                <div className="tf-display text-[24px] tabular-nums">{count('pending')}</div>
              </div>
              <div>
                <div className="tf-label">Rejected</div>
                <div className="tf-display text-[24px] tabular-nums">{count('rejected')}</div>
              </div>
            </div>
          </Panel>
        </div>
      </div>

      <Panel
        title="Payment claims"
        padded={false}
        actions={
          <div className="flex gap-1">
            {(['pending', 'confirmed', 'rejected', 'all'] as const).map(f => (
              <button key={f} type="button" className={`tf-btn tf-btn-sm ${filter === f ? 'tf-btn-primary' : 'tf-btn-quiet'}`} onClick={() => setFilter(f)}>
                {f}
              </button>
            ))}
          </div>
        }
      >
        {shown.length === 0 ? (
          <p className="p-4 text-sm text-muted">Nothing here.</p>
        ) : (
          <ul className="divide-y divide-line">
            {shown.map(d => (
              <ClaimRow
                key={d.id}
                d={d}
                tournamentId={tournament.id}
                busy={busy}
                run={run}
                onChange={replace}
              />
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
};

const ClaimRow: React.FC<{
  d: AdminDonation;
  tournamentId: string;
  busy: string | null;
  run: (key: string, fn: () => Promise<void>) => Promise<void>;
  onChange: (d: AdminDonation) => void;
}> = ({ d, tournamentId, busy, run, onChange }) => {
  const [amount, setAmount] = useState(d.amount_paise ? String(d.amount_paise / 100) : '');
  const [utr, setUtr] = useState(d.utr ?? '');
  const [name, setName] = useState(d.display_name);
  const editable = d.status !== 'confirmed';
  const dirty = (amount ? Math.round(Number(amount) * 100) : null) !== d.amount_paise || (utr || null) !== d.utr || name !== d.display_name;

  const save = () =>
    run(`edit-${d.id}`, async () => {
      const edit: { amount_paise?: number; utr?: string; display_name?: string } = {};
      const paise = Math.round(Number(amount) * 100);
      if (amount && paise !== d.amount_paise) edit.amount_paise = paise;
      if (utr && utr !== d.utr) edit.utr = utr;
      if (name !== d.display_name) edit.display_name = name;
      onChange(await editDonation(tournamentId, d.id, edit));
    });
  const decide = (op: 'confirm' | 'reject' | 'reopen') => run(`${op}-${d.id}`, async () => onChange(await decideDonation(tournamentId, d.id, op)));

  return (
    <li className="p-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-mono text-muted">#{d.id}</span>
        <Tag tone={STATUS_TONE[d.status]}>{d.status}</Tag>
        <span className="text-muted">+{d.sender}</span>
        <span className="text-muted">{new Date(d.created_at).toLocaleString('en-IN')}</span>
        {d.has_screenshot && (
          <a href={screenshotUrl(tournamentId, d.id)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline">
            <Image className="w-3.5 h-3.5" /> Screenshot
          </a>
        )}
      </div>
      {d.dup_utr && (
        <p className="text-sm text-bad">
          ⚠️ Sent UTR <span className="font-mono">{d.dup_utr}</span>, which another claim already holds. Likely a duplicate.
        </p>
      )}
      {d.message && <p className="text-sm text-muted whitespace-pre-line">“{d.message}”</p>}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="Amount (₹)">
          <input className="tf-input w-full tabular-nums" inputMode="decimal" disabled={!editable} value={amount} onChange={e => setAmount(e.target.value)} />
        </Field>
        <Field label="UTR">
          <input className="tf-input w-full font-mono" inputMode="numeric" maxLength={12} disabled={!editable} value={utr} onChange={e => setUtr(e.target.value.replace(/\D/g, ''))} />
        </Field>
        <Field label="Public name">
          <input className="tf-input w-full" maxLength={40} value={name} onChange={e => setName(e.target.value)} />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        {dirty && (
          <Button size="sm" variant="secondary" isLoading={busy === `edit-${d.id}`} onClick={save}>
            <Save className="w-4 h-4" /> Save changes
          </Button>
        )}
        {d.status === 'pending' ? (
          <>
            <Button size="sm" isLoading={busy === `confirm-${d.id}`} disabled={dirty || !d.amount_paise} onClick={() => decide('confirm')} title={!d.amount_paise ? 'Set the amount first' : undefined}>
              <Check className="w-4 h-4" /> Confirm {d.amount_paise ? formatRupees(d.amount_paise) : ''}
            </Button>
            <Button size="sm" variant="danger" isLoading={busy === `reject-${d.id}`} onClick={() => decide('reject')}>
              <X className="w-4 h-4" /> Reject
            </Button>
          </>
        ) : (
          <Button size="sm" variant="quiet" isLoading={busy === `reopen-${d.id}`} onClick={() => decide('reopen')}>
            <RotateCcw className="w-4 h-4" /> Reopen
          </Button>
        )}
      </div>
    </li>
  );
};

export default AdminFundingPage;
