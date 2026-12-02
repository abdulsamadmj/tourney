/**
 * Multi-tenant contracts shared by the Worker and the SPA (docs/design/MULTI_TENANT.md section 3).
 * Types only: the Worker imports this file too, so keep it free of runtime code and browser APIs.
 */
import type { Auction, Profile, Team, Tournament, TournamentSettings, TournamentStatus } from './database.types';

/** Role in one tournament, from tournament_members. */
export type TournamentRole = 'owner' | 'admin';
/** What the current session may do in one tournament. Null: public visitor (or signed out). */
export type ViewerRole = TournamentRole | 'captain' | null;

export interface TournamentViewer {
  role: ViewerRole;
  /** The team the viewer captains in this tournament (captains only). */
  team_id: string | null;
}

/** GET /api/tournament?slug= and POST /api/tournaments. */
export interface TournamentBundle {
  tournament: Tournament;
  settings: TournamentSettings;
  viewer: TournamentViewer;
}

/** One tournament the account manages (SessionPayload.memberships). */
export interface Membership {
  tournament_id: string;
  slug: string;
  name: string;
  role: TournamentRole;
  status: TournamentStatus;
  tournament_date: string | null;
  logo_url: string | null;
}

/** GET /api/tournaments (dashboard cards): owner first, then newest. */
export interface TournamentSummary extends Membership {
  is_public: boolean;
  team_count: number;
  player_count: number;
  auction_status: Auction['status'] | null;
  created_at: string;
}

export interface AppLimits {
  tournaments_per_account: number;
  teams_per_tournament: number;
  players_per_tournament: number;
  co_admins_per_tournament: number;
}

/** Platform configuration, sent inside every SessionPayload (also when signed out). */
export interface AppConfig {
  /** `closed` also when Turnstile is not configured outside localhost. */
  signup: 'open' | 'invite' | 'closed';
  turnstile_site_key: string | null;
  /** True once a sending domain exists (WP9). */
  email: boolean;
  /** Target of old links and of GET /api/tournament without a slug. */
  default_tournament_slug: string | null;
  limits: AppLimits;
  /**
   * "Continue with Google" is offered: both Google secrets are set and the platform setting
   * `google_signin` is `on` (docs/design/AUTH_PLATFORM_PLAN.md section 3.2). Always false on the
   * demo and Supabase backends.
   */
  google: boolean;
}

/** Set while a platform admin views the app as another user (read-only, 30 minutes). */
export interface ImpersonationInfo {
  /** The platform admin's email. */
  by_email: string;
  expires_at: string;
}

/** GET /api/auth/me, POST /api/auth/login, /signup, /invite. */
export interface SessionPayload {
  user: {
    id: string;
    email: string | null;
    must_change_password: boolean;
    /** auth_users.email_verified (0006): set by a Google sign-in with the same address. */
    email_verified: boolean;
    is_platform_admin: boolean;
    /** The account has a password ('credential' sign-in method). */
    has_password: boolean;
    /** A Google account is connected. */
    google_linked: boolean;
  } | null;
  /** Non-null while a platform admin is viewing as this user (every write is refused). */
  impersonation: ImpersonationInfo | null;
  profile: Profile | null;
  captainTeam: Team | null;
  captainTournament: { id: string; slug: string; name: string } | null;
  memberships: Membership[];
  config: AppConfig;
}

/** POST /api/auth/signup body. */
export interface SignupInput {
  email: string;
  password: string;
  display_name: string;
  turnstile_token?: string;
  invite_token?: string;
}

/** POST /api/tournaments body. */
export interface CreateTournamentInput {
  name: string;
  slug: string;
  tournament_date?: string | null;
  venue_name?: string | null;
  is_public?: boolean;
  /** Seconds on the bid clock (auctions.timer_seconds), 10-120. Default 30. */
  timer_seconds?: number;
  settings?: Partial<
    Pick<
      TournamentSettings,
      | 'max_teams'
      | 'token_budget_per_team'
      | 'min_squad_size'
      | 'max_squad_size'
      | 'min_starting_bid'
      | 'bid_increment'
      | 'max_players_per_team_auction'
      | 'format'
    >
  >;
}

/** GET /api/slug-check?slug= */
export interface SlugCheck {
  slug: string;
  available: boolean;
  reason?: 'invalid' | 'reserved' | 'taken';
  suggestion?: string;
}

export interface Member {
  user_id: string;
  display_name: string;
  email: string | null;
  role: TournamentRole;
  created_at: string;
  is_you: boolean;
}

export interface MemberInvite {
  id: string;
  label: string | null;
  created_at: string;
  expires_at: string;
  state: 'active' | 'expired' | 'revoked' | 'accepted';
}

/** Returned once by POST /api/tournaments/:id/member-invites: `url` = <origin>/join#<token>. */
export interface MemberInviteLink extends MemberInvite {
  url: string;
}

export interface MemberInvitePreview {
  tournament: { name: string; slug: string; logo_url: string | null };
  role: 'admin';
  inviter_name: string | null;
}

/** GET /api/tournaments/:id/members (invites are listed for the owner only). */
export interface MembersList {
  members: Member[];
  invites: MemberInvite[];
}

/** POST /api/member-invites/accept */
export interface AcceptedInvite {
  tournament: { id: string; slug: string; name: string };
  role: 'admin';
}

// ---------------------------------------------------------------- phase 2 auth (AUTH_PLATFORM_PLAN.md 3.2)

/** Error codes of GET /api/auth/callback/google, passed to the SPA as `?error=` on /login or /account. */
export type GoogleCallbackError = 'account_not_linked' | 'signup_disabled' | 'banned' | 'state_mismatch' | 'access_denied' | 'google_failed';

/** POST /api/auth/google/start body. */
export interface GoogleStartInput {
  intent: 'continue' | 'link';
  /** Same-site path to land on after a successful sign-in (default /dashboard; /account for link). */
  next?: string;
  /** Pending co-admin invite token (sign-up mode `invite`). */
  invite_token?: string;
}

/** POST /api/auth/google/start response; the state cookie is set on the same response. */
export interface GoogleStartResult {
  url: string;
}

/** POST /api/auth/password/set body (first password of a Google-only account). */
export interface SetPasswordInput {
  new_password: string;
}
