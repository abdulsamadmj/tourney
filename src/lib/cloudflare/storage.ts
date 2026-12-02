/**
 * Bring-your-own storage client (WP-S): the Storage page's API calls (src/types/storage.ts has the
 * contract) and the provider presets from packages/storage (plain data and pure helpers, the same
 * module the Worker validates with).
 *
 * Only the Cloudflare backend has this feature. The offline demo and Supabase get a read-only view
 * ("Using Tourney storage") and NotSupported on every action, so the page still renders there.
 */
import { BACKEND } from '@/lib/backend';
import { NotSupported } from '@/lib/tournament/errors';
import type {
  StorageFallbackInput,
  StorageMigrateResult,
  StorageSaveInput,
  StorageVerifyResult,
  StorageView,
} from '@/types/storage';
import { api, get, post } from './api';

export {
  listProviderPresets,
  providerPreset,
  renderPolicy,
  renderPublicPolicy,
  renderCorsSnippet,
  PROVIDER_PICKER_HINT,
  FIELD_HINTS,
  type ProviderPreset,
  type PresetField,
  type PresetStep,
  type PresetBadge,
  type SupportTier,
} from '../../../packages/storage/src/presets';

const MB = 1024 * 1024;

const notSupported = () => new NotSupported('Connecting your own storage bucket needs the live site.');

/** What the demo shows: Tourney storage, nothing connected, every action NotSupported. */
export function demoStorageView(tournamentId: string, canManage: boolean): StorageView {
  return {
    tournament_id: tournamentId,
    can_manage: canManage,
    available: true,
    uploads_to: 'platform',
    backend: null,
    usage: {
      platform: { objects: 0, bytes: 0 },
      tenant: { objects: 0, bytes: 0 },
      retired: { objects: 0, bytes: 0 },
      to_copy: 0,
      fallback_bytes: 0,
    },
    limits: {
      platform_max_bytes: 100 * MB,
      platform_max_objects: 600,
      tenant_max_objects: 5000,
      upload_max_bytes: 5 * MB,
      fallback_max_cap_bytes: 100 * MB,
    },
  };
}

const path = (tournamentId: string, sub = '') => `/api/tournaments/${encodeURIComponent(tournamentId)}/storage${sub}`;
const live = BACKEND === 'cloudflare';

export const storageApi = {
  get: (tournamentId: string, canManage: boolean): Promise<StorageView> =>
    live ? get<StorageView>(path(tournamentId)) : Promise.resolve(demoStorageView(tournamentId, canManage)),

  /** Saves the settings (status 'unverified'); secrets left out keep the saved ones. */
  save: (tournamentId: string, input: StorageSaveInput): Promise<StorageView> =>
    // api() has no PUT in its method type; the wrapper passes the method through unchanged.
    live ? api<StorageView>('PUT' as 'PATCH', path(tournamentId), input) : Promise.reject(notSupported()),

  setFallback: (tournamentId: string, input: StorageFallbackInput): Promise<StorageView> =>
    live ? api<StorageView>('PATCH', path(tournamentId), input) : Promise.reject(notSupported()),

  verify: (tournamentId: string): Promise<StorageVerifyResult> =>
    live ? post<StorageVerifyResult>(path(tournamentId, '/verify')) : Promise.reject(notSupported()),

  activate: (tournamentId: string, acceptPrivate: boolean): Promise<StorageView> =>
    live ? post<StorageView>(path(tournamentId, '/activate'), { accept_private: acceptPrivate }) : Promise.reject(notSupported()),

  /** One batch of up to 20 files; call again while `done` is false and progress is made. */
  migrate: (tournamentId: string): Promise<StorageMigrateResult> =>
    live ? post<StorageMigrateResult>(path(tournamentId, '/migrate')) : Promise.reject(notSupported()),

  disconnect: (tournamentId: string): Promise<StorageView> =>
    live ? api<StorageView>('DELETE', path(tournamentId)) : Promise.reject(notSupported()),
};

export type StorageApi = typeof storageApi;
