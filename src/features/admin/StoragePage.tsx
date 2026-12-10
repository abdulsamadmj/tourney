import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronLeft,
  CircleAlert,
  CircleCheck,
  CircleX,
  Copy,
  ExternalLink,
  Globe,
  HardDrive,
  Lock,
  Minus,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Tag, type TagTone } from '@/components/ui/Badge';
import { useToast } from '@/components/ui/Toast';
import { useTournament } from '@/features/tournament/TournamentContext';
import { NotSupported } from '@/lib/tournament/errors';
import { ApiError } from '@/lib/cloudflare/api';
import {
  PROVIDER_PICKER_HINT,
  listProviderPresets,
  renderCorsSnippet,
  renderPolicy,
  renderPublicPolicy,
  storageApi,
  type PresetField,
  type ProviderPreset,
  type SupportTier,
} from '@/lib/cloudflare/storage';
import type { StorageBackendView, StorageVerifyStep, StorageView } from '@/types/storage';

// ------------------------------------------------------------------------------------ helpers

const fmtBytes = (n: number) => {
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
};
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const fmtWhen = (iso: string | null) => {
  if (!iso) return 'never';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'never' : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
};

const TIER_LABEL: Record<SupportTier, string> = { launch: 'Recommended', second: 'Supported', experimental: 'Experimental' };
const TIER_TONE: Record<SupportTier, TagTone> = { launch: 'good', second: 'muted', experimental: 'warn' };

/** Status chip: Tourney storage, or the connected bucket's state. */
function statusChip(view: StorageView | null): { label: string; tone: TagTone } {
  const s = view?.backend?.status;
  if (!s) return { label: 'Tourney storage', tone: 'accent' };
  if (s === 'active') return { label: 'Connected', tone: 'good' };
  if (s === 'degraded') return { label: 'Having trouble', tone: 'warn' };
  if (s === 'failed') return { label: 'Not working', tone: 'bad' };
  return { label: 'Not switched on', tone: 'muted' };
}

/** `**bold**` and `code` from the preset text. */
const Rich: React.FC<{ text: string }> = ({ text }) => (
  <>
    {text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) => {
      if (part.startsWith('**') && part.endsWith('**')) return <strong key={i} className="font-semibold text-ink">{part.slice(2, -2)}</strong>;
      if (part.startsWith('`') && part.endsWith('`')) return <code key={i} className="font-mono text-[0.92em] px-1 rounded bg-surface-2 text-ink break-all">{part.slice(1, -1)}</code>;
      return <React.Fragment key={i}>{part}</React.Fragment>;
    })}
  </>
);

const CopyButton: React.FC<{ text: string; label?: string; testId?: string }> = ({ text, label = 'Copy', testId }) => {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setDone(true);
      setTimeout(() => setDone(false), 1600);
    } catch {
      setDone(false);
    }
  };
  return (
    <button type="button" onClick={copy} className="tf-btn tf-btn-quiet tf-btn-sm shrink-0" data-testid={testId} aria-label={`${label} to clipboard`}>
      {done ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      {done ? 'Copied' : label}
    </button>
  );
};

const CodeBlock: React.FC<{ title: string; code: string; note?: string; testId?: string }> = ({ title, code, note, testId }) => (
  <div className="border border-line rounded-[var(--radius-sm)] bg-bg min-w-0" data-testid={testId}>
    <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-b border-line">
      <span className="tf-label truncate">{title}</span>
      <CopyButton text={code} />
    </div>
    <pre className="text-[11.5px] leading-relaxed font-mono text-ink px-3 py-2.5 overflow-x-auto max-h-64 whitespace-pre">{code}</pre>
    {note && <p className="px-3 pb-2.5 text-[11.5px] text-muted"><Rich text={note} /></p>}
  </div>
);

const Meter: React.FC<{ value: number; max: number; label: string }> = ({ value, max, label }) => {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-1.5 rounded-full bg-surface-2 overflow-hidden" role="progressbar" aria-label={label} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full rounded-full ${pct >= 90 ? 'bg-warn' : 'bg-accent'}`} style={{ width: `${Math.max(pct, value > 0 ? 2 : 0)}%` }} />
    </div>
  );
};

/** Message of an error, NotSupported as a note. */
function useReport() {
  const { info, error } = useToast();
  return useCallback(
    (title: string, err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      if (err instanceof NotSupported) info(message);
      else error(title, message);
    },
    [info, error],
  );
}

// ------------------------------------------------------------------------------- test results

const STEP_ICON = {
  pass: <CircleCheck className="w-4 h-4 text-good shrink-0" aria-label="Passed" />,
  fail: <CircleX className="w-4 h-4 text-bad shrink-0" aria-label="Failed" />,
  warn: <CircleAlert className="w-4 h-4 text-warn shrink-0" aria-label="Warning" />,
  skip: <Minus className="w-4 h-4 text-muted shrink-0" aria-label="Skipped" />,
} as const;

