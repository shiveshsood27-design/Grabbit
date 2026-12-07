import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  easeOutCubic,
  SPRING_PRESETS,
  springEngine,
  type SpringParams,
} from '../utils/springs';

export type HoverIconMotion = 'lift' | 'grab' | 'shrink' | 'convert' | 'nudge';

/**
 * Animates a numeric value via the unified spring engine and applies direct DOM updates
 * through a ref callback (zero React re-render per frame).
 */
export function useSpringEffect(
  target: number,
  params: SpringParams,
  apply: (value: number, velocity: number, settled: boolean) => void,
  initialValue = target
): void {
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const springIdRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    const id = springEngine.register(initialValue, params, (val, vel, done) => {
      applyRef.current(val, vel, done);
    });
    springIdRef.current = id;
    applyRef.current(initialValue, 0, true);
    return () => {
      springEngine.unregister(id);
      springIdRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (springIdRef.current === null) return;
    springEngine.setTarget(springIdRef.current, target, params);
  }, [target, params.settleSeconds, params.damping]);
}

/**
 * Lively interactive hover + press physics for buttons, tabs, cards, and format pills:
 * - Hover drives a 0 -> 1 spring (`0.25s`, damping `0.72`) for `-2px` lift, subtle scale (`1.02`),
 *   crisp border brightening, and animated icon micro-motion (`grab`, `shrink`, `convert`, `nudge`, `lift`).
 * - Press drives a `0.09s` ease-out cubic dip to `0.965` scale held while pressed,
 *   then `0.42s` (`0.72` damping) elastic spring release.
 */
