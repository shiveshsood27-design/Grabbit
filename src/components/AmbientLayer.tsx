import React, { useEffect, useLayoutEffect, useRef } from 'react';
import type { AmbientState, ThemeMode } from '../types/grabbit';
import { springEngine } from '../utils/springs';

interface AmbientLayerProps {
  enabled: boolean;
  ambientState: AmbientState;
  theme?: ThemeMode;
  dragPoint?: { x: number; y: number } | null;
}

type RGB = [number, number, number];

interface StatePalette {
  fields: [RGB, RGB, RGB, RGB];
  opacity: number;
  edgeOpacity: number;
  spread: number;
}

// 28s slow idle hue-cycle stops: deep sapphire -> royal blue -> soft violet -> ocean teal
const IDLE_CYCLE_STOPS: Array<[RGB, RGB, RGB, RGB]> = [
  [
    [0, 112, 224],  // App Dark Blue
    [37, 99, 235],  // Royal Sapphire
    [10, 132, 255], // Cool Sapphire
    [67, 56, 202],  // Deep Indigo
  ],
  [
    [10, 132, 255], // Cool Sapphire
    [0, 112, 224],  // App Dark Blue
    [56, 189, 248], // Sky Blue
    [79, 70, 229],  // Indigo Blue
  ],
  [
    [99, 102, 241], // Soft Indigo
    [124, 58, 237], // Soft Violet
    [10, 132, 255], // Sapphire
    [6, 182, 212],  // Ocean Cyan
  ],
  [
    [6, 182, 212],  // Ocean Cyan
    [14, 165, 233], // Ocean Sky
    [0, 112, 224],  // App Dark Blue
    [67, 56, 202],  // Deep Indigo
  ],
];

