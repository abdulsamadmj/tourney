/**
 * The WhatsApp message an organiser sends a captain with their sign-in link (Teams page). Pure,
 * so it is unit-tested; the link itself is a bearer token, so callers never log the result.
 */
import { whatsappUrl } from '@/lib/phone';
import { INVITE_DESTINATIONS, type InviteDestination } from '@/lib/inviteDestination';

export interface CaptainLinkMessageInput {
  captainName: string | null | undefined;
  tournamentName: string | null | undefined;
  teamName?: string | null;
  url: string;
  /** Where the link opens (the organiser's pick); the message says so. */
  to?: InviteDestination;
}

/** "Hi Aibel, here is your captain link for Tourney Cup 2026 (Mavericks FC): <url> ..." */
export function captainLinkMessage({ captainName, tournamentName, teamName, url, to = 'auto' }: CaptainLinkMessageInput): string {
  const name = captainName?.trim();
  const tournament = tournamentName?.trim() || 'the tournament';
  const team = teamName?.trim();
  return [
    `Hi${name ? ` ${name}` : ''}, here is your captain link for ${tournament}${team ? ` (${team})` : ''}: ${url}`,
    `${INVITE_DESTINATIONS[to].message} Please keep it private.`,
  ].join('\n\n');
}

/** wa.me chat with the captain, the message typed in; null when the phone is not usable. */
export function captainWhatsAppUrl(phone: string | null | undefined, input: CaptainLinkMessageInput): string | null {
  return whatsappUrl(phone, captainLinkMessage(input));
}

/**
 * Where the WhatsApp button goes: the captain's own chat when a usable number is saved, otherwise
 * WhatsApp's share sheet (`https://wa.me/?text=`), where the organiser picks the captain from
 * their contacts. Never null: the button always works.
 */
export function captainWhatsAppShareUrl(phone: string | null | undefined, input: CaptainLinkMessageInput): string {
  return captainWhatsAppUrl(phone, input) ?? `https://wa.me/?text=${encodeURIComponent(captainLinkMessage(input))}`;
}
