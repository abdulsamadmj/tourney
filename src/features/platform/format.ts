/**
 * Pure helpers for the /platform console (docs/design/AUTH_PLATFORM_PLAN.md 4.2): formatters, filters,
 * the client-side mirror of the server guards, and the typed-confirm rule. No React, no browser APIs,
 * so src/__tests__/platformUi.test.ts covers them directly.
 */
import type {
  AuditAction,
  AuditEntry,
  AuditTargetType,
  PlatformOverview,
  PlatformSettings,
  PlatformSettingKey,
  PlatformTournamentRow,
  PlatformUserRow,
  SignupMode,
} from '@/types/platform';
import type { Auction, TournamentStatus } from '@/types/database.types';

export type Tone = 'muted' | 'ink' | 'accent' | 'good' | 'bad' | 'warn';

const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---------------------------------------------------------------- numbers

/** 1234 -> "1,234". */
export function formatCount(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return '0';
  return Math.round(n).toLocaleString('en-GB');
}

/** Bytes in base-1024 units with at most one decimal: "0 B", "512 KB", "1.2 MB", "3 GB". */
export function formatBytes(bytes: number | null | undefined): string {
  const b = bytes != null && Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (b < 1024) return `${b} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = b / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${trimDecimal(v)} ${units[i]}`;
}

/** Usage against a cap, both in GB: "0.4 of 8 GB". */
export function formatStorageOfCap(used: number, cap: number): string {
  const gb = (n: number) => trimDecimal(Math.max(0, n) / 1024 ** 3);
  return `${gb(used)} of ${gb(cap)} GB`;
}

/** Ratio 0..1 for a meter (0 when the cap is missing). */
export function ratio(used: number, cap: number): number {
  if (!cap || cap <= 0) return 0;
  return Math.min(1, Math.max(0, used / cap));
}

function trimDecimal(v: number): string {
  const r = v >= 100 ? Math.round(v) : Math.round(v * 10) / 10;
  return String(r);
}

// ---------------------------------------------------------------- dates

