/**
 * Player sign-in links on the admin Players page: per player a "Login link" button that opens a
 * dialog to copy the private link (QR, WhatsApp hand-off) or revoke every link. Opening a link
 * signs the player in to their page (/t/:slug/me), where the only thing they can change is their
 * photo. Like captain links: bearer tokens, never logged; a link made here is remembered while the
 * page is open so Copy and WhatsApp hand out the same one.
 *
 * A captain is only a player (docs/design/CAPTAIN_AS_PLAYER.md): one person, one account
 * (players.user_id). While a player captains their team (players.is_captain) the same button is their
 * "Captain link": the same account's link, which signs them in to the captain pages and to their own
 * player page. When they stop captaining, the same links sign them in as a player.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, KeyRound, Ban, Share2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { WHATSAPP_GREEN, WhatsAppGlyph } from '@/components/ui/WhatsAppButton';
import { QrCode } from '@/lib/qr/QrCodeSvg';
import { useTournament } from '@/features/tournament/TournamentContext';
import { playerLinksApi, type PlayerLink, type PlayerLinkStatus } from '@/lib/matchday/playerApi';
import { formatPhone, whatsappUrl } from '@/lib/phone';
import { copyPendingText, openPendingTab } from '@/features/admin/CaptainLink';
import type { Player, Team } from '@/types/database.types';

/** "Hi Asha, here is your player link for Tourney Cup (Mavericks FC): <url> ..." (pure; the link is a secret: never log it). */
export function playerLinkMessage(input: {
  playerName: string | null | undefined;
  tournamentName: string | null | undefined;
  teamName?: string | null;
  url: string;
  /** The player captains their team (players.is_captain): the link also opens the captain pages. */
  captain?: boolean;
}): string {
  const name = input.playerName?.trim();
  const tournament = input.tournamentName?.trim() || 'the tournament';
  const team = input.teamName?.trim();
  return [
    `Hi${name ? ` ${name}` : ''}, here is your ${input.captain ? 'captain' : 'player'} link for ${tournament}${team ? ` (${team})` : ''}: ${input.url}`,
    input.captain
      ? 'It signs you in as captain and opens your player page with your stats, where you can change your photo. No password. Please keep it private.'
      : 'It opens your player page with your stats, where you can change your photo. No password. Please keep it private.',
  ].join('\n\n');
}

/** The player captains their team (players.is_captain): their one link signs them in as captain. */
export const usesCaptainLink = (player: Pick<Player, 'is_captain'>, status?: PlayerLinkStatus) => !!player.is_captain || status?.kind === 'captain';

