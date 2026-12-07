import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Download, Film, FolderDown, Image as ImageIcon, Settings } from 'lucide-react';
import { APP_ICON, APP_NAME } from '../config/brand';
import {
  type HoverIconMotion,
  useInteractiveSpring,
} from '../hooks/useSprings';
import type { ViewId } from '../types/grabbit';
import { SPRING_PRESETS, springEngine } from '../utils/springs';

interface SidebarProps {
  activeView: ViewId;
  onSelectView: (view: ViewId) => void;
  downloadsCount: number;
  activeViewCounts?: Partial<Record<ViewId, number>>;
}

export const SIDEBAR_VIEW_ORDER: ViewId[] = [
  'grab',
  'mux',
  'pixel',
  'downloads',
  'settings',
];

interface NavItemDef {
  id: ViewId;
  label: string;
  hoverMotion: HoverIconMotion;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}

const TOP_ITEMS: NavItemDef[] = [
  { id: 'grab', label: 'Grab', hoverMotion: 'grab', icon: Download },
  { id: 'mux', label: 'Mux', hoverMotion: 'shrink', icon: Film },
  { id: 'pixel', label: 'Pixel', hoverMotion: 'convert', icon: ImageIcon },
  { id: 'downloads', label: 'Downloads', hoverMotion: 'nudge', icon: FolderDown },
];

const SETTINGS_ITEM: NavItemDef = {
  id: 'settings',
  label: 'Settings',
  hoverMotion: 'nudge',
  icon: Settings,
};

/**
 * Spring-animated solid matte tooltip pill popping out to the right of hovered icon (`0.26s`, damping `0.86`).
 */
