import { onMounted, onUnmounted, type Ref } from 'vue';
import type { DragPhysicsState } from '@/types/character';

export interface CharacterInteractionCallbacks {
  onTap: () => void;
  onDoubleTap: () => void;
  onHoldChange: (holding: boolean) => void;
  onPet: (intensity?: number) => void;
  onPoke: () => void;
  onPressChange: (pressed: boolean) => void;
  onDragStart: () => void;
  onDragMove: (offsetX: number, offsetY: number, speed: number) => void;
  onDragEnd: (releaseVx: number, releaseVy: number, cancelled: boolean) => void;
}

export interface CharacterInteractionOptions {
  triggerRef: Ref<HTMLButtonElement | null>;
  dragPhysics: DragPhysicsState;
  dragDisabled?: Ref<boolean>;
  callbacks: CharacterInteractionCallbacks;
}

const DRAG_THRESHOLD_PX = 9;
const HOLD_DELAY_MS = 420;
const DOUBLE_TAP_WINDOW_MS = 310;
const MAX_SAMPLE_VELOCITY_PX_S = 1400;
const HOVER_PET_DISTANCE_PX = 82;
const HOLD_RUB_PET_DISTANCE_PX = 44;
const PET_EMIT_COOLDOWN_MS = 850;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function clampDragOffset(x: number, y: number): { x: number; y: number } {
  const maxX = Math.max(120, window.innerWidth * 0.38);
  const maxY = Math.max(90, window.innerHeight * 0.28);
  return {
    x: clamp(x, -maxX, maxX),
    y: clamp(y, -maxY, maxY),
  };
}

/**
 * Centralized pointer & touch InteractionController.
 * Recognizes Tap, Double Tap, Hold, Pet (hover stroke or hold-rub), Poke (face tap), and Drag
 * smoothly on desktop and touch devices without pixel-perfect gesture friction.
 */