/** wa.me with the message: the player's chat when their number is usable, else WhatsApp's share sheet. */
export function playerWhatsAppUrl(phone: string | null | undefined, message: string): string {
  return whatsappUrl(phone, message) ?? `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export interface PlayerLinks {
  status: Map<string, PlayerLinkStatus>;
  /** A link for the player: the one made earlier on this page, else a new one. */
  get: (player: Player, teamName: string | null) => Promise<PlayerLink>;
  peek: (playerId: string) => PlayerLink | undefined;
  revoke: (playerId: string) => Promise<{ revoked: number; sessions_ended: number }>;
  refresh: () => void;
}

/** Link status for the tournament's players, and link making / revoking (Players page). */
export function usePlayerLinks(tournamentId: string): PlayerLinks {
  const { slug } = useTournament();
  const [status, setStatus] = useState<Map<string, PlayerLinkStatus>>(new Map());
  const made = useRef(new Map<string, Promise<PlayerLink>>());
  const done = useRef(new Map<string, PlayerLink>());
  const refresh = useCallback(() => {
    if (!tournamentId) return;
    playerLinksApi
      .list(tournamentId)
      .then(list => setStatus(new Map(list.map(s => [s.player_id, s]))))
      .catch(() => undefined);
  }, [tournamentId]);
  useEffect(refresh, [refresh]);
  const get = useCallback(
    (player: Player, teamName: string | null) => {
      let p = made.current.get(player.id);
      if (!p) {
        p = playerLinksApi.share(player, { slug, teamName });
        made.current.set(player.id, p);
        p.then(
          l => {
            done.current.set(player.id, l);
            refresh();
          },
          () => made.current.delete(player.id),
        );
      }
      return p;
    },
    [slug, refresh],
  );
  const peek = useCallback((id: string) => done.current.get(id), []);
  const revoke = useCallback(
    async (id: string) => {
      const r = await playerLinksApi.revoke(id);
      made.current.delete(id);
      done.current.delete(id);
      refresh();
      return r;
    },
    [refresh],
  );
  return { status, get, peek, revoke, refresh };
}

const fmtDate = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

function statusLine(s: PlayerLinkStatus | undefined): { text: string; tone: 'good' | 'muted' | 'warn' } {
  if (!s || !s.invite) return { text: 'No login link yet', tone: 'muted' };
  if (s.active_sessions > 0) return { text: `Signed in on ${s.active_sessions} ${s.active_sessions === 1 ? 'device' : 'devices'}`, tone: 'good' };
  if (s.invite.state === 'active') return { text: s.invite.use_count ? `Link used ${s.invite.use_count}×, signed out` : 'Link sent, not opened yet', tone: 'muted' };
  return { text: s.invite.state === 'revoked' ? 'Link revoked' : 'Link expired', tone: 'warn' };
}

/** Row button: opens the link dialog. A dot shows a player who is signed in. */
export const PlayerLinkButton: React.FC<{ player: Player; team: Team | null | undefined; links: PlayerLinks; compact?: boolean }> = ({ player, team, links, compact }) => {
  const [open, setOpen] = useState(false);
  const s = links.status.get(player.id);
  const signedIn = (s?.active_sessions ?? 0) > 0;
  const kind = usesCaptainLink(player, s) ? 'Captain link' : 'Login link';
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="tf-btn tf-btn-quiet relative inline-flex items-center gap-1 px-2 py-1 text-xs cursor-pointer"
        title={`${kind} for ${player.full_name}: ${statusLine(s).text}`}
        aria-label={`${kind} for ${player.full_name}`}
        aria-haspopup="dialog"
        data-testid="player-link-button"
      >
        <KeyRound className="w-3.5 h-3.5" />
        {!compact && 'Link'}
        {signedIn && <span aria-hidden className="absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full bg-good" />}
      </button>
      {open && <PlayerLinkDialog player={player} team={team ?? null} links={links} onClose={() => setOpen(false)} />}
    </>
  );
};

export const PlayerLinkDialog: React.FC<{ player: Player; team: Team | null; links: PlayerLinks; onClose: () => void }> = ({ player, team, links, onClose }) => {
  const { tournament } = useTournament();
  const { success, error } = useToast();
  const [link, setLink] = useState<PlayerLink | null>(() => links.peek(player.id) ?? null);
  const [busy, setBusy] = useState<'make' | 'revoke' | null>(null);
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const s = links.status.get(player.id);
  const line = statusLine(s);
  const captain = usesCaptainLink(player, s);
  const kind = captain ? 'Captain link' : 'Login link';
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const message = (url: string) => playerLinkMessage({ playerName: player.full_name, tournamentName: tournament.name, teamName: team?.name, url, captain });

  /** Copies in the click's own gesture (a pending ClipboardItem: Safari), making the link first if needed. */
  const copy = async () => {
    let linkError: Error | null = null;
    const pending = link
      ? Promise.resolve(link)
      : links.get(player, team?.name ?? null).then(
          l => {
            setLink(l);
            return l;
          },
          (e: Error) => {
            linkError = e;
            throw e;
          },
        );
    setBusy(link ? null : 'make');
    try {
      await copyPendingText(pending.then(l => l.url));
      success(`${kind} copied`, `Send it to ${player.full_name} privately.`);
    } catch (e) {
      if (linkError) error('Could not make the link', (linkError as Error).message);
      else error('Copy failed', 'Select the link and copy it by hand.');
    } finally {
      setBusy(null);
    }
  };

  const whatsapp = async () => {
    try {
      await openPendingTab(link ? playerWhatsAppUrl(player.phone, message(link.url)) : links.get(player, team?.name ?? null).then(l => {
        setLink(l);
        return playerWhatsAppUrl(player.phone, message(l.url));
      }));
    } catch (e) {
      error('Could not make the link', (e as Error).message);
    }
  };

  const revoke = async () => {
    setBusy('revoke');
    try {
      const r = await links.revoke(player.id);
      setLink(null);
      setConfirmRevoke(false);
      success(`${kind} revoked`, r.sessions_ended ? `${player.full_name} was signed out.` : 'The links no longer work.');
    } catch (e) {
      error('Could not revoke', (e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const hasPhone = !!whatsappUrl(player.phone);
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`${kind} · ${player.full_name}`}
      description={
        captain
          ? `${player.full_name} captains their team, so their link signs them in to the captain pages and to their own player page (stats, photo). One account per person: the same link signs them in as a player if they stop being captain.`
          : 'A private link that signs the player in to their page: stats, fixtures and their photo, which is the only thing they can change.'
      }
      maxWidth="lg"
    >
      <div className="space-y-4" data-testid="player-link-dialog">
        <p className="flex items-center gap-2 text-sm">
          <span aria-hidden className={`w-2 h-2 rounded-full ${line.tone === 'good' ? 'bg-good' : line.tone === 'warn' ? 'bg-warn' : 'bg-line'}`} />
          <span className="text-ink font-semibold" data-testid="player-link-status">
            {line.text}
          </span>
          {team && <span className="text-muted">· {team.name}</span>}
        </p>

        {link ? (
          <div className="flex flex-col sm:flex-row gap-4 items-start">
            <div className="shrink-0 rounded-card-sm overflow-hidden border border-line">
              <QrCode value={link.url} size={168} title={`${kind} QR code for ${player.full_name}`} />
            </div>
            <div className="min-w-0 flex-1 space-y-2">
              <input readOnly value={link.url} onFocus={e => e.currentTarget.select()} className="tf-input w-full font-mono text-xs" aria-label={kind} data-testid="player-link-url" />
              <p className="text-xs text-muted">
                Works on several devices until {fmtDate(link.expires_at)} or until you revoke it. <strong className="text-warn">It is shown only now</strong>: if it gets lost, make a new one (earlier links keep working).
              </p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted">Copying makes a new link for {player.full_name}. Earlier links keep working and nobody is signed out.</p>
        )}

        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="primary" onClick={() => void copy()} isLoading={busy === 'make'} data-testid="player-link-copy">
            <Copy className="w-4 h-4" />
            Copy {kind.toLowerCase()}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void whatsapp()}
            style={{ color: WHATSAPP_GREEN }}
            title={hasPhone ? `Send on WhatsApp to ${formatPhone(player.phone)}` : 'Send on WhatsApp (pick the player in WhatsApp; add their phone to open their chat directly)'}
            data-testid="player-link-whatsapp"
          >
            <WhatsAppGlyph className="w-4 h-4" />
            WhatsApp
          </Button>
          {canShare && link && (
            <Button size="sm" variant="secondary" onClick={() => void navigator.share({ title: `${captain ? 'Captain' : 'Player'} link: ${player.full_name}`, text: message(link.url) }).catch(() => undefined)}>
              <Share2 className="w-4 h-4" />
              Share
            </Button>
          )}
          <span className="flex-1" />
          {confirmRevoke ? (
            <span className="flex items-center gap-2">
              <span className="text-xs text-muted">Sign {player.full_name} out everywhere{captain ? ' (also as captain)' : ''}?</span>
              <Button size="sm" variant="ghost" onClick={() => setConfirmRevoke(false)} disabled={busy === 'revoke'}>
                Keep
              </Button>
              <Button size="sm" variant="danger" onClick={() => void revoke()} isLoading={busy === 'revoke'} data-testid="player-link-revoke-confirm">
                Revoke
              </Button>
            </span>
          ) : (
            <Button size="sm" variant="ghost" onClick={() => setConfirmRevoke(true)} disabled={!s?.invite && !link} data-testid="player-link-revoke">
              <Ban className="w-4 h-4" />
              Revoke
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
};