export function useInteractiveSpring<T extends HTMLElement = HTMLElement>(options?: {
  disabled?: boolean;
  hoverLiftPx?: number;
  hoverScale?: number;
  maxIconScale?: number;
  hoverMotion?: HoverIconMotion;
}) {
  const disabled = Boolean(options?.disabled);
  const hoverLiftPx = options?.hoverLiftPx ?? 2;
  const hoverScale = options?.hoverScale ?? 1.02;
  const maxIconScale = Math.min(1.15, options?.maxIconScale ?? 1.055);
  const hoverMotion: HoverIconMotion = options?.hoverMotion ?? 'lift';

  const optsRef = useRef({
    disabled,
    hoverLiftPx,
    hoverScale,
    maxIconScale,
    hoverMotion,
  });
  optsRef.current = { disabled, hoverLiftPx, hoverScale, maxIconScale, hoverMotion };

  const elementRef = useRef<T | null>(null);
  const iconRef = useRef<HTMLElement | null>(null);

  const hoverValRef = useRef(0);
  const pressScaleRef = useRef(1);
  const hoverSpringIdRef = useRef<number | null>(null);
  const pressSpringIdRef = useRef<number | null>(null);

  const pressRafRef = useRef<number | null>(null);
  const pressStartMsRef = useRef(0);
  const isPointerDownRef = useRef(false);
  const dipCompletedRef = useRef(false);

  const applyTransform = useCallback(() => {
    const opts = optsRef.current;
    const el = elementRef.current;
    if (el) {
      const h = opts.disabled ? 0 : hoverValRef.current;
      const scale = pressScaleRef.current * (1 + (opts.hoverScale - 1) * h);
      const ty = -opts.hoverLiftPx * h;
      el.style.transform = `translate3d(0, ${ty.toFixed(3)}px, 0) scale(${scale.toFixed(4)})`;
      el.style.setProperty('--spring-hover', h.toFixed(3));
    }
    const icon = iconRef.current;
    if (icon) {
      const h = opts.disabled ? 0 : hoverValRef.current;
      if (opts.hoverMotion === 'grab') {
        const dy = 2.4 * h;
        const s = 1 + (opts.maxIconScale - 1) * h;
        icon.style.transform = `translate3d(0, ${dy.toFixed(2)}px, 0) scale(${s.toFixed(4)})`;
      } else if (opts.hoverMotion === 'shrink') {
        const sx = 1 - 0.08 * h;
        const sy = 1 - 0.08 * h;
        icon.style.transform = `scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`;
      } else if (opts.hoverMotion === 'convert') {
        const deg = 14 * h;
        const s = 1 + (opts.maxIconScale - 1) * h;
        icon.style.transform = `rotate(${deg.toFixed(2)}deg) scale(${s.toFixed(4)})`;
      } else if (opts.hoverMotion === 'nudge') {
        const dx = 3 * h;
        const s = 1 + 0.06 * h;
        icon.style.transform = `translate3d(${dx.toFixed(2)}px, 0, 0) scale(${s.toFixed(4)})`;
      } else {
        const iconScale = 1 + (opts.maxIconScale - 1) * h;
        icon.style.transform = `scale(${iconScale.toFixed(4)})`;
      }
    }
  }, []);

  useLayoutEffect(() => {
    const hId = springEngine.register(0, SPRING_PRESETS.hover, (val) => {
      hoverValRef.current = val;
      applyTransform();
    });
    const pId = springEngine.register(1, SPRING_PRESETS.pressRelease, (val) => {
      pressScaleRef.current = val;
      applyTransform();
    });
    hoverSpringIdRef.current = hId;
    pressSpringIdRef.current = pId;
    applyTransform();

    return () => {
      if (pressRafRef.current !== null) cancelAnimationFrame(pressRafRef.current);
      springEngine.unregister(hId);
      springEngine.unregister(pId);
    };
  }, [applyTransform]);

  useEffect(() => {
    if (disabled) {
      isPointerDownRef.current = false;
      if (pressRafRef.current !== null) {
        cancelAnimationFrame(pressRafRef.current);
        pressRafRef.current = null;
      }
      if (hoverSpringIdRef.current !== null) {
        springEngine.snapValue(hoverSpringIdRef.current, 0);
      }
      if (pressSpringIdRef.current !== null) {
        springEngine.snapValue(pressSpringIdRef.current, 1);
      }
      hoverValRef.current = 0;
      pressScaleRef.current = 1;
      applyTransform();
    }
  }, [disabled, applyTransform]);

  const startSpringRelease = useCallback(() => {
    if (pressSpringIdRef.current === null) return;
    springEngine.snapValue(pressSpringIdRef.current, pressScaleRef.current);
    springEngine.setTarget(pressSpringIdRef.current, 1, SPRING_PRESETS.pressRelease);
  }, []);

  const stepPressDip = useCallback(
    (nowMs: number) => {
      const elapsedSec = (nowMs - pressStartMsRef.current) / 1000;
      const t = Math.min(1, elapsedSec / 0.09);
      const eased = easeOutCubic(t);
      pressScaleRef.current = 1 - (1 - 0.965) * eased;
      applyTransform();

      if (t < 1) {
        pressRafRef.current = requestAnimationFrame(stepPressDip);
      } else {
        pressRafRef.current = null;
        dipCompletedRef.current = true;
        if (!isPointerDownRef.current) {
          startSpringRelease();
        }
      }
    },
    [applyTransform, startSpringRelease]
  );

  const onPointerEnter = useCallback(() => {
    if (optsRef.current.disabled || hoverSpringIdRef.current === null) return;
    springEngine.setTarget(hoverSpringIdRef.current, 1, SPRING_PRESETS.hover);
  }, []);

  const onPointerLeave = useCallback(() => {
    if (hoverSpringIdRef.current !== null) {
      springEngine.setTarget(hoverSpringIdRef.current, 0, SPRING_PRESETS.hover);
    }
    if (isPointerDownRef.current) {
      isPointerDownRef.current = false;
      if (dipCompletedRef.current) {
        startSpringRelease();
      }
    }
  }, [startSpringRelease]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent) => {
      if (optsRef.current.disabled || e.button !== 0) return;
      isPointerDownRef.current = true;
      dipCompletedRef.current = false;
      if (pressSpringIdRef.current !== null) {
        springEngine.snapValue(pressSpringIdRef.current, pressScaleRef.current);
      }
      if (pressRafRef.current !== null) {
        cancelAnimationFrame(pressRafRef.current);
      }
      pressStartMsRef.current = performance.now();
      pressRafRef.current = requestAnimationFrame(stepPressDip);
    },
    [stepPressDip]
  );

  const onPointerUp = useCallback(() => {
    if (!isPointerDownRef.current) return;
    isPointerDownRef.current = false;
    if (dipCompletedRef.current) {
      startSpringRelease();
    }
  }, [startSpringRelease]);

  const onPointerCancel = useCallback(() => {
    if (!isPointerDownRef.current) return;
    isPointerDownRef.current = false;
    if (dipCompletedRef.current) {
      startSpringRelease();
    }
  }, [startSpringRelease]);

  const setHovered = useCallback((hovered: boolean) => {
    if (optsRef.current.disabled || hoverSpringIdRef.current === null) return;
    springEngine.setTarget(
      hoverSpringIdRef.current,
      hovered ? 1 : 0,
      SPRING_PRESETS.hover
    );
  }, []);

  return {
    elementRef,
    iconRef,
    setHovered,
    bind: {
      ref: elementRef,
      onPointerEnter,
      onPointerLeave,
      onPointerDown,
      onPointerUp,
      onPointerCancel,
    },
  };
}