const RailTooltipPill: React.FC<{
  label: string | null;
  topPx: number;
}> = ({ label, topPx }) => {
  const pillRef = useRef<HTMLDivElement>(null);
  const lastLabelRef = useRef<string>('Grab');
  if (label) lastLabelRef.current = label;

  const yIdRef = useRef<number | null>(null);
  const visIdRef = useRef<number | null>(null);
  const stateRef = useRef({ y: topPx, vis: 0 });

  const applyDom = () => {
    const el = pillRef.current;
    if (!el) return;
    const { y, vis } = stateRef.current;
    const tx = -5 * (1 - vis);
    const scale = 0.94 + 0.06 * vis;
    el.style.opacity = Math.min(1, Math.max(0, vis)).toFixed(3);
    el.style.transform = `translate3d(${tx.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
    el.style.visibility = vis <= 0.03 ? 'hidden' : 'visible';
  };

  useLayoutEffect(() => {
    const yId = springEngine.register(topPx, SPRING_PRESETS.sidebarHover, (v) => {
      stateRef.current.y = v;
      applyDom();
    });
    const vId = springEngine.register(0, SPRING_PRESETS.sidebarHover, (v) => {
      stateRef.current.vis = v;
      applyDom();
    });
    yIdRef.current = yId;
    visIdRef.current = vId;
    applyDom();
    return () => {
      springEngine.unregister(yId);
      springEngine.unregister(vId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (yIdRef.current !== null && label) {
      springEngine.setTarget(
        yIdRef.current,
        topPx,
        SPRING_PRESETS.sidebarHover,
        stateRef.current.vis <= 0.05
      );
    }
    if (visIdRef.current !== null) {
      springEngine.setTarget(
        visIdRef.current,
        label ? 1 : 0,
        label ? SPRING_PRESETS.sidebarHover : { settleSeconds: 0.14, damping: 1.0 }
      );
    }
  }, [label, topPx]);

  return (
    <div
      ref={pillRef}
      role="tooltip"
      data-testid="rail-tooltip-pill"
      className="pointer-events-none fixed left-[64px] z-50 flex h-7 items-center rounded-lg border border-[var(--line-2)] bg-[var(--modal-bg)] px-2.5 text-[var(--text)] shadow-lg backdrop-blur-md will-change-transform"
      style={{ top: 0 }}
    >
      <span className="type-xs font-medium whitespace-nowrap">{lastLabelRef.current}</span>
    </div>
  );
};

const ALL_NAV_ITEMS: Record<ViewId, NavItemDef> = {
  grab: TOP_ITEMS[0],
  mux: TOP_ITEMS[1],
  pixel: TOP_ITEMS[2],
  downloads: TOP_ITEMS[3],
  settings: SETTINGS_ITEM,
};

const RailIconButton: React.FC<{
  item: NavItemDef;
  isActive: boolean;
  isHovered: boolean;
  activeTasks: number;
  downloadsCount: number;
  onSelect: () => void;
  onPointerHoverEnter: () => void;
  onPointerHoverMove: (e: React.PointerEvent<HTMLButtonElement>) => void;
  onPointerHoverLeave: () => void;
  registerPuckTarget: (el: HTMLElement | null) => void;
}> = React.memo(({
  item,
  isActive,
  isHovered,
  activeTasks,
  downloadsCount,
  onSelect,
  onPointerHoverEnter,
  onPointerHoverMove,
  onPointerHoverLeave,
  registerPuckTarget,
}) => {
  const Icon = item.icon;
  const hoverBgRef = useRef<HTMLSpanElement>(null);
  const hoverSpringIdRef = useRef<number | null>(null);
  const { iconRef, setHovered, bind } = useInteractiveSpring<HTMLButtonElement>({
    hoverLiftPx: 0,
    hoverScale: 1,
    maxIconScale: 1.12,
    hoverMotion: item.hoverMotion,
  });

  useLayoutEffect(() => {
    const id = springEngine.register(0, SPRING_PRESETS.sidebarHover, (v) => {
      const el = hoverBgRef.current;
      if (!el) return;
      const clamped = Math.max(0, Math.min(1, v));
      const scale = 0.90 + 0.10 * clamped;
      el.style.opacity = clamped.toFixed(3);
      el.style.transform = `scale(${scale.toFixed(4)})`;
    });
    hoverSpringIdRef.current = id;
    return () => springEngine.unregister(id);
  }, []);

  // Drive both icon micro-motion and hover backdrop pill from unified hover state (pointer or wheel)
  useEffect(() => {
    setHovered(isHovered);
    if (hoverSpringIdRef.current !== null) {
      springEngine.setTarget(
        hoverSpringIdRef.current,
        isHovered && !isActive ? 1 : 0,
        SPRING_PRESETS.sidebarHover
      );
    }
  }, [isHovered, isActive, setHovered]);

  return (
    <button
      ref={(el) => {
        bind.ref.current = el;
        registerPuckTarget(el);
      }}
      type="button"
      data-testid={`nav-tab-${item.id}`}
      data-hovered={isHovered ? 'true' : 'false'}
      aria-label={item.label}
      aria-current={isActive ? 'page' : undefined}
      onPointerEnter={() => {
        onPointerHoverEnter();
      }}
      onPointerMove={(e) => {
        onPointerHoverMove(e);
      }}
      onPointerLeave={() => {
        bind.onPointerCancel();
        onPointerHoverLeave();
      }}
      onPointerDown={bind.onPointerDown}
      onPointerUp={bind.onPointerUp}
      onPointerCancel={bind.onPointerCancel}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      className={`group relative z-10 flex h-9 w-9 items-center justify-center rounded-[11px] transition-colors duration-150 focus:outline-none ${
        isActive
          ? ''
          : isHovered
          ? 'text-[var(--text)]'
          : 'text-[var(--text-3)] hover:text-[var(--text)]'
      }`}
    >
      <span
        ref={hoverBgRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 rounded-[11px] border border-[var(--line-2)] will-change-transform"
        style={{ backgroundColor: 'var(--rail-hover-bg)', opacity: 0 }}
      />

      <span
        ref={(el) => {
          iconRef.current = el;
        }}
        className="relative z-10 inline-flex items-center justify-center will-change-transform"
      >
        <Icon
          strokeWidth={1.75}
          className={`h-[19px] w-[19px] transition-colors duration-200 ${
            isActive ? 'text-[var(--rail-puck-fg)]' : ''
          }`}
        />
      </span>

      {activeTasks > 0 && (
        <span
          data-testid={`nav-active-dot-${item.id}`}
          title={`${activeTasks} active task${activeTasks > 1 ? 's' : ''}`}
          className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[var(--accent)]"
        />
      )}

      {item.id === 'downloads' && downloadsCount > 0 && (
        <span
          data-testid="nav-downloads-badge"
          className="type-num absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-lg border border-[var(--chrome)] bg-[var(--accent)] px-1 text-[9px] font-semibold text-white"
        >
          {downloadsCount > 99 ? '99+' : downloadsCount}
        </span>
      )}
    </button>
  );
});
RailIconButton.displayName = 'RailIconButton';

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  activeView,
  onSelectView,
  downloadsCount,
  activeViewCounts = {},
}) => {
  const asideRef = useRef<HTMLElement>(null);
  const navContainerRef = useRef<HTMLElement>(null);
  const puckRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Map<ViewId, HTMLElement>>(new Map());

  const [hoveredView, setHoveredView] = useState<ViewId | null>(null);
  const [tooltipTopPx, setTooltipTopPx] = useState<number>(80);

  const activeViewRef = useRef(activeView);
  activeViewRef.current = activeView;
  const onSelectViewRef = useRef(onSelectView);
  onSelectViewRef.current = onSelectView;
  const hoveredViewRef = useRef<ViewId | null>(hoveredView);
  hoveredViewRef.current = hoveredView;

  const hoverSourceRef = useRef<'pointer' | 'wheel'>('pointer');
  const wheelPointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const wheelAccumRef = useRef(0);

  const puckStateRef = useRef({ x: 0, y: 0, velY: 0, initialized: false });
  const puckXIdRef = useRef<number | null>(null);
  const puckYIdRef = useRef<number | null>(null);

  const syncTooltipForView = (view: ViewId | null) => {
    if (!view) return;
    const btnEl = itemRefs.current.get(view);
    if (!btnEl) return;
    const rect = btnEl.getBoundingClientRect();
    setTooltipTopPx(rect.top + (rect.height - 28) / 2);
  };

  const applyPuckTransform = () => {
    const el = puckRef.current;
    if (!el || !puckStateRef.current.initialized) return;
    const { x, y, velY } = puckStateRef.current;
    const stretchY = 1 + Math.min(0.14, Math.abs(velY) * 0.00028);
    const squashX = 1 / Math.sqrt(stretchY);
    el.style.opacity = '1';
    el.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) scale(${squashX.toFixed(4)}, ${stretchY.toFixed(4)})`;
  };

  useLayoutEffect(() => {
    const xId = springEngine.register(0, SPRING_PRESETS.sidebarActive, (v) => {
      puckStateRef.current.x = v;
      applyPuckTransform();
    });
    const yId = springEngine.register(0, SPRING_PRESETS.sidebarActive, (v, vel, done) => {
      puckStateRef.current.y = v;
      puckStateRef.current.velY = done ? 0 : vel;
      applyPuckTransform();
    });
    puckXIdRef.current = xId;
    puckYIdRef.current = yId;

    return () => {
      springEngine.unregister(xId);
      springEngine.unregister(yId);
    };
  }, []);

  const syncPuckToView = (view: ViewId, forceImmediate = false) => {
    const targetEl = itemRefs.current.get(view);
    if (!targetEl) return;
    const x = targetEl.offsetLeft;
    const y = targetEl.offsetTop;
    const immediate = !puckStateRef.current.initialized || forceImmediate;
    puckStateRef.current.initialized = true;

    if (puckXIdRef.current !== null) {
      springEngine.setTarget(puckXIdRef.current, x, SPRING_PRESETS.sidebarActive, immediate);
    }
    if (puckYIdRef.current !== null) {
      springEngine.setTarget(puckYIdRef.current, y, SPRING_PRESETS.sidebarActive, immediate);
    }
    if (immediate) {
      puckStateRef.current.x = x;
      puckStateRef.current.y = y;
      puckStateRef.current.velY = 0;
      applyPuckTransform();
    }
  };

  useLayoutEffect(() => {
    syncPuckToView(activeView, false);
  }, [activeView]);

  useEffect(() => {
    const navEl = navContainerRef.current;
    if (!navEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      syncPuckToView(activeViewRef.current, true);
      if (hoveredViewRef.current) {
        syncTooltipForView(hoveredViewRef.current);
      }
    });
    ro.observe(navEl);
    return () => ro.disconnect();
  }, []);

  // Allow stationary mouse-wheel scrolling over the vertical rail to cycle hover between options
  useEffect(() => {
    const asideEl = asideRef.current;
    if (!asideEl) return;

    const handleWheel = (e: WheelEvent) => {
      const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (delta === 0) return;
      e.preventDefault();
      e.stopPropagation();

      let stepDir = 0;
      if (Math.abs(delta) >= 40) {
        // Discrete mouse wheel notch
        stepDir = delta > 0 ? 1 : -1;
        wheelAccumRef.current = 0;
      } else {
        // High-resolution trackpad accumulation
        wheelAccumRef.current += delta;
        if (Math.abs(wheelAccumRef.current) >= 30) {
          stepDir = wheelAccumRef.current > 0 ? 1 : -1;
          wheelAccumRef.current = 0;
        }
      }

      if (stepDir === 0) return;

      const baseView = hoveredViewRef.current ?? activeViewRef.current;
      const curIdx = SIDEBAR_VIEW_ORDER.indexOf(baseView);
      const safeIdx = curIdx === -1 ? 0 : curIdx;
      const nextIdx =
        (safeIdx + stepDir + SIDEBAR_VIEW_ORDER.length) % SIDEBAR_VIEW_ORDER.length;
      const nextView = SIDEBAR_VIEW_ORDER[nextIdx];

      hoverSourceRef.current = 'wheel';
      wheelPointerPosRef.current = { x: e.clientX, y: e.clientY };
      hoveredViewRef.current = nextView;
      setHoveredView(nextView);
      syncTooltipForView(nextView);
      onSelectViewRef.current(nextView);
    };

    asideEl.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      asideEl.removeEventListener('wheel', handleWheel);
    };
  }, []);

  const activatePointerHover = useCallback((view: ViewId) => {
    hoverSourceRef.current = 'pointer';
    wheelPointerPosRef.current = null;
    wheelAccumRef.current = 0;
    hoveredViewRef.current = view;
    setHoveredView(view);
    syncTooltipForView(view);
  }, []);

  const handlePointerMoveOnItem = useCallback(
    (view: ViewId, e: React.PointerEvent<HTMLButtonElement>) => {
      if (hoverSourceRef.current === 'wheel') {
        const pos = wheelPointerPosRef.current;
        if (pos && Math.hypot(e.clientX - pos.x, e.clientY - pos.y) <= 4) {
          return;
        }
      }
      if (hoverSourceRef.current !== 'pointer' || hoveredViewRef.current !== view) {
        activatePointerHover(view);
      }
    },
    [activatePointerHover]
  );

  const handleSelectWithHoverPriority = useCallback(
    (clickedId: ViewId) => {
      const targetView =
        hoverSourceRef.current === 'wheel' && hoveredViewRef.current
          ? hoveredViewRef.current
          : clickedId;
      hoverSourceRef.current = 'pointer';
      wheelPointerPosRef.current = null;
      wheelAccumRef.current = 0;
      onSelectView(targetView);
    },
    [onSelectView]
  );

  const selectWithPriorityRef = useRef(handleSelectWithHoverPriority);
  selectWithPriorityRef.current = handleSelectWithHoverPriority;

  const itemHandlers = useMemo(() => {
    const map = {} as Record<
      ViewId,
      {
        onSelect: () => void;
        onPointerHoverEnter: () => void;
        onPointerHoverMove: (e: React.PointerEvent<HTMLButtonElement>) => void;
        onPointerHoverLeave: () => void;
        registerPuckTarget: (el: HTMLElement | null) => void;
      }
    >;
    for (const viewId of SIDEBAR_VIEW_ORDER) {
      map[viewId] = {
        onSelect: () => selectWithPriorityRef.current(viewId),
        onPointerHoverEnter: () => activatePointerHover(viewId),
        onPointerHoverMove: (e) => handlePointerMoveOnItem(viewId, e),
        onPointerHoverLeave: () => {
          if (hoverSourceRef.current !== 'wheel' && hoveredViewRef.current === viewId) {
            setHoveredView(null);
          }
        },
        registerPuckTarget: (el) => {
          if (el) itemRefs.current.set(viewId, el);
          else itemRefs.current.delete(viewId);
        },
      };
    }
    return map;
  }, [activatePointerHover, handlePointerMoveOnItem]);

  const clearHover = () => {
    hoverSourceRef.current = 'pointer';
    wheelPointerPosRef.current = null;
    wheelAccumRef.current = 0;
    hoveredViewRef.current = null;
    setHoveredView(null);
  };

  const hoveredLabel = hoveredView ? ALL_NAV_ITEMS[hoveredView].label : null;

  return (
    <>
      <aside
        ref={asideRef}
        data-testid="left-sidebar"
        data-hovered-view={hoveredView ?? ''}
        aria-label={APP_NAME}
        onPointerLeave={clearHover}
        onClick={() => {
          if (hoverSourceRef.current === 'wheel' && hoveredViewRef.current) {
            handleSelectWithHoverPriority(hoveredViewRef.current);
          }
        }}
        className="grabbit-chrome relative z-20 flex w-[56px] shrink-0 flex-col items-center rounded-none border-r border-[var(--line)] py-3 select-none"
      >
        {/* Top Brand Mark aligned inside top-left of rail */}
        <div
          data-tauri-drag-region
          title={APP_NAME}
          className="flex h-9 w-9 shrink-0 items-center justify-center"
        >
          <APP_ICON size={26} />
        </div>

        <div className="my-2 h-[1px] w-5 shrink-0 bg-[var(--line)]" />

        {/* Unified Vertical Navigation Stack */}
        <nav
          ref={navContainerRef}
          aria-label="Primary navigation"
          className="relative flex w-full flex-1 flex-col items-center justify-between pt-0.5 pb-0.5"
        >
          <div
            ref={puckRef}
            data-testid="sidebar-active-indicator"
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 z-0 h-9 w-9 rounded-[11px] will-change-transform"
            style={{
              opacity: 0,
              backgroundColor: 'var(--rail-puck-bg)',
              boxShadow: '0 2px 8px -2px rgba(0, 0, 0, 0.22)',
              transformOrigin: 'center center',
            }}
          />

          {/* Top Tool Stack (Grab, Mux, Pixel, Downloads) */}
          <div className="flex flex-col items-center gap-2">
            {TOP_ITEMS.map((item) => {
              const handlers = itemHandlers[item.id];
              return (
                <RailIconButton
                  key={item.id}
                  item={item}
                  isActive={activeView === item.id}
                  isHovered={hoveredView === item.id}
                  activeTasks={activeViewCounts[item.id] ?? 0}
                  downloadsCount={item.id === 'downloads' ? downloadsCount : 0}
                  onSelect={handlers.onSelect}
                  onPointerHoverEnter={handlers.onPointerHoverEnter}
                  onPointerHoverMove={handlers.onPointerHoverMove}
                  onPointerHoverLeave={handlers.onPointerHoverLeave}
                  registerPuckTarget={handlers.registerPuckTarget}
                />
              );
            })}
          </div>

          {/* Bottom-Anchored Settings Icon */}
          <div className="mt-auto flex flex-col items-center pt-2">
            <RailIconButton
              item={SETTINGS_ITEM}
              isActive={activeView === SETTINGS_ITEM.id}
              isHovered={hoveredView === SETTINGS_ITEM.id}
              activeTasks={activeViewCounts[SETTINGS_ITEM.id] ?? 0}
              downloadsCount={0}
              onSelect={itemHandlers[SETTINGS_ITEM.id].onSelect}
              onPointerHoverEnter={itemHandlers[SETTINGS_ITEM.id].onPointerHoverEnter}
              onPointerHoverMove={itemHandlers[SETTINGS_ITEM.id].onPointerHoverMove}
              onPointerHoverLeave={itemHandlers[SETTINGS_ITEM.id].onPointerHoverLeave}
              registerPuckTarget={itemHandlers[SETTINGS_ITEM.id].registerPuckTarget}
            />
          </div>
        </nav>
      </aside>

      <RailTooltipPill label={hoveredLabel} topPx={tooltipTopPx} />
    </>
  );
});
Sidebar.displayName = 'Sidebar';
