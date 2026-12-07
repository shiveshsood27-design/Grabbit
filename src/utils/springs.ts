export const FIXED_SPRING_DT = 1 / 480;
export const SETTLE_POS_EPSILON = 0.001;
export const SETTLE_VEL_EPSILON = 0.01;
export const MIN_SPRING_DAMPING = 0.6;

export interface SpringParams {
  settleSeconds: number;
  damping: number;
}

export interface SpringState {
  value: number;
  velocity: number;
  target: number;
  settleSeconds: number;
  damping: number;
  settled: boolean;
}

export const SPRING_PRESETS = {
  hover: { settleSeconds: 0.25, damping: 0.72 },
  sidebarHover: { settleSeconds: 0.26, damping: 0.86 },
  sidebarActive: { settleSeconds: 0.38, damping: 0.78 },
  viewStage: { settleSeconds: 0.38, damping: 0.88 },
  viewCardStagger: { settleSeconds: 0.38, damping: 0.82 },
  toggle: { settleSeconds: 0.30, damping: 0.72 },
  tabPill: { settleSeconds: 0.34, damping: 0.72 },
  open: { settleSeconds: 0.42, damping: 0.72 },
  close: { settleSeconds: 0.28, damping: 1.0 },
  listMove: { settleSeconds: 0.42, damping: 0.85 },
  fade: { settleSeconds: 0.24, damping: 1.0 },
  scroll: { settleSeconds: 0.38, damping: 1.0 },
  pressRelease: { settleSeconds: 0.42, damping: 0.72 },
  queueWidth: { settleSeconds: 0.55, damping: 0.84 },
  queueHeight: { settleSeconds: 0.65, damping: 0.82 },
  progress: { settleSeconds: 0.32, damping: 1.0 },
} as const satisfies Record<string, SpringParams>;

export function normalizeDamping(damping: number): number {
  return Math.max(MIN_SPRING_DAMPING, damping);
}

export function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - clamped, 3);
}

export function createSpringState(
  initialValue: number,
  params: SpringParams = SPRING_PRESETS.open
): SpringState {
  return {
    value: initialValue,
    velocity: 0,
    target: initialValue,
    settleSeconds: Math.max(0.05, params.settleSeconds),
    damping: normalizeDamping(params.damping),
    settled: true,
  };
}

/**
 * Advances a spring state by `elapsedSeconds` using fixed `FIXED_DT = 1/480` sub-steps.
 * Pure, deterministic, Node-testable.
 */
export function stepSpring(state: SpringState, elapsedSeconds: number): SpringState {
  const settleSeconds = Math.max(0.05, state.settleSeconds);
  const damping = normalizeDamping(state.damping);
  const omega = 8 / settleSeconds;
  const omegaSq = omega * omega;

  let value = state.value;
  let velocity = state.velocity;
  const target = state.target;

  if (
    Math.abs(target - value) < SETTLE_POS_EPSILON &&
    Math.abs(velocity) < SETTLE_VEL_EPSILON
  ) {
    return {
      ...state,
      damping,
      value: target,
      velocity: 0,
      settled: true,
    };
  }

  let remaining = Math.max(0, Math.min(0.1, elapsedSeconds));
  while (remaining > 0) {
    const dt = Math.min(FIXED_SPRING_DT, remaining);
    const accel = omegaSq * (target - value) - 2 * damping * omega * velocity;
    velocity += accel * dt;
    value += velocity * dt;
    remaining -= dt;

    if (
      Math.abs(target - value) < SETTLE_POS_EPSILON &&
      Math.abs(velocity) < SETTLE_VEL_EPSILON
    ) {
      return {
        ...state,
        damping,
        value: target,
        velocity: 0,
        settled: true,
      };
    }
  }

  return {
    ...state,
    damping,
    value,
    velocity,
    settled: false,
  };
}

// ============================================================================
// Centralized Single-RAF Spring Engine (Stops Completely When Idle)
// ============================================================================

export interface ManagedSpring {
  id: number;
  state: SpringState;
  onUpdate: (value: number, velocity: number, settled: boolean) => void;
}

class SpringEngine {
  private nextId = 1;
  private springs = new Map<number, ManagedSpring>();
  private rafId: number | null = null;
  private lastFrameMs: number | null = null;

  public register(
    initialValue: number,
    params: SpringParams,
    onUpdate: (value: number, velocity: number, settled: boolean) => void
  ): number {
    const id = this.nextId++;
    this.springs.set(id, {
      id,
      state: createSpringState(initialValue, params),
      onUpdate,
    });
    return id;
  }

  public unregister(id: number): void {
    this.springs.delete(id);
    if (this.springs.size === 0) {
      this.stopLoop();
    }
  }

