/**
 * storage_audit (migration 0007): one insert-only row per storage change, in the same D1 batch as
 * the change. Never holds a secret: only the provider, endpoint host, masked key id and codes.
 * (platform_audit's action list is fixed and platform-wide; per-tournament storage events live here.)
 */
import type { Ctx } from '../context';
import { clientIp } from '../auth/session';
import { sanitizeDetail } from '../platform/audit';
import type { BackendRow } from './backends';

export type StorageAuditAction = 'save' | 'test' | 'activate' | 'disconnect' | 'migrate' | 'fallback' | 'fallback_settings' | 'status';

export interface StorageAuditEntry {
  tournamentId: string;
  action: StorageAuditAction;
  /** 'ok' or a short code (a StorageErrorCode, 'partial', ...). */
  result: string;
  backend?: Pick<BackendRow, 'id' | 'provider' | 'endpoint_host' | 'key_id_hint'> | null;
  detail?: Record<string, unknown> | null;
}

export function storageAuditStatement(c: Pick<Ctx, 'env' | 'request' | 'session'>, e: StorageAuditEntry): D1PreparedStatement {
  const detail = sanitizeDetail(e.detail ?? null);
  return c.env.DB.prepare(
    `INSERT INTO storage_audit (tournament_id, backend_id, actor_user_id, action, provider, endpoint_host, key_id_hint, result, detail, ip)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    e.tournamentId,
    e.backend?.id ?? null,
    c.session?.actor.userId ?? null,
    e.action,
    e.backend?.provider ?? null,
    e.backend?.endpoint_host ?? null,
    e.backend?.key_id_hint ?? null,
    e.result.slice(0, 40),
    detail && Object.keys(detail).length ? JSON.stringify(detail) : null,
    clientIp(c.request),
  );
}
