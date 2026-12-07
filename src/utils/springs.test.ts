import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSpringState,
  easeOutCubic,
  FIXED_SPRING_DT,
  MIN_SPRING_DAMPING,
  normalizeDamping,
  SPRING_PRESETS,
  stepSpring,
} from './springs';

test('stepSpring with damping=1.0 is critically damped with zero overshoot', () => {
  let state = createSpringState(0, { settleSeconds: 0.35, damping: 1.0 });
  state = { ...state, target: 100, settled: false };

  let maxObserved = -Infinity;
  for (let i = 0; i < 60; i += 1) {
    state = stepSpring(state, 1 / 60);
    maxObserved = Math.max(maxObserved, state.value);
  }

  assert.ok(maxObserved <= 100.001, `Critically damped spring overshot to ${maxObserved}`);
  assert.equal(state.value, 100);
  assert.equal(state.velocity, 0);
  assert.equal(state.settled, true);
});

test('stepSpring with damping=0.72 produces subtle overshoot and settles cleanly', () => {
  let state = createSpringState(0, { settleSeconds: 0.42, damping: 0.72 });
  state = { ...state, target: 1, settled: false };

  let maxObserved = 0;
  for (let i = 0; i < 90; i += 1) {
    state = stepSpring(state, 1 / 60);
    maxObserved = Math.max(maxObserved, state.value);
  }

  assert.ok(maxObserved > 1.01, `Expected subtle overshoot > 1.01, got ${maxObserved}`);
  assert.ok(maxObserved < 1.08, `Expected subtle overshoot < 1.08, got ${maxObserved}`);
  assert.equal(state.value, 1);
  assert.equal(state.settled, true);
});

test('stepSpring preserves velocity when target reverses mid-flight', () => {
  let state = createSpringState(0, { settleSeconds: 0.42, damping: 0.72 });
  state = { ...state, target: 100, settled: false };

  // Advance partway through flight so velocity is positive
  for (let i = 0; i < 6; i += 1) {
    state = stepSpring(state, 1 / 60);
  }
  const midVelocity = state.velocity;
  const midValue = state.value;
  assert.ok(midVelocity > 0);
  assert.ok(midValue > 0 && midValue < 100);

  // Flip target back to 0 without zeroing velocity
  state = { ...state, target: 0, settled: false };
  const nextStep = stepSpring(state, FIXED_SPRING_DT);
  // Momentum continues briefly upward before deceleration turns it around
  assert.ok(nextStep.value >= midValue);

  for (let i = 0; i < 90; i += 1) {
    state = stepSpring(state, 1 / 60);
  }
  assert.equal(state.value, 0);
  assert.equal(state.settled, true);
});

test('normalizeDamping enforces minimum 0.6 and hover presets match spec', () => {
  assert.equal(normalizeDamping(0.2), MIN_SPRING_DAMPING);
  assert.equal(normalizeDamping(0.72), 0.72);
  assert.equal(SPRING_PRESETS.hover.settleSeconds, 0.25);
  assert.equal(SPRING_PRESETS.hover.damping, 0.72);
  assert.equal(SPRING_PRESETS.sidebarHover.settleSeconds, 0.26);
  assert.equal(SPRING_PRESETS.sidebarHover.damping, 0.86);
  assert.equal(SPRING_PRESETS.sidebarActive.settleSeconds, 0.38);
  assert.equal(SPRING_PRESETS.sidebarActive.damping, 0.78);
  assert.equal(SPRING_PRESETS.viewStage.settleSeconds, 0.38);
  assert.equal(SPRING_PRESETS.viewStage.damping, 0.88);
  assert.equal(SPRING_PRESETS.viewCardStagger.settleSeconds, 0.38);
  assert.equal(SPRING_PRESETS.viewCardStagger.damping, 0.82);
});

test('easeOutCubic matches press-dip boundaries', () => {
  assert.equal(easeOutCubic(0), 0);
  assert.equal(easeOutCubic(1), 1);
  assert.ok(easeOutCubic(0.5) > 0.8);
});
