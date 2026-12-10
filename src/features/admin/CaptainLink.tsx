/**
 * Captain sign-in links, shared by the Captains page, the auction console's Teams column and the
 * Teams page: the link card (copy / share / QR), the per-team link dialog, a one-click copy, and
 * the WhatsApp hand-off with the link typed into the message.
 *
 * Links are bearer tokens: nothing here logs them.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { WHATSAPP_GREEN, WhatsAppGlyph } from '@/components/ui/WhatsAppButton';
import { QrCode } from '@/lib/qr/QrCodeSvg';
import { captainsApi, type InviteLink } from '@/lib/cloudflare/captains';
import { captainWhatsAppShareUrl, captainWhatsAppUrl } from '@/lib/captainLinkMessage';
import { formatPhone, normalizePhone } from '@/lib/phone';
import type { Team } from '@/types/database.types';
import { captainLinkKey } from '@/lib/teamCaptain';
import { INVITE_DESTINATIONS, withDestination, type InviteDestination } from '@/lib/inviteDestination';

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';

/** One link: shown with copy, share and a QR code to scan; `actions` adds buttons next to Copy. */
export const InviteLinkCard: React.FC<{ link: InviteLink; footnote?: React.ReactNode; actions?: React.ReactNode }> = ({ link, footnote, actions }) => {
  const { success, error } = useToast();
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const copy = () =>
    navigator.clipboard
      .writeText(link.url)
      .then(() => success('Link copied', `Send it to ${link.display_name} privately.`))
      .catch(() => error('Copy failed', 'Select the link and copy it by hand.'));
  const share = () =>
    navigator
      .share({ title: `Captain sign-in: ${link.team_name ?? link.display_name}`, text: `${link.display_name}, this is your private captain link for ${link.team_name ?? 'the auction'}. Do not forward it.`, url: link.url })
      .catch(() => {});
  return (
    <div className="space-y-3" data-testid="invite-link-card">
      <p className="text-sm text-ink">
        <strong>{link.display_name}</strong>
        {link.team_name && <> · {link.team_name}</>}
      </p>
      <div className="flex flex-col sm:flex-row gap-4 items-start">
        <div className="shrink-0 rounded-card-sm overflow-hidden border border-line">
          <QrCode value={link.url} size={176} title={`Invite link QR code for ${link.display_name}`} />
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <input readOnly value={link.url} onFocus={e => e.currentTarget.select()} className="tf-input w-full font-mono text-xs" aria-label="Invite link" data-testid="invite-url" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={copy}>
              <Copy className="w-4 h-4" />
              Copy
            </Button>
            {actions}
            {canShare && (
              <Button size="sm" variant="secondary" onClick={share}>
                <Share2 className="w-4 h-4" />
                Share
              </Button>
            )}
          </div>
          <p className="text-xs text-muted">
            Works on several devices (phone and laptop) until {fmtDate(link.expires_at)} or until you revoke it. Anyone with this link
            can bid for the team: send it privately.{' '}
            {footnote ?? (
              <>
                <strong className="text-warn">It is shown only now</strong>; if it gets lost, regenerate it.
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
};

/** What opening a link with this destination does, for the card's footnote. */
const destinationNote = (to: InviteDestination) =>
  to === 'auto'
    ? 'Opening it signs the captain in to their squad (to the bidding screen while the auction is live).'
    : `Opening it signs the captain in and opens: ${INVITE_DESTINATIONS[to].label}.`;

/**
 * A link card with "Opens on": the captain screen the link opens (src/lib/inviteDestination.ts),
 * so a captain sent to set a lineup lands on it. Used by the Captains page and CaptainLinkDialog.
 */
export const DirectedInviteLinkCard: React.FC<{
  link: InviteLink;
  /** Follows the destination note; defaults to the "shown only now" warning. */
  footnote?: React.ReactNode;
  actions?: (to: InviteDestination) => React.ReactNode;
}> = ({ link, footnote, actions }) => {
  const [to, setTo] = useState<InviteDestination>('auto');
  return (
    <div className="space-y-4">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-display font-bold text-ink">Opens on</span>
        <select value={to} onChange={e => setTo(e.target.value as InviteDestination)} className="tf-input !py-1 text-sm" data-testid="captain-link-to">
          {(Object.keys(INVITE_DESTINATIONS) as InviteDestination[]).map(k => (
            <option key={k} value={k}>
              {INVITE_DESTINATIONS[k].label}
            </option>
          ))}
        </select>
      </label>
      <InviteLinkCard
        link={{ ...link, url: withDestination(link.url, to) }}
        footnote={
          <>
            {destinationNote(to)}{' '}
            {footnote ?? (
              <>
                <strong className="text-warn">It is shown only now</strong>; if it gets lost, regenerate it.
              </>
            )}
          </>
        }
        actions={actions?.(to)}
      />
    </div>
  );
};

export type GetCaptainLink = (captainId: string) => Promise<InviteLink>;

/**
 * Shared links (captains.share: nobody signed out, earlier links keep working) remembered per
 * captain while the page is open, so Copy, WhatsApp and the dialog hand out one link instead of
 * a new one each click (a captain holds at most five; more retire the oldest). A failed request
 * is forgotten, so the next click tries again.
 */
export function useCaptainLinks(): { get: GetCaptainLink; peek: (captainId: string) => InviteLink | undefined } {
  const pending = useRef(new Map<string, Promise<InviteLink>>());
  const done = useRef(new Map<string, InviteLink>());
  const get = useCallback<GetCaptainLink>(captainId => {
    let p = pending.current.get(captainId);
    if (!p) {
      p = captainsApi.share(captainId);
      pending.current.set(captainId, p);
      p.then(
        l => done.current.set(captainId, l),
        () => pending.current.delete(captainId),
      );
    }
    return p;
  }, []);
  const peek = useCallback((captainId: string) => done.current.get(captainId), []);
  return { get, peek };
}

/**
 * Copies a link that may still be on its way, in the click's user gesture: a ClipboardItem
 * holding a promise (Safari needs that), else waits and writes the text. Rejects with the link
 * request's error when making the link failed (`linkFailed`), or a clipboard error otherwise.
 */
export async function copyPendingText(text: Promise<string>): Promise<void> {
  if (typeof ClipboardItem !== 'undefined' && typeof navigator.clipboard?.write === 'function') {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(t => new Blob([t], { type: 'text/plain' })) })]);
      return;
    } catch {
      // A browser without promise support in ClipboardItem: fall through (rethrows a link error).
    }
  }
  await navigator.clipboard.writeText(await text);
}