export function useCharacterInteraction(options: CharacterInteractionOptions) {
  const { triggerRef, dragPhysics, dragDisabled, callbacks } = options;

  let activePointerId: number | null = null;
  let pointerStartX = 0;
  let pointerStartY = 0;
  let pointerDownAt = 0;
  let originOffsetX = 0;
  let originOffsetY = 0;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let lastPointerTime = 0;
  let smoothedVx = 0;
  let smoothedVy = 0;
  let didDrag = false;
  let isHolding = false;
  let didHoldPet = false;
  let holdRubDistance = 0;
  let lastTapTimestamp = 0;
  let lastPetEmitAt = 0;
  let holdTimer: ReturnType<typeof setTimeout> | null = null;

  // Hover-based petting state (desktop mouse gliding gently across Gramy)
  let hoverLastX: number | null = null;
  let hoverLastY: number | null = null;
  let hoverTravelPx = 0;
  let hoverLastDirX = 0;
  let hoverReversals = 0;

  function clearHoldTimer(): void {
    if (holdTimer !== null) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
  }

  function resetHoverPet(): void {
    hoverLastX = null;
    hoverLastY = null;
    hoverTravelPx = 0;
    hoverLastDirX = 0;
    hoverReversals = 0;
  }

  function isPointInFaceZone(clientX: number, clientY: number): boolean {
    const el = triggerRef.value;
    if (!el) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return false;
    }
    const relX = (clientX - rect.left) / rect.width;
    const relY = (clientY - rect.top) / rect.height;
    // Central eye / upper-face area of the cloud creature
    return relX >= 0.34 && relX <= 0.66 && relY >= 0.34 && relY <= 0.54;
  }

  function abortActivePointer(): void {
    clearHoldTimer();
    if (activePointerId === null) {
      return;
    }
    const pointerId = activePointerId;
    activePointerId = null;

    if (triggerRef.value?.hasPointerCapture(pointerId)) {
      triggerRef.value.releasePointerCapture(pointerId);
    }

    callbacks.onPressChange(false);

    if (isHolding) {
      isHolding = false;
      callbacks.onHoldChange(false);
    }

    if (didDrag) {
      didDrag = false;
      smoothedVx = 0;
      smoothedVy = 0;
      callbacks.onDragEnd(0, 0, true);
    }
    didHoldPet = false;
    holdRubDistance = 0;
  }

  function handlePointerDown(event: PointerEvent): void {
    if (event.button !== 0 && event.pointerType === 'mouse') {
      return;
    }

    if (activePointerId !== null) {
      abortActivePointer();
    }

    resetHoverPet();
    activePointerId = event.pointerId;
    pointerStartX = event.clientX;
    pointerStartY = event.clientY;
    pointerDownAt = performance.now();
    originOffsetX = dragPhysics.currentX;
    originOffsetY = dragPhysics.currentY;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    lastPointerTime = pointerDownAt;
    smoothedVx = 0;
    smoothedVy = 0;
    didDrag = false;
    isHolding = false;
    didHoldPet = false;
    holdRubDistance = 0;

    triggerRef.value?.setPointerCapture(event.pointerId);
    callbacks.onPressChange(true);

    clearHoldTimer();
    holdTimer = setTimeout(() => {
      holdTimer = null;
      if (activePointerId !== null && !didDrag) {
        isHolding = true;
        callbacks.onHoldChange(true);
      }
    }, HOLD_DELAY_MS);
  }

  function handlePointerMove(event: PointerEvent): void {
    // 1. Passive hover petting (mouse gliding calmly across Gramy without pressing)
    if (activePointerId === null) {
      if (event.pointerType === 'mouse' && event.buttons === 0) {
        if (hoverLastX !== null && hoverLastY !== null) {
          const dx = event.clientX - hoverLastX;
          const dy = event.clientY - hoverLastY;
          const step = Math.hypot(dx, dy);

          // Gentle stroke speed filter (ignore sudden flicks across the viewport)
          if (step > 1.5 && step < 36) {
            hoverTravelPx += step;
            const dirX = Math.abs(dx) > 2 ? Math.sign(dx) : 0;
            if (dirX !== 0 && hoverLastDirX !== 0 && dirX !== hoverLastDirX) {
              hoverReversals += 1;
            }
            if (dirX !== 0) {
              hoverLastDirX = dirX;
            }

            const now = performance.now();
            const isEnoughForPet =
              (hoverTravelPx >= HOVER_PET_DISTANCE_PX && hoverReversals >= 1) ||
              hoverTravelPx >= HOVER_PET_DISTANCE_PX * 1.7;

            if (isEnoughForPet && now - lastPetEmitAt >= PET_EMIT_COOLDOWN_MS) {
              lastPetEmitAt = now;
              hoverTravelPx = 0;
              hoverReversals = 0;
              callbacks.onPet(1);
            }
          }
        }
        hoverLastX = event.clientX;
        hoverLastY = event.clientY;
      }
      return;
    }

    if (event.pointerId !== activePointerId) {
      return;
    }

    const dxTotal = event.clientX - pointerStartX;
    const dyTotal = event.clientY - pointerStartY;
    const stepDx = event.clientX - lastPointerX;
    const stepDy = event.clientY - lastPointerY;
    const stepDist = Math.hypot(stepDx, stepDy);

    // 2. Touch / mouse hold-and-rub petting when already holding
    if (isHolding && !didDrag) {
      holdRubDistance += stepDist;
      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
      lastPointerTime = performance.now();

      const now = performance.now();
      if (holdRubDistance >= HOLD_RUB_PET_DISTANCE_PX && now - lastPetEmitAt >= PET_EMIT_COOLDOWN_MS) {
        lastPetEmitAt = now;
        holdRubDistance = 0;
        didHoldPet = true;
        callbacks.onPet(1);
      }
      return;
    }

    // 3. Transition to drag when moved before hold threshold (unless drag is temporarily disabled)
    if (!didDrag && !dragDisabled?.value && Math.hypot(dxTotal, dyTotal) >= DRAG_THRESHOLD_PX) {
      clearHoldTimer();
      didDrag = true;
      callbacks.onDragStart();
    }

    if (didDrag) {
      const now = performance.now();
      const dtSec = Math.max(0.012, (now - lastPointerTime) / 1000);
      const instVx = clamp(stepDx / dtSec, -MAX_SAMPLE_VELOCITY_PX_S, MAX_SAMPLE_VELOCITY_PX_S);
      const instVy = clamp(stepDy / dtSec, -MAX_SAMPLE_VELOCITY_PX_S, MAX_SAMPLE_VELOCITY_PX_S);

      smoothedVx = smoothedVx * 0.65 + instVx * 0.35;
      smoothedVy = smoothedVy * 0.65 + instVy * 0.35;

      const clamped = clampDragOffset(originOffsetX + dxTotal, originOffsetY + dyTotal);

      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
      lastPointerTime = now;

      callbacks.onDragMove(clamped.x, clamped.y, stepDist);
    }
  }

  function finishPointerInteraction(event: PointerEvent, cancelled: boolean): void {
    if (activePointerId === null || event.pointerId !== activePointerId) {
      return;
    }

    clearHoldTimer();

    if (triggerRef.value?.hasPointerCapture(event.pointerId)) {
      triggerRef.value.releasePointerCapture(event.pointerId);
    }

    activePointerId = null;
    callbacks.onPressChange(false);

    if (didDrag) {
      didDrag = false;
      const timeSinceMoveMs = performance.now() - lastPointerTime;
      const staleFactor = timeSinceMoveMs > 90 ? 0 : 1 - timeSinceMoveMs / 90;
      const releaseVx = cancelled ? 0 : smoothedVx * staleFactor;
      const releaseVy = cancelled ? 0 : smoothedVy * staleFactor;
      smoothedVx = 0;
      smoothedVy = 0;
      callbacks.onDragEnd(releaseVx, releaseVy, cancelled);
      return;
    }

    if (isHolding) {
      isHolding = false;
      const wasPetted = didHoldPet;
      didHoldPet = false;
      holdRubDistance = 0;
      callbacks.onHoldChange(false);
      if (wasPetted) {
        return;
      }
      return;
    }

    if (cancelled) {
      return;
    }

    const now = performance.now();
    const pressDuration = now - pointerDownAt;

    if (now - lastTapTimestamp <= DOUBLE_TAP_WINDOW_MS) {
      lastTapTimestamp = 0;
      callbacks.onDoubleTap();
      return;
    }

    lastTapTimestamp = now;

    if (pressDuration < 240 && isPointInFaceZone(event.clientX, event.clientY)) {
      callbacks.onPoke();
    } else {
      callbacks.onTap();
    }
  }

  function handlePointerLeave(): void {
    resetHoverPet();
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      callbacks.onTap();
    }
  }

  function handleWindowBlurOrHide(): void {
    resetHoverPet();
    if (document.hidden || activePointerId !== null) {
      abortActivePointer();
    }
  }

  onMounted(() => {
    window.addEventListener('blur', handleWindowBlurOrHide);
    document.addEventListener('visibilitychange', handleWindowBlurOrHide);
  });

  onUnmounted(() => {
    abortActivePointer();
    window.removeEventListener('blur', handleWindowBlurOrHide);
    document.removeEventListener('visibilitychange', handleWindowBlurOrHide);
  });

  return {
    handlePointerDown,
    handlePointerMove,
    finishPointerInteraction,
    handlePointerLeave,
    handleKeyDown,
  };
}
