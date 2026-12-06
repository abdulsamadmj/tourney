/**
 * The auction console's buttons in the admin top bar (RailLayout's `header.tf-topbar`), rendered
 * through a portal so only the console shows them:
 *
 *   [Wrapped]  [Replay]  [big screen]  [soundboard]
 *
 * - Wrapped (Sparkles + label): opens `/t/:slug/wrapped` in a new tab once the auction has made a
 *   real sale. Mid-auction it is a quiet button (the story says "so far"); once the auction is
 *   finished it becomes the accent (primary) button.
 * - Replay (History icon + label): the auction replay (`/t/:slug/replay`) in a new tab, once the
 *   auction is finished (and made a real sale).
 * - Big screen (MonitorPlay icon): the dialog with the tournament dashboard's link and QR code.
 * - Soundboard (AudioLines icon): the soundboard console in a new tab.
 */
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AudioLines, Copy, ExternalLink, History, MonitorPlay, Share2, Sparkles } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { QrCode } from '@/lib/qr/QrCodeSvg';
import { useTournamentPath } from '@/features/tournament/TournamentContext';

/** Wrapped button state: hidden (no real sale yet), live (auction running: "so far"), finished. */
export type ConsoleWrappedState = 'hidden' | 'live' | 'finished';

export function consoleWrappedState(hasSale: boolean, finished: boolean): ConsoleWrappedState {
  if (!hasSale) return 'hidden';
  return finished ? 'finished' : 'live';
}

export const ConsoleTopbarActions: React.FC<{ wrapped?: ConsoleWrappedState }> = ({ wrapped = 'hidden' }) => {
  const path = useTournamentPath();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [bigScreen, setBigScreen] = useState(false);
  useEffect(() => {
    const header = document.querySelector<HTMLElement>('header.tf-topbar');
    if (!header) return;
    const el = document.createElement('div');
    el.className = 'flex shrink-0 items-center gap-1';
    el.dataset.slot = 'console-actions';
    header.appendChild(el);
    setSlot(el);
    return () => {
      el.remove();
      setSlot(null);
    };
  }, []);
  if (!slot) return null;
  return (
    <>
      {createPortal(
        <>
          {wrapped !== 'hidden' && (
            <a
              href={path('/wrapped')}
              target="_blank"
              rel="noopener"
              title={wrapped === 'finished' ? 'Auction Wrapped: the story of the auction' : 'Auction Wrapped so far (the auction is still on)'}
              data-testid="wrapped-link"
              data-wrapped-link=""
              data-state={wrapped}
              className={`tf-btn tf-btn-sm inline-flex items-center gap-1.5 !px-2.5 ${wrapped === 'finished' ? 'tf-btn-primary' : 'tf-btn-quiet'}`}
            >
              <Sparkles className="h-4 w-4" aria-hidden />
              <span className="max-sm:sr-only">Wrapped</span>
            </a>
          )}
          {wrapped === 'finished' && (
            <a
              href={path('/replay')}
              target="_blank"
              rel="noopener"
              title="Auction replay: the whole auction played back"
              data-testid="replay-link"
              data-replay-link=""
              className="tf-btn tf-btn-quiet tf-btn-sm inline-flex items-center gap-1.5 !px-2.5"
            >
              <History className="h-4 w-4" aria-hidden />
              <span className="max-sm:sr-only">Replay</span>
            </a>
          )}
          <button
            type="button"
            onClick={() => setBigScreen(true)}
            title="Big screen: link and QR code of the tournament dashboard"
            aria-label="Big screen"
            data-testid="big-screen-button"
            className="tf-btn tf-btn-quiet tf-btn-sm !px-2"
          >
            <MonitorPlay />
          </button>
          <a
            href={path('/admin/soundboard')}
            target="_blank"
            rel="noopener"
            title="Soundboard"
            aria-label="Soundboard"
            data-testid="soundboard-link"
            className="tf-btn tf-btn-quiet tf-btn-sm !px-2"
          >
            <AudioLines />
          </a>
        </>,
        slot,
      )}
      <BigScreenDialog open={bigScreen} onClose={() => setBigScreen(false)} />
    </>
  );
};

/**
 * The tournament dashboard for the venue's big screen (`/t/:slug/live`, no sign-in: the auction,
 * the draws and the matches): copy, share, open, or scan the QR code from the screen's computer.
 */
export const BigScreenDialog: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { success, error } = useToast();
  const path = useTournamentPath();
  const url = typeof window === 'undefined' ? path('/live') : `${window.location.origin}${path('/live')}`;
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  const copy = () =>
    navigator.clipboard
      .writeText(url)
      .then(() => success('Link copied', 'Open it on the big-screen computer.'))
      .catch(() => error('Copy failed', 'Select the link and copy it by hand.'));
  return (
    <Modal isOpen={open} onClose={onClose} title="Big screen link" maxWidth="lg">
      <div className="flex flex-col sm:flex-row gap-4 items-start" data-testid="big-screen-link">
        <div className="shrink-0 rounded-card-sm overflow-hidden border border-line">
          <QrCode value={url} size={176} title="Big screen link QR code" />
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <input readOnly value={url} onFocus={e => e.currentTarget.select()} className="tf-input w-full font-mono text-xs" aria-label="Big screen link" data-testid="big-screen-url" />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="primary" onClick={copy}>
              <Copy className="w-4 h-4" />
              Copy
            </Button>
            {canShare && (
              <Button size="sm" variant="secondary" onClick={() => navigator.share({ title: 'Tournament dashboard', url }).catch(() => {})}>
                <Share2 className="w-4 h-4" />
                Share
              </Button>
            )}
            <a href={url} target="_blank" rel="noopener" className="tf-btn tf-btn-quiet tf-btn-sm inline-flex items-center gap-1.5">
              <ExternalLink className="w-4 h-4" />
              Open
            </a>
          </div>
          <p className="text-xs text-muted">
            The tournament dashboard: the auction, the draws and the matches, live. No sign-in, safe to show anyone. Open it on the
            big-screen computer and make it full screen
            (F11, or Ctrl+Cmd+F on a Mac). Click the page once so the narrator and sounds can play.
          </p>
        </div>
      </div>
    </Modal>
  );
};
