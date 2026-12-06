/** /platform console pure helpers (src/features/platform/format.ts): formatters, filters, guards, confirm. */
import { describe, expect, it } from 'vitest';
import {
  AUDIT_ACTIONS,
  AUDIT_GROUPS,
  EMPTY_AUDIT_FILTER,
  auditFilterFromParams,
  errorText,
  parseTargetFilter,
  actionLabel,
  actionTone,
  auctionLabel,
  auditQuery,
  dayBounds,
  deleteUserConfirm,
  detailJson,
  filterAudit,
  formatBytes,
  formatCount,
  formatDate,
  formatDateTime,
  formatRelative,
  formatStorageOfCap,
  initials,
  isAuditFilterEmpty,
  mergePage,
  methodsLabel,
  normaliseSearch,
  ratio,
  replaceRow,
  settingsDiff,
  signupModeNote,
  signupWindows,
  storageView,
  tournamentState,
  typedConfirmMatches,
  userActions,
  userRoleLabel,
  userTournamentsLabel,
  validateSettings,
} from '@/features/platform/format';
import type { AuditEntry, PlatformSettings, PlatformUserRow } from '@/types/platform';

const NOW = Date.parse('2026-12-02T12:00:00Z');

const entry = (over: Partial<AuditEntry>): AuditEntry => ({
  id: 1,
  at: '2026-12-02T10:00:00Z',
  actor_user_id: 'u-admin',
  actor_email: 'admin@tourney.app',
  action: 'user.disable',
  target_type: 'user',
  target_id: 'u-1',
  target_label: 'ana@example.com',
  detail: null,
  ip: null,
  ...over,
});

const user = (over: Partial<PlatformUserRow>): PlatformUserRow => ({
  id: 'u-1',
  name: 'Ana Lima',
  email: 'ana@example.com',
  kind: 'organiser',
  platform_role: 'user',
  status: 'active',
  disabled_reason: null,
  methods: ['google'],
  created_at: '2026-11-01T09:00:00Z',
  last_sign_in_at: null,
  owned_count: 0,
  co_admin_count: 0,
  image: null,
  ...over,
});

const SETTINGS: PlatformSettings = {
  signup_mode: 'open',
  google_signin: 'off',
  tournaments_per_account: 3,
  max_live_auctions: 4,
  signups_global_day: 50,
};

describe('number formatters', () => {
  it('formats counts with separators and treats junk as zero', () => {
    expect(formatCount(1234567)).toBe('1,234,567');
    expect(formatCount(0)).toBe('0');
    expect(formatCount(null)).toBe('0');
    expect(formatCount(Number.NaN)).toBe('0');
  });

  it('formats bytes in 1024 steps with one decimal', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(-5)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(5 * 1024 ** 2)).toBe('5 MB');
    expect(formatBytes(1.25 * 1024 ** 3)).toBe('1.3 GB');
    expect(formatBytes(150 * 1024 ** 2)).toBe('150 MB');
  });

  it('shows storage against the cap in GB and clamps the meter', () => {
    expect(formatStorageOfCap(0.4 * 1024 ** 3, 8 * 1024 ** 3)).toBe('0.4 of 8 GB');
    expect(ratio(5, 10)).toBe(0.5);
    expect(ratio(20, 10)).toBe(1);
    expect(ratio(5, 0)).toBe(0);
  });
});

describe('date formatters', () => {
  it('formats dates in UTC and accepts D1 timestamps', () => {
    expect(formatDate('2026-12-02T23:30:00Z')).toBe('2 Dec 2026');
    expect(formatDate('2026-03-09 08:15:00')).toBe('9 Mar 2026');
    expect(formatDateTime('2026-03-09 08:05:00')).toBe('9 Mar 2026, 08:05 UTC');
    expect(formatDate('nope')).toBe('');
    expect(formatDate(null)).toBe('');
  });

  it('formats relative times', () => {
    expect(formatRelative('2026-12-02T11:59:40Z', NOW)).toBe('just now');
    expect(formatRelative('2026-12-02T11:55:00Z', NOW)).toBe('5 min ago');
    expect(formatRelative('2026-12-02T09:00:00Z', NOW)).toBe('3 h ago');
    expect(formatRelative('2026-12-01T10:00:00Z', NOW)).toBe('yesterday');
    expect(formatRelative('2026-11-28T12:00:00Z', NOW)).toBe('4 days ago');
    expect(formatRelative('2026-11-01T12:00:00Z', NOW)).toBe('1 Nov 2026');
    expect(formatRelative('2026-12-02T15:00:00Z', NOW)).toBe('in 3 h');
    expect(formatRelative(null, NOW, 'Never')).toBe('Never');
  });
});