const Checklist: React.FC<{ steps: StorageVerifyStep[]; mode: 'public' | 'private' }> = ({ steps, mode }) => {
  const canSave = steps.filter((s) => s.blocking).every((s) => s.status === 'pass');
  return (
  <ol className="divide-y divide-line" data-testid="storage-checklist">
    {steps.map((s) => (
      <li key={s.id} className={`flex gap-3 ${s.status === 'skip' ? 'py-1.5' : 'py-2.5'}`} data-testid="storage-step" data-step={s.id} data-status={s.status}>
        <span className="mt-0.5">{STEP_ICON[s.status]}</span>
        <div className="min-w-0 flex-1">
          <p className="text-sm text-ink flex flex-wrap items-baseline gap-x-2">
            <span className="font-mono text-[11px] text-muted tabular-nums">{s.n}</span>
            <span className={s.status === 'fail' ? 'font-semibold' : s.status === 'skip' ? 'text-muted' : ''}>{s.label}</span>
            {s.status === 'fail' && !s.blocking && <span className="text-[11px] text-muted">(optional)</span>}
            {s.status === 'skip' && s.note && <span className="text-[11px] text-muted">· {s.note}</span>}
          </p>
          {s.error && (s.status === 'fail' || s.status === 'warn') && (
            <div className="mt-1 text-xs text-ink/80 space-y-1" data-testid="storage-step-hint">
              <p><Rich text={s.error.hintText} /></p>
              {s.error.alsoHints.map((h) => (
                <p key={h.hint} className="text-muted"><Rich text={h.text} /></p>
              ))}
            </div>
          )}
          {s.id === 'public' && canSave && s.status !== 'pass' && mode === 'private' && (
            <p className="mt-1 text-xs text-muted">Fine: photos will use private links that refresh on their own.</p>
          )}
        </div>
      </li>
    ))}
  </ol>
  );
};

// ------------------------------------------------------------------------------ provider picker

const ProviderCard: React.FC<{ p: ProviderPreset; onPick: () => void }> = ({ p, onPick }) => (
  <button
    type="button"
    onClick={onPick}
    data-testid="storage-provider"
    data-provider={p.id}
    className="group text-left border border-line rounded-[var(--radius-sm)] bg-surface hover:border-accent hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-accent transition-colors px-3.5 py-3 min-w-0 flex flex-col gap-1.5"
  >
    <span className="flex items-start justify-between gap-2">
      <span className="font-semibold text-ink text-sm leading-snug">{p.name}</span>
      <Tag tone={TIER_TONE[p.tier]} plain className="shrink-0">{TIER_LABEL[p.tier]}</Tag>
    </span>
    <span className="text-xs text-muted leading-snug line-clamp-2">{p.summary}</span>
    {p.badges.some((b) => b.tone === 'warning') && (
      <span className="text-[11px] text-warn flex items-center gap-1">
        <TriangleAlert className="w-3 h-3" /> Read the note before you start
      </span>
    )}
  </button>
);

