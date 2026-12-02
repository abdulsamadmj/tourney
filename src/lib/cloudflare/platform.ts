/**
 * Platform console API client (docs/design/AUTH_PLATFORM_PLAN.md 3.3, 4.2). Cloudflare backend only:
 * the demo and Supabase backends have no console. WP-E owns this file (and may mock it until WP-C
 * lands); the endpoints and types are the contract.
 */
import type {
  AbuseReport,
  AuditAction,
  AuditPage,
  DisableIpResult,
  OkResult,
  PlatformOverview,
  PlatformSettingsPatch,
  PlatformSettingsResponse,
  PlatformTournamentQuery,
  PlatformTournamentsPage,
  PlatformUserDetail,
  PlatformUserQuery,
  PlatformUsersPage,
  ResetPasswordResult,
} from '@/types/platform';
import { api, get, patch, post } from './api';

/** `?a=1&b=2` from the defined, non-empty values. */
function qs(params: Record<string, string | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
}

const id = (v: string) => encodeURIComponent(v);

export interface PlatformAuditQuery {
  action?: AuditAction;
  /** Target id or label. */
  target?: string;
  /** Actor email. */
  actor?: string;
  since?: string;
  until?: string;
  cursor?: string;
}

export const platformApi = {
  overview: () => get<PlatformOverview>('/api/platform/overview'),

  users: (q: PlatformUserQuery = {}) => get<PlatformUsersPage>(`/api/platform/users${qs({ ...q })}`),
  user: (userId: string) => get<PlatformUserDetail>(`/api/platform/users/${id(userId)}`),
  disableUser: (userId: string, reason?: string) => post<OkResult>(`/api/platform/users/${id(userId)}/disable`, { reason }),
  enableUser: (userId: string) => post<OkResult>(`/api/platform/users/${id(userId)}/enable`),
  signOutUser: (userId: string) => post<OkResult>(`/api/platform/users/${id(userId)}/sign-out`),
  resetPassword: (userId: string) => post<ResetPasswordResult>(`/api/platform/users/${id(userId)}/reset-password`),
  setPlatformAdmin: (userId: string, grant: boolean) => post<OkResult>(`/api/platform/users/${id(userId)}/platform-admin`, { grant }),
  deleteUser: (userId: string, confirm_email: string) => api<OkResult>('DELETE', `/api/platform/users/${id(userId)}`, { confirm_email }),
  /** Sets the impersonation cookie; reload the session (AuthContext) afterwards. */
  impersonate: (userId: string) => post<OkResult>(`/api/platform/users/${id(userId)}/impersonate`),
  stopImpersonating: () => post<OkResult>('/api/platform/impersonation/stop'),

  tournaments: (q: PlatformTournamentQuery = {}) => get<PlatformTournamentsPage>(`/api/platform/tournaments${qs({ ...q })}`),
  disableTournament: (tournamentId: string, o: { reason?: string; force?: boolean } = {}) =>
    post<OkResult>(`/api/platform/tournaments/${id(tournamentId)}/disable`, o),
  enableTournament: (tournamentId: string) => post<OkResult>(`/api/platform/tournaments/${id(tournamentId)}/enable`),
  setVisibility: (tournamentId: string, is_public: boolean) => post<OkResult>(`/api/platform/tournaments/${id(tournamentId)}/visibility`, { is_public }),
  transferTournament: (tournamentId: string, user_id: string) => post<OkResult>(`/api/platform/tournaments/${id(tournamentId)}/transfer`, { user_id }),
  deleteTournament: (tournamentId: string, confirm_name: string) => api<OkResult>('DELETE', `/api/platform/tournaments/${id(tournamentId)}`, { confirm_name }),

  settings: () => get<PlatformSettingsResponse>('/api/platform/settings'),
  updateSettings: (changes: PlatformSettingsPatch) => patch<PlatformSettingsResponse>('/api/platform/settings', changes),

  /**
   * `actor` (email), `since` and `until` (ISO) go beyond the 3.3 contract (`action`, `target`, `cursor`);
   * the console also applies them in the browser, so a server that ignores them still shows the right rows.
   */
  audit: (q: PlatformAuditQuery = {}) => get<AuditPage>(`/api/platform/audit${qs({ ...q })}`),
  abuse: () => get<AbuseReport>('/api/platform/abuse'),
  disableIp: (ip: string) => post<DisableIpResult>('/api/platform/abuse/disable-ip', { ip }),
};

export type PlatformApi = typeof platformApi;