describe('audit helpers', () => {
  it('has a plain label for every action and falls back to the raw value', () => {
    for (const a of AUDIT_ACTIONS) expect(actionLabel(a)).not.toBe(a);
    expect(new Set(AUDIT_ACTIONS).size).toBe(21);
    expect(actionLabel('user.recovery_login')).toBe('Signed in with a recovery link');
    expect(actionLabel('made.up')).toBe('made.up');
  });

  it('tones destructive actions red and restoring ones green', () => {
    expect(actionTone('user.delete')).toBe('bad');
    expect(actionTone('tournament.disable')).toBe('bad');
    expect(actionTone('abuse.disable_ip')).toBe('bad');
    expect(actionTone('user.enable')).toBe('good');
    expect(actionTone('user.platform_admin.grant')).toBe('good');
    expect(actionTone('impersonation.start')).toBe('warn');
    expect(actionTone('setting.update')).toBe('muted');
  });

  it('turns day inputs into inclusive UTC bounds, swapping a reversed range', () => {
    expect(dayBounds('2026-11-01', '2026-11-30')).toEqual({ since: '2026-11-01T00:00:00.000Z', until: '2026-11-30T23:59:59.999Z' });
    expect(dayBounds('2026-11-30', '2026-11-01')).toEqual({ since: '2026-11-01T00:00:00.000Z', until: '2026-11-30T23:59:59.999Z' });
    expect(dayBounds('', '2026-11-30')).toEqual({ until: '2026-11-30T23:59:59.999Z' });
    expect(dayBounds('junk', '')).toEqual({});
  });

  it('builds the API query: action or group, actor user id, and only targets the API can match', () => {
    const none = { action: undefined, actor: undefined, actor_email: undefined, target: undefined, since: undefined, until: undefined };
    expect(auditQuery(EMPTY_AUDIT_FILTER)).toEqual(none);
    // Email text and dates go to the API, so they cover the whole log.
    expect(auditQuery({ action: 'user.delete', actor: ' A@b.c ', target: '', from: '2026-12-01', to: '' })).toEqual({
      ...none,
      action: 'user.delete',
      actor_email: 'a@b.c',
      since: '2026-12-01T00:00:00.000Z',
    });
    expect(auditQuery({ ...EMPTY_AUDIT_FILTER, action: 'tournament', target: 'user:u-1', actor: 'admin@tourney.app', to: '2026-12-02' }, 'u-admin')).toEqual({
      ...none,
      action: 'tournament',
      actor: 'u-admin',
      target: 'user:u-1',
      until: '2026-12-02T23:59:59.999Z',
    });
    expect(auditQuery({ ...EMPTY_AUDIT_FILTER, actor: 'a' }).actor_email).toBeUndefined();
    expect(auditQuery({ ...EMPTY_AUDIT_FILTER, target: 'Summer Cup' }).target).toBeUndefined();
  });

  it('parses the target box', () => {
    expect(parseTargetFilter('')).toEqual({});
    expect(parseTargetFilter(' user:u-1 ')).toEqual({ server: 'user:u-1', type: 'user', id: 'u-1' });
    expect(parseTargetFilter('tournament:')).toEqual({ server: 'tournament', type: 'tournament', id: undefined });
    expect(parseTargetFilter('setting')).toEqual({ server: 'setting', type: 'setting' });
    expect(parseTargetFilter('Summer Cup')).toEqual({ text: 'summer cup' });
    expect(parseTargetFilter('team:42')).toEqual({ text: 'team:42' });
  });

  it('reads the filter from link parameters, ignoring unknown actions', () => {
    expect(auditFilterFromParams(new URLSearchParams('target=user%3Au-1&action=user'))).toMatchObject({ target: 'user:u-1', action: 'user' });
    expect(auditFilterFromParams(new URLSearchParams('action=nope')).action).toBe('');
    expect(AUDIT_GROUPS.map(g => g.value)).toEqual(['user', 'tournament', 'setting', 'impersonation', 'abuse']);
  });

  it('filters loaded entries by action, actor, target and date', () => {
    const rows = [
      entry({ id: 1, action: 'user.disable', at: '2026-12-02T10:00:00Z' }),
      entry({ id: 2, action: 'tournament.delete', target_type: 'tournament', target_id: 't-9', target_label: 'Summer Cup', at: '2026-11-20T10:00:00Z' }),
      entry({ id: 3, action: 'user.signup', actor_email: null, actor_user_id: null, at: '2026-11-01 08:00:00' }),
    ];
    expect(filterAudit(rows, EMPTY_AUDIT_FILTER).map(r => r.id)).toEqual([1, 2, 3]);
    expect(filterAudit(rows, { ...EMPTY_AUDIT_FILTER, action: 'tournament.delete' }).map(r => r.id)).toEqual([2]);
    expect(filterAudit(rows, { ...EMPTY_AUDIT_FILTER, actor: 'ADMIN@' }).map(r => r.id)).toEqual([1, 2]);
    expect(filterAudit(rows, { ...EMPTY_AUDIT_FILTER, target: 'summer' }).map(r => r.id)).toEqual([2]);
    expect(filterAudit(rows, { ...EMPTY_AUDIT_FILTER, target: 't-9' }).map(r => r.id)).toEqual([2]);
    expect(filterAudit(rows, { ...EMPTY_AUDIT_FILTER, from: '2026-11-15', to: '2026-11-30' }).map(r => r.id)).toEqual([2]);
    expect(filterAudit(rows, { ...EMPTY_AUDIT_FILTER, to: '2026-11-01' }).map(r => r.id)).toEqual([3]);
    // groups, typed targets and a resolved actor id, mirroring the API
    expect(filterAudit(rows, { ...EMPTY_AUDIT_FILTER, action: 'user' }).map(r => r.id)).toEqual([1, 3]);
    expect(filterAudit(rows, { ...EMPTY_AUDIT_FILTER, target: 'tournament' }).map(r => r.id)).toEqual([2]);
    expect(filterAudit(rows, { ...EMPTY_AUDIT_FILTER, target: 'tournament:t-9' }).map(r => r.id)).toEqual([2]);
    expect(filterAudit(rows, { ...EMPTY_AUDIT_FILTER, target: 'user:t-9' }).map(r => r.id)).toEqual([]);
    expect(filterAudit(rows, { ...EMPTY_AUDIT_FILTER, actor: 'admin@tourney.app' }, 'u-admin').map(r => r.id)).toEqual([1, 2]);
    expect(filterAudit(rows, EMPTY_AUDIT_FILTER, 'u-other').map(r => r.id)).toEqual([]);
  });

  it('knows when the filter is empty and pretty-prints details', () => {
    expect(isAuditFilterEmpty(EMPTY_AUDIT_FILTER)).toBe(true);
    expect(isAuditFilterEmpty({ ...EMPTY_AUDIT_FILTER, actor: '  ' })).toBe(true);
    expect(isAuditFilterEmpty({ ...EMPTY_AUDIT_FILTER, from: '2026-01-01' })).toBe(false);
    expect(detailJson(null)).toBe('');
    expect(detailJson({})).toBe('');
    expect(detailJson({ reason: 'spam' })).toBe('{\n  "reason": "spam"\n}');
  });
});

