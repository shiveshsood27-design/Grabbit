import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import {
  type HoverIconMotion,
  useInteractiveSpring,
  useSpringEffect,
  useStagedOpenSpring,
} from '../hooks/useSprings';
import { SPRING_PRESETS, springEngine } from '../utils/springs';

interface SpringButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  children: React.ReactNode;
  hoverLiftPx?: number;
  hoverScale?: number;
  hoverMotion?: HoverIconMotion;
}

const SpringButtonInner = React.forwardRef<HTMLButtonElement, SpringButtonProps>(
  (
    {
      children,
      disabled,
      hoverLiftPx = 2,
      hoverScale = 1.02,
      hoverMotion = 'lift',
      className = '',
      onClick,
      onPointerEnter,
      onPointerLeave,
      onPointerDown,
      onPointerUp,
      onPointerCancel,
      ...rest
    },
    forwardedRef
  ) => {
    const { elementRef, bind } = useInteractiveSpring<HTMLButtonElement>({
      disabled: Boolean(disabled),
      hoverLiftPx,
      hoverScale,
      hoverMotion,
    });

    const pointerPropsRef = useRef({
      onPointerEnter,
      onPointerLeave,
      onPointerDown,
      onPointerUp,
      onPointerCancel,
    });
    pointerPropsRef.current = {
      onPointerEnter,
      onPointerLeave,
      onPointerDown,
      onPointerUp,
      onPointerCancel,
    };

    const setRef = useCallback(
      (node: HTMLButtonElement | null) => {
        elementRef.current = node;
        if (typeof forwardedRef === 'function') forwardedRef(node);
        else if (forwardedRef) forwardedRef.current = node;
      },
      [elementRef, forwardedRef]
    );

    const handlePointerEnter = useCallback(
      (e: React.PointerEvent<HTMLButtonElement>) => {
        bind.onPointerEnter();
        pointerPropsRef.current.onPointerEnter?.(e);
      },
      [bind.onPointerEnter]
    );

    const handlePointerLeave = useCallback(
      (e: React.PointerEvent<HTMLButtonElement>) => {
        bind.onPointerLeave();
        pointerPropsRef.current.onPointerLeave?.(e);
      },
      [bind.onPointerLeave]
    );

    const handlePointerDown = useCallback(
      (e: React.PointerEvent<HTMLButtonElement>) => {
        bind.onPointerDown(e);
        pointerPropsRef.current.onPointerDown?.(e);
      },
      [bind.onPointerDown]
    );

    const handlePointerUp = useCallback(
      (e: React.PointerEvent<HTMLButtonElement>) => {
        bind.onPointerUp();
        pointerPropsRef.current.onPointerUp?.(e);
      },
      [bind.onPointerUp]
    );

    const handlePointerCancel = useCallback(
      (e: React.PointerEvent<HTMLButtonElement>) => {
        bind.onPointerCancel();
        pointerPropsRef.current.onPointerCancel?.(e);
      },
      [bind.onPointerCancel]
    );

    return (
      <button
        {...rest}
        ref={setRef}
        disabled={disabled}
        onPointerEnter={handlePointerEnter}
        onPointerLeave={handlePointerLeave}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onClick={onClick}
        className={className}
      >
        {children}
      </button>
    );
  }
);
SpringButtonInner.displayName = 'SpringButton';
export const SpringButton = React.memo(SpringButtonInner);

interface SpringSwitchProps {
  checked: boolean;
  disabled?: boolean;
  onToggle: () => void;
  ariaLabel: string;
  title?: string;
}

export const SpringSwitch: React.FC<SpringSwitchProps> = React.memo(({
  checked,
  disabled = false,
  onToggle,
  ariaLabel,
  title,
}) => {
  const knobRef = useRef<HTMLSpanElement>(null);
  const trackRef = useRef<HTMLButtonElement>(null);

  const targetX = checked ? 22 : 3;

  useSpringEffect(
    targetX,
    SPRING_PRESETS.toggle,
    (val) => {
      if (knobRef.current) {
        knobRef.current.style.transform = `translate3d(${val.toFixed(2)}px, 0, 0)`;
      }
      if (trackRef.current) {
        const progress = Math.max(0, Math.min(1, (val - 3) / 19));
        trackRef.current.style.backgroundColor =
          progress > 0.5 ? 'var(--accent)' : 'var(--surface-3)';
      }
    },
    targetX
  );

  return (
    <button
      ref={trackRef}
      type="button"
      role="switch"
      disabled={disabled}
      aria-checked={checked}
      aria-label={ariaLabel}
      title={title}
      onClick={() => !disabled && onToggle()}
      className={`relative h-6 w-11 shrink-0 rounded-full border disabled:cursor-not-allowed disabled:opacity-35 ${
        checked ? 'border-transparent bg-[var(--accent)]' : 'border-[var(--line-2)] bg-[var(--surface-3)]'
      }`}
    >
      <span
        ref={knobRef}
        className="block h-4 w-4 rounded-full bg-white shadow will-change-transform"
        style={{ transform: `translate3d(${targetX}px, 0, 0)` }}
      />
    </button>
  );
});
SpringSwitch.displayName = 'SpringSwitch';

