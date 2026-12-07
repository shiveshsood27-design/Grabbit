import React, { useEffect, useRef } from 'react';
import { ArrowDown } from 'lucide-react';
import { APP_ICON, APP_NAME, APP_TAGLINE, APP_VERSION } from '../config/brand';
import { springEngine } from '../utils/springs';

interface SplashScreenProps {
  open: boolean;
  appReady: boolean;
  onComplete: () => void;
}

/**
 * True startup boot screen powered by the 1/480s spring engine:
 * - Renders the diffused multi-field ambient glow matching the app workspace
 * - Showcases the modular geometric emblem and Version 1.0 badge
 * - Coalesces DOM mutations per frame for smooth 60fps settling
 */
export const SplashScreen: React.FC<SplashScreenProps> = ({ open, appReady, onComplete }) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const iconWrapRef = useRef<HTMLDivElement>(null);
  const dropStreamRef = useRef<HTMLDivElement>(null);
  const bracketWrapRef = useRef<HTMLDivElement>(null);
  const orbitCircleRef = useRef<SVGCircleElement>(null);
  const titleWrapRef = useRef<HTMLDivElement>(null);
  const completedRef = useRef(false);
  const phaseReadyRef = useRef(false);
  const appReadyRef = useRef(appReady);
  const exitStartedRef = useRef(false);
  const startExitRef = useRef<(() => void) | null>(null);

  appReadyRef.current = appReady;

  useEffect(() => {
    if (!open) return;
    if (appReady && phaseReadyRef.current && !exitStartedRef.current) {
      startExitRef.current?.();
    }
  }, [open, appReady]);

  useEffect(() => {
    if (!open) return;
    completedRef.current = false;
    phaseReadyRef.current = false;
    exitStartedRef.current = false;

    const finish = () => {
      if (completedRef.current) return;
      completedRef.current = true;
      onComplete();
    };

    let overlayOpacity = 1;
    let overlayScale = 1;
    let iconScale = 0.68;
    let iconSqX = 1;
    let iconSqY = 1;
    let iconOpacity = 0;
    let streamY = -36;
    let streamOp = 0;
    let bracketScale = 1.28;
    let bracketOp = 0;
    let ringDash = 264;
    let ringOp = 0;
    let titleY = 14;
    let titleOp = 0;
    let domDirty = false;

    const applyDomNow = () => {
      domDirty = false;
      if (overlayRef.current) {
        overlayRef.current.style.opacity = Math.max(0, Math.min(1, overlayOpacity)).toFixed(3);
        overlayRef.current.style.transform = `scale(${overlayScale.toFixed(4)})`;
      }
      if (iconWrapRef.current) {
        iconWrapRef.current.style.opacity = Math.max(0, Math.min(1, iconOpacity)).toFixed(3);
        iconWrapRef.current.style.transform = `scale(${(iconScale * iconSqX).toFixed(4)}, ${(iconScale * iconSqY).toFixed(4)})`;
      }
      if (dropStreamRef.current) {
        dropStreamRef.current.style.opacity = Math.max(0, Math.min(1, streamOp)).toFixed(3);
        dropStreamRef.current.style.transform = `translate3d(0, ${streamY.toFixed(2)}px, 0)`;
      }
      if (bracketWrapRef.current) {
        bracketWrapRef.current.style.opacity = Math.max(0, Math.min(1, bracketOp)).toFixed(3);
        bracketWrapRef.current.style.transform = `scale(${bracketScale.toFixed(4)})`;
      }
      if (orbitCircleRef.current) {
        orbitCircleRef.current.style.strokeDashoffset = ringDash.toFixed(2);
        orbitCircleRef.current.style.opacity = Math.max(0, Math.min(1, ringOp)).toFixed(3);
      }
      if (titleWrapRef.current) {
        titleWrapRef.current.style.opacity = Math.max(0, Math.min(1, titleOp)).toFixed(3);
        titleWrapRef.current.style.transform = `translate3d(0, ${titleY.toFixed(2)}px, 0)`;
      }
    };

    const scheduleDom = () => {
      if (domDirty) return;
      domDirty = true;
      queueMicrotask(() => {
        if (domDirty) applyDomNow();
      });
    };

    const ids: number[] = [];
    const reg = (init: number, settleSeconds: number, damping: number, fn: (v: number) => void) => {
      const id = springEngine.register(init, { settleSeconds, damping }, (v) => {
        fn(v);
        scheduleDom();
      });
      ids.push(id);
      return id;
    };

    const iconScaleId = reg(0.68, 0.44, 0.72, (v) => (iconScale = v));
    const iconOpId = reg(0, 0.28, 1.0, (v) => (iconOpacity = v));
    const sqXId = reg(1, 0.30, 0.72, (v) => (iconSqX = v));
    const sqYId = reg(1, 0.30, 0.72, (v) => (iconSqY = v));
    const streamYId = reg(-36, 0.42, 0.85, (v) => (streamY = v));
    const streamOpId = reg(0, 0.20, 1.0, (v) => (streamOp = v));
    const brScaleId = reg(1.28, 0.32, 0.72, (v) => (bracketScale = v));
    const brOpId = reg(0, 0.18, 1.0, (v) => (bracketOp = v));
    const ringDashId = reg(264, 0.46, 0.88, (v) => (ringDash = v));
    const ringOpId = reg(0, 0.20, 1.0, (v) => (ringOp = v));
    const titleYId = reg(14, 0.38, 0.72, (v) => (titleY = v));
    const titleOpId = reg(0, 0.28, 1.0, (v) => (titleOp = v));
    const outScaleId = reg(1, 0.36, 1.0, (v) => (overlayScale = v));
    const outOpId = reg(1, 0.34, 1.0, (v) => {
      overlayOpacity = v;
      if (v <= 0.01) finish();
    });

    applyDomNow();

    const timers: Array<ReturnType<typeof setTimeout>> = [];

    startExitRef.current = () => {
      if (exitStartedRef.current) return;
      exitStartedRef.current = true;
      springEngine.setTarget(outScaleId, 1.04, { settleSeconds: 0.34, damping: 1.0 });
      springEngine.setTarget(outOpId, 0, { settleSeconds: 0.32, damping: 1.0 });
      timers.push(setTimeout(finish, 550));
    };

    // Phase 1 (0.0 - 0.6s): Entrance & Download Pulse
    timers.push(
      setTimeout(() => {
        springEngine.setTarget(iconScaleId, 1, { settleSeconds: 0.44, damping: 0.72 });
        springEngine.setTarget(iconOpId, 1, { settleSeconds: 0.24, damping: 1.0 });
        springEngine.setTarget(streamOpId, 1, { settleSeconds: 0.16, damping: 1.0 });
        springEngine.setTarget(streamYId, 2, { settleSeconds: 0.44, damping: 0.85 });
      }, 40)
    );
    timers.push(
      setTimeout(() => {
        springEngine.setTarget(streamOpId, 0, { settleSeconds: 0.16, damping: 1.0 });
      }, 460)
    );

    // Phase 2 (0.6 - 1.2s): Squeeze & pop brackets
    timers.push(
      setTimeout(() => {
        springEngine.setTarget(brOpId, 1, { settleSeconds: 0.16, damping: 1.0 });
        springEngine.setTarget(brScaleId, 0.88, { settleSeconds: 0.26, damping: 0.82 });
        springEngine.setTarget(sqXId, 0.84, { settleSeconds: 0.24, damping: 0.82 });
        springEngine.setTarget(sqYId, 0.84, { settleSeconds: 0.24, damping: 0.82 });
      }, 600)
    );
    timers.push(
      setTimeout(() => {
        springEngine.setTarget(brScaleId, 1.04, { settleSeconds: 0.28, damping: 0.72 });
        springEngine.setTarget(sqXId, 1, { settleSeconds: 0.30, damping: 0.72 });
        springEngine.setTarget(sqYId, 1, { settleSeconds: 0.30, damping: 0.72 });
      }, 900)
    );
    timers.push(
      setTimeout(() => {
        springEngine.setTarget(brOpId, 0, { settleSeconds: 0.18, damping: 1.0 });
      }, 1150)
    );

    // Phase 3 (1.2 - 1.7s): Morph Orbit Ring + APP_NAME reveal
    timers.push(
      setTimeout(() => {
        springEngine.setTarget(ringOpId, 1, { settleSeconds: 0.16, damping: 1.0 });
        springEngine.setTarget(ringDashId, 0, { settleSeconds: 0.45, damping: 0.88 });
        springEngine.setTarget(iconScaleId, 1.06, { settleSeconds: 0.22, damping: 0.72 });
        springEngine.setTarget(titleOpId, 1, { settleSeconds: 0.28, damping: 1.0 });
        springEngine.setTarget(titleYId, 0, { settleSeconds: 0.38, damping: 0.72 });
      }, 1200)
    );
    timers.push(
      setTimeout(() => {
        springEngine.setTarget(iconScaleId, 1, { settleSeconds: 0.24, damping: 0.72 });
      }, 1440)
    );

    // Phase 4 Gate (1.72s): Fade out only once BOTH animation sequence & appReady resolve
    timers.push(
      setTimeout(() => {
        phaseReadyRef.current = true;
        if (appReadyRef.current) {
          startExitRef.current?.();
        }
      }, 1720)
    );

    // Absolute safety fallback
    timers.push(setTimeout(finish, 6000));

    return () => {
      domDirty = false;
      startExitRef.current = null;
      timers.forEach(clearTimeout);
      ids.forEach((id) => springEngine.unregister(id));
    };
  }, [open, onComplete]);

  if (!open) return null;

  return (
    <div
      ref={overlayRef}
      data-testid="startup-splash"
      role="dialog"
      aria-label={`${APP_NAME} startup loading`}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-[var(--bg)] will-change-transform"
    >
      {/* Subtle ambient glow matching the app workspace */}
      <div
        aria-hidden="true"
        className="ambient-blob-a pointer-events-none absolute -top-[18vh] -left-[12vw] h-[90vh] w-[85vw] rounded-full"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(10, 132, 255, 0.14) 0%, rgba(0, 112, 224, 0.06) 38%, rgba(10, 132, 255, 0.02) 68%, transparent 94%)',
        }}
      />
      <div
        aria-hidden="true"
        className="ambient-blob-c pointer-events-none absolute right-[-14vw] bottom-[-18vh] h-[88vh] w-[84vw] rounded-full"
        style={{
          background:
            'radial-gradient(ellipse at center, rgba(37, 99, 235, 0.12) 0%, rgba(10, 132, 255, 0.05) 42%, rgba(67, 56, 202, 0.02) 72%, transparent 96%)',
        }}
      />

      <div className="relative z-10 flex flex-col items-center">
        {/* Icon Stage */}
        <div className="relative flex h-28 w-28 items-center justify-center">
          {/* Phase 3: Circular Orbit Ring */}
          <svg
            width="104"
            height="104"
            viewBox="0 0 96 96"
            className="pointer-events-none absolute inset-0 m-auto -rotate-90"
            aria-hidden="true"
          >
            <circle
              ref={orbitCircleRef}
              cx="48"
              cy="48"
              r="42"
              fill="none"
              stroke="#0A84FF"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray="264"
              strokeDashoffset="264"
              style={{ opacity: 0 }}
            />
          </svg>

          {/* Phase 2: Four Corner Compression Brackets */}
          <div
            ref={bracketWrapRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-2.5 will-change-transform"
            style={{ opacity: 0 }}
          >
            <span className="absolute top-0 left-0 h-3.5 w-3.5 rounded-tl-md border-t-2 border-l-2 border-[#0A84FF]" />
            <span className="absolute top-0 right-0 h-3.5 w-3.5 rounded-tr-md border-t-2 border-r-2 border-[#0A84FF]" />
            <span className="absolute bottom-0 left-0 h-3.5 w-3.5 rounded-bl-md border-b-2 border-l-2 border-[#0A84FF]" />
            <span className="absolute right-0 bottom-0 h-3.5 w-3.5 rounded-br-md border-r-2 border-b-2 border-[#0A84FF]" />
          </div>

          {/* Phase 1: Downward Stream Indicator */}
          <div
            ref={dropStreamRef}
            aria-hidden="true"
            className="pointer-events-none absolute -top-2 z-20 flex flex-col items-center will-change-transform"
            style={{ opacity: 0 }}
          >
            <span className="h-5 w-0.5 rounded-full bg-[#0A84FF]" />
            <ArrowDown className="-mt-1 h-3.5 w-3.5 text-[#0A84FF]" />
          </div>

          {/* Grabbit Emblem Badge */}
          <div
            ref={iconWrapRef}
            className="relative z-10 flex h-16 w-16 items-center justify-center rounded-2xl shadow-2xl will-change-transform"
            style={{ opacity: 0 }}
          >
            <APP_ICON size={64} />
          </div>
        </div>

        {/* Phase 3: APP_NAME reveal */}
        <div
          ref={titleWrapRef}
          className="mt-4 flex flex-col items-center text-center will-change-transform"
          style={{ opacity: 0 }}
        >
          <span className="type-hero text-[var(--text)]">{APP_NAME}</span>
          <span className="type-xs mt-1 text-[var(--text-3)]">
            {APP_TAGLINE} · Version {APP_VERSION}
          </span>
        </div>
      </div>
    </div>
  );
};