/**
 * Spring physics for interactive Drag & Drop targets:
 * - While `isDragHover`: dropzone scales up (`1.025`, damping `0.72`), inner icon lifts (`-6px`, `1.08`),
 *   and dashed border glow intensifies smoothly.
 * - On drop: runs `0.09s` ease-out cubic compression (`0.965`) -> `0.42s` (`0.72` damping) elastic release.
 */
export function useDragDropSpring(isDragHover: boolean) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const iconRef = useRef<HTMLDivElement | null>(null);

  const hoverSpringIdRef = useRef<number | null>(null);
  const dropPulseSpringIdRef = useRef<number | null>(null);
  const hoverProgressRef = useRef(0);
  const dropScaleRef = useRef(1);
  const dipRafRef = useRef<number | null>(null);
  const dipStartRef = useRef(0);

  const applyVisuals = useCallback(() => {
    const h = hoverProgressRef.current;
    const dropScale = dropScaleRef.current;
    const combinedScale = (1 + 0.025 * h) * dropScale;

    if (containerRef.current) {
      containerRef.current.style.transform = `scale(${combinedScale.toFixed(4)})`;
      containerRef.current.style.setProperty('--drag-glow', h.toFixed(3));
    }
    if (frameRef.current) {
      frameRef.current.style.borderColor =
        h > 0.04 ? `rgba(10, 132, 255, ${(0.28 + 0.42 * h).toFixed(3)})` : '';
      frameRef.current.style.boxShadow =
        h > 0.04
          ? `0 0 ${(20 * h).toFixed(1)}px -6px rgba(10, 132, 255, ${(0.24 * h).toFixed(3)}), inset 0 0 ${(16 * h).toFixed(1)}px rgba(10, 132, 255, ${(0.06 * h).toFixed(3)})`
          : '';
    }
    if (iconRef.current) {
      const ty = -6 * h;
      const iScale = 1 + 0.08 * h;
      iconRef.current.style.transform = `translate3d(0, ${ty.toFixed(2)}px, 0) scale(${iScale.toFixed(4)})`;
    }
  }, []);

  useLayoutEffect(() => {
    const hId = springEngine.register(0, SPRING_PRESETS.open, (v) => {
      hoverProgressRef.current = v;
      applyVisuals();
    });
    const dId = springEngine.register(1, SPRING_PRESETS.pressRelease, (v) => {
      dropScaleRef.current = v;
      applyVisuals();
    });
    hoverSpringIdRef.current = hId;
    dropPulseSpringIdRef.current = dId;
    applyVisuals();

    return () => {
      if (dipRafRef.current !== null) cancelAnimationFrame(dipRafRef.current);
      springEngine.unregister(hId);
      springEngine.unregister(dId);
    };
  }, [applyVisuals]);

  useEffect(() => {
    if (hoverSpringIdRef.current === null) return;
    springEngine.setTarget(
      hoverSpringIdRef.current,
      isDragHover ? 1 : 0,
      isDragHover ? SPRING_PRESETS.open : SPRING_PRESETS.close
    );
  }, [isDragHover]);

  const triggerDropImpact = useCallback(() => {
    if (dipRafRef.current !== null) cancelAnimationFrame(dipRafRef.current);
    dipStartRef.current = performance.now();

    const stepDip = (nowMs: number) => {
      const t = Math.min(1, (nowMs - dipStartRef.current) / 90);
      dropScaleRef.current = 1 - (1 - 0.965) * easeOutCubic(t);
      applyVisuals();
      if (t < 1) {
        dipRafRef.current = requestAnimationFrame(stepDip);
      } else {
        dipRafRef.current = null;
        if (dropPulseSpringIdRef.current !== null) {
          springEngine.snapValue(dropPulseSpringIdRef.current, 0.965);
          springEngine.setTarget(dropPulseSpringIdRef.current, 1, SPRING_PRESETS.pressRelease);
        }
      }
    };

    dipRafRef.current = requestAnimationFrame(stepDip);
  }, [applyVisuals]);

  return { containerRef, frameRef, iconRef, triggerDropImpact };
}