describe('error wording', () => {
  it('keeps the server sentence and falls back to plain words per code', () => {
    expect(errorText('cannot_target_self', 'You cannot disable your own account.')).toBe('You cannot disable your own account.');
    for (const code of ['cannot_target_self', 'platform_admin_target', 'last_platform_admin', 'captain_account', 'target_disabled', 'email_mismatch', 'auction_live', 'sign_in_again']) {
      const text = errorText(code, 'Request failed (400)');
      expect(text, code).not.toMatch(/Request failed|_/);
    }
    expect(errorText('sign_in_again', '')).toMatch(/sign in again/i);
    expect(errorText('weird_code', 'Request failed (500)')).toBe('Request failed (500)');
    expect(errorText(null, '')).toBe('Something went wrong.');
  });
});

describe('search and pages', () => {
  it('normalises search text to 2-80 characters', () => {
    expect(normaliseSearch(' a ')).toBeUndefined();
    expect(normaliseSearch('  ana   lima ')).toBe('ana lima');
    expect(normaliseSearch('x'.repeat(100))).toHaveLength(80);
  });

  it('appends cursor pages without duplicates and replaces or drops rows', () => {
    const a = [{ id: 'a' }, { id: 'b' }];
    expect(mergePage(a, [{ id: 'b' }, { id: 'c' }]).map(r => r.id)).toEqual(['a', 'b', 'c']);
    const rows = [{ id: 1, v: 1 }, { id: 2, v: 1 }];
    expect(replaceRow(rows, 2, { id: 2, v: 9 })).toEqual([{ id: 1, v: 1 }, { id: 2, v: 9 }]);
    expect(replaceRow(rows, 1, null)).toEqual([{ id: 2, v: 1 }]);
  });
});