const ProviderPicker: React.FC<{ presets: ProviderPreset[]; onPick: (id: string) => void }> = ({ presets, onPick }) => {
  const groups = (['launch', 'second'] as SupportTier[]).map((tier) => ({ tier, items: presets.filter((p) => p.tier === tier) }));
  const experimental = presets.filter((p) => p.tier === 'experimental');
  return (
    <div className="space-y-4" data-testid="storage-picker">
      <p className="text-sm text-muted">{PROVIDER_PICKER_HINT}</p>
      {groups.map((g) => (
        <div key={g.tier}>
          <p className="tf-label mb-2">{g.tier === 'launch' ? 'Best for most tournaments' : 'Also works'}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {g.items.map((p) => (
              <ProviderCard key={p.id} p={p} onPick={() => onPick(p.id)} />
            ))}
          </div>
        </div>
      ))}
      {experimental.length > 0 && (
        <details className="group">
          <summary className="tf-label cursor-pointer select-none hover:text-ink">Experimental ({experimental.length}): not yet tested with a real account</summary>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 mt-2">
            {experimental.map((p) => (
              <ProviderCard key={p.id} p={p} onPick={() => onPick(p.id)} />
            ))}
          </div>
        </details>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------------- the form

type FormValues = Record<string, string | boolean>;

const FieldInput: React.FC<{
  field: PresetField;
  value: string | boolean | undefined;
  onChange: (v: string | boolean) => void;
  error?: string;
  savedSecret: boolean;
  disabled: boolean;
}> = ({ field, value, onChange, error, savedSecret, disabled }) => {
  const id = `storage-field-${field.name}`;
  const text = typeof value === 'string' ? value : '';
  const softBad = !!field.pattern && !!text && !new RegExp(field.pattern).test(text.trim());
  if (field.type === 'toggle') {
    return (
      <label className="flex items-start gap-3 cursor-pointer" htmlFor={id}>
        <input id={id} type="checkbox" className="mt-0.5 accent-[var(--accent)]" checked={value === true} disabled={disabled} onChange={(e) => onChange(e.target.checked)} data-testid={id} />
        <span>
          <span className="text-sm text-ink">{field.label}</span>
          <span className="block text-[11.5px] text-muted mt-0.5"><Rich text={field.hint} /></span>
        </span>
      </label>
    );
  }
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="flex items-baseline gap-1 text-[11px] font-semibold text-muted uppercase tracking-wider mb-1.5">
        {field.label}
        {field.required && !(field.secret && savedSecret) && <span className="text-bad" aria-hidden>*</span>}
      </label>
      {field.type === 'select' ? (
        <select id={id} value={text} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="tf-input w-full" data-testid={id}>
          {(field.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      ) : (
        <input
          id={id}
          type={field.type === 'password' ? 'password' : field.type === 'url' ? 'url' : 'text'}
          value={text}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.secret && savedSecret ? 'Saved. Leave blank to keep it' : field.placeholder}
          autoComplete={field.secret ? 'new-password' : 'off'}
          spellCheck={false}
          list={field.suggestions?.length ? `${id}-list` : undefined}
          aria-invalid={!!error || undefined}
          className={`tf-input w-full ${field.secret || field.name === 'accessKeyId' || field.name === 'accountId' ? 'font-mono text-[13px]' : ''} ${error ? 'border-bad' : ''}`}
          data-testid={id}
        />
      )}
      {field.suggestions?.length ? (
        <datalist id={`${id}-list`}>
          {field.suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      ) : null}
      {error ? (
        <p className="text-[11.5px] text-bad mt-1" data-testid="storage-field-error">{error}</p>
      ) : (
        <p className="text-[11.5px] text-muted mt-1 leading-snug">
          {softBad && <span className="text-warn">This doesn't look like the usual format. </span>}
          <Rich text={field.hint} />
        </p>
      )}
    </div>
  );
};

const SetupGuide: React.FC<{ preset: ProviderPreset; values: FormValues; open: boolean; onToggle: (open: boolean) => void }> = ({ preset, values, open, onToggle }) => {
  const bucket = (typeof values.bucket === 'string' && values.bucket.trim()) || (typeof values.container === 'string' && values.container.trim()) || 'your-bucket';
  const keyPrefix = typeof values.keyPrefix === 'string' ? values.keyPrefix.trim() : '';
  const policy = useMemo(() => {
    try {
      return renderPolicy(preset.id, { bucket, keyPrefix });
    } catch {
      return null;
    }
  }, [preset.id, bucket, keyPrefix]);
  const publicPolicy = useMemo(() => {
    try {
      return renderPublicPolicy(preset.id, { bucket, keyPrefix });
    } catch {
      return null;
    }
  }, [preset.id, bucket, keyPrefix]);
  const cors = useMemo(() => {
    try {
      return renderCorsSnippet(preset.id, window.location.origin);
    } catch {
      return null;
    }
  }, [preset.id]);
  return (
    <details open={open} onToggle={(e) => onToggle((e.currentTarget as HTMLDetailsElement).open)} className="border border-line rounded-[var(--radius-sm)] bg-bg" data-testid="storage-guide">
      <summary className="cursor-pointer select-none px-3.5 py-2.5 text-sm font-semibold text-ink flex items-center justify-between gap-2">
        <span>How to set this up in {preset.name}</span>
        <span className="tf-label">{preset.steps.length} steps</span>
      </summary>
      <div className="px-3.5 pb-4 space-y-4 min-w-0">
        <ol className="space-y-2.5">
          {preset.steps.map((s) => (
            <li key={s.n} className="flex gap-3 text-sm text-ink/90 min-w-0" data-testid="storage-guide-step">
              <span className="w-6 h-6 shrink-0 rounded-full bg-surface-2 border border-line text-[11px] font-mono font-semibold flex items-center justify-center text-ink">{s.n}</span>
              <div className="min-w-0 flex-1 space-y-1.5 pt-0.5">
                <p className="leading-relaxed">
                  <Rich text={s.text} />
                  {s.unverified && (
                    <span className="ml-1.5 align-middle inline-flex" title="Menu names on the provider's site may differ slightly." data-testid="storage-step-unverified">
                      <Tag tone="warn" plain>Labels may differ</Tag>
                    </span>
                  )}
                </p>
                {s.code && <CodeBlock title="Command" code={s.code} />}
              </div>
            </li>
          ))}
        </ol>
        {policy && preset.policy && <CodeBlock title="Key permissions (policy)" code={policy} note={preset.policy.note} testId="storage-policy" />}
        {publicPolicy && preset.publicPolicy && <CodeBlock title="Optional: public photos (bucket policy)" code={publicPolicy} note={preset.publicPolicy.note} />}
        {cors?.snippet && <CodeBlock title={`Optional: CORS (${cors.format})`} code={cors.snippet} note={cors.note} testId="storage-cors" />}
        {!cors?.snippet && cors?.note && <p className="text-[11.5px] text-muted"><span className="tf-label mr-2">CORS</span><Rich text={cors.note} /></p>}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
          <span>
            You'll paste back: <span className="text-ink">{preset.pasteBack.join(', ')}</span>
          </span>
          <a href={preset.docsUrl} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-accent hover:underline">
            {preset.name} docs <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>
    </details>
  );
};

// ------------------------------------------------------------------------------------- page

interface Wizard {
  step: 'pick' | 'form';
  provider: string | null;
}

/** Admin -> Storage: Tourney storage, or the tournament's own bucket. Owner changes it; co-admins read. */
export const StoragePage: React.FC = () => {
  const { success, info } = useToast();
  const report = useReport();
  const { tournament, isOwner } = useTournament();
  const presets = useMemo(() => listProviderPresets(), []);

  const [view, setView] = useState<StorageView | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [wizard, setWizard] = useState<Wizard | null>(null);
  const [values, setValues] = useState<FormValues>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [guideOpen, setGuideOpen] = useState(false);
  const [result, setResult] = useState<{ can_save: boolean; mode: 'public' | 'private'; steps: StorageVerifyStep[]; dns_unchecked?: string[] } | null>(null);
  const [acceptPrivate, setAcceptPrivate] = useState(false);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [migration, setMigration] = useState<{ total: number; done: number; failed: number; running: boolean } | null>(null);

  const load = useCallback(async () => {
    try {
      setView(await storageApi.get(tournament.id, isOwner));
    } catch (err) {
      report('Failed to load storage settings', err);
    } finally {
      setLoading(false);
    }
  }, [tournament.id, isOwner, report]);

  useEffect(() => {
    void load();
  }, [load]);

  const canManage = !!view?.can_manage;
  const backend = view?.backend ?? null;
  const preset = wizard?.provider ? presets.find((p) => p.id === wizard.provider) ?? null : null;
  const editingSaved = !!backend && !!preset && backend.provider === preset.id;

  const startConnect = () => {
    setWizard({ step: 'pick', provider: null });
    setResult(null);
    setErrors({});
  };

  const pickProvider = (id: string) => {
    const p = presets.find((x) => x.id === id);
    if (!p) return;
    const initial: FormValues = {};
    for (const f of p.fields) if (f.default !== undefined) initial[f.name] = f.default;
    if (p.region.default && p.fields.some((f) => f.name === 'region')) initial.region = p.region.default;
    // Editing the saved bucket: start from its answers (never its keys).
    if (backend && backend.provider === id) Object.assign(initial, backend.form);
    setValues(initial);
    setErrors({});
    setResult(null);
    setAcceptPrivate(false);
    setGuideOpen(false);
    setWizard({ step: 'form', provider: id });
  };

  const startEdit = () => {
    if (backend) pickProvider(backend.provider);
  };

  const setValue = (name: string, v: string | boolean) => {
    setValues((prev) => ({ ...prev, [name]: v }));
    setErrors((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
    setResult(null);
  };

  /** Save the answers (status 'unverified'), then run the seven-step test. */
  const testConnection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preset) return;
    const missing: Record<string, string> = {};
    for (const f of preset.fields) {
      if (!f.required) continue;
      if (f.secret && editingSaved) continue;
      if (f.name === 'accessKeyId' && editingSaved) continue;
      const v = values[f.name];
      if (typeof v !== 'boolean' && !(typeof v === 'string' && v.trim())) missing[f.name] = 'Required.';
    }
    if (Object.keys(missing).length) {
      setErrors(missing);
      return;
    }
    setBusy('test');
    setResult(null);
    try {
      const fields: Record<string, string | boolean> = {};
      for (const f of preset.fields) {
        const v = values[f.name];
        if (typeof v === 'boolean') fields[f.name] = v;
        else if (typeof v === 'string' && v.trim()) fields[f.name] = v.trim();
      }
      const saved = await storageApi.save(tournament.id, { provider: preset.id as StorageBackendView['provider'], fields });
      setView(saved);
      const r = await storageApi.verify(tournament.id);
      setView(r.view);
      setResult({ can_save: r.can_save, mode: r.mode, steps: r.steps, dns_unchecked: r.dns_unchecked });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'invalid_storage_settings') {
        const field = (err.details as { field?: string } | undefined)?.field ?? 'form';
        setErrors({ [field]: err.message });
      } else report('Could not test the connection', err);
    } finally {
      setBusy(null);
    }
  };

  const useBucket = async () => {
    setBusy('activate');
    try {
      const v = await storageApi.activate(tournament.id, acceptPrivate);
      setView(v);
      setWizard(null);
      setResult(null);
      success('Your bucket is connected', 'New photos and logos now go to your own storage.');
    } catch (err) {
      report('Could not switch to your bucket', err);
    } finally {
      setBusy(null);
    }
  };

  const retest = async () => {
    setBusy('retest');
    try {
      const r = await storageApi.verify(tournament.id);
      setView(r.view);
      if (r.can_save) success('Connection works', r.mode === 'public' ? 'Photos load straight from your bucket.' : 'Photos use private links.');
      else info('The test found a problem', 'See the failing step below.');
    } catch (err) {
      report('Could not test the connection', err);
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    setBusy('disconnect');
    try {
      const v = await storageApi.disconnect(tournament.id);
      setView(v);
      setConfirmDisconnect(false);
      setWizard(null);
      success('Disconnected', 'New photos go to Tourney storage again. Nothing in your bucket was deleted.');
    } catch (err) {
      report('Could not disconnect', err);
    } finally {
      setBusy(null);
    }
  };

  const setFallback = async (enabled: boolean, capMb?: number) => {
    setBusy('fallback');
    try {
      setView(await storageApi.setFallback(tournament.id, { fallback_enabled: enabled, fallback_cap_mb: capMb }));
    } catch (err) {
      report('Could not change the backup setting', err);
    } finally {
      setBusy(null);
    }
  };

  /** Copy in batches of about 20 until done or a batch makes no progress. */
  const runMigration = async () => {
    if (!view) return;
    const total = view.usage.to_copy;
    let done = 0;
    let failed = 0;
    setMigration({ total, done, failed, running: true });
    try {
      for (let i = 0; i < 500; i++) {
        const r = await storageApi.migrate(tournament.id);
        done += r.copied + r.missing;
        failed = r.failed;
        setView(r.view);
        setMigration({ total: Math.max(total, done + r.remaining), done, failed, running: !r.done });
        if (r.done || r.copied + r.missing === 0) break;
      }
      setMigration((m) => (m ? { ...m, running: false } : m));
    } catch (err) {
      setMigration((m) => (m ? { ...m, running: false } : m));
      report('Copying stopped', err);
    }
  };

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-3" data-testid="storage-page">
        <div className="w-10 h-10 rounded-full border-2 border-line border-t-accent animate-spin" />
        <p className="text-muted font-mono text-xs uppercase tracking-widest">Loading storage...</p>
      </div>
    );
  }

  const chip = statusChip(view);
  const limits = view?.limits;
  const usage = view?.usage;
  const toTenant = !!backend && (backend.status === 'active' || backend.status === 'degraded');
  const advanced = preset?.fields.filter((f) => f.advanced) ?? [];
  const basic = preset?.fields.filter((f) => !f.advanced) ?? [];
  const canUse = !!result?.can_save && (result.mode === 'public' || acceptPrivate);

  return (
    <div className="space-y-5 max-w-4xl" data-testid="storage-page">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="tf-page-title">Storage</h1>
          <p className="text-xs sm:text-sm text-muted mt-1.5 max-w-2xl">
            Where {tournament.name}'s player photos and team logos are kept. Tourney storage is free and included; you can also use a bucket you own.
          </p>
        </div>
        <Tag tone={chip.tone} data-testid="storage-status">{chip.label}</Tag>
      </div>

      {!canManage && (
        <p className="text-xs text-muted border border-line rounded-[var(--radius-sm)] px-3 py-2 bg-surface" data-testid="storage-readonly">
          Only the tournament owner can change where files are stored.
        </p>
      )}

      {/* ------------------------------------------------------------ current storage */}
      {!wizard && (
        <section className="tf-panel" data-testid="storage-current">
          <header className="tf-panel-head">
            <span>Where files go</span>
            {backend?.last_verified_at && <span className="normal-case tracking-normal text-[11px]">Tested {fmtWhen(backend.last_verified_at)}</span>}
          </header>
          {!backend || backend.status === 'unverified' ? (
            <div className="p-4 sm:p-5 space-y-4">
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 shrink-0 rounded-[var(--radius-sm)] bg-surface-2 border border-line flex items-center justify-center text-accent">
                  <HardDrive className="w-5 h-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-ink">Using Tourney storage (free, included)</p>
                  <p className="text-xs text-muted mt-0.5">
                    {plural(usage?.platform.objects ?? 0, 'file')} · {fmtBytes(usage?.platform.bytes ?? 0)} of {fmtBytes(limits?.platform_max_bytes ?? 0)}
                  </p>
                  <div className="mt-2 max-w-sm">
                    <Meter value={usage?.platform.bytes ?? 0} max={limits?.platform_max_bytes ?? 1} label="Tourney storage used" />
                  </div>
                </div>
              </div>
              {backend?.status === 'unverified' && (
                <p className="text-xs text-muted border-l-2 border-warn pl-3">
                  {backend.provider_name} bucket <span className="font-mono text-ink">{backend.bucket}</span> is saved but not switched on yet.
                </p>
              )}
              {canManage && (
                <div className="flex flex-wrap gap-2">
                  {view?.available === false ? (
                    <p className="text-xs text-muted">Connecting your own bucket isn't available on this server yet.</p>
                  ) : backend?.status === 'unverified' ? (
                    <>
                      <Button variant="primary" onClick={startEdit} data-testid="storage-continue">Continue setup</Button>
                      <Button variant="ghost" onClick={startConnect}>Pick another provider</Button>
                    </>
                  ) : (
                    <Button variant="primary" onClick={startConnect} data-testid="storage-connect">Connect your own bucket</Button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <ConnectedPanel
              backend={backend}
              view={view!}
              canManage={canManage}
              busy={busy}
              onRetest={retest}
              onEdit={startEdit}
              onDisconnect={() => setConfirmDisconnect(true)}
            />
          )}
        </section>
      )}

      {/* ------------------------------------------------------------ copy existing files */}
      {!wizard && canManage && view && view.usage.to_copy > 0 && (!backend || toTenant) && (
        <section className="tf-panel" data-testid="storage-migrate">
          <header className="tf-panel-head">
            <span>{toTenant ? 'Copy existing photos to my bucket' : 'Copy photos back to Tourney storage'}</span>
          </header>
          <div className="p-4 sm:p-5 space-y-3">
            <p className="text-sm text-muted">
              {plural(view.usage.to_copy, 'file')} {toTenant ? 'are still in Tourney storage or an old bucket.' : 'are still in a bucket you disconnected.'} Copying checks every file and
              never deletes the original.
            </p>
            {migration && (
              <div className="space-y-1.5" data-testid="storage-migrate-progress">
                <Meter value={migration.done} max={Math.max(1, migration.total)} label="Copy progress" />
                <p className="text-xs text-muted tabular-nums">
                  {migration.done} of {migration.total} copied{migration.failed ? ` · ${migration.failed} could not be copied yet` : ''}
                  {migration.running ? '…' : ''}
                </p>
              </div>
            )}
            <Button variant="secondary" onClick={runMigration} isLoading={!!migration?.running} data-testid="storage-migrate-start">
              {migration && !migration.running ? 'Try again' : 'Start copying'}
            </Button>
          </div>
        </section>
      )}
      {!wizard && migration && !migration.running && view?.usage.to_copy === 0 && (
        <p className="text-xs text-good flex items-center gap-1.5" data-testid="storage-migrate-done">
          <CircleCheck className="w-4 h-4" /> All {migration.done} files were copied and checked.
        </p>
      )}

      {/* ------------------------------------------------------------ fallback */}
      {!wizard && canManage && backend && backend.status !== 'unverified' && (
        <section className="tf-panel" data-testid="storage-fallback">
          <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center gap-3">
            <label className="flex items-start gap-3 flex-1 min-w-0 cursor-pointer">
              <input
                type="checkbox"
                className="mt-1 accent-[var(--accent)]"
                checked={backend.fallback_enabled}
                disabled={busy === 'fallback'}
                onChange={(e) => setFallback(e.target.checked, Math.round((backend.fallback_cap_bytes || 25 * 1024 * 1024) / (1024 * 1024)))}
                data-testid="storage-fallback-toggle"
              />
              <span>
                <span className="text-sm text-ink">If my bucket stops working, keep accepting uploads in Tourney storage</span>
                <span className="block text-xs text-muted mt-0.5">
                  Off: uploads pause until it's fixed. On: up to the limit, copied back once your bucket works again.
                </span>
              </span>
            </label>
            {backend.fallback_enabled && (
              <select
                className="tf-input sm:w-32"
                aria-label="Backup limit"
                value={String(Math.round(backend.fallback_cap_bytes / (1024 * 1024)))}
                disabled={busy === 'fallback'}
                onChange={(e) => setFallback(true, Number(e.target.value))}
              >
                {[10, 25, 50, 100].map((mb) => (
                  <option key={mb} value={mb}>Up to {mb} MB</option>
                ))}
              </select>
            )}
          </div>
        </section>
      )}

      {/* ------------------------------------------------------------ connect wizard */}
      {wizard && (
        <section className="tf-panel" data-testid="storage-wizard">
          <header className="tf-panel-head">
            <span>{wizard.step === 'pick' ? 'Connect your own bucket' : preset?.name}</span>
            <button
              type="button"
              className="inline-flex items-center gap-1 normal-case tracking-normal text-xs hover:text-ink"
              onClick={() => (wizard.step === 'form' && !editingSaved ? setWizard({ step: 'pick', provider: null }) : setWizard(null))}
              data-testid="storage-back"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> {wizard.step === 'form' && !editingSaved ? 'Providers' : 'Cancel'}
            </button>
          </header>
          <div className="p-4 sm:p-5">
            {wizard.step === 'pick' && <ProviderPicker presets={presets} onPick={pickProvider} />}

            {wizard.step === 'form' && preset && (
              <form onSubmit={testConnection} className="space-y-5" noValidate data-testid="storage-form" data-provider={preset.id}>
                <div className="flex flex-wrap items-center gap-2">
                  <Tag tone={TIER_TONE[preset.tier]} plain>{TIER_LABEL[preset.tier]}</Tag>
                  <span className="text-sm text-muted">{preset.summary}</span>
                </div>
                {preset.badges.length > 0 && (
                  <ul className="space-y-1.5" data-testid="storage-badges">
                    {preset.badges.map((b) => (
                      <li key={b.text} className={`text-xs flex gap-2 items-start ${b.tone === 'warning' ? 'text-warn' : 'text-muted'}`}>
                        {b.tone === 'warning' ? <TriangleAlert className="w-3.5 h-3.5 mt-px shrink-0" /> : <CircleAlert className="w-3.5 h-3.5 mt-px shrink-0" />}
                        <span className="text-ink/85"><Rich text={b.text} /></span>
                      </li>
                    ))}
                  </ul>
                )}

                <SetupGuide preset={preset} values={values} open={guideOpen} onToggle={setGuideOpen} />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-4">
                  {basic.map((f) => (
                    <div key={f.name} className={f.type === 'toggle' || f.name === 'publicBaseUrl' || f.name === 'endpoint' || f.name === 'sasToken' ? 'sm:col-span-2' : ''}>
                      <FieldInput
                        field={f}
                        value={values[f.name]}
                        onChange={(v) => setValue(f.name, v)}
                        error={errors[f.name]}
                        savedSecret={editingSaved && (!!f.secret || f.name === 'accessKeyId')}
                        disabled={!canManage || busy === 'test'}
                      />
                    </div>
                  ))}
                </div>
                {advanced.length > 0 && (
                  <details className="text-sm" open={advanced.some((f) => errors[f.name])}>
                    <summary className="tf-label cursor-pointer select-none hover:text-ink">Advanced: only change these if your provider's guide says so</summary>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-3">
                      {advanced.map((f) => (
                        <FieldInput
                          key={f.name}
                          field={f}
                          value={values[f.name]}
                          onChange={(v) => setValue(f.name, v)}
                          error={errors[f.name]}
                          savedSecret={false}
                          disabled={!canManage || busy === 'test'}
                        />
                      ))}
                    </div>
                  </details>
                )}
                {errors.form && <p className="text-xs text-bad" data-testid="storage-field-error">{errors.form}</p>}

                {editingSaved && backend?.status !== 'unverified' && (
                  <p className="text-xs text-muted border-l-2 border-warn pl-3">
                    Saving changes pauses uploads to your bucket until the new settings pass the test.
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-3">
                  <Button type="submit" variant={result?.can_save ? 'secondary' : 'primary'} isLoading={busy === 'test'} disabled={!canManage} data-testid="storage-test">
                    <RefreshCw className="w-4 h-4" /> Test connection
                  </Button>
                  <span className="text-xs text-muted">We upload, read and delete one small test file. Your keys are encrypted.</span>
                </div>

                {result && (
                  <div className="border border-line rounded-[var(--radius-sm)] px-3.5 py-1 bg-surface" data-testid="storage-result" data-can-save={result.can_save ? 'yes' : 'no'}>
                    <Checklist steps={result.steps} mode={result.mode} />
                  </div>
                )}

                {result && (
                  <div className="space-y-3">
                    {!!result.dns_unchecked?.length && (
                      <p className="text-xs text-muted" data-testid="storage-dns-unchecked">
                        We could not look up {result.dns_unchecked.join(', ')} to confirm it is a public address. If the steps above passed, this is safe to ignore.
                      </p>
                    )}
                    {!result.can_save && (
                      <p className="text-sm text-bad flex items-start gap-2">
                        <CircleX className="w-4 h-4 mt-0.5 shrink-0" /> Fix the first failing step, then test again. Nothing is switched over until the test passes.
                      </p>
                    )}
                    {result.can_save && result.mode === 'private' && (
                      <label className="flex items-start gap-3 cursor-pointer border border-line rounded-[var(--radius-sm)] p-3 bg-bg" data-testid="storage-accept-private">
                        <input type="checkbox" className="mt-0.5 accent-[var(--accent)]" checked={acceptPrivate} onChange={(e) => setAcceptPrivate(e.target.checked)} />
                        <span className="text-sm">
                          <span className="text-ink font-semibold">Use private links (save anyway)</span>
                          <span className="block text-xs text-muted mt-0.5">
                            Your photos aren't public. We'll show them with links that expire and refresh on their own. Each new view costs a little more than public links.
                          </span>
                        </span>
                      </label>
                    )}
                    {result.can_save && (
                      <Button type="button" variant="primary" onClick={useBucket} disabled={!canUse} isLoading={busy === 'activate'} data-testid="storage-activate">
                        {result.mode === 'public' ? <Globe className="w-4 h-4" /> : <Lock className="w-4 h-4" />} Use this bucket
                      </Button>
                    )}
                  </div>
                )}
              </form>
            )}
          </div>
        </section>
      )}

      <Modal
        isOpen={confirmDisconnect}
        onClose={() => setConfirmDisconnect(false)}
        title="Disconnect your bucket?"
        description="New photos and logos go to Tourney storage again. Files already in your bucket stay there and keep showing. Nothing in your bucket is deleted."
        maxWidth="sm"
      >
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmDisconnect(false)}>
            Cancel
          </Button>
          <Button type="button" variant="danger" size="sm" onClick={disconnect} isLoading={busy === 'disconnect'} data-testid="storage-disconnect-confirm">
            Disconnect
          </Button>
        </div>
      </Modal>
    </div>
  );
};

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="min-w-0">
    <dt className="tf-label">{label}</dt>
    <dd className="text-sm text-ink mt-0.5 break-words">{children}</dd>
  </div>
);

const ConnectedPanel: React.FC<{
  backend: StorageBackendView;
  view: StorageView;
  canManage: boolean;
  busy: string | null;
  onRetest: () => void;
  onEdit: () => void;
  onDisconnect: () => void;
}> = ({ backend, view, canManage, busy, onRetest, onEdit, onDisconnect }) => {
  const failing = backend.status === 'failed' || backend.status === 'degraded';
  const failedStep = backend.last_verify?.find((s) => s.status === 'fail' && s.blocking);
  return (
    <div className="p-4 sm:p-5 space-y-4" data-testid="storage-connected">
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 shrink-0 rounded-[var(--radius-sm)] bg-surface-2 border border-line flex items-center justify-center text-accent font-display font-bold">
          {backend.provider_name.slice(0, 1)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-ink">
            Your {backend.provider_name} bucket
            {backend.experimental && <Tag tone="warn" plain className="ml-2 align-middle">Experimental</Tag>}
          </p>
          <p className="text-xs text-muted mt-0.5">
            {plural(view.usage.tenant.objects, 'file')} · {fmtBytes(view.usage.tenant.bytes)} in your bucket
          </p>
        </div>
      </div>

      {failing && (
        <div className={`text-sm border-l-2 pl-3 ${backend.status === 'failed' ? 'border-bad' : 'border-warn'}`} data-testid="storage-failing">
          <p className="text-ink font-semibold">
            {backend.status === 'failed'
              ? backend.fallback_enabled
                ? 'Your bucket is not working. Uploads go to Tourney storage for now.'
                : 'Your bucket is not working, so uploads are paused.'
              : 'Your bucket had several errors in a row. Uploads still go there.'}
          </p>
          {failedStep?.error && <p className="text-xs text-muted mt-0.5"><Rich text={failedStep.error.hintText} /></p>}
        </div>
      )}

      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3">
        <Row label="Bucket"><span className="font-mono text-[13px]">{backend.bucket}</span></Row>
        <Row label="Address"><span className="font-mono text-[13px] break-all">{backend.endpoint_host}</span></Row>
        <Row label="Folder"><span className="font-mono text-[13px]">{backend.key_prefix || '(whole bucket)'}</span></Row>
        <Row label="Key">
          <span className="font-mono text-[13px]">{backend.key_id_hint}</span>
        </Row>
        <Row label="Photo links">
          <span className="inline-flex items-center gap-1.5">
            {backend.mode === 'public' ? <Globe className="w-3.5 h-3.5 text-muted" /> : <Lock className="w-3.5 h-3.5 text-muted" />}
            {backend.mode === 'public' ? 'Public' : 'Private, auto-refreshing'}
          </span>
        </Row>
        <Row label="Last test">{backend.last_verify_ok ? 'Passed' : 'Failed'} · {fmtWhen(backend.last_verified_at)}</Row>
      </dl>

      {backend.last_verify && (
        <details className="border border-line rounded-[var(--radius-sm)] bg-bg" open={failing} data-testid="storage-last-test">
          <summary className="cursor-pointer select-none px-3.5 py-2 tf-label hover:text-ink">Connection test results</summary>
          <div className="px-3.5 pb-1">
            <Checklist steps={backend.last_verify} mode={backend.mode} />
          </div>
        </details>
      )}

      {canManage && (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onClick={onRetest} isLoading={busy === 'retest'} data-testid="storage-retest">
            <RefreshCw className="w-3.5 h-3.5" /> Test again
          </Button>
          <Button variant="ghost" size="sm" onClick={onEdit} data-testid="storage-edit">
            Change settings
          </Button>
          <Button variant="ghost" size="sm" onClick={onDisconnect} data-testid="storage-disconnect" className="sm:ml-auto">
            Disconnect
          </Button>
        </div>
      )}
    </div>
  );
};

export default StoragePage;
