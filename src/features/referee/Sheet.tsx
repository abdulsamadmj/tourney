import React, { useEffect } from 'react';
import { X } from 'lucide-react';

/**
 * Bottom sheet for the referee console: slides over the lower part of the screen, within thumb
 * reach, closes on the backdrop, Escape or the close button.
 */
export const Sheet: React.FC<{
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  children: React.ReactNode;
  testId?: string;
}> = ({ open, onClose, title, children, testId }) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-end" role="dialog" aria-modal="true" data-testid={testId}>
      <button type="button" aria-label="Close" className="absolute inset-0 bg-black/55" onClick={onClose} />
      <div className="relative max-h-[86dvh] w-full max-w-xl mx-auto bg-surface border-t border-line rounded-t-[18px] shadow-2xl flex flex-col pb-[env(safe-area-inset-bottom)]">
        <div className="flex items-center gap-3 px-4 pt-3 pb-2 border-b border-line">
          <div className="flex-1 min-w-0 font-semibold text-ink text-base">{title}</div>
          <button type="button" onClick={onClose} className="w-11 h-11 -mr-2 flex items-center justify-center text-muted" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="overflow-y-auto overscroll-contain p-3">{children}</div>
      </div>
    </div>
  );
};

/** Minute stepper: big - / + buttons around the minute. */
export const MinuteStepper: React.FC<{ value: number; onChange: (n: number) => void }> = ({ value, onChange }) => (
  <div className="flex items-center gap-2" data-testid="ref-minute">
    <button type="button" className="w-11 h-11 rounded-full border border-line text-xl text-ink" onClick={() => onChange(Math.max(0, value - 1))} aria-label="One minute earlier">
      −
    </button>
    <span className="font-mono tabular-nums text-xl font-bold text-ink w-14 text-center">{value}'</span>
    <button type="button" className="w-11 h-11 rounded-full border border-line text-xl text-ink" onClick={() => onChange(Math.min(999, value + 1))} aria-label="One minute later">
      +
    </button>
  </div>
);