export interface SpringDropdownOption<T extends string> {
  value: T;
  label: string;
  hint?: string;
  recommended?: boolean;
}

interface SpringDropdownProps<T extends string> {
  id?: string;
  ariaLabel: string;
  value: T;
  options: Array<SpringDropdownOption<T>>;
  onChange: (value: T) => void;
}

export function SpringDropdown<T extends string>({
  id,
  ariaLabel,
  value,
  options,
  onChange,
}: SpringDropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const chevronRef = useRef<SVGSVGElement>(null);
  const { rendered, outerRef, contentRef } = useStagedOpenSpring(open, {
    openSettle: 0.42,
    closeSettle: 0.26,
  });

  useSpringEffect(
    open ? 180 : 0,
    SPRING_PRESETS.toggle,
    (deg) => {
      if (chevronRef.current) {
        chevronRef.current.style.transform = `rotate(${deg.toFixed(1)}deg)`;
      }
    },
    0
  );

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const current = options.find((o) => o.value === value) ?? options[0];

  return (
    <div ref={rootRef} className="relative">
      <button
        id={id}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`grabbit-input type-body flex h-10 w-full items-center justify-between px-3 text-left ${
          open ? 'border-[var(--accent-border)]' : ''
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate text-[var(--text)]">{current?.label}</span>
          {current?.recommended && <span className="rec-label shrink-0">Recommended</span>}
        </span>
        <ChevronDown
          ref={chevronRef}
          className="h-4 w-4 shrink-0 text-[var(--text-3)]"
        />
      </button>

      {rendered && (
        <div
          ref={outerRef}
          role="listbox"
          aria-label={ariaLabel}
          className="grabbit-card-elevated absolute top-full right-0 left-0 z-50 mt-1.5 overflow-hidden p-1.5"
        >
          <div ref={contentRef} className="grabbit-scroll max-h-[220px] space-y-0.5 overflow-y-auto">
            {options.map((opt) => {
              const active = opt.value === value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left ${
                    active
                      ? 'bg-[var(--accent-soft)] text-[var(--text)]'
                      : 'text-[var(--text-2)] hover:bg-[var(--surface-3)] hover:text-[var(--text)]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="type-sm-med truncate">{opt.label}</span>
                      {opt.recommended && <span className="rec-label shrink-0">Recommended</span>}
                    </div>
                    {opt.hint && (
                      <span className="type-xs block truncate text-[var(--text-3)]">{opt.hint}</span>
                    )}
                  </div>
                  {active && <Check className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Animates a newly mounted card/toast/modal cleanly with a 0.42s spring (`damping: 0.72`).
 */
interface SpringPresenceBoxProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  initialScale?: number;
  initialY?: number;
  settleSeconds?: number;
  damping?: number;
}

export const SpringPresenceBox: React.FC<SpringPresenceBoxProps> = React.memo(({
  children,
  className = '',
  initialScale = 0.96,
  initialY = 6,
  settleSeconds = 0.42,
  damping = 0.72,
  ...rest
}) => {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;

    el.style.opacity = '0.35';
    el.style.transform = `translate3d(0, ${initialY}px, 0) scale(${initialScale})`;

    const id = springEngine.register(0, { settleSeconds, damping }, (t, _v, done) => {
      const opacity = 0.35 + 0.65 * Math.min(1, Math.max(0, t));
      const scale = initialScale + (1 - initialScale) * t;
      const y = initialY * (1 - t);
      el.style.opacity = opacity.toFixed(3);
      el.style.transform = done ? '' : `translate3d(0, ${y.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
    });
    springEngine.setTarget(id, 1, { settleSeconds, damping });
    return () => springEngine.unregister(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div ref={ref} {...rest} className={className}>
      {children}
    </div>
  );
});
SpringPresenceBox.displayName = 'SpringPresenceBox';

export const SpringSpinner: React.FC<{ children: React.ReactNode; className?: string }> = React.memo(({
  children,
  className = '',
}) => {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const deg = ((now - start) / 1000) * 360;
      el.style.transform = `rotate(${(deg % 360).toFixed(1)}deg)`;
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <span ref={ref} className={`inline-flex items-center justify-center ${className}`}>
      {children}
    </span>
  );
});
SpringSpinner.displayName = 'SpringSpinner';