/**
 * Staged container open/close hook:
 * - Open: grows width -> height (`0.42s`, damping `0.72`), inner content fades in (`0.18s`, `6px -> 0`).
 * - Close: inner content fades out first (`0.16s`), then shrinks height & width (`0.28s`, damping `1.0`).
 */
export function useStagedOpenSpring(
  isOpen: boolean,
  options?: {
    openSettle?: number;
    closeSettle?: number;
  }
) {
  const openSettle = options?.openSettle ?? 0.42;
  const closeSettle = options?.closeSettle ?? 0.28;
  const [rendered, setRendered] = useState(isOpen);

  const outerRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);

  const widthIdRef = useRef<number | null>(null);
  const heightIdRef = useRef<number | null>(null);
  const fadeIdRef = useRef<number | null>(null);

  const dimsRef = useRef({ w: isOpen ? 1 : 0.72, h: isOpen ? 1 : 0.4, f: isOpen ? 1 : 0 });
  const stageTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyDom = useCallback(() => {
    const outer = outerRef.current;
    const inner = contentRef.current;
    const { w, h, f } = dimsRef.current;
    if (outer) {
      outer.style.transformOrigin = 'top center';
      outer.style.transform = `scale(${w.toFixed(4)}, ${h.toFixed(4)})`;
      outer.style.opacity = Math.min(1, Math.max(0, (h - 0.12) / 0.35)).toFixed(3);
    }
    if (inner) {
      inner.style.opacity = Math.min(1, Math.max(0, f)).toFixed(3);
      const slideY = (1 - f) * 6;
      inner.style.transform = `translate3d(0, ${slideY.toFixed(2)}px, 0)`;
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setRendered(true);
    }
  }, [isOpen]);

  useLayoutEffect(() => {
    if (!rendered) return;
    const wId = springEngine.register(
      dimsRef.current.w,
      { settleSeconds: openSettle, damping: 0.72 },
      (val) => {
        dimsRef.current.w = val;
        applyDom();
      }
    );
    const hId = springEngine.register(
      dimsRef.current.h,
      { settleSeconds: openSettle, damping: 0.72 },
      (val) => {
        dimsRef.current.h = val;
        applyDom();
      }
    );
    const fId = springEngine.register(
      dimsRef.current.f,
      SPRING_PRESETS.fade,
      (val) => {
        dimsRef.current.f = val;
        applyDom();
      }
    );
    widthIdRef.current = wId;
    heightIdRef.current = hId;
    fadeIdRef.current = fId;
    applyDom();

    return () => {
      if (stageTimerRef.current) clearTimeout(stageTimerRef.current);
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      springEngine.unregister(wId);
      springEngine.unregister(hId);
      springEngine.unregister(fId);
      widthIdRef.current = null;
      heightIdRef.current = null;
      fadeIdRef.current = null;
    };
  }, [rendered, openSettle, applyDom]);

  useEffect(() => {
    if (!rendered) return;
    if (stageTimerRef.current) clearTimeout(stageTimerRef.current);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);

    const wId = widthIdRef.current;
    const hId = heightIdRef.current;
    const fId = fadeIdRef.current;
    if (wId === null || hId === null || fId === null) return;

    if (isOpen) {
      springEngine.setTarget(wId, 1, { settleSeconds: openSettle * 0.85, damping: 0.72 });
      stageTimerRef.current = setTimeout(() => {
        springEngine.setTarget(hId, 1, { settleSeconds: openSettle, damping: 0.72 });
        closeTimerRef.current = setTimeout(() => {
          springEngine.setTarget(fId, 1, { settleSeconds: 0.18, damping: 1.0 });
        }, Math.round(openSettle * 200));
      }, 24);
    } else {
      springEngine.setTarget(fId, 0, { settleSeconds: 0.16, damping: 1.0 });
      stageTimerRef.current = setTimeout(() => {
        springEngine.setTarget(hId, 0.25, { settleSeconds: closeSettle, damping: 1.0 });
        springEngine.setTarget(wId, 0.76, { settleSeconds: closeSettle, damping: 1.0 });
        closeTimerRef.current = setTimeout(() => {
          setRendered(false);
        }, Math.round(closeSettle * 850));
      }, 95);
    }
  }, [isOpen, rendered, openSettle, closeSettle, applyDom]);

  return { rendered, outerRef, contentRef };
}

/**
 * Measures sliding pill indicator geometry across items in a container and springs smoothly.
 */