  public setTarget(
    id: number,
    target: number,
    params?: Partial<SpringParams>,
    immediate = false
  ): void {
    const entry = this.springs.get(id);
    if (!entry) return;

    if (params?.settleSeconds !== undefined) {
      entry.state.settleSeconds = Math.max(0.05, params.settleSeconds);
    }
    if (params?.damping !== undefined) {
      entry.state.damping = normalizeDamping(params.damping);
    }

    if (immediate) {
      entry.state.target = target;
      entry.state.value = target;
      entry.state.velocity = 0;
      entry.state.settled = true;
      entry.onUpdate(target, 0, true);
      if (this.activeCount() === 0) {
        this.stopLoop();
      }
      return;
    }

    // Preserve velocity when target changes mid-flight
    entry.state.target = target;
    const alreadySettled =
      Math.abs(target - entry.state.value) < SETTLE_POS_EPSILON &&
      Math.abs(entry.state.velocity) < SETTLE_VEL_EPSILON;

    if (alreadySettled) {
      entry.state.value = target;
      entry.state.velocity = 0;
      entry.state.settled = true;
      entry.onUpdate(target, 0, true);
      if (this.activeCount() === 0) {
        this.stopLoop();
      }
      return;
    }

    entry.state.settled = false;
    this.ensureLoop();
  }

  public snapValue(id: number, value: number): void {
    const entry = this.springs.get(id);
    if (!entry) return;
    entry.state.value = value;
    entry.state.target = value;
    entry.state.velocity = 0;
    entry.state.settled = true;
    entry.onUpdate(value, 0, true);
    if (this.activeCount() === 0) {
      this.stopLoop();
    }
  }

  public getValue(id: number): number {
    return this.springs.get(id)?.state.value ?? 0;
  }

  public activeCount(): number {
    let count = 0;
    this.springs.forEach((s) => {
      if (!s.state.settled) count += 1;
    });
    return count;
  }

  public isLoopRunning(): boolean {
    return this.rafId !== null;
  }

  private ensureLoop(): void {
    if (this.rafId !== null || typeof requestAnimationFrame !== 'function') return;
    this.lastFrameMs = null;
    this.rafId = requestAnimationFrame(this.tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this.rafId);
    }
    this.rafId = null;
    this.lastFrameMs = null;
  }

  private tick = (nowMs: number): void => {
    this.rafId = null;
    const prevMs = this.lastFrameMs ?? nowMs - 16.6667;
    this.lastFrameMs = nowMs;

    // Real elapsed time in seconds (safe clamp for tab switches)
    const elapsedSeconds = Math.max(0.001, Math.min(0.05, (nowMs - prevMs) / 1000));

    let anyActive = false;
    this.springs.forEach((entry) => {
      if (entry.state.settled) return;
      entry.state = stepSpring(entry.state, elapsedSeconds);
      entry.onUpdate(entry.state.value, entry.state.velocity, entry.state.settled);
      if (!entry.state.settled) {
        anyActive = true;
      }
    });

    if (anyActive) {
      this.rafId = requestAnimationFrame(this.tick);
    } else {
      this.stopLoop();
    }
  };
}

export const springEngine = new SpringEngine();

/**
 * Smoothly scrolls an HTML element to target scrollTop/scrollLeft using a critically damped spring.
 */
export function springScrollTo(
  el: HTMLElement,
  target: { top?: number; left?: number },
  settleSeconds: number = SPRING_PRESETS.scroll.settleSeconds
): () => void {
  const startTop = el.scrollTop;
  const startLeft = el.scrollLeft;
  const goalTop = target.top ?? startTop;
  const goalLeft = target.left ?? startLeft;

  const ids: number[] = [];
  if (target.top !== undefined && Math.abs(goalTop - startTop) > 0.5) {
    const id = springEngine.register(startTop, { settleSeconds, damping: 1.0 }, (val, _vel, done) => {
      el.scrollTop = val;
      if (done) springEngine.unregister(id);
    });
    ids.push(id);
    springEngine.setTarget(id, goalTop, { settleSeconds, damping: 1.0 });
  }
  if (target.left !== undefined && Math.abs(goalLeft - startLeft) > 0.5) {
    const id = springEngine.register(startLeft, { settleSeconds, damping: 1.0 }, (val, _vel, done) => {
      el.scrollLeft = val;
      if (done) springEngine.unregister(id);
    });
    ids.push(id);
    springEngine.setTarget(id, goalLeft, { settleSeconds, damping: 1.0 });
  }

  return () => {
    ids.forEach((id) => springEngine.unregister(id));
  };
}
