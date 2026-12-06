/**
 * Funding API client (server: worker/routes/funding.ts). Cloudflare backend only: the claims come
 * in through the Worker's WhatsApp and Telegram webhooks, which the demo and Supabase do not have.
 */
import { BACKEND } from '@/lib/backend';
import { NotSupported } from '@/lib/tournament/errors';
import type { FundItem } from '@/lib/funding/breakdown';
import { api, get, patch, post } from './api';

export const fundingAvailable = BACKEND === 'cloudflare';

const enc = encodeURIComponent;
const base = (tournamentId: string) => `/api/tournaments/${enc(tournamentId)}/funding`;

function guard(): void {
  if (!fundingAvailable) throw new NotSupported('The fund page needs the Cloudflare backend.');
}

export interface PublicProof {
  id: number;
  name: string;
  amount_paise: number;
  /** Masked: "••••1234", or null when the organiser confirmed it without a UTR. */
  utr: string | null;
  verified_at: string;
}

export type PublicFunding =
  | { enabled: false }
  | {
      enabled: true;
      goal_rupees: number;
      breakdown: FundItem[];
      /** Breakdown items a sponsor covers; counted as raised. */
      sponsored_paise: number;
      upi_id: string | null;
      payee_name: string | null;
      whatsapp_display: string | null;
      note: string | null;
      /** Confirmed contributions only. */
      raised_paise: number;
      donors: number;
      pending: number;
      proofs: PublicProof[];
    };

export interface FundingSettings {
  enabled: boolean;
  goal_rupees: number;
  upi_id: string | null;
  payee_name: string | null;
  whatsapp_display: string | null;
  note: string | null;
  breakdown: FundItem[];
  wa_phone_number_id: string | null;
  telegram: { linked: boolean; bot_username: string | null; link_code: string | null };
  platform: { whatsapp: boolean; telegram: boolean };
}

export type DonationStatus = 'pending' | 'confirmed' | 'rejected';

export interface AdminDonation {
  id: number;
  utr: string | null;
  dup_utr: string | null;
  amount_paise: number | null;
  display_name: string;
  sender: string;
  message: string | null;
  has_screenshot: boolean;
  status: DonationStatus;
  decided_by: string | null;
  created_at: string;
  decided_at: string | null;
}

export type SettingsInput = Omit<FundingSettings, 'telegram' | 'platform'>;

export async function getPublicFunding(tournamentId: string): Promise<PublicFunding> {
  if (!fundingAvailable) return { enabled: false };
  return get<PublicFunding>(base(tournamentId));
}

export async function getAdminFunding(tournamentId: string): Promise<{ settings: FundingSettings; donations: AdminDonation[] }> {
  guard();
  return get(`${base(tournamentId)}/admin`);
}

export async function saveFundingSettings(tournamentId: string, input: SettingsInput): Promise<FundingSettings> {
  guard();
  return api<FundingSettings>('PUT', base(tournamentId), input);
}

export async function newTelegramLink(tournamentId: string): Promise<FundingSettings> {
  guard();
  return post<FundingSettings>(`${base(tournamentId)}/telegram-link`);
}

export async function unlinkTelegram(tournamentId: string): Promise<FundingSettings> {
  guard();
  return api<FundingSettings>('DELETE', `${base(tournamentId)}/telegram-link`);
}

export async function decideDonation(tournamentId: string, id: number, op: 'confirm' | 'reject' | 'reopen'): Promise<AdminDonation> {
  guard();
  return post<AdminDonation>(`${base(tournamentId)}/donations/${id}/${op}`);
}

export async function editDonation(
  tournamentId: string,
  id: number,
  edit: { amount_paise?: number; utr?: string; display_name?: string },
): Promise<AdminDonation> {
  guard();
  return patch<AdminDonation>(`${base(tournamentId)}/donations/${id}`, edit);
}

/** Same-origin URL of a claim's screenshot (organisers only; the cookie authorises it). */
export const screenshotUrl = (tournamentId: string, id: number) => `${base(tournamentId)}/donations/${id}/screenshot`;