export function useSlidingIndicator(
  activeKey: string | null,
  itemCount: number,
  params: SpringParams = SPRING_PRESETS.tabPill
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const itemRefs = useRef<Map<string, HTMLElement>>(new Map());

  const itemCallbacksRef = useRef<Map<string, (el: HTMLElement | null) => void>>(new Map());

  const xIdRef = useRef<number | null>(null);
  const yIdRef = useRef<number | null>(null);
  const wIdRef = useRef<number | null>(null);
  const hIdRef = useRef<number | null>(null);
  const opIdRef = useRef<number | null>(null);
  const curRectRef = useRef({ x: 0, y: 0, w: 0, h: 0, opacity: 0, initialized: false });

  const registerItem = useCallback((key: string) => {
    let cb = itemCallbacksRef.current.get(key);
    if (!cb) {
      cb = (el: HTMLElement | null) => {
        if (el) itemRefs.current.set(key, el);
        else itemRefs.current.delete(key);
      };
      itemCallbacksRef.current.set(key, cb);
    }
    return cb;
  }, []);

  const applyPill = useCallback(() => {
    const pill = pillRef.current;
    if (!pill) return;
    const { x, y, w, h, opacity, initialized } = curRectRef.current;
    if (!initialized || w <= 0 || h <= 0) {
      pill.style.opacity = '0';
      return;
    }
    pill.style.opacity = Math.min(1, Math.max(0, opacity)).toFixed(3);
    pill.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
    pill.style.width = `${w.toFixed(2)}px`;
    pill.style.height = `${h.toFixed(2)}px`;
  }, []);

  const syncToActive = useCallback(
    (forceImmediate = false) => {
      const container = containerRef.current;
      if (!container) return;

      if (!activeKey) {
        if (opIdRef.current !== null) {
          springEngine.setTarget(opIdRef.current, 0, { settleSeconds: 0.18, damping: 1.0 }, forceImmediate);
        }
        return;
      }

      const activeEl = itemRefs.current.get(activeKey);
      if (!activeEl || !activeEl.isConnected) return;

      const x = activeEl.offsetLeft;
      const y = activeEl.offsetTop;
      const w = activeEl.offsetWidth;
      const h = activeEl.offsetHeight;

      const firstTime = !curRectRef.current.initialized;
      curRectRef.current.initialized = true;
      const immediate = firstTime || forceImmediate;

      if (xIdRef.current !== null) springEngine.setTarget(xIdRef.current, x, params, immediate);
      if (yIdRef.current !== null) springEngine.setTarget(yIdRef.current, y, params, immediate);
      if (wIdRef.current !== null) springEngine.setTarget(wIdRef.current, w, params, immediate);
      if (hIdRef.current !== null) springEngine.setTarget(hIdRef.current, h, params, immediate);
      if (opIdRef.current !== null) springEngine.setTarget(opIdRef.current, 1, { settleSeconds: 0.16, damping: 1.0 }, immediate);

      if (immediate) {
        curRectRef.current = { x, y, w, h, opacity: 1, initialized: true };
        applyPill();
      }
    },
    [activeKey, applyPill, params]
  );

  useLayoutEffect(() => {
    const xId = springEngine.register(0, params, (v) => {
      curRectRef.current.x = v;
      applyPill();
    });
    const yId = springEngine.register(0, params, (v) => {
      curRectRef.current.y = v;
      applyPill();
    });
    const wId = springEngine.register(0, params, (v) => {
      curRectRef.current.w = v;
      applyPill();
    });
    const hId = springEngine.register(0, params, (v) => {
      curRectRef.current.h = v;
      applyPill();
    });
    const opId = springEngine.register(0, { settleSeconds: 0.16, damping: 1.0 }, (v) => {
      curRectRef.current.opacity = v;
      applyPill();
    });
    xIdRef.current = xId;
    yIdRef.current = yId;
    wIdRef.current = wId;
    hIdRef.current = hId;
    opIdRef.current = opId;

    return () => {
      springEngine.unregister(xId);
      springEngine.unregister(yId);
      springEngine.unregister(wId);
      springEngine.unregister(hId);
      springEngine.unregister(opId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applyPill]);

  useLayoutEffect(() => {
    syncToActive(false);
  }, [activeKey, itemCount, syncToActive]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => syncToActive(true));
    ro.observe(container);
    return () => ro.disconnect();
  }, [syncToActive]);

  return { containerRef, pillRef, registerItem };
}

/**
 * 2D FLIP spring animation (`0.42s`, damping `0.85`) for list rows, grid cards, and horizontal queue items.
 */
