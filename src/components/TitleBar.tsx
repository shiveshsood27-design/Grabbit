import React from 'react';
import { Minus, Square, X } from 'lucide-react';
import { APP_ICON, APP_NAME } from '../config/brand';
import { backendBridge, getTauriCurrentWindow } from '../services/backendBridge';
import type { ViewId } from '../types/grabbit';
import { SpringButton } from './SpringControls';

interface TitleBarProps {
  activeView: ViewId;
  onNotify: (title: string, detail?: string) => void;
}

const VIEW_LABELS: Record<ViewId, string> = {
  grab: 'Grab',
  mux: 'Mux',
  pixel: 'Pixel',
  downloads: 'Downloads',
  settings: 'Settings',
};

export const TitleBar: React.FC<TitleBarProps> = React.memo(({ activeView, onNotify }) => {
  const handleMinimize = async () => {
    const tauriWin = backendBridge.isTauri() ? getTauriCurrentWindow() : null;
    if (tauriWin) {
      try {
        await tauriWin.minimize();
        return;
      } catch {
        // Fall through to notification
      }
    }
    onNotify('Window minimize', 'Native minimize runs inside the Windows desktop app.');
  };

  const handleMaximize = async () => {
    const tauriWin = backendBridge.isTauri() ? getTauriCurrentWindow() : null;
    if (tauriWin) {
      try {
        await tauriWin.toggleMaximize();
        return;
      } catch {
        // Fall through
      }
    }
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    } else {
      await document.documentElement.requestFullscreen?.().catch(() => {
        onNotify('Maximize', 'Browser fullscreen blocked or unavailable.');
      });
    }
  };

  const handleClose = async () => {
    const tauriWin = backendBridge.isTauri() ? getTauriCurrentWindow() : null;
    if (tauriWin) {
      try {
        await tauriWin.close();
        return;
      } catch {
        // Fall through
      }
    }
    onNotify(`${APP_NAME} Desktop`, 'Close the browser tab or run `cargo tauri dev` for native window controls.');
  };

  return (
    <header
      data-tauri-drag-region
      data-testid="window-titlebar"
      className="grabbit-chrome relative z-20 flex h-[38px] shrink-0 items-center justify-between gap-4 border-b border-[var(--line)] px-4"
    >
      <div className="flex min-w-0 items-center gap-2 text-[var(--text-3)]">
        <APP_ICON size={18} />
        <span className="type-xs font-medium text-[var(--text-2)]">{APP_NAME}</span>
        <span aria-hidden="true">/</span>
        <span className="type-xs truncate text-[var(--text-3)]">{VIEW_LABELS[activeView]}</span>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <SpringButton
          type="button"
          hoverLiftPx={1}
          onClick={handleMinimize}
          aria-label="Minimize window"
          className="flex h-6 w-7 items-center justify-center rounded-lg text-[var(--text-3)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
        >
          <Minus className="h-3.5 w-3.5" />
        </SpringButton>
        <SpringButton
          type="button"
          hoverLiftPx={1}
          onClick={handleMaximize}
          aria-label="Maximize window"
          className="flex h-6 w-7 items-center justify-center rounded-lg text-[var(--text-3)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
        >
          <Square className="h-3 w-3" />
        </SpringButton>
        <SpringButton
          type="button"
          hoverLiftPx={1}
          onClick={handleClose}
          aria-label="Close window"
          className="flex h-6 w-7 items-center justify-center rounded-lg text-[var(--text-3)] hover:bg-[#FF453A]/20 hover:text-[#FF453A]"
        >
          <X className="h-3.5 w-3.5" />
        </SpringButton>
      </div>
    </header>
  );
});
TitleBar.displayName = 'TitleBar';