// Keep ambient lighting whisper-subtle across idle and interactive states so cards stay sharp and distraction-free.
const STATE_PALETTES: Record<AmbientState, StatePalette> = {
  idle: {
    fields: IDLE_CYCLE_STOPS[0],
    opacity: 0.032,
    edgeOpacity: 0.022,
    spread: 1.28,
  },
  drag: {
    fields: [
      [6, 182, 212],
      [10, 132, 255],
      [56, 189, 248],
      [0, 112, 224],
    ],
    opacity: 0.048,
    edgeOpacity: 0.045,
    spread: 1.08,
  },
  working: {
    fields: [
      [10, 132, 255],
      [6, 182, 212],
      [139, 92, 246],
      [0, 112, 224],
    ],
    opacity: 0.045,
    edgeOpacity: 0.042,
    spread: 1.10,
  },
  completed: {
    fields: [
      [16, 185, 129],
      [48, 209, 88],
      [52, 211, 153],
      [6, 182, 212],
    ],
    opacity: 0.054,
    edgeOpacity: 0.050,
    spread: 1.08,
  },
  deleting: {
    fields: [
      [255, 69, 58],
      [239, 68, 68],
      [244, 63, 94],
      [220, 38, 38],
    ],
    opacity: 0.060,
    edgeOpacity: 0.058,
    spread: 1.04,
  },
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function getIdleCycleColors(nowMs: number): [RGB, RGB, RGB, RGB] {
  const periodMs = 28000;
  const phase = ((nowMs % periodMs) / periodMs) * IDLE_CYCLE_STOPS.length;
  const idxA = Math.floor(phase) % IDLE_CYCLE_STOPS.length;
  const idxB = (idxA + 1) % IDLE_CYCLE_STOPS.length;
  const frac = phase - Math.floor(phase);
  const smooth = 0.5 - 0.5 * Math.cos(Math.PI * frac);

  return IDLE_CYCLE_STOPS[idxA].map((rgbA, i) => {
    const rgbB = IDLE_CYCLE_STOPS[idxB][i];
    return [
      lerp(rgbA[0], rgbB[0], smooth),
      lerp(rgbA[1], rgbB[1], smooth),
      lerp(rgbA[2], rgbB[2], smooth),
    ] as RGB;
  }) as [RGB, RGB, RGB, RGB];
}

export const AmbientLayer: React.FC<AmbientLayerProps> = React.memo(({
  enabled,
  ambientState,
  theme = 'black',
  dragPoint = null,
}) => {
  const layerRef = useRef<HTMLDivElement>(null);
  const fieldRefs = [
    useRef<HTMLDivElement>(null),
    useRef<HTMLDivElement>(null),
    useRef<HTMLDivElement>(null),
    useRef<HTMLDivElement>(null),
  ];
  const edgeGlowRef = useRef<HTMLDivElement>(null);
  const workingSweepRef = useRef<HTMLDivElement>(null);
  const waveOverlayRef = useRef<HTMLDivElement>(null);

  const springIdsRef = useRef<{
    mixId: number | null;
    opacityId: number | null;
    edgeOpId: number | null;
    spreadId: number | null;
    pullXId: number | null;
    pullYId: number | null;
    workingId: number | null;
    crimsonId: number | null;
  }>({
    mixId: null,
    opacityId: null,
    edgeOpId: null,
    spreadId: null,
    pullXId: null,
    pullYId: null,
    workingId: null,
    crimsonId: null,
  });

  const colorStateRef = useRef<{
    from: StatePalette;
    to: StatePalette;
    t: number;
    opacity: number;
    edgeOpacity: number;
    spread: number;
    pullX: number;
    pullY: number;
    working: number;
    crimson: number;
  }>({
    from: STATE_PALETTES[ambientState],
    to: STATE_PALETTES[ambientState],
    t: 1,
    opacity: STATE_PALETTES[ambientState].opacity,
    edgeOpacity: STATE_PALETTES[ambientState].edgeOpacity,
    spread: STATE_PALETTES[ambientState].spread,
    pullX: 0,
    pullY: 0,
    working: ambientState === 'working' ? 1 : 0,
    crimson: ambientState === 'deleting' ? 1 : 0,
  });

  const ambientStateRef = useRef(ambientState);
  ambientStateRef.current = ambientState;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const applyScheduledRef = useRef(false);

  const applyColorsNow = (nowMs = performance.now()) => {
    applyScheduledRef.current = false;
    const layer = layerRef.current;
    if (!layer) return;

    const {
      from,
      to,
      t,
      opacity,
      edgeOpacity,
      spread,
      pullX,
      pullY,
      working,
      crimson,
    } = colorStateRef.current;
    const clampedT = Math.max(0, Math.min(1, t));
    const currentTheme = themeRef.current;
    const themeBoost = currentTheme === 'white' ? 0.90 : 1.0;

    const targetFields =
      ambientStateRef.current === 'idle' ? getIdleCycleColors(nowMs) : to.fields;

    const fieldOpacity = Math.min(0.070, opacity * themeBoost).toFixed(4);
    const computedRgb: RGB[] = [];

    for (let idx = 0; idx < 4; idx++) {
      const [r1, g1, b1] = from.fields[idx];
      const [r2, g2, b2] = targetFields[idx];
      const r = Math.round(lerp(r1, r2, clampedT));
      const g = Math.round(lerp(g1, g2, clampedT));
      const b = Math.round(lerp(b1, b2, clampedT));
      computedRgb.push([r, g, b]);

      // Update CSS variables rather than reallocating full gradient strings every frame
      layer.style.setProperty(`--amb-rgb-${idx}`, `${r}, ${g}, ${b}`);

      const el = fieldRefs[idx].current;
      if (el) {
        el.style.opacity = fieldOpacity;
        const factor = idx === 0 ? 0.65 : idx === 1 ? 1.0 : idx === 2 ? 0.82 : 0.72;
        const tx = (pullX * 86 * factor).toFixed(1);
        const ty = (pullY * 68 * factor).toFixed(1);
        el.style.transform = `translate3d(${tx}px, ${ty}px, 0) scale(${spread.toFixed(4)})`;
      }
    }

    if (edgeGlowRef.current) {
      const [r, g, b] = computedRgb[0];
      const [rb, gb, bb] = computedRgb[2];
      const eAlpha = Math.min(0.068, edgeOpacity * themeBoost);
      edgeGlowRef.current.style.setProperty('--amb-edge-top', `${r}, ${g}, ${b}, ${eAlpha.toFixed(3)}`);
      edgeGlowRef.current.style.setProperty('--amb-edge-bot', `${rb}, ${gb}, ${bb}, ${(eAlpha * 0.65).toFixed(3)}`);
    }

    if (workingSweepRef.current) {
      workingSweepRef.current.style.opacity = (working * (currentTheme === 'white' ? 0.032 : 0.036)).toFixed(3);
    }

    if (waveOverlayRef.current) {
      waveOverlayRef.current.style.opacity = (crimson * (currentTheme === 'white' ? 0.048 : 0.052)).toFixed(3);
      waveOverlayRef.current.style.transform = `scale(${(0.97 + crimson * 0.06).toFixed(4)})`;
    }
  };

  // Coalesce multiple spring callbacks fired inside the same rAF frame into one DOM write
  const scheduleApply = () => {
    if (applyScheduledRef.current) return;
    applyScheduledRef.current = true;
    queueMicrotask(() => {
      if (applyScheduledRef.current) {
        applyColorsNow(performance.now());
      }
    });
  };

  // Smooth slow 28s idle hue-cycle timer (paused automatically when tab/window is hidden)
  useEffect(() => {
    if (!enabled) return;

    const syncVisibilityAnimations = () => {
      const hidden = typeof document !== 'undefined' && document.hidden;
      const playState = hidden ? 'paused' : 'running';
      fieldRefs.forEach((ref) => {
        if (ref.current) ref.current.style.animationPlayState = playState;
      });
      if (workingSweepRef.current) {
        workingSweepRef.current.style.animationPlayState = playState;
      }
      if (!hidden) {
        applyColorsNow(performance.now());
      }
    };

    syncVisibilityAnimations();
    document.addEventListener('visibilitychange', syncVisibilityAnimations);

    let interval: ReturnType<typeof setInterval> | null = null;
    if (ambientState === 'idle') {
      interval = setInterval(() => {
        if (typeof document !== 'undefined' && document.hidden) return;
        applyColorsNow(performance.now());
      }, 480);
    }

    return () => {
      document.removeEventListener('visibilitychange', syncVisibilityAnimations);
      if (interval) clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, ambientState, theme]);

  useLayoutEffect(() => {
    if (!enabled) return;
    const mixId = springEngine.register(1, { settleSeconds: 0.55, damping: 1.0 }, (val) => {
      colorStateRef.current.t = val;
      scheduleApply();
    });
    const opId = springEngine.register(
      colorStateRef.current.opacity,
      { settleSeconds: 0.45, damping: 1.0 },
      (val) => {
        colorStateRef.current.opacity = val;
        scheduleApply();
      }
    );
    const eOpId = springEngine.register(
      colorStateRef.current.edgeOpacity,
      { settleSeconds: 0.45, damping: 1.0 },
      (val) => {
        colorStateRef.current.edgeOpacity = val;
        scheduleApply();
      }
    );
    const spId = springEngine.register(
      colorStateRef.current.spread,
      { settleSeconds: 0.58, damping: 1.0 },
      (val) => {
        colorStateRef.current.spread = val;
        scheduleApply();
      }
    );
    const pxId = springEngine.register(0, { settleSeconds: 0.42, damping: 0.85 }, (val) => {
      colorStateRef.current.pullX = val;
      scheduleApply();
    });
    const pyId = springEngine.register(0, { settleSeconds: 0.42, damping: 0.85 }, (val) => {
      colorStateRef.current.pullY = val;
      scheduleApply();
    });
    const wkId = springEngine.register(
      ambientState === 'working' ? 1 : 0,
      { settleSeconds: 0.42, damping: 1.0 },
      (val) => {
        colorStateRef.current.working = val;
        scheduleApply();
      }
    );
    const crId = springEngine.register(
      ambientState === 'deleting' ? 1 : 0,
      { settleSeconds: 0.36, damping: 1.0 },
      (val) => {
        colorStateRef.current.crimson = val;
        scheduleApply();
      }
    );

    springIdsRef.current = {
      mixId,
      opacityId: opId,
      edgeOpId: eOpId,
      spreadId: spId,
      pullXId: pxId,
      pullYId: pyId,
      workingId: wkId,
      crimsonId: crId,
    };
    applyColorsNow(performance.now());

    return () => {
      applyScheduledRef.current = false;
      springEngine.unregister(mixId);
      springEngine.unregister(opId);
      springEngine.unregister(eOpId);
      springEngine.unregister(spId);
      springEngine.unregister(pxId);
      springEngine.unregister(pyId);
      springEngine.unregister(wkId);
      springEngine.unregister(crId);
      springIdsRef.current = {
        mixId: null,
        opacityId: null,
        edgeOpId: null,
        spreadId: null,
        pullXId: null,
        pullYId: null,
        workingId: null,
        crimsonId: null,
      };
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, theme]);

  useEffect(() => {
    if (!enabled) return;
    const { mixId, opacityId, edgeOpId, spreadId, workingId, crimsonId } = springIdsRef.current;
    if (
      mixId === null ||
      opacityId === null ||
      edgeOpId === null ||
      spreadId === null ||
      workingId === null ||
      crimsonId === null
    ) {
      return;
    }

    const nowMs = performance.now();
    const currentT = Math.max(0, Math.min(1, colorStateRef.current.t));
    const prevToFields =
      colorStateRef.current.to.fields === IDLE_CYCLE_STOPS[0]
        ? getIdleCycleColors(nowMs)
        : colorStateRef.current.to.fields;
    const snapshotFields = colorStateRef.current.from.fields.map((fromRgb, idx) => {
      const toRgb = prevToFields[idx];
      return [
        lerp(fromRgb[0], toRgb[0], currentT),
        lerp(fromRgb[1], toRgb[1], currentT),
        lerp(fromRgb[2], toRgb[2], currentT),
      ] as RGB;
    }) as StatePalette['fields'];

    colorStateRef.current.from = {
      fields: snapshotFields,
      opacity: colorStateRef.current.opacity,
      edgeOpacity: colorStateRef.current.edgeOpacity,
      spread: colorStateRef.current.spread,
    };
    colorStateRef.current.to = STATE_PALETTES[ambientState];
    colorStateRef.current.t = 0;

    springEngine.snapValue(mixId, 0);
    springEngine.setTarget(mixId, 1, {
      settleSeconds: ambientState === 'deleting' ? 0.24 : 0.56,
      damping: 1.0,
    });
    springEngine.setTarget(opacityId, STATE_PALETTES[ambientState].opacity, {
      settleSeconds: ambientState === 'deleting' ? 0.24 : 0.48,
      damping: 1.0,
    });
    springEngine.setTarget(edgeOpId, STATE_PALETTES[ambientState].edgeOpacity, {
      settleSeconds: ambientState === 'deleting' ? 0.24 : 0.48,
      damping: 1.0,
    });
    springEngine.setTarget(spreadId, STATE_PALETTES[ambientState].spread, {
      settleSeconds: 0.60,
      damping: 1.0,
    });
    springEngine.setTarget(workingId, ambientState === 'working' ? 1 : 0, {
      settleSeconds: 0.44,
      damping: 1.0,
    });
    springEngine.setTarget(crimsonId, ambientState === 'deleting' ? 1 : 0, {
      settleSeconds: ambientState === 'deleting' ? 0.22 : 0.56,
      damping: 1.0,
    });
  }, [enabled, ambientState]);

  useEffect(() => {
    if (!enabled) return;
    const { pullXId, pullYId } = springIdsRef.current;
    if (pullXId === null || pullYId === null) return;

    if (ambientState === 'drag' && dragPoint) {
      springEngine.setTarget(pullXId, (dragPoint.x - 0.5) * 2, { settleSeconds: 0.42, damping: 0.85 });
      springEngine.setTarget(pullYId, (dragPoint.y - 0.5) * 2, { settleSeconds: 0.42, damping: 0.85 });
    } else {
      springEngine.setTarget(pullXId, 0, { settleSeconds: 0.55, damping: 1.0 });
      springEngine.setTarget(pullYId, 0, { settleSeconds: 0.55, damping: 1.0 });
    }
  }, [enabled, ambientState, dragPoint]);

  if (!enabled) return null;

  return (
    <>
      {/* Full-Canvas Diffused Ambient Lighting System across every tab & surface */}
      <div
        ref={layerRef}
        aria-hidden="true"
        data-testid="ambient-bg-layer"
        data-ambient-state={ambientState}
        className="pointer-events-none absolute inset-0 z-[1] overflow-hidden"
        style={
          {
            '--amb-rgb-0': '0, 112, 224',
            '--amb-rgb-1': '37, 99, 235',
            '--amb-rgb-2': '10, 132, 255',
            '--amb-rgb-3': '67, 56, 202',
          } as React.CSSProperties
        }
      >
        {/* Field 1: Left sidebar & left-center workspace wash */}
        <div
          ref={fieldRefs[0]}
          className="ambient-blob-a absolute top-[-12%] left-[-16%] h-[96vh] w-[84vw] rounded-full"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(var(--amb-rgb-0), 0.80) 0%, rgba(var(--amb-rgb-0), 0.42) 34%, rgba(var(--amb-rgb-0), 0.16) 60%, rgba(var(--amb-rgb-0), 0.04) 82%, transparent 96%)',
          }}
        />
        {/* Field 2: Upper-middle canvas wash */}
        <div
          ref={fieldRefs[1]}
          className="ambient-blob-b absolute top-[-20%] left-[6%] h-[94vh] w-[90vw] rounded-full"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(var(--amb-rgb-1), 0.78) 0%, rgba(var(--amb-rgb-1), 0.40) 34%, rgba(var(--amb-rgb-1), 0.15) 60%, rgba(var(--amb-rgb-1), 0.04) 82%, transparent 96%)',
          }}
        />
        {/* Field 3: Center & lower-mid continuous field */}
        <div
          ref={fieldRefs[2]}
          className="ambient-blob-c absolute top-[8%] left-[0%] h-[94vh] w-[98vw] rounded-full"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(var(--amb-rgb-2), 0.78) 0%, rgba(var(--amb-rgb-2), 0.40) 34%, rgba(var(--amb-rgb-2), 0.15) 60%, rgba(var(--amb-rgb-2), 0.04) 82%, transparent 96%)',
          }}
        />
        {/* Field 4: Lower-right workspace & bottom queue wash */}
        <div
          ref={fieldRefs[3]}
          className="ambient-blob-a absolute right-[-18%] bottom-[-20%] h-[92vh] w-[88vw] rounded-full"
          style={{
            background:
              'radial-gradient(ellipse at center, rgba(var(--amb-rgb-3), 0.78) 0%, rgba(var(--amb-rgb-3), 0.40) 34%, rgba(var(--amb-rgb-3), 0.15) 60%, rgba(var(--amb-rgb-3), 0.04) 82%, transparent 96%)',
          }}
        />

        {/* Blue-to-cyan-to-violet flowing aurora wave when tasks are active */}
        <div
          ref={workingSweepRef}
          className="ambient-working-sweep absolute -inset-24"
          style={{
            opacity: 0,
            background:
              'radial-gradient(ellipse 80% 70% at 50% 48%, rgba(10, 132, 255, 0.42) 0%, rgba(6, 182, 212, 0.26) 36%, rgba(139, 92, 246, 0.16) 64%, transparent 90%)',
          }}
        />

        {/* Crimson delete / cancel radiating wave */}
        <div
          ref={waveOverlayRef}
          className="absolute inset-0"
          style={{
            opacity: 0,
            background:
              'radial-gradient(ellipse 82% 76% at 48% 50%, rgba(255, 69, 58, 0.56) 0%, rgba(239, 68, 68, 0.26) 42%, rgba(244, 63, 94, 0.10) 68%, transparent 90%)',
          }}
        />
      </div>

      {/* Subtle full-window perimeter edge glow (zero-blur radial vignette for 60fps software/GPU compositing) */}
      <div
        ref={edgeGlowRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[25]"
        style={
          {
            '--amb-edge-top': '0, 112, 224, 0.025',
            '--amb-edge-bot': '10, 132, 255, 0.018',
            background:
              'radial-gradient(ellipse 92% 88% at 50% 46%, transparent 72%, rgba(var(--amb-edge-top)) 100%), linear-gradient(180deg, transparent 82%, rgba(var(--amb-edge-bot)) 100%)',
          } as React.CSSProperties
        }
      />
    </>
  );
});
AmbientLayer.displayName = 'AmbientLayer';