export function useFlipListSprings(orderedIds: string[]) {
  const prevRectsRef = useRef<Map<string, { left: number; top: number }>>(new Map());
  const rowRefs = useRef<Map<string, HTMLElement>>(new Map());
  const rowCallbacksRef = useRef<Map<string, (el: HTMLElement | null) => void>>(new Map());
  const activeSpringIdsRef = useRef<Map<string, number>>(new Map());

  const registerRow = useCallback((id: string) => {
    let cb = rowCallbacksRef.current.get(id);
    if (!cb) {
      cb = (el: HTMLElement | null) => {
        if (el) rowRefs.current.set(id, el);
        else rowRefs.current.delete(id);
      };
      rowCallbacksRef.current.set(id, cb);
    }
    return cb;
  }, []);

  const orderedKey = orderedIds.join('|');

  useLayoutEffect(() => {
    const nextRects = new Map<string, { left: number; top: number }>();

    orderedIds.forEach((id) => {
      const el = rowRefs.current.get(id);
      if (!el) return;
      const rect = el.getBoundingClientRect();
      nextRects.set(id, { left: rect.left, top: rect.top });

      const prev = prevRectsRef.current.get(id);
      if (prev !== undefined) {
        const deltaX = prev.left - rect.left;
        const deltaY = prev.top - rect.top;
        if (Math.abs(deltaX) > 1 || Math.abs(deltaY) > 1) {
          const oldSpring = activeSpringIdsRef.current.get(id);
          if (oldSpring !== undefined) {
            springEngine.unregister(oldSpring);
          }
          el.style.transform = `translate3d(${deltaX.toFixed(2)}px, ${deltaY.toFixed(2)}px, 0)`;
          const sId = springEngine.register(1, SPRING_PRESETS.listMove, (progress, _vel, done) => {
            if (!el.isConnected) {
              springEngine.unregister(sId);
              activeSpringIdsRef.current.delete(id);
              return;
            }
            const x = deltaX * progress;
            const y = deltaY * progress;
            el.style.transform = done
              ? ''
              : `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0)`;
            if (done) {
              springEngine.unregister(sId);
              activeSpringIdsRef.current.delete(id);
            }
          });
          activeSpringIdsRef.current.set(id, sId);
          springEngine.setTarget(sId, 0, SPRING_PRESETS.listMove);
        }
      }
    });

    prevRectsRef.current = nextRects;
    const activeSet = new Set(orderedIds);
    for (const key of rowCallbacksRef.current.keys()) {
      if (!activeSet.has(key)) rowCallbacksRef.current.delete(key);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderedKey]);

  useEffect(() => {
    const activeSprings = activeSpringIdsRef.current;
    const rowCallbacks = rowCallbacksRef.current;
    return () => {
      activeSprings.forEach((sId) => springEngine.unregister(sId));
      activeSprings.clear();
      rowCallbacks.clear();
    };
  }, []);

  return { registerRow };
}

/**
 * Shared spring exit animation for deleting cards/rows (`0.26s`, critical damping) with 320ms safety guard.
 */
export function useDeleteExitSpring(
  elRef: React.RefObject<HTMLElement | null>,
  isDeleting: boolean,
  id: string,
  onFinishExit: (id: string) => void
): void {
  const exitedRef = useRef(false);
  const onFinishRef = useRef(onFinishExit);
  onFinishRef.current = onFinishExit;

  useLayoutEffect(() => {
    if (!isDeleting) {
      exitedRef.current = false;
      return;
    }
    const el = elRef.current;
    if (!el) return;
    exitedRef.current = false;

    const springId = springEngine.register(
      1,
      { settleSeconds: 0.26, damping: 1.0 },
      (val, _v, done) => {
        const scale = 0.9 + 0.1 * val;
        el.style.opacity = Math.max(0, Math.min(1, val)).toFixed(3);
        el.style.transform = `scale(${scale.toFixed(4)})`;
        if (done && !exitedRef.current) {
          exitedRef.current = true;
          springEngine.unregister(springId);
          onFinishRef.current(id);
        }
      }
    );
    springEngine.setTarget(springId, 0, { settleSeconds: 0.26, damping: 1.0 });

    const safety = setTimeout(() => {
      if (!exitedRef.current) {
        exitedRef.current = true;
        springEngine.unregister(springId);
        onFinishRef.current(id);
      }
    }, 320);

    return () => {
      clearTimeout(safety);
      springEngine.unregister(springId);
    };
  }, [elRef, isDeleting, id]);
}
