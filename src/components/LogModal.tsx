import React, { useEffect, useRef } from 'react';
import { Download, Film, Image as ImageIcon, Pause, Play, RotateCw, X } from 'lucide-react';
import { useStagedOpenSpring } from '../hooks/useSprings';
import { useQueueJobById } from '../services/queueStore';
import type { QueueJob } from '../types/grabbit';
import { formatEta } from '../utils/mediaLogic';
import { springScrollTo } from '../utils/springs';
import { SpringButton } from './SpringControls';

interface LogModalProps {
  jobId: string | null;
  onClose: () => void;
  onTogglePause: (jobId: string) => void;
  onRetryJob: (jobId: string) => void;
  onCancel: (jobId: string) => void;
}

export const LogModal: React.FC<LogModalProps> = React.memo(({
  jobId,
  onClose,
  onTogglePause,
  onRetryJob,
  onCancel,
}) => {
  const job = useQueueJobById(jobId);
  const scrollRef = useRef<HTMLDivElement>(null);
  const lastJobRef = useRef<QueueJob | null>(job);
  if (job) lastJobRef.current = job;

  const displayJob = job ?? lastJobRef.current;
  const { rendered, outerRef, contentRef } = useStagedOpenSpring(Boolean(job), {
    openSettle: 0.42,
    closeSettle: 0.28,
  });

  useEffect(() => {
    if (scrollRef.current) {
      return springScrollTo(scrollRef.current, { top: scrollRef.current.scrollHeight }, 0.34);
    }
  }, [job?.logs.length]);

  if (!rendered || !displayJob) return null;

  const badge =
    displayJob.type === 'download'
      ? { label: 'GRAB', cls: 'bg-sky-500/15 text-sky-400', Icon: Download }
      : displayJob.type === 'compress'
      ? { label: 'MUX', cls: 'bg-purple-500/15 text-purple-400', Icon: Film }
      : { label: 'PIXEL', cls: 'bg-teal-500/15 text-teal-400', Icon: ImageIcon };
  const Icon = badge.Icon;
  const isActive =
    displayJob.status === 'running' ||
    displayJob.status === 'paused' ||
    displayJob.status === 'waiting';
  const isFailed = displayJob.status === 'error';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--modal-backdrop)] p-4"
      onClick={onClose}
    >
      <div
        ref={outerRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Process logs for ${displayJob.title}`}
        onClick={(e) => e.stopPropagation()}
        className="grabbit-card-elevated flex max-h-[82vh] w-full max-w-[720px] flex-col overflow-hidden"
      >
        <div ref={contentRef} className="flex max-h-[82vh] flex-col overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] px-5 py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--surface-3)]">
                {displayJob.thumbnailUrl && (
                  <img
                    src={displayJob.thumbnailUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover opacity-80"
                  />
                )}
                <div className="absolute inset-0 flex items-center justify-center bg-black/35">
                  <Icon className="h-4 w-4 text-white" />
                </div>
              </div>
              <div className="min-w-0">
                <h2 className="type-h2 truncate text-[var(--text)]">{displayJob.title}</h2>
                <div className="mt-0.5 flex items-center gap-2">
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${badge.cls}`}>
                    {badge.label}
                  </span>
                  <span className="type-xs truncate text-[var(--text-3)]">{displayJob.outputPath}</span>
                </div>
              </div>
            </div>

            <SpringButton
              type="button"
              onClick={onClose}
              aria-label="Close log modal"
              className="rounded-lg p-1.5 text-[var(--text-3)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]"
            >
              <X className="h-4 w-4" />
            </SpringButton>
          </div>

          {/* Monospace Streaming Logs */}
          <div
            ref={scrollRef}
            className="grabbit-scroll selectable flex-1 space-y-1.5 overflow-y-auto bg-[var(--bg)] p-4 font-mono text-[11.5px] leading-relaxed"
          >
            {displayJob.logs.map((entry) => {
              const colorClass =
                entry.severity === 'command'
                  ? 'text-indigo-400'
                  : entry.severity === 'success'
                  ? 'text-[#34D399]'
                  : entry.severity === 'warn'
                  ? 'text-[#FBBF24]'
                  : entry.severity === 'error'
                  ? 'text-[#F87171]'
                  : 'text-[var(--text-2)]';

              return (
                <div key={entry.id} className="flex gap-2.5 break-all">
                  <span className="shrink-0 text-[var(--text-4)] tabular-nums">
                    {entry.timestamp}
                  </span>
                  <span className={colorClass}>{entry.text}</span>
                </div>
              );
            })}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between gap-4 border-t border-[var(--line)] px-5 py-3">
            <div className="flex items-center gap-2">
              {isFailed && (
                <SpringButton
                  type="button"
                  onClick={() => onRetryJob(displayJob.id)}
                  className="seg-btn type-xs flex h-8 items-center gap-1.5 px-3 text-[var(--accent)]"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  <span>Retry</span>
                </SpringButton>
              )}
              {isActive && (
                <>
                  {(displayJob.status === 'running' || displayJob.status === 'paused') && (
                    <SpringButton
                      type="button"
                      onClick={() => onTogglePause(displayJob.id)}
                      className="seg-btn type-xs flex h-8 items-center gap-1.5 px-3"
                    >
                      {displayJob.status === 'paused' ? (
                        <>
                          <Play className="h-3.5 w-3.5" />
                          <span>Resume</span>
                        </>
                      ) : (
                        <>
                          <Pause className="h-3.5 w-3.5" />
                          <span>Pause</span>
                        </>
                      )}
                    </SpringButton>
                  )}
                  <SpringButton
                    type="button"
                    onClick={() => onCancel(displayJob.id)}
                    className="seg-btn type-xs flex h-8 items-center gap-1.5 px-3 hover:border-[#F87171]/40 hover:text-[#F87171]"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>Cancel</span>
                  </SpringButton>
                </>
              )}
            </div>

            <div className="type-num flex items-center gap-3 text-[var(--text-2)]">
              <span>{Math.round(displayJob.progress)}%</span>
              <span aria-hidden="true">·</span>
              <span>
                {displayJob.status === 'completed'
                  ? 'Done'
                  : displayJob.status === 'waiting'
                  ? 'Waiting'
                  : displayJob.status === 'cancelled'
                  ? 'Cancelled'
                  : isFailed
                  ? 'Failed'
                  : `ETA ${formatEta(displayJob.etaSeconds)}`}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
LogModal.displayName = 'LogModal';
