/** Browser helpers: save text as a file, invite-link CSV. */
import { toCsv } from './csv';
import type { InviteLink } from './types';

export function downloadText(filename: string, text: string, type = 'text/csv;charset=utf-8'): void {
  // BOM so Excel opens UTF-8 names correctly.
  const blob = new Blob([type.startsWith('text/csv') ? '﻿' + text : text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const INVITE_CSV_HEADERS = ['team', 'captain', 'email', 'invite_url', 'expires_at'];

export function inviteLinksCsv(links: InviteLink[]): string {
  return toCsv(
    INVITE_CSV_HEADERS,
    links.map(l => ({ team: l.team_name ?? '', captain: l.display_name, email: l.email ?? '', invite_url: l.url, expires_at: l.expires_at.slice(0, 10) })),
  );
}

export function downloadInviteLinks(links: InviteLink[]): void {
  downloadText(`invite-links-${new Date().toISOString().slice(0, 10)}.csv`, inviteLinksCsv(links));
}
