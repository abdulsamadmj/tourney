import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { PageLoader } from '@/components/ui/Loader';
import { Tag } from '@/components/ui/Badge';
import { platformApi } from '@/lib/cloudflare/platform';
import type { AbuseReport, PlatformOverview, SignupMode } from '@/types/platform';
import { AuditLine } from './AuditParts';
import { formatCount, formatRelative, formatStorageOfCap, ratio, signupWindows, SIGNUP_MODES } from './format';
import { ConfirmDialog, EmptyState, ErrorState, Switch, errorMessage, useAction } from './ui';
import { Button } from '@/components/ui/Button';

const MODE_TONE: Record<SignupMode, 'good' | 'warn' | 'bad'> = { open: 'good', invite: 'warn', closed: 'bad' };

const Figure: React.FC<{ label: string; value: React.ReactNode; note?: React.ReactNode; testId?: string }> = ({ label, value, note, testId }) => (
  <div className="px-4 sm:px-5 py-4 min-w-0" data-testid={testId}>
    <div className="font-display text-[34px] sm:text-[44px] font-bold text-ink tabular-nums leading-none truncate">{value}</div>
    <div className="tf-label !text-[10.5px] mt-2">{label}</div>
    {note && <p className="text-[11.5px] text-muted mt-0.5 truncate">{note}</p>}
  </div>
);

/**
 * /platform: the platform at a glance. Counts, sign-ups over 1 / 7 / 30 days, health (sign-up mode,
 * Google, storage) with one switch to pause sign-ups, and the latest audit rows.
 */
