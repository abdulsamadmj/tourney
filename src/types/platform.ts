/**
 * Platform console contracts shared by the Worker (worker/routes/platform.ts) and the SPA
 * (src/lib/cloudflare/platform.ts, src/features/platform/*). docs/design/AUTH_PLATFORM_PLAN.md 3.3.
 * Types only: the Worker imports this file too, so keep it free of runtime code and browser APIs.
 */
import type { Auction, TournamentStatus } from './database.types';
import type { StorageBackendInfo } from './storage';
import type { AppConfig, TournamentRole } from './tenancy';

// ---------------------------------------------------------------- settings

export type SignupMode = AppConfig['signup'];

/** platform_settings rows (value is JSON). Unknown keys are refused with 400. */
export interface PlatformSettings {
  /** Stricter of this and the SIGNUP_MODE var wins (the var stays a kill switch). */
  signup_mode: SignupMode;
  google_signin: 'on' | 'off';
  /** 1-20 */
  tournaments_per_account: number;
  /** 1-8 */
  max_live_auctions: number;
  /** 0-1000: sign-ups per day, platform-wide. */
  signups_global_day: number;
}

export type PlatformSettingKey = keyof PlatformSettings;

/** GET /api/platform/settings */
export interface PlatformSettingsResponse {
  settings: PlatformSettings;
  /** Sign-up mode actually in force (stricter of the var and the setting). */
  effective_signup_mode: SignupMode;
  /** SIGNUP_MODE var. */
  signup_mode_var: SignupMode;
  /** Both Google secrets are set; the google_signin switch is disabled without them. */
  google_configured: boolean;
}

/** PATCH /api/platform/settings body: any subset. */
export type PlatformSettingsPatch = Partial<PlatformSettings>;

// ---------------------------------------------------------------- audit

/**
 * Fixed list (worker/platform/audit.ts AUDIT_ACTIONS holds the same values at runtime).
 * `user.google_unlinked` and `user.password_reset` are no longer written (Google-only) but stay so
 * older rows still read and filter.
 */
export type AuditAction =
  | 'user.signup'
  | 'user.google_linked'
  | 'user.google_unlinked'
  | 'user.recovery_link'
  | 'user.recovery_login'
  | 'user.disable'
  | 'user.enable'
  | 'user.sign_out'
  | 'user.password_reset'
  | 'user.platform_admin.grant'
  | 'user.platform_admin.revoke'
  | 'user.delete'
  | 'tournament.disable'
  | 'tournament.enable'
  | 'tournament.visibility'
  | 'tournament.transfer'
  | 'tournament.delete'
  | 'setting.update'
  | 'abuse.disable_ip'
  | 'impersonation.start'
  | 'impersonation.stop';
export type AuditTargetType = 'user' | 'tournament' | 'setting' | 'session';

/** One platform_audit row. */
export interface AuditEntry {
  id: number;
  at: string;
  actor_user_id: string | null;
  actor_email: string | null;
  action: AuditAction;
  target_type: AuditTargetType | null;
  target_id: string | null;
  target_label: string | null;
  /** Parsed JSON detail (never secrets or passwords). */
  detail: Record<string, unknown> | null;
  ip: string | null;
}

/** Cursor pages: pass `next_cursor` back as `?cursor=`; null when there is no more. */
export interface Page<T> {
  items: T[];
  next_cursor: string | null;
}

/** GET /api/platform/audit?action=&target=&cursor= (100 per page, newest first). */
export type AuditPage = Page<AuditEntry>;

// ---------------------------------------------------------------- overview

/** GET /api/platform/overview */
export interface PlatformOverview {
  users: number;
  organisers: number;
  captains: number;
  tournaments: number;
  live_auctions: number;
  max_live_auctions: number;
  media_bytes: number;
  media_cap_bytes: number;
  /** Sign-ups (audit `user.signup`) since 00:00 UTC, in the last 7 days and in the last 30 days. */
  signups_today: number;
  signups_7d: number;
  signups_30d: number;
  signup_mode: SignupMode;
  google: boolean;
  recent: AuditEntry[];
}

// ---------------------------------------------------------------- users

export type UserKind = 'organiser' | 'captain';
export type UserStatus = 'active' | 'disabled';
/** Organisers: Google (the only method; none when 0008 removed their password and no Google is linked). Captains: invite link. */
export type SignInMethod = 'google' | 'invite_link';

