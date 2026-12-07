import React, { useRef } from 'react';
import { useSpringEffect } from '../hooks/useSprings';
import type { JobStatus } from '../types/grabbit';
import { SPRING_PRESETS } from '../utils/springs';

interface ProgressBarProps {
  progress: number;
  status: JobStatus;
  variant?: 'queue' | 'compare';
  tone?: 'auto' | 'source' | 'output';
}

export const ProgressBar: React.FC<ProgressBarProps> = React.memo(({
  progress,
  status,
  variant = 'queue',
  tone = 'auto',
}) => {
  const clamped = Math.max(0, Math.min(100, progress));
  const initialRatio = (clamped / 100).toFixed(4);
  const heightClass = variant === 'compare' ? 'h-2' : 'h-1.5';
  const fillRef = useRef<HTMLDivElement>(null);

  useSpringEffect(
    clamped,
    SPRING_PRESETS.progress,
    (val) => {
      if (fillRef.current) {
        const ratio = Math.max(0, Math.min(1, val / 100));
        fillRef.current.style.transform = `scaleX(${ratio.toFixed(4)})`;
      }
    },
    clamped
  );

  let fillClass = 'progress-fill-active';
  if (tone === 'source') {
    fillClass = 'bg-[var(--text-3)]/45';
  } else if (tone === 'output') {
    fillClass = 'progress-fill-complete';
  } else if (status === 'waiting') {
    fillClass = 'bg-[var(--text-3)]/35';
  } else if (status === 'paused') {
    fillClass = 'progress-fill-paused';
  } else if (status === 'completed') {
    fillClass = 'progress-fill-complete';
  } else if (status === 'cancelled' || status === 'error') {
    fillClass = 'bg-[#F87171]';
  }

  return (
    <div
      className={`relative w-full overflow-hidden rounded-full bg-[var(--surface-3)] ${heightClass}`}
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        ref={fillRef}
        className={`relative h-full w-full rounded-full will-change-transform ${fillClass}`}
        style={{ transform: `scaleX(${initialRatio})`, transformOrigin: 'left center' }}
      />
    </div>
  );
});
ProgressBar.displayName = 'ProgressBar';