describe('user helpers', () => {
  it('labels roles, tournaments, methods and initials', () => {
    expect(userRoleLabel(user({}))).toBe('Organiser');
    expect(userRoleLabel(user({ kind: 'captain' }))).toBe('Captain');
    expect(userRoleLabel(user({ kind: 'captain', link_role: 'player' }))).toBe('Player');
    expect(userRoleLabel(user({ kind: 'captain', link_role: 'referee' }))).toBe('Referee');
    expect(userRoleLabel(user({ platform_role: 'admin' }))).toBe('Platform admin');
    expect(userTournamentsLabel(user({}))).toBe('None');
    expect(userTournamentsLabel(user({ owned_count: 2, co_admin_count: 1 }))).toBe('2 owned · 1 co-admin');
    expect(methodsLabel(['google'])).toBe('Google');
    expect(methodsLabel(['invite_link'])).toBe('Invite link');
    expect(methodsLabel([])).toBe('No sign-in method');
    expect(initials('ana maria lima')).toBe('AL');
    expect(initials('  ')).toBe('?');
  });

  const state = (u: PlatformUserRow, self: string | null = 'me') => Object.fromEntries(userActions(u, self).map(a => [a.key, a]));

  it('offers the right actions for an active organiser', () => {
    const s = state(user({}));
    expect(s.disable.visible).toBe(true);
    expect(s.disable.blocked).toBeNull();
    expect(s.enable.visible).toBe(false);
    expect(s.grant_admin.visible).toBe(true);
    expect(s.revoke_admin.visible).toBe(false);
    expect(s.impersonate.blocked).toBeNull();
    expect(s.delete.blocked).toBeNull();
    // Google-only: the console has no password reset.
    expect(userActions(user({}), 'me').map(a => a.key)).not.toContain('reset_password');
  });

  it('mirrors the server guards: self, other admins, captains, disabled', () => {
    const self = state(user({ id: 'me', platform_role: 'admin' }));
    expect(self.disable.blocked).toMatch(/yourself/);
    expect(self.delete.blocked).toMatch(/yourself/);
    expect(self.revoke_admin.blocked).toMatch(/own/);
    expect(self.impersonate.blocked).not.toBeNull();

    const otherAdmin = state(user({ id: 'u-2', platform_role: 'admin' }));
    expect(otherAdmin.disable.blocked).not.toBeNull();
    expect(otherAdmin.delete.blocked).not.toBeNull();
    expect(otherAdmin.revoke_admin.blocked).toBeNull();
    expect(otherAdmin.impersonate.blocked).not.toBeNull();

    const captain = state(user({ kind: 'captain', email: null }));
    expect(captain.grant_admin.blocked).not.toBeNull();
    expect(captain.impersonate.blocked).not.toBeNull();
    expect(captain.disable.blocked).toBeNull();

    const off = state(user({ status: 'disabled' }));
    expect(off.disable.visible).toBe(false);
    expect(off.enable.visible).toBe(true);
    expect(off.impersonate.blocked).not.toBeNull();
  });
});

describe('typed confirm', () => {
  it('matches emails case-insensitively and names exactly, both trimmed', () => {
    expect(typedConfirmMatches('Ana@Example.com', ' ana@example.COM ', 'email')).toBe(true);
    expect(typedConfirmMatches('ana@example.com', 'ana@example.co', 'email')).toBe(false);
    expect(typedConfirmMatches('Summer Cup', ' Summer Cup ', 'name')).toBe(true);
    expect(typedConfirmMatches('Summer Cup', 'summer cup', 'name')).toBe(false);
    expect(typedConfirmMatches('', '', 'name')).toBe(false);
    expect(typedConfirmMatches(null, 'x')).toBe(false);
  });

  it('asks for the email, or the name for captains without one', () => {
    expect(deleteUserConfirm(user({}))).toEqual({ value: 'ana@example.com', kind: 'email' });
    expect(deleteUserConfirm(user({ email: null, name: 'Capt. Ravi' }))).toEqual({ value: 'Capt. Ravi', kind: 'name' });
  });
});