function parse(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  // D1 returns "YYYY-MM-DD HH:MM:SS" (UTC, no zone); ISO strings pass through.
  const s = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(iso) && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(iso) ? `${iso.replace(' ', 'T')}Z` : iso;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "2 Dec 2026" (UTC, so it reads the same in tests and on every machine). Empty for bad input. */
export function formatDate(iso: string | null | undefined): string {
  const d = parse(iso);
  if (!d) return '';
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "2 Dec 2026, 14:05 UTC". */
export function formatDateTime(iso: string | null | undefined): string {
  const d = parse(iso);
  if (!d) return '';
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${formatDate(iso)}, ${hh}:${mm} UTC`;
}

/**
 * Short relative time: "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", then the date.
 * `fallback` for null (e.g. "Never" for a last sign-in).
 */
export function formatRelative(iso: string | null | undefined, now: number = Date.now(), fallback = ''): string {
  const d = parse(iso);
  if (!d) return fallback;
  const diff = now - d.getTime();
  const future = diff < 0;
  const abs = Math.abs(diff);
  const min = Math.floor(abs / 60_000);
  if (min < 1) return 'just now';
  const say = (s: string) => (future ? `in ${s}` : `${s} ago`);
  if (min < 60) return say(`${min} min`);
  const h = Math.floor(min / 60);
  if (h < 24) return say(`${h} h`);
  const days = Math.floor(abs / DAY_MS);
  if (days === 1) return future ? 'tomorrow' : 'yesterday';
  if (days < 7) return say(`${days} days`);
  return formatDate(iso);
}

// ---------------------------------------------------------------- audit

/** Every audit action, in the order the filter lists them. */
export const AUDIT_ACTIONS: readonly AuditAction[] = [
  'user.signup',
  'user.google_linked',
  'user.google_unlinked',
  'user.recovery_link',
  'user.recovery_login',
  'user.disable',
  'user.enable',
  'user.sign_out',
  'user.password_reset',
  'user.platform_admin.grant',
  'user.platform_admin.revoke',
  'user.delete',
  'tournament.disable',
  'tournament.enable',
  'tournament.visibility',
  'tournament.transfer',
  'tournament.delete',
  'setting.update',
  'abuse.disable_ip',
  'impersonation.start',
  'impersonation.stop',
];

const ACTION_LABELS: Record<AuditAction, string> = {
  'user.signup': 'Signed up',
  'user.google_linked': 'Connected Google',
  'user.google_unlinked': 'Disconnected Google',
  'user.recovery_link': 'Recovery link created',
  'user.recovery_login': 'Signed in with a recovery link',
  'user.disable': 'Disabled account',
  'user.enable': 'Enabled account',
  'user.sign_out': 'Signed out everywhere',
  'user.password_reset': 'Reset password',
  'user.platform_admin.grant': 'Made platform admin',
  'user.platform_admin.revoke': 'Removed platform admin',
  'user.delete': 'Deleted account',
  'tournament.disable': 'Disabled tournament',
  'tournament.enable': 'Enabled tournament',
  'tournament.visibility': 'Changed visibility',
  'tournament.transfer': 'Transferred ownership',
  'tournament.delete': 'Deleted tournament',
  'setting.update': 'Changed settings',
  'abuse.disable_ip': 'Disabled sign-ups from an IP',
  'impersonation.start': 'Started viewing as',
  'impersonation.stop': 'Stopped viewing as',
};

/** Plain words for an audit action; unknown values come back as they are. */
export function actionLabel(action: string): string {
  return (ACTION_LABELS as Record<string, string>)[action] ?? action;
}

export function actionTone(action: string): Tone {
  if (/\.(delete|disable)$|disable_ip$/.test(action)) return 'bad';
  if (/\.(enable|signup)$|\.grant$/.test(action)) return 'good';
  if (/password_reset|recovery|revoke|impersonation/.test(action)) return 'warn';
  return 'muted';
}

/** Action groups the API accepts in `action` (matches `<group>.*`). */
export const AUDIT_GROUPS: readonly { value: AuditGroup; label: string }[] = [
  { value: 'user', label: 'All account actions' },
  { value: 'tournament', label: 'All tournament actions' },
  { value: 'setting', label: 'All settings changes' },
  { value: 'impersonation', label: 'All view-as sessions' },
  { value: 'abuse', label: 'All abuse actions' },
];
export type AuditGroup = 'user' | 'tournament' | 'setting' | 'impersonation' | 'abuse';

export function isAuditGroup(v: string): v is AuditGroup {
  return AUDIT_GROUPS.some(g => g.value === v);
}

export interface AuditFilter {
  /** An exact action or a group. */
  action: AuditAction | AuditGroup | '';
  /** What the admin typed: an email (or part of one). */
  actor: string;
  /** `type:id`, a bare type, or text matched against target ids and labels. */
  target: string;
  /** Inclusive day bounds, `YYYY-MM-DD` (UTC); sent to the API as `since` / `until`. */
  from: string;
  to: string;
}

export const EMPTY_AUDIT_FILTER: AuditFilter = { action: '', actor: '', target: '', from: '', to: '' };

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const TARGET_TYPES: readonly AuditTargetType[] = ['user', 'tournament', 'setting', 'session'];

/** Day inputs -> ISO bounds: `since` is the start of `from`, `until` the end of `to` (UTC). */
export function dayBounds(from: string, to: string): { since?: string; until?: string } {
  let a = DAY_RE.test(from) ? from : '';
  let b = DAY_RE.test(to) ? to : '';
  if (a && b && a > b) [a, b] = [b, a];
  const out: { since?: string; until?: string } = {};
  if (a) out.since = `${a}T00:00:00.000Z`;
  if (b) out.until = `${b}T23:59:59.999Z`;
  return out;
}

/**
 * The target box: `user:<id>` / `tournament` (a type) go to the API, which matches type and id
 * exactly; anything else is free text matched in the browser against target ids and labels.
 */
export function parseTargetFilter(text: string): { server?: string; type?: AuditTargetType; id?: string; text?: string } {
  const t = text.trim();
  if (!t) return {};
  const colon = t.indexOf(':');
  if (colon > 0) {
    const type = t.slice(0, colon) as AuditTargetType;
    const id = t.slice(colon + 1).trim();
    if (TARGET_TYPES.includes(type)) return { server: id ? `${type}:${id}` : type, type, id: id || undefined };
  }
  if (TARGET_TYPES.includes(t as AuditTargetType)) return { server: t, type: t as AuditTargetType };
  return { text: t.toLowerCase() };
}

/**
 * Query for GET /api/platform/audit. `actorId` is the actor's user id once the typed email resolves to
 * one account (the API filters on actor_user_id); dates are not an API filter.
 */
export interface AuditApiQuery {
  action?: AuditAction | AuditGroup;
  actor?: string;
  actor_email?: string;
  target?: string;
  since?: string;
  until?: string;
}

/**
 * What the API filters, so every filter covers the whole log and not just the loaded pages: action,
 * a pinned actor id (else the typed email text as `actor_email`), a typed target, and the dates.
 */
export function auditQuery(f: AuditFilter, actorId?: string | null): AuditApiQuery {
  const email = f.actor.trim().toLowerCase().slice(0, 80);
  const { since, until } = dayBounds(f.from, f.to);
  return {
    action: f.action || undefined,
    actor: actorId || undefined,
    actor_email: !actorId && email.length >= 2 ? email : undefined,
    target: parseTargetFilter(f.target).server,
    since,
    until,
  };
}

/**
 * The same filter applied in the browser: the one part the API cannot do (free-text target labels)
 * and, harmlessly, the parts it already did.
 */
export function filterAudit(entries: AuditEntry[], f: AuditFilter, actorId?: string | null): AuditEntry[] {
  const actor = f.actor.trim().toLowerCase();
  const target = parseTargetFilter(f.target);
  const { since, until } = dayBounds(f.from, f.to);
  const sinceMs = since ? Date.parse(since) : null;
  const untilMs = until ? Date.parse(until) : null;
  return entries.filter(e => {
    if (f.action) {
      if (isAuditGroup(f.action) ? !e.action.startsWith(`${f.action}.`) : e.action !== f.action) return false;
    }
    if (actorId) {
      if (e.actor_user_id !== actorId) return false;
    } else if (actor && !(e.actor_email ?? '').toLowerCase().includes(actor) && (e.actor_user_id ?? '').toLowerCase() !== actor) return false;
    if (target.type && e.target_type !== target.type) return false;
    if (target.id && e.target_id !== target.id) return false;
    if (target.text && !`${e.target_id ?? ''} ${e.target_label ?? ''}`.toLowerCase().includes(target.text)) return false;
    if (sinceMs != null || untilMs != null) {
      const at = parse(e.at)?.getTime();
      if (at == null) return false;
      if (sinceMs != null && at < sinceMs) return false;
      if (untilMs != null && at > untilMs) return false;
    }
    return true;
  });
}

export function isAuditFilterEmpty(f: AuditFilter): boolean {
  return !f.action && !f.actor.trim() && !f.target.trim() && !f.from && !f.to;
}

/** Filter from `?action=&target=&actor=` (links from a user or tournament to its history). */
export function auditFilterFromParams(p: URLSearchParams): AuditFilter {
  const action = p.get('action') ?? '';
  return {
    ...EMPTY_AUDIT_FILTER,
    action: (AUDIT_ACTIONS as readonly string[]).includes(action) || isAuditGroup(action) ? (action as AuditFilter['action']) : '',
    target: p.get('target') ?? '',
    actor: p.get('actor') ?? '',
  };
}

// ---------------------------------------------------------------- errors

const ERROR_CODES: Record<string, string> = {
  cannot_target_self: 'You cannot do that to your own account.',
  platform_admin_target: 'Not possible on a platform admin. Remove their admin role first.',
  last_platform_admin: 'At least one platform admin must remain.',
  captain_account: 'Not available for captain accounts.',
  target_disabled: 'That account is disabled. Enable it first.',
  email_mismatch: 'The confirmation did not match. Type it exactly as shown.',
  auction_live: 'Its auction is live right now.',
  sign_in_again: 'Your session is too old for this. Sign out, sign in again, then retry.',
  owns_tournaments: 'They still own tournaments. Transfer or delete those first.',
  not_found: 'It no longer exists. Refresh the list.',
};

/**
 * Plain words for an API error: the server's own sentence when it sent one, else the line for its
 * code, else the fallback.
 */
export function errorText(code: string | null | undefined, serverMessage: string | null | undefined, fallback = 'Something went wrong.'): string {
  const msg = (serverMessage ?? '').trim();
  const generic = !msg || /^Request failed \(\d+\)$/.test(msg);
  if (!generic) return msg;
  return (code && ERROR_CODES[code]) || msg || fallback;
}

/** Pretty JSON for the details expander ("" when there is nothing to show). */
export function detailJson(detail: Record<string, unknown> | null | undefined): string {
  if (!detail || Object.keys(detail).length === 0) return '';
  return JSON.stringify(detail, null, 2);
}

// ---------------------------------------------------------------- search and pages

/** Users / tournaments search: trimmed, inner spaces collapsed, 2-80 characters, else undefined. */
export function normaliseSearch(q: string): string | undefined {
  const s = q.trim().replace(/\s+/g, ' ');
  if (s.length < 2) return undefined;
  return s.slice(0, 80);
}

/** Appends a cursor page, dropping rows already shown (a row can move between pages). */
export function mergePage<T extends { id: string | number }>(prev: T[], next: T[]): T[] {
  const seen = new Set(prev.map(r => r.id));
  return [...prev, ...next.filter(r => !seen.has(r.id))];
}

/** Replaces one row in place after an action (or drops it when `next` is null). */
export function replaceRow<T extends { id: string | number }>(rows: T[], id: T['id'], next: T | null): T[] {
  return next ? rows.map(r => (r.id === id ? next : r)) : rows.filter(r => r.id !== id);
}

// ---------------------------------------------------------------- users

export function userRoleLabel(u: Pick<PlatformUserRow, 'kind' | 'platform_role' | 'link_role'>): string {
  if (u.platform_role === 'admin') return 'Platform admin';
  if (u.kind !== 'captain') return 'Organiser';
  return u.link_role === 'player' ? 'Player' : u.link_role === 'referee' ? 'Referee' : 'Captain';
}

export function userRoleTone(u: Pick<PlatformUserRow, 'kind' | 'platform_role'>): Tone {
  if (u.platform_role === 'admin') return 'accent';
  return u.kind === 'captain' ? 'muted' : 'ink';
}

/** "2 owned · 1 co-admin", "1 owned", "None". */
export function userTournamentsLabel(u: Pick<PlatformUserRow, 'owned_count' | 'co_admin_count'>): string {
  const parts: string[] = [];
  if (u.owned_count > 0) parts.push(`${u.owned_count} owned`);
  if (u.co_admin_count > 0) parts.push(`${u.co_admin_count} co-admin`);
  return parts.length ? parts.join(' · ') : 'None';
}

/** Sign-in method column: Google (organisers), Invite link (captains); none = locked out (recovery link). */
export function methodsLabel(methods: readonly string[]): string {
  if (!methods.length) return 'No sign-in method';
  return methods.map(m => (m === 'google' ? 'Google' : m === 'invite_link' ? 'Invite link' : m)).join(', ');
}

/** "Ana Lima" -> "AL". */
export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export type UserActionKey = 'disable' | 'enable' | 'sign_out' | 'grant_admin' | 'revoke_admin' | 'impersonate' | 'delete';

export interface UserActionState {
  key: UserActionKey;
  /** Shown at all for this user (e.g. enable only when disabled). */
  visible: boolean;
  /** Why it is unavailable; null when allowed. Mirrors the server guards of 3.3. */
  blocked: string | null;
}

/**
 * Which actions the console offers for a user and why some are blocked. The server enforces the same
 * rules (WP-C); the UI only avoids offering a request that is bound to fail.
 */
export function userActions(u: Pick<PlatformUserRow, 'id' | 'kind' | 'platform_role' | 'status'>, selfId: string | null): UserActionState[] {
  const self = !!selfId && u.id === selfId;
  const admin = u.platform_role === 'admin';
  const disabled = u.status === 'disabled';
  const captain = u.kind === 'captain';
  const s = (key: UserActionKey, visible: boolean, blocked: string | null): UserActionState => ({ key, visible, blocked });
  return [
    s('sign_out', true, null),
    s('disable', !disabled, self ? 'You cannot disable yourself.' : admin ? 'Remove platform admin first.' : null),
    s('enable', disabled, null),
    s('grant_admin', !admin, captain ? 'Only organisers can be platform admins.' : disabled ? 'Enable the account first.' : null),
    s('revoke_admin', admin, self ? 'You cannot remove your own admin role.' : null),
    s(
      'impersonate',
      true,
      self ? 'This is you.' : captain ? 'Only organisers can be viewed as.' : admin ? 'Platform admins cannot be viewed as.' : disabled ? 'Enable the account first.' : null,
    ),
    s('delete', true, self ? 'You cannot delete yourself.' : admin ? 'Remove platform admin first.' : null),
  ];
}

// ---------------------------------------------------------------- typed confirm

/**
 * Typed confirmation for destructive actions: trimmed; emails compare case-insensitively, names
 * exactly. An empty expected value never matches.
 */
export function typedConfirmMatches(expected: string | null | undefined, typed: string, kind: 'email' | 'name' = 'name'): boolean {
  const e = (expected ?? '').trim();
  if (!e) return false;
  const t = typed.trim();
  return kind === 'email' ? t.toLowerCase() === e.toLowerCase() : t === e;
}

/** What the admin types to delete a user: the email, or the name for captains (no email). */
export function deleteUserConfirm(u: Pick<PlatformUserRow, 'email' | 'name'>): { value: string; kind: 'email' | 'name' } {
  return u.email ? { value: u.email, kind: 'email' } : { value: u.name, kind: 'name' };
}

// ---------------------------------------------------------------- tournaments

const T_STATUS: Record<TournamentStatus, string> = {
  draft: 'Draft',
  registration: 'Registration',
  auction: 'Auction',
  ready: 'Ready',
  in_progress: 'In progress',
  completed: 'Completed',
};

export function tournamentStatusLabel(s: TournamentStatus | string): string {
  return (T_STATUS as Record<string, string>)[s] ?? s;
}

export function auctionLabel(s: Auction['status'] | null | undefined): { label: string; tone: Tone; live: boolean } {
  switch (s) {
    case 'active':
      return { label: 'Live', tone: 'accent', live: true };
    case 'paused':
      return { label: 'Paused', tone: 'warn', live: false };
    case 'completed':
      return { label: 'Closed', tone: 'good', live: false };
    case 'pending':
      return { label: 'Not started', tone: 'muted', live: false };
    default:
      return { label: 'No auction', tone: 'muted', live: false };
  }
}

/** One state tag for a tournament row: disabled beats hidden beats the lifecycle status. */
export function tournamentState(t: Pick<PlatformTournamentRow, 'disabled' | 'is_public' | 'status'>): { label: string; tone: Tone } {
  if (t.disabled) return { label: 'Disabled', tone: 'bad' };
  if (!t.is_public) return { label: 'Hidden', tone: 'warn' };
  return { label: tournamentStatusLabel(t.status), tone: t.status === 'completed' ? 'good' : 'ink' };
}

/**
 * Whatever `storageInfo` returns (worker/platform/storage.ts), as display text: platform R2, or the
 * tournament's own bucket (`backend: 'byo'`) with its provider, status, health, last connection test
 * and the files and bytes in that bucket. Unknown backends render as they come.
 */
export interface StorageLike {
  backend: string;
  health: string;
  bytes?: number;
  objects?: number;
  checked_at?: string | null;
  /** 'byo' only */
  provider?: string;
  provider_name?: string;
  status?: string;
  mode?: string;
  last_error_code?: string | null;
  platform_bytes?: number;
  platform_objects?: number;
}

export interface StorageDisplay {
  /** "Platform R2", "Backblaze B2 (own bucket)" */
  backend: string;
  health: string;
  tone: Tone;
  /** Files and bytes where the backend keeps them ("" when unknown). */
  size: string;
  /** Own bucket only: "Active", "Degraded", "Failed"; "" otherwise. */
  status: string;
  /** Own bucket only: "Last test 3 h ago" / "Never tested"; "" otherwise. */
  lastTest: string;
  /** Own bucket only: files still in Tourney's storage (older uploads, fallback); "" when none. */
  platformSize: string;
  /** Own bucket only: the last error code, e.g. "auth"; "" when none. */
  error: string;
}

const BACKENDS: Record<string, string> = { 'platform-r2': 'Platform R2', s3: 'S3 (own)', 'r2-external': 'R2 (own)' };
const BYO_STATUS: Record<string, string> = { active: 'Active', degraded: 'Degraded', failed: 'Failed' };

function sizeText(bytes: number | undefined, objects: number | undefined): string {
  if (typeof bytes !== 'number') return '';
  return `${formatBytes(bytes)}${typeof objects === 'number' ? ` · ${formatCount(objects)} ${objects === 1 ? 'file' : 'files'}` : ''}`;
}

export function storageView(s: StorageLike | null | undefined, now: number = Date.now()): StorageDisplay {
  const empty = { status: '', lastTest: '', platformSize: '', error: '' };
  if (!s) return { backend: 'Unknown', health: 'unknown', tone: 'muted', size: '', ...empty };
  const tone: Tone = s.health === 'ok' ? 'good' : s.health === 'degraded' ? 'warn' : s.health === 'unreachable' ? 'bad' : 'muted';
  const size = sizeText(s.bytes, s.objects);
  if (s.backend !== 'byo') return { backend: BACKENDS[s.backend] ?? s.backend, health: s.health, tone, size, ...empty };
  const name = s.provider_name || s.provider || 'Own storage';
  return {
    backend: `${name} (own bucket)`,
    health: s.health,
    tone,
    size,
    status: (s.status && BYO_STATUS[s.status]) || s.status || '',
    lastTest: s.checked_at ? `Last test ${formatRelative(s.checked_at, now)}` : 'Never tested',
    platformSize: s.platform_objects ? `${sizeText(s.platform_bytes ?? 0, s.platform_objects)} in Tourney storage` : '',
    error: s.last_error_code ?? '',
  };
}

// ---------------------------------------------------------------- settings

export const SIGNUP_MODES: readonly { value: SignupMode; label: string; hint: string }[] = [
  { value: 'open', label: 'Open', hint: 'A first "Continue with Google" creates an organiser account for anyone.' },
  { value: 'invite', label: 'Invite only', hint: 'Only people with a co-admin invite link can create an account.' },
  { value: 'closed', label: 'Closed', hint: 'Nobody can create an account. Existing organisers still sign in with Google.' },
];

export const LIMIT_FIELDS: readonly { key: 'tournaments_per_account' | 'max_live_auctions' | 'signups_global_day'; label: string; hint: string; min: number; max: number }[] = [
  { key: 'tournaments_per_account', label: 'Tournaments per account', hint: 'How many tournaments one organiser can own.', min: 1, max: 20 },
  { key: 'max_live_auctions', label: 'Live auctions at once', hint: 'Across the whole platform.', min: 1, max: 8 },
  { key: 'signups_global_day', label: 'Sign-ups per day', hint: 'Platform-wide. 0 stops new accounts.', min: 0, max: 1000 },
];

const SETTING_LABELS: Record<PlatformSettingKey, string> = {
  signup_mode: 'Sign-up mode',
  google_signin: 'Google sign-in',
  tournaments_per_account: 'Tournaments per account',
  max_live_auctions: 'Live auctions at once',
  signups_global_day: 'Sign-ups per day',
};

export function settingLabel(key: string): string {
  return (SETTING_LABELS as Record<string, string>)[key] ?? key;
}

export function settingValueLabel(key: PlatformSettingKey, v: PlatformSettings[PlatformSettingKey]): string {
  if (key === 'signup_mode') return SIGNUP_MODES.find(m => m.value === v)?.label ?? String(v);
  if (key === 'google_signin') return v === 'on' ? 'On' : 'Off';
  return String(v);
}

/** Range problems by key (empty object when valid). */
export function validateSettings(s: PlatformSettings): Partial<Record<PlatformSettingKey, string>> {
  const out: Partial<Record<PlatformSettingKey, string>> = {};
  for (const f of LIMIT_FIELDS) {
    const v = s[f.key];
    if (!Number.isInteger(v) || v < f.min || v > f.max) out[f.key] = `Whole number from ${f.min} to ${f.max}.`;
  }
  if (!SIGNUP_MODES.some(m => m.value === s.signup_mode)) out.signup_mode = 'Pick a mode.';
  if (s.google_signin !== 'on' && s.google_signin !== 'off') out.google_signin = 'On or off.';
  return out;
}

export interface SettingChange {
  key: PlatformSettingKey;
  label: string;
  from: string;
  to: string;
}

const SETTING_KEYS: readonly PlatformSettingKey[] = ['signup_mode', 'google_signin', 'tournaments_per_account', 'max_live_auctions', 'signups_global_day'];

/** What the confirm dialog lists, and the PATCH body: only the keys that changed. */
export function settingsDiff(before: PlatformSettings, after: PlatformSettings): { changes: SettingChange[]; patch: Partial<PlatformSettings> } {
  const changes: SettingChange[] = [];
  const patch: Partial<PlatformSettings> = {};
  for (const key of SETTING_KEYS) {
    if (before[key] === after[key]) continue;
    changes.push({ key, label: SETTING_LABELS[key], from: settingValueLabel(key, before[key]), to: settingValueLabel(key, after[key]) });
    (patch as Record<string, unknown>)[key] = after[key];
  }
  return { changes, patch };
}

/** "Open", "Closed (by the SIGNUP_MODE variable)" when the var is stricter than the setting. */
export function signupModeNote(setting: SignupMode, effective: SignupMode): string | null {
  if (setting === effective) return null;
  return `In force: ${SIGNUP_MODES.find(m => m.value === effective)?.label ?? effective}. The SIGNUP_MODE variable is stricter and wins.`;
}

// ---------------------------------------------------------------- overview

/** Sign-ups today and over the last 7 and 30 days, as the overview API reports them. */
export function signupWindows(overview: Pick<PlatformOverview, 'signups_today' | 'signups_7d' | 'signups_30d'>): { today: number; d7: number; d30: number } {
  return { today: overview.signups_today, d7: overview.signups_7d, d30: overview.signups_30d };
}
