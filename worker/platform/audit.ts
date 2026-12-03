/**
 * Platform audit log (table platform_audit, migration 0006). docs/design/AUTH_PLATFORM_PLAN.md 3.3.
 *
 * Every platform write puts its audit row in the SAME D1 batch as the change: build the statement
 * with auditStatement() and add it to the batch. Rows have no foreign keys (they outlive users and
 * tournaments). `detail` is JSON and never holds a password, token or secret (sanitizeDetail).
 */
import type { AuditAction, AuditEntry, AuditTargetType } from '../../src/types/platform';
import type { SessionInfo } from '../auth/session';
import { clientIp } from '../auth/session';

/** The fixed list of actions (same values as the AuditAction type). */
export const AUDIT_ACTIONS = [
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
] as const satisfies readonly AuditAction[];

// Compile-time check that the list covers every AuditAction.
type Missing = Exclude<AuditAction, (typeof AUDIT_ACTIONS)[number]>;
const _exhaustive: Missing extends never ? true : never = true;
void _exhaustive;

export const isAuditAction = (v: unknown): v is AuditAction => typeof v === 'string' && (AUDIT_ACTIONS as readonly string[]).includes(v);

/** Days of audit rows the daily cron keeps. */
export const AUDIT_RETENTION_DAYS = 365;

export interface AuditInput {
  action: AuditAction;
  target_type?: AuditTargetType | null;
  target_id?: string | null;
  target_label?: string | null;
  detail?: Record<string, unknown> | null;
  /** Defaults to the signed-in user of `c.session` (the impersonating admin while impersonating). */
  actor?: { userId: string | null; email: string | null };
  /** Defaults to the request's client IP. */
  ip?: string | null;
}

const SECRET_KEY = /pass(word)?|token|secret|hash|cookie|code_verifier|authorization/i;

/** Copy of `detail` without any key that looks like a password, token or secret (any depth). */
export function sanitizeDetail(detail: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  if (!detail) return null;
  const clean = (v: unknown, depth: number): unknown => {
    if (depth > 4) return null;
    if (Array.isArray(v)) return v.slice(0, 50).map(x => clean(x, depth + 1));
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (SECRET_KEY.test(k)) continue;
        out[k] = clean(x, depth + 1);
      }
      return out;
    }
    if (typeof v === 'string') return v.slice(0, 500);
    return v;
  };
  return clean(detail, 0) as Record<string, unknown>;
}

/** The values one platform_audit row gets (pure; unit-tested). */
export function auditRow(
  session: Pick<SessionInfo, 'actor' | 'impersonatedBy'> | null,
  requestIp: string | null,
  entry: AuditInput,
): { actor_user_id: string | null; actor_email: string | null; action: AuditAction; target_type: AuditTargetType | null; target_id: string | null; target_label: string | null; detail: string | null; ip: string | null } {
  const actor = entry.actor ?? (session ? { userId: session.actor.userId, email: session.actor.email } : { userId: null, email: null });
  const detail = sanitizeDetail(entry.detail);
  return {
    actor_user_id: actor.userId,
    actor_email: actor.email,
    action: entry.action,
    target_type: entry.target_type ?? null,
    target_id: entry.target_id ?? null,
    target_label: entry.target_label?.slice(0, 200) ?? null,
    detail: detail && Object.keys(detail).length ? JSON.stringify(detail) : null,
    ip: entry.ip === undefined ? requestIp : entry.ip,
  };
}

/** INSERT for one audit row; put it in the same db.batch as the change it records. */
export function auditStatement(
  c: { env: Pick<Env, 'DB'>; request?: Request | null; session?: Pick<SessionInfo, 'actor' | 'impersonatedBy'> | null },
  entry: AuditInput,
): D1PreparedStatement {
  const r = auditRow(c.session ?? null, c.request ? clientIp(c.request) : null, entry);
  return c.env.DB.prepare(
    `INSERT INTO platform_audit (actor_user_id, actor_email, action, target_type, target_id, target_label, detail, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(r.actor_user_id, r.actor_email, r.action, r.target_type, r.target_id, r.target_label, r.detail, r.ip);
}

/** Decodes a platform_audit row for the API. */
export function decodeAudit(row: Record<string, unknown>): AuditEntry {
  let detail: Record<string, unknown> | null = null;
  if (typeof row.detail === 'string') {
    try {
      const parsed = JSON.parse(row.detail);
      detail = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
      detail = null;
    }
  }
  return {
    id: Number(row.id),
    at: String(row.at),
    actor_user_id: (row.actor_user_id as string | null) ?? null,
    actor_email: (row.actor_email as string | null) ?? null,
    action: row.action as AuditAction,
    target_type: (row.target_type as AuditTargetType | null) ?? null,
    target_id: (row.target_id as string | null) ?? null,
    target_label: (row.target_label as string | null) ?? null,
    detail,
    ip: (row.ip as string | null) ?? null,
  };
}
