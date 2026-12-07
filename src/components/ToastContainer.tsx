import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { ToastMessage } from '../types/grabbit';
import { SpringButton, SpringPresenceBox } from './SpringControls';

interface ToastContainerProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export const ToastContainer: React.FC<ToastContainerProps> = React.memo(({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed top-[54px] right-6 z-50 flex w-[320px] flex-col gap-2"
    >
      {toasts.map((toast) => {
        const icon =
          toast.tone === 'success' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#34D399]" />
          ) : toast.tone === 'warn' ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#FBBF24]" />
          ) : toast.tone === 'danger' ? (
            <XCircle className="h-4 w-4 shrink-0 text-[#F87171]" />
          ) : (
            <Info className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          );

        return (
          <SpringPresenceBox
            key={toast.id}
            initialScale={0.95}
            initialY={-8}
            settleSeconds={0.42}
            damping={0.72}
            className="pointer-events-auto"
          >
            <div
              role="status"
              className="grabbit-card-elevated flex items-start justify-between gap-2.5 rounded-xl px-3.5 py-2.5"
            >
              <div className="flex min-w-0 items-start gap-2.5">
                <div className="mt-0.5">{icon}</div>
                <div className="min-w-0">
                  <p className="type-strong text-[var(--text)]">{toast.title}</p>
                  {toast.detail && (
                    <p className="type-xs mt-0.5 truncate text-[var(--text-3)]" title={toast.detail}>
                      {toast.detail}
                    </p>
                  )}
                </div>
              </div>
              <SpringButton
                type="button"
                onClick={() => onDismiss(toast.id)}
                aria-label="Dismiss notification"
                className="rounded-md p-1 text-[var(--text-3)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
              >
                <X className="h-3.5 w-3.5" />
              </SpringButton>
            </div>
          </SpringPresenceBox>
        );
      })}
    </div>
  );
});
ToastContainer.displayName = 'ToastContainer';
