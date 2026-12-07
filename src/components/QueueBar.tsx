import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Download,
  Film,
  Image as ImageIcon,
  Pause,
  Play,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import {
  useDeleteExitSpring,
  useFlipListSprings,
  useInteractiveSpring,
} from '../hooks/useSprings';
import { useQueueJobs } from '../services/queueStore';
import type { QueueJob } from '../types/grabbit';
import { formatEta } from '../utils/mediaLogic';
import { SPRING_PRESETS, springEngine } from '../utils/springs';
import { ProgressBar } from './ProgressBar';
import { SpringButton, SpringPresenceBox } from './SpringControls';

interface QueueBarProps {
  onSelectJob: (jobId: string) => void;
  onTogglePause: (jobId: string) => void;
  onRetryJob: (jobId: string) => void;
  onCancelOrRemove: (jobId: string) => void;
  onTriggerDeleteWave: () => void;
  onCancelAll: () => void;
  onClearDone: () => void;
}

const QueueJobCard: React.FC<{
  job: QueueJob;
  isDeleting: boolean;
  registerRow: (id: string) => (el: HTMLElement | null) => void;
  onFinishExit: (jobId: string) => void;
  onSelect: (jobId: string) => void;
  onTogglePause: (jobId: string) => void;
  onRetry: (jobId: string) => void;
  onRequestRemove: (job: QueueJob) => void;
}> = React.memo(({
  job,
  isDeleting,
  registerRow,
  onFinishExit,
  onSelect,
  onTogglePause,
  onRetry,
  onRequestRemove,
}) => {
  const typeBadge =
    job.type === 'download'
      ? { label: 'GRAB', cls: 'bg-sky-500/15 text-sky-400', Icon: Download }
      : job.type === 'compress'
      ? { label: 'MUX', cls: 'bg-purple-500/15 text-purple-400', Icon: Film }
      : { label: 'PIXEL', cls: 'bg-teal-500/15 text-teal-400', Icon: ImageIcon };

  const Icon = typeBadge.Icon;
  const isCancellable =
    job.status === 'running' || job.status === 'paused' || job.status === 'waiting';
  const isFailed = job.status === 'error';

  const statusLabel =
    job.status === 'waiting'
      ? 'Waiting'
      : job.status === 'running'
      ? 'Working'
      : job.status === 'paused'
      ? 'Paused'
      : job.status === 'completed'
      ? 'Done'
      : job.status === 'cancelled'
      ? 'Cancelled'
      : 'Failed';

  const statusToneClass =
    job.status === 'completed'
      ? 'text-[var(--ok-color)]'
      : isFailed
      ? 'text-[#F87171]'
      : job.status === 'running'
      ? 'text-[var(--accent)]'
      : 'text-[var(--text-3)]';

  const { bind } = useInteractiveSpring<HTMLDivElement>({ hoverLiftPx: 2, hoverScale: 1.015 });
  const exitWrapRef = useRef<HTMLDivElement | null>(null);
  useDeleteExitSpring(exitWrapRef, isDeleting, job.id, onFinishExit);

  return (
    <div
      ref={(node) => {
        exitWrapRef.current = node;
        registerRow(job.id)(node);
      }}
      className="shrink-0 will-change-transform"
    >
      <SpringPresenceBox
        initialScale={0.95}
        initialY={6}
        settleSeconds={0.42}
        damping={0.72}
        className="shrink-0"
      >
        <div
          ref={bind.ref}
          onPointerEnter={bind.onPointerEnter}
          onPointerLeave={bind.onPointerLeave}
          onPointerDown={bind.onPointerDown}
          onPointerUp={bind.onPointerUp}
          onPointerCancel={bind.onPointerCancel}
          role="button"
          tabIndex={0}
          data-testid="queue-job-card"
          data-status={job.status}
          onClick={() => onSelect(job.id)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelect(job.id);
            }
          }}
          aria-label={`Inspect logs for ${job.title}`}
          className={`flex h-[112px] w-[308px] shrink-0 cursor-pointer flex-col justify-between rounded-[12px] border bg-[var(--surface-2)] p-2.5 text-left shadow-[var(--card-highlight)] hover:border-[var(--line-2)] ${
            isDeleting
              ? 'border-[#FF453A]/80 bg-[#FF453A]/12'
              : isFailed
              ? 'border-[#FF453A]/45'
              : job.justCompleted
              ? 'border-[#30D158]/60 shadow-[0_0_18px_-4px_rgba(48,209,88,0.35)]'
              : 'border-[var(--line)]'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="relative h-9 w-9 shrink-0 overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--surface-3)]">
                {job.thumbnailUrl ? (
                  <img
                    src={job.thumbnailUrl}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover opacity-80"
                  />
                ) : null}
                <div className="absolute inset-0 flex items-center justify-center bg-black/35">
                  <Icon className="h-4 w-4 text-white" />
                </div>
              </div>

              <div className="min-w-0">
                <p className="type-sm-med truncate text-[var(--text)]" title={job.title}>
                  {job.title}
                </p>
                <div className="mt-0.5 flex items-center gap-1.5">
                  <span
                    className={`rounded-lg px-1.5 py-0.2 text-[9px] font-bold tracking-wider ${typeBadge.cls}`}
                  >
                    {typeBadge.label}
                  </span>
                  <span className="type-xs truncate text-[var(--text-3)]">{job.subtitle}</span>
                </div>
              </div>
            </div>

            <div
              className="flex shrink-0 items-center gap-1"
              onPointerDown={(e) => e.stopPropagation()}
            >
              {isFailed && (
                <SpringButton
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRetry(job.id);
                  }}
                  aria-label={`Retry ${job.title}`}
                  title="Retry job"
                  className="flex h-6 items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface-3)] px-1.5 text-[11px] font-medium text-[var(--text)] hover:border-[var(--accent-border)] hover:text-[var(--accent)]"
                >
                  <RotateCw className="h-3 w-3" />
                  <span>Retry</span>
                </SpringButton>
              )}
              {(job.status === 'running' || job.status === 'paused') && (
                <SpringButton
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onTogglePause(job.id);
                  }}
                  aria-label={job.status === 'paused' ? `Resume ${job.title}` : `Pause ${job.title}`}
                  className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--text-3)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
                >
                  {job.status === 'paused' ? (
                    <Play className="h-3.5 w-3.5" />
                  ) : (
                    <Pause className="h-3.5 w-3.5" />
                  )}
                </SpringButton>
              )}
              <SpringButton
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRequestRemove(job);
                }}
                aria-label={isCancellable ? `Cancel ${job.title}` : `Remove ${job.title}`}
                className="flex h-6 w-6 items-center justify-center rounded-lg text-[var(--text-3)] hover:bg-[#F87171]/15 hover:text-[#F87171]"
              >
                {isCancellable ? <X className="h-3.5 w-3.5" /> : <Trash2 className="h-3.5 w-3.5" />}
              </SpringButton>
            </div>
          </div>

          <div className="space-y-1">
            {isFailed && job.errorReason ? (
              <p className="type-xs truncate text-[#F87171]" title={job.errorReason}>
                {job.errorReason}
              </p>
            ) : (
              <ProgressBar progress={job.progress} status={job.status} variant="queue" />
            )}
            <div className="flex items-center justify-between text-[var(--text-3)]">
              <span className={`type-num ${statusToneClass}`}>
                {statusLabel} · {Math.round(job.progress)}%
              </span>
              <span className="type-num">
                {job.status === 'waiting'
                  ? 'Waiting'
                  : job.status === 'completed'
                  ? 'Saved'
                  : job.status === 'paused'
                  ? 'Paused'
                  : job.status === 'cancelled'
                  ? 'Cancelled'
                  : isFailed
                  ? 'Failed'
                  : `${job.speed} · ${formatEta(job.etaSeconds)}`}
              </span>
            </div>
          </div>
        </div>
      </SpringPresenceBox>
    </div>
  );
});
QueueJobCard.displayName = 'QueueJobCard';

export const QueueBar: React.FC<QueueBarProps> = React.memo(({
  onSelectJob,
  onTogglePause,
  onRetryJob,
  onCancelOrRemove,
  onTriggerDeleteWave,
  onCancelAll,
  onClearDone,
}) => {
  const jobs = useQueueJobs();
  const { workingCount, waitingCount, activeOrWaitingCount, completedCount, finishedCount, jobIds } =
    useMemo(() => {
      let working = 0;
      let waiting = 0;
      let activeOrWaiting = 0;
      let completed = 0;
      let finished = 0;
      const ids: string[] = [];
      for (const j of jobs) {
        ids.push(j.id);
        if (j.status === 'running') {
          working += 1;
          activeOrWaiting += 1;
        } else if (j.status === 'waiting') {
          waiting += 1;
          activeOrWaiting += 1;
        } else if (j.status === 'paused') {
          activeOrWaiting += 1;
        } else if (j.status === 'completed') {
          completed += 1;
          finished += 1;
        } else if (j.status === 'cancelled' || j.status === 'error') {
          finished += 1;
        }
      }
      return {
        workingCount: working,
        waitingCount: waiting,
        activeOrWaitingCount: activeOrWaiting,
        completedCount: completed,
        finishedCount: finished,
        jobIds: ids,
      };
    }, [jobs]);
  const isExpanded = jobs.length > 0;

  const [renderTrack, setRenderTrack] = useState(isExpanded);
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());
  const dockRef = useRef<HTMLElement>(null);
  const widthTrackRef = useRef<HTMLDivElement>(null);
  const heightIdRef = useRef<number | null>(null);
  const widthIdRef = useRef<number | null>(null);
  const delayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const collapseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { registerRow } = useFlipListSprings(jobIds);

  useEffect(() => {
    setDeletingIds((prev) => {
      if (prev.size === 0) return prev;
      const validIds = new Set(jobs.map((j) => j.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [jobs]);

  useLayoutEffect(() => {
    const hId = springEngine.register(
      isExpanded ? 176 : 42,
      SPRING_PRESETS.queueHeight,
      (val) => {
        if (dockRef.current) {
          dockRef.current.style.height = `${Math.max(42, val).toFixed(2)}px`;
        }
      }
    );
    const wId = springEngine.register(
      isExpanded ? 100 : 74,
      SPRING_PRESETS.queueWidth,
      (val) => {
        if (widthTrackRef.current) {
          widthTrackRef.current.style.width = `${Math.min(100, Math.max(60, val)).toFixed(2)}%`;
          widthTrackRef.current.style.opacity = Math.min(1, Math.max(0, (val - 74) / 22)).toFixed(3);
        }
      }
    );
    heightIdRef.current = hId;
    widthIdRef.current = wId;
    return () => {
      if (delayTimerRef.current) clearTimeout(delayTimerRef.current);
      if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current);
      springEngine.unregister(hId);
      springEngine.unregister(wId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (delayTimerRef.current) clearTimeout(delayTimerRef.current);
    if (collapseTimerRef.current) clearTimeout(collapseTimerRef.current);

    const hId = heightIdRef.current;
    const wId = widthIdRef.current;
    if (hId === null || wId === null) return;

    if (isExpanded) {
      setRenderTrack(true);
      springEngine.setTarget(wId, 100, SPRING_PRESETS.queueWidth);
      delayTimerRef.current = setTimeout(() => {
        springEngine.setTarget(hId, 176, SPRING_PRESETS.queueHeight);
      }, 50);
    } else {
      springEngine.setTarget(hId, 42, { settleSeconds: 0.34, damping: 1.0 });
      delayTimerRef.current = setTimeout(() => {
        springEngine.setTarget(wId, 74, { settleSeconds: 0.28, damping: 1.0 });
        collapseTimerRef.current = setTimeout(() => setRenderTrack(false), 260);
      }, 60);
    }
  }, [isExpanded]);

  const handleRequestJobRemove = useCallback(
    (job: QueueJob) => {
      const isCancellable =
        job.status === 'running' || job.status === 'paused' || job.status === 'waiting';
      onTriggerDeleteWave();
      if (isCancellable) {
        onCancelOrRemove(job.id);
      } else {
        setDeletingIds((prev) => new Set(prev).add(job.id));
      }
    },
    [onCancelOrRemove, onTriggerDeleteWave]
  );

  const handleFinishExit = useCallback(
    (jobId: string) => {
      setDeletingIds((prev) => {
        const next = new Set(prev);
        next.delete(jobId);
        return next;
      });
      onCancelOrRemove(jobId);
    },
    [onCancelOrRemove]
  );

  return (
    <section
      ref={dockRef}
      aria-label="Job queue"
      data-testid="queue-bar"
      data-expanded={isExpanded ? 'true' : 'false'}
      style={{ height: isExpanded ? '176px' : '42px' }}
      className={`grabbit-chrome relative z-10 flex shrink-0 flex-col overflow-hidden border-t border-[var(--line)] ${
        workingCount > 0 ? 'shadow-[inset_0_1px_0_rgba(10,132,255,0.45)]' : ''
      }`}
    >
      {/* Header Row (42px) */}
      <div className="mx-auto flex h-[42px] w-full max-w-[1060px] shrink-0 items-center justify-between gap-3 px-6">
        <div className="flex min-w-0 items-center gap-2.5">
          <Activity
            className={`h-4 w-4 shrink-0 ${
              workingCount > 0 ? 'text-[var(--accent)]' : 'text-[var(--text-3)]'
            }`}
          />
          <span className="type-strong text-[var(--text)]">Queue</span>
          <span className="type-num rounded-lg border border-[var(--line)] bg-[var(--surface-3)] px-2 py-0.2 text-[11px] text-[var(--text-2)]">
            {jobs.length}
          </span>
          <span data-testid="queue-summary" className="type-xs truncate text-[var(--text-2)]">
            {jobs.length === 0
              ? 'Ready for tasks'
              : `${completedCount} of ${jobs.length} done${
                  workingCount > 0 ? ` · ${workingCount} working` : ''
                }${waitingCount > 0 ? ` · ${waitingCount} waiting` : ''}`}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {activeOrWaitingCount > 0 && (
            <SpringButton
              type="button"
              onClick={() => {
                onTriggerDeleteWave();
                onCancelAll();
              }}
              title="Cancel all active and waiting jobs"
              className="seg-btn type-xs h-7 px-2.5 hover:border-[#F87171]/40 hover:text-[#F87171]"
            >
              Cancel all
            </SpringButton>
          )}
          <SpringButton
            type="button"
            disabled={finishedCount === 0}
            title={
              finishedCount === 0 ? 'No finished tasks to clear' : 'Remove finished tasks from queue'
            }
            onClick={() => {
              onTriggerDeleteWave();
              onClearDone();
            }}
            className="seg-btn type-xs h-7 px-2.5"
          >
            Clear done
          </SpringButton>
        </div>
      </div>

      {/* Cards Area */}
      {renderTrack && (
        <div className="mx-auto flex h-[134px] w-full max-w-[1060px] justify-start overflow-hidden px-6">
          <div
            ref={widthTrackRef}
            className="grabbit-scroll flex h-[134px] items-center gap-3 overflow-x-auto pb-3"
          >
            {jobs.map((job) => (
              <QueueJobCard
                key={job.id}
                job={job}
                isDeleting={deletingIds.has(job.id)}
                registerRow={registerRow}
                onFinishExit={handleFinishExit}
                onSelect={onSelectJob}
                onTogglePause={onTogglePause}
                onRetry={onRetryJob}
                onRequestRemove={handleRequestJobRemove}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
});
QueueBar.displayName = 'QueueBar';