export const PlatformOverviewPage: React.FC = () => {
  const [data, setData] = useState<PlatformOverview | null>(null);
  const [abuse, setAbuse] = useState<AbuseReport | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [confirmPause, setConfirmPause] = useState<null | boolean>(null);
  const [disableIp, setDisableIp] = useState<string | null>(null);
  const { busy, run } = useAction();

  const load = useCallback(async () => {
    setFailed(null);
    const [o, a] = await Promise.allSettled([platformApi.overview(), platformApi.abuse()]);
    if (o.status === 'fulfilled') setData(o.value);
    else setFailed(errorMessage(o.reason));
    setAbuse(a.status === 'fulfilled' ? a.value : null);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (failed && !data) return <ErrorState message={`Could not load the overview. ${failed}`} onRetry={() => void load()} />;
  if (!data) return <PageLoader label="Loading platform" />;

  const now = Date.now();
  const signups = signupWindows(data, abuse);
  const paused = data.signup_mode === 'closed';
  const mode = SIGNUP_MODES.find(m => m.value === data.signup_mode);
  const storage = ratio(data.media_bytes, data.media_cap_bytes);

  const setPaused = async (pause: boolean) => {
    const r = await run('pause', () => platformApi.updateSettings({ signup_mode: pause ? 'closed' : 'open' }), {
      done: pause ? 'Sign-ups paused' : 'Sign-ups open again',
      detail: pause ? 'Nobody can create an account until you switch this back.' : 'Anyone can create an organiser account.',
      fail: pause ? 'Could not pause sign-ups' : 'Could not open sign-ups',
    });
    setConfirmPause(null);
    if (r) setData(d => (d ? { ...d, signup_mode: r.effective_signup_mode } : d));
  };

  const doDisableIp = async () => {
    if (!disableIp) return;
    const ip = disableIp;
    const r = await run('ip', () => platformApi.disableIp(ip), {
      done: v => `${v.disabled.length} account${v.disabled.length === 1 ? '' : 's'} disabled`,
      detail: v => (v.skipped.length ? `Skipped ${v.skipped.length} platform admin${v.skipped.length === 1 ? '' : 's'}.` : `Every sign-up from ${ip} in the last 7 days.`),
      fail: 'Could not disable those accounts',
    });
    setDisableIp(null);
    if (r) platformApi.abuse().then(setAbuse, () => undefined);
  };

  /** Addresses that created more than one account in the last 7 days. */
  const suspicious = (abuse?.signups_by_ip ?? []).filter(s => s.count > 1).slice(0, 5);

  return (
    <div className="space-y-5" data-testid="platform-overview">
      {/* Counts */}
      <section className="tf-panel grid grid-cols-2 lg:grid-cols-4 divide-x divide-y lg:divide-y-0 divide-line overflow-hidden" aria-label="Totals">
        <Figure label="Users" value={formatCount(data.users)} note={`${formatCount(data.captains)} captains`} testId="overview-users" />
        <Figure label="Organisers" value={formatCount(data.organisers)} note="Can create tournaments" testId="overview-organisers" />
        <Figure label="Tournaments" value={formatCount(data.tournaments)} testId="overview-tournaments" />
        <Figure
          label="Live auctions"
          value={
            <>
              {formatCount(data.live_auctions)}
              <span className="text-muted text-[0.5em] font-mono font-medium ml-1">/ {data.max_live_auctions}</span>
            </>
          }
          note={data.live_auctions >= data.max_live_auctions ? 'At the cap' : `${data.max_live_auctions - data.live_auctions} free`}
          testId="overview-live"
        />
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5 items-start">
        <div className="lg:col-span-2 space-y-5">
          {/* Sign-ups */}
          <section className="tf-panel" aria-label="Sign-ups">
            <header className="tf-panel-head">
              <span>Sign-ups</span>
            </header>
            {/* Windows the API does not report (signups_30d today) are left out rather than shown as a dash. */}
            <div className={`grid divide-x divide-line ${signups.d30 == null ? 'grid-cols-2' : 'grid-cols-3'}`}>
              <Figure label="Today" value={formatCount(signups.today)} testId="overview-signups-today" />
              <Figure label="7 days" value={signups.d7 == null ? '-' : formatCount(signups.d7)} testId="overview-signups-7d" />
              {signups.d30 != null && <Figure label="30 days" value={formatCount(signups.d30)} testId="overview-signups-30d" />}
            </div>
          </section>

          {/* Health */}
          <section className="tf-panel" aria-label="Health" data-testid="overview-health">
            <header className="tf-panel-head">
              <span>Health</span>
              <Link to="/platform/settings" className="text-[11px]">
                Settings
              </Link>
            </header>
            <ul className="divide-y divide-line text-sm">
              <li className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-muted">Sign-up mode</span>
                <Tag tone={MODE_TONE[data.signup_mode]} data-testid="overview-signup-mode">
                  {mode?.label ?? data.signup_mode}
                </Tag>
              </li>
              <li className="flex items-center justify-between gap-3 px-4 py-3">
                <span className="text-muted">Google sign-in</span>
                <Tag tone={data.google ? 'good' : 'muted'} data-testid="overview-google">
                  {data.google ? 'On' : 'Off'}
                </Tag>
              </li>
              <li className="px-4 py-3 space-y-2">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-muted">Media storage</span>
                  <span className="font-mono text-xs text-ink tabular-nums">{formatStorageOfCap(data.media_bytes, data.media_cap_bytes)}</span>
                </div>
                <div className="h-1.5 bg-surface-2 overflow-hidden rounded-full" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(storage * 100)} aria-label="Media storage used">
                  <div className={`h-full ${storage > 0.85 ? 'bg-bad' : storage > 0.6 ? 'bg-warn' : 'bg-good'}`} style={{ width: `${Math.max(storage * 100, 1)}%` }} />
                </div>
              </li>
              <li className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-ink font-semibold">Pause sign-ups</p>
                  <p className="text-xs text-muted">Sets the sign-up mode to Closed.</p>
                </div>
                <Switch checked={paused} onChange={v => setConfirmPause(v)} label="Pause sign-ups" disabled={busy === 'pause'} testId="overview-pause-signups" />
              </li>
            </ul>
          </section>

          {/* Abuse */}
          {abuse && (
            <section className="tf-panel" aria-label="Abuse" data-testid="overview-abuse">
              <header className="tf-panel-head">
                <span>Abuse</span>
                <span className="text-[11px]">Last 7 days</span>
              </header>
              {suspicious.length === 0 ? (
                <p className="px-4 py-3 text-sm text-muted">No address created more than one account.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {suspicious.map(s => (
                    <li key={s.ip} className="flex items-center gap-3 px-4 py-2.5 text-sm" data-testid="abuse-row">
                      <span className="min-w-0 flex-1">
                        <span className="block font-mono text-ink truncate">{s.ip}</span>
                        <span className="block text-[11.5px] text-muted">
                          {s.count} sign-ups · last {formatRelative(s.last_at)}
                        </span>
                      </span>
                      <Button variant="ghost" size="sm" className="!text-bad shrink-0" onClick={() => setDisableIp(s.ip)} data-testid="abuse-disable-ip">
                        Disable
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <p className="px-4 py-2.5 border-t border-line text-[11.5px] text-muted">
                Older than 30 days: {formatCount(abuse.idle_accounts.length)} organisers without a tournament · {formatCount(abuse.empty_tournaments.length)} tournaments without teams
              </p>
            </section>
          )}
        </div>

        {/* Recent activity */}
        <section className="tf-panel lg:col-span-3" aria-label="Recent activity">
          <header className="tf-panel-head">
            <span>Recent activity</span>
            <Link to="/platform/audit" className="inline-flex items-center gap-1 text-[11px]">
              Audit log <ArrowRight className="w-3 h-3" aria-hidden />
            </Link>
          </header>
          {data.recent.length === 0 ? (
            <EmptyState title="Nothing yet" hint="Console actions and sign-ups show up here." />
          ) : (
            <ul className="divide-y divide-line" data-testid="overview-recent">
              {data.recent.slice(0, 10).map(e => (
                <AuditLine key={e.id} entry={e} now={now} />
              ))}
            </ul>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={confirmPause !== null}
        onClose={() => setConfirmPause(null)}
        onConfirm={() => setPaused(!!confirmPause)}
        busy={busy === 'pause'}
        title={confirmPause ? 'Pause sign-ups?' : 'Open sign-ups?'}
        body={
          confirmPause
            ? 'Nobody can create an account, with a password or with Google, until you open sign-ups again. Existing accounts keep signing in.'
            : 'Sets the sign-up mode to Open: anyone can create an organiser account.'
        }
        confirmLabel={confirmPause ? 'Pause sign-ups' : 'Open sign-ups'}
        tone={confirmPause ? 'danger' : 'primary'}
        testId="overview-pause-confirm"
      />

      <ConfirmDialog
        open={disableIp !== null}
        onClose={() => setDisableIp(null)}
        onConfirm={doDisableIp}
        busy={busy === 'ip'}
        title="Disable these accounts?"
        body={`Disables and signs out every account that signed up from ${disableIp ?? ''} in the last 7 days. Platform admins are skipped. You can enable each one again from Users.`}
        confirmLabel="Disable accounts"
        tone="danger"
        testId="abuse-confirm"
      />
    </div>
  );
};

export default PlatformOverviewPage;
