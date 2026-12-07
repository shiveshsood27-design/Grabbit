import React, { useEffect, useRef, useState } from 'react';
import { FolderOpen, Save, X } from 'lucide-react';
import { useStagedOpenSpring } from '../hooks/useSprings';
import { triggerBrowserDownload } from '../services/backendBridge';
import type { PendingSavePrompt } from '../types/grabbit';
import { FOLDER_PRESETS, joinPlatformPath, sanitizeFilename } from '../utils/mediaLogic';
import { SpringButton, SpringDropdown } from './SpringControls';

interface SaveDialogModalProps {
  prompt: PendingSavePrompt | null;
}

export const SaveDialogModal: React.FC<SaveDialogModalProps> = ({ prompt }) => {
  const [folder, setFolder] = useState('');
  const [filename, setFilename] = useState('');
  const lastPromptRef = useRef<PendingSavePrompt | null>(prompt);
  if (prompt) lastPromptRef.current = prompt;

  const { rendered, outerRef, contentRef } = useStagedOpenSpring(Boolean(prompt), {
    openSettle: 0.42,
    closeSettle: 0.28,
  });

  useEffect(() => {
    if (prompt) {
      setFolder(prompt.defaultFolder);
      setFilename(prompt.suggestedFilename);
    }
  }, [prompt]);

  const activePrompt = prompt ?? lastPromptRef.current;
  if (!rendered || !activePrompt) return null;

  const folderOptions = Array.from(new Set([activePrompt.defaultFolder, ...FOLDER_PRESETS])).map(
    (p) => ({ value: p, label: p })
  );
  const currentFolder = folderOptions.some((o) => o.value === folder)
    ? folder
    : folderOptions[0].value;
  const safeFilename = filename.trim()
    ? sanitizeFilename(filename.trim())
    : activePrompt.suggestedFilename;
  const fullPath = joinPlatformPath(currentFolder, safeFilename);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--modal-backdrop)] p-4"
      onClick={activePrompt.onCancel}
    >
      <div
        ref={outerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Save output file"
        onClick={(e) => e.stopPropagation()}
        className="grabbit-card-elevated w-full max-w-[480px] overflow-visible p-5"
      >
        <div ref={contentRef}>
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Save className="h-4 w-4 text-[var(--accent)]" />
              <h2 className="type-h2 text-[var(--text)]">Save As</h2>
            </div>
            <SpringButton
              type="button"
              onClick={activePrompt.onCancel}
              aria-label="Cancel save"
              className="rounded-lg p-1 text-[var(--text-3)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
            >
              <X className="h-4 w-4" />
            </SpringButton>
          </div>

          <div className="space-y-3.5">
            <div>
              <span className="type-eyebrow mb-1.5 block text-[var(--text-3)]">Save Folder</span>
              <div className="flex items-center gap-2">
                <div className="flex-1">
                  <SpringDropdown
                    id="save-folder-select"
                    ariaLabel="Save folder"
                    value={currentFolder}
                    options={folderOptions}
                    onChange={setFolder}
                  />
                </div>
                <FolderOpen className="h-4 w-4 shrink-0 text-[var(--text-3)]" />
              </div>
            </div>

            <div>
              <label
                htmlFor="save-filename-input"
                className="type-eyebrow mb-1.5 block text-[var(--text-3)]"
              >
                File Name ({activePrompt.format})
              </label>
              <input
                id="save-filename-input"
                type="text"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                className="grabbit-input type-num h-9 w-full px-3"
              />
            </div>

            <p className="type-num truncate text-[11px] text-[var(--text-3)]" title={fullPath}>
              Destination: {fullPath}
            </p>
          </div>

          <div className="mt-5 flex items-center justify-end gap-2 border-t border-[var(--line)] pt-4">
            <SpringButton
              type="button"
              onClick={activePrompt.onCancel}
              className="seg-btn type-sm-med h-9 px-4"
            >
              Cancel
            </SpringButton>
            <SpringButton
              type="button"
              disabled={!filename.trim()}
              onClick={() => {
                const payload = activePrompt.downloadBlobUrl || activePrompt.previewDataUrl;
                if (payload) {
                  triggerBrowserDownload(payload, safeFilename);
                }
                activePrompt.onConfirm(fullPath);
              }}
              className="grabbit-btn-accent type-strong h-9 rounded-lg px-4"
            >
              Save file
            </SpringButton>
          </div>
        </div>
      </div>
    </div>
  );
};