/**
 * Opens a new tab at a URL that may still be on its way. Popup blockers only allow a new tab in
 * the click itself, so a blank tab opens at once and is pointed at the URL when it arrives (and
 * closed if it never does). The blank tab loses its opener before it navigates.
 */
export async function openPendingTab(url: string | Promise<string>): Promise<void> {
  if (typeof url === 'string') {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  const tab = window.open('', '_blank');
  try {
    const href = await url;
    if (tab) {
      tab.opener = null;
      tab.location.href = href;
    } else {
      window.open(href, '_blank', 'noopener,noreferrer');
    }
  } catch (e) {
    tab?.close();
    throw e;
  }
}

export interface CaptainContact {
  /** profiles.id */
  id: string;
  display_name: string;
  phone: string | null;
}

/**
 * Inline field to add (or fix) a captain's WhatsApp number where it is missing: saves it on the
 * captain's profile (PATCH /api/admin/captains/:id), normalised by the Worker.
 */
export const CaptainPhoneField: React.FC<{ captain: CaptainContact; onSaved: (phone: string | null) => void; compact?: boolean }> = ({
  captain,
  onSaved,
  compact,
}) => {
  const { success, error } = useToast();
  const [value, setValue] = useState(captain.phone ? formatPhone(captain.phone) : '');
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState<string | null>(null);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const r = normalizePhone(value);
    if (!r.ok) {
      setInvalid(`Phone ${r.error}`);
      return;
    }
    setInvalid(null);
    setBusy(true);
    try {
      const saved = await captainsApi.setPhone(captain.id, r.value);
      onSaved(saved.phone);
      setValue(saved.phone ? formatPhone(saved.phone) : '');
      success(saved.phone ? 'Phone saved' : 'Phone removed', saved.phone ? `${captain.display_name}: ${formatPhone(saved.phone)}` : captain.display_name);
    } catch (err) {
      error('Could not save the phone', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save} className="space-y-1" data-testid="captain-phone-form">
      <div className="flex items-center gap-1.5">
        <input
          type="tel"
          inputMode="tel"
          autoComplete="off"
          maxLength={40}
          value={value}
          onChange={e => setValue(e.target.value)}
          placeholder="+91 98765 43210"
          aria-label={`WhatsApp number for ${captain.display_name}`}
          aria-invalid={invalid ? true : undefined}
          className={`tf-input font-mono ${compact ? '!min-h-0 w-40 !px-2 !py-1 text-xs' : 'w-48 text-sm'}`}
          data-testid="captain-phone-input"
        />
        <Button type="submit" size="sm" variant="secondary" isLoading={busy} data-testid="captain-phone-save">
          Save
        </Button>
      </div>
      {invalid && (
        <p className="text-[11px] text-bad" role="alert">
          {invalid}
        </p>
      )}
    </form>
  );
};

const NO_PHONE_HINT = "Add the captain's phone on the Captains page";

/**
 * WhatsApp hand-off for a captain's link: gets the link first (as Copy does), then opens
 * `wa.me/<digits>?text=<message with the link>`. Disabled, with a hint, when the captain has no
 * usable phone; shows the error when making the link fails.
 */
export const CaptainWhatsAppButton: React.FC<{
  captain: CaptainContact;
  getLink: GetCaptainLink;
  peek?: (captainId: string) => InviteLink | undefined;
  tournamentName: string;
  teamName?: string | null;
  /** 'icon' for a table row, 'button' (labelled) for the dialog. */
  variant?: 'icon' | 'button';
  /** Where the link opens (the dialog's "Opens on"). */
  to?: InviteDestination;
}> = ({ captain, getLink, peek, tournamentName, teamName, variant = 'icon', to = 'auto' }) => {
  const { error } = useToast();
  const [busy, setBusy] = useState(false);
  const message = (url: string) => ({ captainName: captain.display_name, tournamentName, teamName, url: withDestination(url, to), to });
  // With a saved number: straight to the captain's chat. Without: WhatsApp's share sheet, where
  // the organiser picks the captain (the button never sits disabled looking broken).
  const hasPhone = captainWhatsAppUrl(captain.phone, message('x')) !== null;
  const label = hasPhone
    ? `Send ${captain.display_name} their captain link on WhatsApp (${formatPhone(captain.phone)})`
    : `Send ${captain.display_name} their captain link on WhatsApp (pick them in WhatsApp; ${NO_PHONE_HINT.toLowerCase()} to go straight to their chat)`;

  const open = async () => {
    if (busy) return;
    const ready = peek?.(captain.id);
    const toUrl = (l: InviteLink) => captainWhatsAppShareUrl(captain.phone, message(l.url));
    setBusy(!ready);
    try {
      await openPendingTab(ready ? toUrl(ready) : getLink(captain.id).then(toUrl));
    } catch (e) {
      error('Could not make the captain link', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const style = { color: WHATSAPP_GREEN };
  const button =
    variant === 'icon' ? (
      <button
        type="button"
        onClick={open}
        aria-busy={busy || undefined}
        data-has-phone={hasPhone ? '' : undefined}
        aria-label={label}
        title={label}
        data-testid="captain-whatsapp"
        className="tf-btn tf-btn-quiet inline-flex items-center justify-center p-1.5 cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 disabled:text-muted"
        style={style}
      >
        <WhatsAppGlyph className={`w-4 h-4 ${busy ? 'animate-pulse' : ''}`} />
      </button>
    ) : (
      <Button size="sm" variant="secondary" onClick={open} isLoading={busy} title={label} data-testid="captain-whatsapp" data-has-phone={hasPhone ? '' : undefined} style={style}>
        <WhatsAppGlyph className="w-4 h-4" />
        WhatsApp
      </Button>
    );
  return button;
};

/**
 * Per-team captain link dialog: a sign-in link for the team's captain with copy / share / QR, and
 * "Opens on": the captain screen the link opens (src/lib/inviteDestination.ts), so a captain sent
 * to set a lineup lands on it.
 * `getLink` decides which link: the console makes a fresh shared link each time; the Teams page
 * passes its remembered one (useCaptainLinks). With `whatsapp`, a WhatsApp button sends the
 * link, or an inline field adds the missing phone.
 */
export const CaptainLinkDialog: React.FC<{
  team: Team | null;
  onClose: () => void;
  getLink?: GetCaptainLink;
  footnote?: React.ReactNode;
  whatsapp?: {
    captain: CaptainContact | null;
    tournamentName: string;
    onPhoneSaved: (captainId: string, phone: string | null) => void;
  };
}> = ({ team, onClose, getLink = captainsApi.share, footnote, whatsapp }) => {
  const [link, setLink] = useState<InviteLink | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  useEffect(() => {
    setLink(null);
    setFailure(null);
    const key = captainLinkKey(team);
    if (!key) return;
    let cancelled = false;
    getLink(key)
      .then(l => !cancelled && setLink(l))
      .catch((e: Error) => !cancelled && setFailure(e.message));
    return () => {
      cancelled = true;
    };
    // getLink is stable per caller (a module function or a useCallback).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team]);
  const captain = whatsapp?.captain ?? null;
  return (
    <Modal isOpen={!!team} onClose={onClose} title={team ? `Captain link · ${team.name}` : 'Captain link'} maxWidth="lg">
      {failure ? (
        <p className="text-sm text-bad" role="alert" data-testid="captain-link-error">
          {failure}
        </p>
      ) : link ? (
        <div className="space-y-4">
          <DirectedInviteLinkCard
            link={link}
            footnote={footnote ?? 'Earlier links keep working and nobody is signed out.'}
            actions={to =>
              whatsapp && captain ? (
                <CaptainWhatsAppButton
                  variant="button"
                  captain={captain}
                  getLink={async () => link}
                  peek={() => link}
                  tournamentName={whatsapp.tournamentName}
                  teamName={team?.name}
                  to={to}
                />
              ) : null
            }
          />
          {whatsapp && captain && !captain.phone && (
            <div className="rounded-card-sm border border-line bg-surface-2 p-3 space-y-2">
              <p className="text-xs text-muted">
                <WhatsAppGlyph className="inline w-3.5 h-3.5 mr-1 align-[-2px]" />
                No number saved: WhatsApp asks you to pick {captain.display_name}. Add their number to open their chat directly.
              </p>
              <CaptainPhoneField captain={captain} compact onSaved={phone => whatsapp.onPhoneSaved(captain.id, phone)} />
            </div>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted" aria-live="polite">
          Making a link…
        </p>
      )}
    </Modal>
  );
};