describe('tournament helpers', () => {
  it('labels auction states', () => {
    expect(auctionLabel('active')).toMatchObject({ label: 'Live', live: true });
    expect(auctionLabel('paused').tone).toBe('warn');
    expect(auctionLabel(null).label).toBe('No auction');
  });

  it('shows disabled over hidden over status', () => {
    expect(tournamentState({ disabled: true, is_public: false, status: 'draft' }).label).toBe('Disabled');
    expect(tournamentState({ disabled: false, is_public: false, status: 'draft' }).label).toBe('Hidden');
    expect(tournamentState({ disabled: false, is_public: true, status: 'in_progress' }).label).toBe('In progress');
  });

  it('renders whatever storageInfo returns, including future backends', () => {
    expect(storageView({ backend: 'platform-r2', health: 'ok', bytes: 1536, objects: 3 })).toEqual({
      backend: 'Platform R2',
      health: 'ok',
      tone: 'good',
      size: '1.5 KB · 3 files',
      status: '',
      lastTest: '',
      platformSize: '',
      error: '',
    });
    expect(storageView({ backend: 's3', health: 'degraded' })).toMatchObject({ backend: 'S3 (own)', tone: 'warn', size: '' });
    expect(storageView({ backend: 'gcs', health: 'unreachable' })).toMatchObject({ backend: 'gcs', tone: 'bad' });
    expect(storageView(null).backend).toBe('Unknown');
  });

  it('renders an own bucket (backend byo): provider, status, health, last test, files and bytes', () => {
    const now = Date.parse('2026-12-02T12:00:00Z');
    const byo = {
      backend: 'byo',
      provider: 'b2',
      provider_name: 'Backblaze B2',
      status: 'degraded',
      health: 'degraded',
      mode: 'private',
      checked_at: '2026-12-02T09:00:00Z',
      last_error_code: 'unavailable',
      bytes: 2048,
      objects: 1,
      platform_bytes: 1024,
      platform_objects: 2,
    };
    expect(storageView(byo, now)).toEqual({
      backend: 'Backblaze B2 (own bucket)',
      health: 'degraded',
      tone: 'warn',
      size: '2 KB · 1 file',
      status: 'Degraded',
      lastTest: 'Last test 3 h ago',
      platformSize: '1 KB · 2 files in Tourney storage',
      error: 'unavailable',
    });
    expect(storageView({ ...byo, status: 'failed', health: 'unreachable', checked_at: null, platform_objects: 0 }, now)).toMatchObject({
      tone: 'bad',
      status: 'Failed',
      lastTest: 'Never tested',
      platformSize: '',
    });
  });
});

describe('settings helpers', () => {
  it('validates the limit ranges', () => {
    expect(validateSettings(SETTINGS)).toEqual({});
    const bad = validateSettings({ ...SETTINGS, tournaments_per_account: 0, max_live_auctions: 9, signups_global_day: 1.5 });
    expect(Object.keys(bad).sort()).toEqual(['max_live_auctions', 'signups_global_day', 'tournaments_per_account']);
    expect(validateSettings({ ...SETTINGS, signups_global_day: 0 })).toEqual({});
    expect(validateSettings({ ...SETTINGS, tournaments_per_account: Number.NaN }).tournaments_per_account).toBeTruthy();
  });

  it('diffs only changed keys, with readable values, and builds the PATCH body', () => {
    expect(settingsDiff(SETTINGS, SETTINGS)).toEqual({ changes: [], patch: {} });
    const d = settingsDiff(SETTINGS, { ...SETTINGS, signup_mode: 'closed', google_signin: 'on', max_live_auctions: 6 });
    expect(d.patch).toEqual({ signup_mode: 'closed', google_signin: 'on', max_live_auctions: 6 });
    expect(d.changes).toEqual([
      { key: 'signup_mode', label: 'Sign-up mode', from: 'Open', to: 'Closed' },
      { key: 'google_signin', label: 'Google sign-in', from: 'Off', to: 'On' },
      { key: 'max_live_auctions', label: 'Live auctions at once', from: '4', to: '6' },
    ]);
  });

  it('explains when the SIGNUP_MODE variable overrides the setting', () => {
    expect(signupModeNote('open', 'open')).toBeNull();
    expect(signupModeNote('open', 'closed')).toMatch(/Closed/);
  });
});

describe('overview sign-up windows', () => {
  it('reads the three windows from the overview', () => {
    expect(signupWindows({ signups_today: 2, signups_7d: 9, signups_30d: 31 })).toEqual({ today: 2, d7: 9, d30: 31 });
    expect(signupWindows({ signups_today: 0, signups_7d: 0, signups_30d: 0 })).toEqual({ today: 0, d7: 0, d30: 0 });
  });
});
