import { useCallback, useSyncExternalStore } from 'react';
import type { QueueJob, ViewId } from '../types/grabbit';

export interface QueueSummarySnapshot {
  totalCount: number;
  activeJobCount: number;
  grabActiveCount: number;
  muxActiveCount: number;
  pixelActiveCount: number;
  isWorkingJobs: boolean;
  hasRunning: boolean;
  activeViewCounts: Partial<Record<ViewId, number>>;
}

function computeSummary(jobs: QueueJob[]): QueueSummarySnapshot {
  let activeJobCount = 0;
  let grabActiveCount = 0;
  let muxActiveCount = 0;
  let pixelActiveCount = 0;
  let hasRunning = false;

  for (let i = 0; i < jobs.length; i += 1) {
    const j = jobs[i];
    if (j.status === 'running') hasRunning = true;
    if (j.status === 'running' || j.status === 'paused' || j.status === 'waiting') {
      activeJobCount += 1;
      if (j.type === 'download') grabActiveCount += 1;
      else if (j.type === 'compress') muxActiveCount += 1;
      else pixelActiveCount += 1;
    }
  }

  return {
    totalCount: jobs.length,
    activeJobCount,
    grabActiveCount,
    muxActiveCount,
    pixelActiveCount,
    isWorkingJobs: activeJobCount > 0,
    hasRunning,
    activeViewCounts: {
      grab: grabActiveCount,
      mux: muxActiveCount,
      pixel: pixelActiveCount,
    },
  };
}

let jobsState: QueueJob[] = [];
let summaryState: QueueSummarySnapshot = computeSummary(jobsState);
const listeners = new Set<() => void>();

function summaryEquals(a: QueueSummarySnapshot, b: QueueSummarySnapshot): boolean {
  return (
    a.totalCount === b.totalCount &&
    a.activeJobCount === b.activeJobCount &&
    a.grabActiveCount === b.grabActiveCount &&
    a.muxActiveCount === b.muxActiveCount &&
    a.pixelActiveCount === b.pixelActiveCount &&
    a.isWorkingJobs === b.isWorkingJobs &&
    a.hasRunning === b.hasRunning
  );
}

export const queueStore = {
  getJobs(): QueueJob[] {
    return jobsState;
  },

  getSummary(): QueueSummarySnapshot {
    return summaryState;
  },

  setJobs(updater: QueueJob[] | ((prev: QueueJob[]) => QueueJob[])): void {
    const next = typeof updater === 'function' ? updater(jobsState) : updater;
    if (next === jobsState) return;
    jobsState = next;
    const nextSummary = computeSummary(next);
    if (!summaryEquals(summaryState, nextSummary)) {
      summaryState = nextSummary;
    }
    listeners.forEach((listener) => listener());
  },

  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export function useQueueJobs(): QueueJob[] {
  return useSyncExternalStore(queueStore.subscribe, queueStore.getJobs, queueStore.getJobs);
}

export function useQueueSummary(): QueueSummarySnapshot {
  return useSyncExternalStore(
    queueStore.subscribe,
    queueStore.getSummary,
    queueStore.getSummary
  );
}

export function useQueueJobById(jobId: string | null): QueueJob | null {
  const getSnapshot = useCallback((): QueueJob | null => {
    if (!jobId) return null;
    const list = queueStore.getJobs();
    for (let i = 0; i < list.length; i += 1) {
      if (list[i].id === jobId) return list[i];
    }
    return null;
  }, [jobId]);

  return useSyncExternalStore(queueStore.subscribe, getSnapshot, getSnapshot);
}
