import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Tag } from '@/components/ui/Badge';
import { PageLoader } from '@/components/ui/Loader';
import { platformApi } from '@/lib/cloudflare/platform';
import type { AbuseReport, PlatformSettings, PlatformSettingsResponse } from '@/types/platform';
import { formatRelative, LIMIT_FIELDS, settingsDiff, signupModeNote, SIGNUP_MODES, validateSettings } from './format';
import { ConfirmDialog, ErrorState, Switch, errorMessage, useAction } from './ui';

/**
 * /platform/settings: sign-up mode, Google sign-in, the three platform limits (saved together after a
 * confirm that lists every change), and the suspicious sign-ups of the last 7 days.
 */
export const PlatformSettingsPage: React.FC = () => {
  const [data, setData] = useState<PlatformSettingsResponse | null>(null);
  const [draft, setDraft] = useState<PlatformSettings | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [abuse, setAbuse] = useState<AbuseReport | null>(null);
  const [disableIp, setDisableIp] = useState<string | null>(null);
  const { busy, run } = useAction();

  const load = useCallback(async () => {
    setFailed(null);
    try {
      const s = await platformApi.settings();
      setData(s);
      setDraft(s.settings);
    } catch (err) {
      setFailed(errorMessage(err));
    }
    platformApi.abuse().then(setAbuse, () => setAbuse(null));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const diff = useMemo(() => (data && draft ? settingsDiff(data.settings, draft) : { changes: [], patch: {} }), [data, draft]);
  const errors = useMemo(() => (draft ? validateSettings(draft) : {}), [draft]);
  const invalid = Object.keys(errors).length > 0;

  if (failed && !data) return <ErrorState message={`Could not load settings. ${failed}`} onRetry={() => void load()} />;
  if (!data || !draft) return <PageLoader label="Loading settings" />;

  const set = <K extends keyof PlatformSettings>(k: K, v: PlatformSettings[K]) => setDraft(d => (d ? { ...d, [k]: v } : d));
  const note = signupModeNote(data.settings.signup_mode, data.effective_signup_mode);

  const save = async () => {
    const r = await run('save', () => platformApi.updateSettings(diff.patch), {
      done: 'Settings saved',
      detail: diff.changes.map(c => `${c.label}: ${c.to}`).join(' · '),
      fail: 'Could not save settings',
    });
    setConfirm(false);
    if (r) {
      setData(r);
      setDraft(r.settings);
    }
  };

  const doDisableIp = async () => {
    if (!disableIp) return;
    const ip = disableIp;
    const r = await run('ip', () => platformApi.disableIp(ip), {
      done: r => `${r.disabled.length} account${r.disabled.length === 1 ? '' : 's'} disabled`,
      detail: r => (r.skipped.length ? `Skipped ${r.skipped.length} platform admin${r.skipped.length === 1 ? '' : 's'}.` : `Every recent sign-up from ${ip}.`),
      fail: 'Could not disable those accounts',
    });
    setDisableIp(null);
    if (r) platformApi.abuse().then(setAbuse, () => undefined);
  };

  const suspicious = (abuse?.signups_by_ip ?? []).filter(s => s.count > 1).slice(0, 8);

  return (
    <div className="space-y-5 max-w-3xl pb-20" data-testid="platform-settings">
      {/* Sign-up mode */}
      <section className="tf-panel" aria-labelledby="set-signup">
        <header className="tf-panel-head">
          <span id="set-signup">Sign-up mode</span>
          {note && <Tag tone="warn">Variable wins</Tag>}
        </header>
        <div role="radiogroup" aria-labelledby="set-signup" className="divide-y divide-line">
          {SIGNUP_MODES.map(m => {
            const on = draft.signup_mode === m.value;
            return (
              <label key={m.value} className={`flex items-start gap-3 px-4 py-3.5 cursor-pointer transition-colors ${on ? 'bg-surface-2' : 'hover:bg-surface-2'}`}>
                <input
                  type="radio"
                  name="signup_mode"
                  value={m.value}
                  checked={on}
                  onChange={() => set('signup_mode', m.value)}
                  className="mt-1 accent-[var(--accent)]"
                  data-testid={`settings-signup-${m.value}`}
                />
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-ink">{m.label}</span>
                  <span className="block text-xs text-muted mt-0.5">{m.hint}</span>
                </span>
              </label>
            );
          })}
        </div>
        {note && <p className="px-4 py-3 text-xs text-warn border-t border-line">{note}</p>}
      </section>

      {/* Google */}
      <section className="tf-panel" aria-label="Google sign-in">
        <header className="tf-panel-head">
          <span>Google sign-in</span>
          <Tag tone={data.google_configured ? 'good' : 'muted'}>{data.google_configured ? 'Keys set' : 'No keys'}</Tag>
        </header>
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-ink">Offer "Continue with Google"</p>
            <p className="text-xs text-muted mt-0.5">
              {data.google_configured ? 'On the sign-in, sign-up and join pages.' : 'Add Google keys first (GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET).'}
            </p>
          </div>
          <Switch
            checked={draft.google_signin === 'on'}
            onChange={v => set('google_signin', v ? 'on' : 'off')}
            disabled={!data.google_configured}
            label="Google sign-in"
            testId="settings-google"
          />
        </div>
      </section>

      {/* Limits */}
      <section className="tf-panel" aria-label="Limits">
        <header className="tf-panel-head">
          <span>Limits</span>
        </header>
        <div className="divide-y divide-line">
          {LIMIT_FIELDS.map(f => {
            const err = errors[f.key];
            return (
              <div key={f.key} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 px-4 py-3.5">
                <label htmlFor={`limit-${f.key}`} className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink">{f.label}</span>
                  <span className="block text-xs text-muted mt-0.5">
                    {f.hint} {f.min} to {f.max}.
                  </span>
                </label>
                <div className="sm:w-32 shrink-0">
                  <input
                    id={`limit-${f.key}`}
                    type="number"
                    inputMode="numeric"
                    min={f.min}
                    max={f.max}
                    step={1}
                    className={`tf-input font-mono text-right ${err ? '!border-bad' : ''}`}
                    value={Number.isFinite(draft[f.key]) ? draft[f.key] : ''}
                    onChange={e => set(f.key, e.target.value === '' ? Number.NaN : Number(e.target.value))}
                    aria-invalid={!!err}
                    data-testid={`settings-${f.key}`}
                  />
                  {err && <p className="text-[11px] text-bad mt-1">{err}</p>}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Suspicious sign-ups */}
      <section className="tf-panel" aria-label="Suspicious sign-ups">
        <header className="tf-panel-head">
          <span>Suspicious sign-ups</span>
          <span className="text-[11px]">Last 7 days</span>
        </header>
        {suspicious.length === 0 ? (
          <p className="px-4 py-4 text-sm text-muted">No address created more than one account.</p>
        ) : (
          <ul className="divide-y divide-line">
            {suspicious.map(s => (
              <li key={s.ip} className="flex items-center gap-3 px-4 py-3 text-sm" data-testid="abuse-row">
                <span className="font-mono text-ink min-w-0 flex-1 truncate">{s.ip}</span>
                <span className="text-xs text-muted font-mono tabular-nums shrink-0">
                  {s.count} accounts · {formatRelative(s.last_at)}
                </span>
                <Button variant="ghost" size="sm" className="!text-bad shrink-0" onClick={() => setDisableIp(s.ip)}>
                  Disable
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Save bar */}
      {diff.changes.length > 0 && (
        <div className="sticky bottom-4 z-20">
          <div className="tf-panel flex flex-col sm:flex-row sm:items-center gap-3 px-4 py-3" style={{ boxShadow: 'var(--shadow)' }} data-testid="settings-savebar">
            <p className="text-sm text-ink flex-1 min-w-0">
              {diff.changes.length} unsaved change{diff.changes.length === 1 ? '' : 's'}
              {invalid && <span className="text-bad"> · fix the highlighted value</span>}
            </p>
            <div className="flex gap-2">
              <Button variant="quiet" size="sm" onClick={() => setDraft(data.settings)}>
                Discard
              </Button>
              <Button size="sm" onClick={() => setConfirm(true)} disabled={invalid} data-testid="settings-save">
                Review and save
              </Button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={save}
        busy={busy === 'save'}
        title="Save these changes?"
        body={
          <div className="space-y-3">
            <p>They apply to the whole platform straight away.</p>
            <ul className="border border-line rounded-card-sm divide-y divide-line" data-testid="settings-diff">
              {diff.changes.map(c => (
                <li key={c.key} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2">
                  <span className="text-ink font-semibold flex-1 min-w-[10rem]">{c.label}</span>
                  <span className="font-mono text-xs text-muted line-through">{c.from}</span>
                  <ArrowRight className="w-3 h-3 text-muted" aria-hidden />
                  <span className="font-mono text-xs text-ink">{c.to}</span>
                </li>
              ))}
            </ul>
          </div>
        }
        confirmLabel="Save changes"
        testId="settings-confirm"
      />

      <ConfirmDialog
        open={disableIp !== null}
        onClose={() => setDisableIp(null)}
        onConfirm={doDisableIp}
        busy={busy === 'ip'}
        title="Disable these accounts?"
        body={`Disables every account that signed up from ${disableIp ?? ''} in the last 7 days and signs them out. Platform admins are skipped.`}
        confirmLabel="Disable accounts"
        tone="danger"
      />
    </div>
  );
};

export default PlatformSettingsPage;
