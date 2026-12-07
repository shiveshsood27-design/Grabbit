import React, { useLayoutEffect, useRef } from 'react';
import { SPRING_PRESETS, springEngine } from '../utils/springs';

interface DirectionalViewStageProps {
  viewKey: string;
  direction: -1 | 0 | 1;
  children: React.ReactNode;
}

/**
 * Flicker-free directional vertical spring transition stage:
 * - Outer stage stays crisp (0.94 -> 1.0) so nested card opacities never double-multiply dark.
 * - Moving down rail (`direction = 1`): glides upward `+10px -> 0px`, `scale(0.994 -> 1)`.
 * - Moving up rail (`direction = -1`): glides downward `-10px -> 0px`, `scale(0.994 -> 1)`.
 * - Child `.grabbit-card` elements enter smoothly with 20ms stagger (`0.86 -> 1.0`).
 */
export const DirectionalViewStage: React.FC<DirectionalViewStageProps> = ({
  viewKey,
  direction,
  children,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    const startY = direction > 0 ? 10 : direction < 0 ? -10 : 5;
    const cardStartY = direction > 0 ? 7 : direction < 0 ? -7 : 4;

    stage.style.opacity = '0.94';
    stage.style.transform = `translate3d(0, ${startY}px, 0) scale(0.994)`;

    const stageId = springEngine.register(0, SPRING_PRESETS.viewStage, (t, _vel, done) => {
      const clampedOpacity = 0.94 + 0.06 * Math.min(1, Math.max(0, t));
      const y = startY * (1 - t);
      const scale = 0.994 + 0.006 * t;

      if (done) {
        stage.style.opacity = '';
        stage.style.transform = '';
        springEngine.unregister(stageId);
      } else {
        stage.style.opacity = clampedOpacity.toFixed(3);
        stage.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
      }
    });
    springEngine.setTarget(stageId, 1, SPRING_PRESETS.viewStage);

    const cardEls = Array.from(
      stage.querySelectorAll<HTMLElement>('.grabbit-card, [data-stagger-card]')
    ).slice(0, 8);

    const cardTimers: Array<ReturnType<typeof setTimeout>> = [];
    const cardSpringIds: number[] = [];

    cardEls.forEach((card, index) => {
      card.style.opacity = '0.86';
      card.style.transform = `translate3d(0, ${cardStartY}px, 0)`;

      const timer = setTimeout(() => {
        if (!card.isConnected) return;
        const cId = springEngine.register(
          0,
          SPRING_PRESETS.viewCardStagger,
          (t, _vel, done) => {
            if (!card.isConnected) {
              springEngine.unregister(cId);
              return;
            }
            const cOp = 0.86 + 0.14 * Math.min(1, Math.max(0, t));
            const cy = cardStartY * (1 - t);
            if (done) {
              card.style.opacity = '';
              card.style.transform = '';
              springEngine.unregister(cId);
            } else {
              card.style.opacity = cOp.toFixed(3);
              card.style.transform = `translate3d(0, ${cy.toFixed(2)}px, 0)`;
            }
          }
        );
        cardSpringIds.push(cId);
        springEngine.setTarget(cId, 1, SPRING_PRESETS.viewCardStagger);
      }, index * 20);

      cardTimers.push(timer);
    });

    return () => {
      cardTimers.forEach(clearTimeout);
      springEngine.unregister(stageId);
      cardSpringIds.forEach((id) => springEngine.unregister(id));
      stage.style.opacity = '';
      stage.style.transform = '';
      cardEls.forEach((card) => {
        card.style.opacity = '';
        card.style.transform = '';
      });
    };
  }, [viewKey, direction]);

  return (
    <div
      ref={stageRef}
      data-testid="view-transition-stage"
      data-view={viewKey}
      className="will-change-transform"
    >
      {children}
    </div>
  );
};