/** GET /api/platform/users?q=&kind=&status=&cursor= (50 per page, newest first). */
export interface PlatformUserRow {
  id: string;
  name: string;
  /** Null for captains (placeholder address). */
  email: string | null;
  kind: UserKind;
  platform_role: 'user' | 'admin';
  status: UserStatus;
  disabled_reason: string | null;
  methods: SignInMethod[];
  created_at: string;
  last_sign_in_at: string | null;
  owned_count: number;
  co_admin_count: number;
  image: string | null;
  /**
   * What a link account (kind 'captain') is for: a team captain, a player (0016 player link, no
   * profile) or a referee (0014 referee link). Absent for organisers.
   */
  link_role?: 'captain' | 'player' | 'referee';
}

export interface PlatformUserQuery {
  /** Email or name, 2-80 characters. */
  q?: string;
  kind?: UserKind;
  status?: UserStatus;
  cursor?: string;
}

export type PlatformUsersPage = Page<PlatformUserRow>;

export interface PlatformUserSession {
  id: string;
  kind: 'organiser' | 'legacy';
  created_at: string;
  /** updated_at (organiser) or last_seen_at (legacy). */
  last_seen_at: string | null;
  expires_at: string;
  ip: string | null;
  user_agent: string | null;
  impersonated_by: string | null;
}

/** GET /api/platform/users/:id */
export interface PlatformUserDetail extends PlatformUserRow {
  memberships: { tournament_id: string; slug: string; name: string; role: TournamentRole }[];
  /** Captains: their tournament and team. */
  captain: { tournament_id: string; slug: string; name: string; team_id: string | null; team_name: string | null } | null;
  sessions: PlatformUserSession[];
  /** Last 20 audit rows about this user. */
  activity: AuditEntry[];
}

/** POST /api/platform/users/:id/disable */
export interface DisableInput {
  reason?: string;
}

/** POST /api/platform/users/:id/platform-admin */
export interface PlatformAdminInput {
  grant: boolean;
}

/** DELETE /api/platform/users/:id */
export interface DeleteUserInput {
  confirm_email: string;
}

/** 409 owns_tournaments details. */
export interface OwnsTournamentsDetails {
  tournaments: { id: string; slug: string; name: string }[];
}

// ---------------------------------------------------------------- tournaments

/** Where a tournament's media lives: platform R2 or the tournament's own bucket (src/types/storage.ts). */
export type { StorageBackendInfo } from './storage';

/** GET /api/platform/tournaments?q=&status=&cursor= */
export interface PlatformTournamentRow {
  id: string;
  slug: string;
  name: string;
  owner: { id: string; name: string; email: string | null } | null;
  status: TournamentStatus;
  is_public: boolean;
  disabled: boolean;
  disabled_at: string | null;
  disabled_reason: string | null;
  teams: number;
  players: number;
  auction_status: Auction['status'] | null;
  media_bytes: number;
  media_count: number;
  created_at: string;
  storage: StorageBackendInfo;
}

export interface PlatformTournamentQuery {
  q?: string;
  /** A tournament status, or 'disabled'. */
  status?: TournamentStatus | 'disabled';
  cursor?: string;
}

export type PlatformTournamentsPage = Page<PlatformTournamentRow>;

/** POST /api/platform/tournaments/:id/disable (refused while the auction is active unless force). */
export interface DisableTournamentInput {
  reason?: string;
  force?: boolean;
}

/** POST /api/platform/tournaments/:id/visibility */
export interface VisibilityInput {
  is_public: boolean;
}

/** POST /api/platform/tournaments/:id/transfer */
export interface PlatformTransferInput {
  user_id: string;
}

/** DELETE /api/platform/tournaments/:id */
export interface DeleteTournamentInput {
  confirm_name: string;
}

// ---------------------------------------------------------------- abuse

/** GET /api/platform/abuse (last 7 days). */
export interface AbuseReport {
  signups_by_ip: { ip: string; count: number; last_at: string }[];
  accounts_per_day: { day: string; count: number }[];
  /** Organiser accounts older than 30 days that own no tournament. */
  idle_accounts: { id: string; name: string; email: string | null; created_at: string }[];
  /** Tournaments older than 30 days with no teams. */
  empty_tournaments: { id: string; slug: string; name: string; created_at: string }[];
}

/** POST /api/platform/abuse/disable-ip */
export interface DisableIpInput {
  ip: string;
}

export interface DisableIpResult {
  disabled: { id: string; email: string | null }[];
  /** Platform admins that signed up from the IP (never disabled). */
  skipped: { id: string; email: string | null }[];
}

// ---------------------------------------------------------------- generic

export interface OkResult {
  success: true;
}
