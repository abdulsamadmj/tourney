import React, { createContext, useContext, useState, useCallback, useMemo } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';

export type ToastType = 'success' | 'error' | 'info';

interface Toast {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
}

interface ToastContextType {
  toast: (title: string, message?: string, type?: ToastType) => void;
  success: (title: string, message?: string) => void;
  error: (title: string, message?: string) => void;
  info: (title: string, message?: string) => void;
}

const ToastContext = createContext<ToastContextType | undefined>(undefined);

const TONE: Record<ToastType, { slab: string; label: string; text: string }> = {
  success: { slab: 'var(--good)', label: 'Done', text: 'text-good' },
  error: { slab: 'var(--bad)', label: 'Error', text: 'text-bad' },
  info: { slab: 'var(--muted)', label: 'Note', text: 'text-muted' },
};

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const reduce = useReducedMotion();

  const removeToast = useCallback((id: string) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const toast = useCallback(
    (title: string, message?: string, type: ToastType = 'info') => {
      const id = `${Date.now()}-${Math.random()}`;
      setToasts(prev => [...prev.slice(-3), { id, title, message, type }]);
      setTimeout(() => removeToast(id), 4500);
    },
    [removeToast]
  );

  const value = useMemo<ToastContextType>(
    () => ({
      toast,
      success: (title, message) => toast(title, message, 'success'),
      error: (title, message) => toast(title, message, 'error'),
      info: (title, message) => toast(title, message, 'info'),
    }),
    [toast]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="fixed top-3 sm:top-auto sm:bottom-4 right-4 left-4 sm:left-auto z-[80] flex flex-col items-stretch sm:items-end gap-2 pointer-events-none"
        aria-live="polite"
      >
        <AnimatePresence initial={false}>
          {toasts.map(t => {
            const tone = TONE[t.type];
            return (
              <motion.div
                key={t.id}
                layout={!reduce}
                role={t.type === 'error' ? 'alert' : 'status'}
                className="tf-panel pointer-events-auto w-full sm:w-[360px] flex items-start gap-3 py-3 pl-4 pr-2"
                style={{ '--tf-slab': tone.slab, '--tf-panel-slab': '4px', boxShadow: 'var(--shadow)' } as React.CSSProperties}
                initial={{ opacity: 0, x: reduce ? 0 : 24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: reduce ? 0 : 24, transition: { duration: 0.12 } }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              >
                <div className="flex-1 min-w-0">
                  <p className={`tf-label !text-[10px] ${tone.text}`}>{tone.label}</p>
                  <p className="text-sm font-semibold text-ink mt-1 leading-snug">{t.title}</p>
                  {t.message && <p className="text-xs text-muted mt-0.5 leading-relaxed">{t.message}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => removeToast(t.id)}
                  aria-label="Dismiss"
                  className="tf-btn tf-btn-quiet tf-btn-sm !px-2 shrink-0"
                >
                  <X />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
};

export const useToast = () => {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used within ToastProvider');
  return context;
};
