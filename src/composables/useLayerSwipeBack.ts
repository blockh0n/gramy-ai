import { computed, onUnmounted, ref, watch, type ComputedRef, type Ref } from 'vue';

export const SWIPE_BACK_CONFIG = {
  /** Minimum pointer travel before locking vertical scroll vs horizontal swipe-back. */
  slopPx: 10,
  /** Horizontal delta must beat vertical delta by this ratio to claim a swipe-back drag. */
  verticalBiasRatio: 1.15,
  /** Fraction of active container width required to commit a slow swipe-back. */
  dismissDistanceRatio: 0.3,
  /** Recent rightward velocity (px/ms) required to commit a fast flick. */
  velocityThresholdPxPerMs: 0.55,
  /** Minimum horizontal displacement (px) required even for high-velocity flicks. */
  minVelocityDistancePx: 28,
  /** Recent time window (ms) sampled for pointer release velocity. */
  velocitySampleWindowMs: 120,
  /** Fallback container width (px) when DOM measurement is unavailable. */
  defaultContainerWidthPx: 380,
} as const;

export interface SwipePointerEventLike {
  pointerId: number;
  pointerType?: string;
  button?: number;
  isPrimary?: boolean;
  clientX: number;
  clientY: number;
  timeStamp?: number;
  target: EventTarget | null;
}

export interface UseLayerSwipeBackOptions {
  enabled: Ref<boolean>;
  containerRef: Ref<HTMLElement | null>;
  onCommit: () => Promise<unknown> | void;
  prefersReducedMotion?: Ref<boolean>;
  now?: (eventTimeStamp?: number) => number;
}

export interface LayerSwipeBackController {
  isDragging: Readonly<Ref<boolean>>;
  isCommitting: Readonly<Ref<boolean>>;
  dragOffsetX: Readonly<Ref<number>>;
  dragProgress: ComputedRef<number>;
  panelStyle: ComputedRef<Record<string, string>>;
  handlers: {
    onPointerDown: (event: SwipePointerEventLike) => void;
    onPointerMove: (event: SwipePointerEventLike) => void;
    onPointerUp: (event: SwipePointerEventLike) => void;
    onPointerCancel: (event: SwipePointerEventLike) => void;
  };
  onBeforeEnter: () => void;
  onAfterLeave: () => void;
  reset: () => void;
}

interface VelocitySample {
  x: number;
  t: number;
}

const INTERACTIVE_SELECTOR =
  'input, textarea, select, option, [contenteditable="true"], [data-swipe-ignore]';

function isElementLike(value: unknown): value is Element {
  return typeof value === 'object' && value !== null && 'tagName' in value;
}

function shouldIgnoreTarget(target: EventTarget | null, boundary: HTMLElement | null): boolean {
  if (!isElementLike(target)) {
    return false;
  }

  const closestFn = (target as { closest?: (selector: string) => Element | null }).closest;
  if (typeof closestFn === 'function' && closestFn.call(target, INTERACTIVE_SELECTOR)) {
    return true;
  }

  const tagName = String((target as { tagName?: string }).tagName ?? '').toUpperCase();
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT' || tagName === 'OPTION') {
    return true;
  }

  // Respect horizontal scroll containers nested inside the layer panel.
  if (typeof window !== 'undefined' && typeof HTMLElement !== 'undefined') {
    let cursor: HTMLElement | null = target as HTMLElement;
    while (cursor && cursor !== boundary) {
      if (cursor.scrollWidth > cursor.clientWidth + 2) {
        const overflowX = window.getComputedStyle?.(cursor).overflowX;
        if (overflowX === 'auto' || overflowX === 'scroll') {
          return true;
        }
      }
      cursor = cursor.parentElement;
    }
  }

  return false;
}

function defaultTimestamp(eventTimeStamp?: number): number {
  if (typeof eventTimeStamp === 'number' && Number.isFinite(eventTimeStamp) && eventTimeStamp > 0) {
    return eventTimeStamp;
  }
  return Date.now();
}

export function computeSwipeBackVelocity(
  samples: readonly VelocitySample[],
  nowTime: number,
  windowMs: number = SWIPE_BACK_CONFIG.velocitySampleWindowMs,
): number {
  if (samples.length < 2) {
    return 0;
  }

  const cutoff = nowTime - windowMs;
  let anchor = samples[0];
  for (let i = samples.length - 1; i >= 0; i -= 1) {
    anchor = samples[i];
    if (samples[i].t <= cutoff) {
      break;
    }
  }

  const latest = samples[samples.length - 1];
  const dt = latest.t - anchor.t;
  if (dt <= 0) {
    return 0;
  }
  return (latest.x - anchor.x) / dt;
}

export function useLayerSwipeBack(options: UseLayerSwipeBackOptions): LayerSwipeBackController {
  const isDragging = ref(false);
  const isCommitting = ref(false);
  const dragOffsetX = ref(0);

  const getTimestamp = options.now ?? defaultTimestamp;

  let activePointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let axisDecision: 'pending' | 'horizontal' | 'ignored' = 'pending';
  let samples: VelocitySample[] = [];

  function resolveContainerWidth(): number {
    const width = options.containerRef.value?.clientWidth ?? 0;
    return width > 0 ? width : SWIPE_BACK_CONFIG.defaultContainerWidthPx;
  }

  function releaseCapture(pointerId: number): void {
    const container = options.containerRef.value as
      | (HTMLElement & {
          hasPointerCapture?: (id: number) => boolean;
          releasePointerCapture?: (id: number) => void;
        })
      | null;
    if (!container) {
      return;
    }
    try {
      if (container.hasPointerCapture?.(pointerId)) {
        container.releasePointerCapture?.(pointerId);
      }
    } catch {
      // Ignore synthetic pointer capture mismatches
    }
  }

  function tryAcquireCapture(pointerId: number): void {
    const container = options.containerRef.value as
      | (HTMLElement & { setPointerCapture?: (id: number) => void })
      | null;
    try {
      container?.setPointerCapture?.(pointerId);
    } catch {
      // Ignore synthetic pointer capture mismatches
    }
  }

  function clearActiveTracking(): void {
    if (activePointerId !== null) {
      releaseCapture(activePointerId);
    }
    activePointerId = null;
    axisDecision = 'pending';
    samples = [];
  }

  function reset(): void {
    clearActiveTracking();
    isDragging.value = false;
    isCommitting.value = false;
    dragOffsetX.value = 0;
  }

  function onBeforeEnter(): void {
    clearActiveTracking();
    isDragging.value = false;
    isCommitting.value = false;
    dragOffsetX.value = 0;
  }

  function onAfterLeave(): void {
    clearActiveTracking();
    isDragging.value = false;
    isCommitting.value = false;
    dragOffsetX.value = 0;
  }

  function onPointerDown(event: SwipePointerEventLike): void {
    if (!options.enabled.value || isCommitting.value || options.prefersReducedMotion?.value) {
      return;
    }
    if (event.isPrimary === false) {
      return;
    }
    if (event.pointerType === 'mouse' && typeof event.button === 'number' && event.button !== 0) {
      return;
    }
    if (activePointerId !== null) {
      return;
    }
    if (shouldIgnoreTarget(event.target, options.containerRef.value)) {
      return;
    }

    activePointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    axisDecision = 'pending';
    const ts = getTimestamp(event.timeStamp);
    samples = [{ x: event.clientX, t: ts }];
  }

  function onPointerMove(event: SwipePointerEventLike): void {
    if (
      activePointerId === null ||
      event.pointerId !== activePointerId ||
      axisDecision === 'ignored' ||
      !options.enabled.value ||
      isCommitting.value
    ) {
      return;
    }

    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    const ts = getTimestamp(event.timeStamp);

    if (axisDecision === 'pending') {
      const absDx = Math.abs(dx);
      const absDy = Math.abs(dy);
      if (absDx < SWIPE_BACK_CONFIG.slopPx && absDy < SWIPE_BACK_CONFIG.slopPx) {
        return;
      }

      if (dx <= 0 || absDx <= absDy * SWIPE_BACK_CONFIG.verticalBiasRatio) {
        axisDecision = 'ignored';
        return;
      }

      axisDecision = 'horizontal';
      isDragging.value = true;
      tryAcquireCapture(event.pointerId);
    }

    const width = resolveContainerWidth();
    dragOffsetX.value = Math.max(0, Math.min(dx, width));
    samples.push({ x: event.clientX, t: ts });
    if (samples.length > 10) {
      samples.shift();
    }
  }

  function onPointerUp(event: SwipePointerEventLike): void {
    if (activePointerId === null || event.pointerId !== activePointerId) {
      return;
    }

    const wasHorizontal = axisDecision === 'horizontal' && isDragging.value;
    const ts = getTimestamp(event.timeStamp);
    const width = resolveContainerWidth();
    const finalDx = wasHorizontal
      ? Math.max(0, Math.min(event.clientX - startX, width))
      : 0;

    if (wasHorizontal) {
      samples.push({ x: event.clientX, t: ts });
    }

    const velocity = wasHorizontal ? computeSwipeBackVelocity(samples, ts) : 0;
    clearActiveTracking();

    if (!wasHorizontal || !options.enabled.value || isCommitting.value) {
      isDragging.value = false;
      dragOffsetX.value = 0;
      return;
    }

    const passedDistance = finalDx >= width * SWIPE_BACK_CONFIG.dismissDistanceRatio;
    const passedVelocity =
      finalDx >= SWIPE_BACK_CONFIG.minVelocityDistancePx &&
      velocity >= SWIPE_BACK_CONFIG.velocityThresholdPxPerMs;

    isDragging.value = false;

    if (passedDistance || passedVelocity) {
      isCommitting.value = true;
      dragOffsetX.value = finalDx;
      const committedPromise = options.onCommit();
      if (committedPromise && typeof (committedPromise as Promise<unknown>).then === 'function') {
        void (committedPromise as Promise<unknown>).finally(() => {
          // Safety reset only if navigation aborted and layer remained active.
          if (options.enabled.value && isCommitting.value) {
            isCommitting.value = false;
            dragOffsetX.value = 0;
          }
        });
      }
      return;
    }

    dragOffsetX.value = 0;
  }

  function onPointerCancel(event: SwipePointerEventLike): void {
    if (activePointerId === null || event.pointerId !== activePointerId) {
      return;
    }
    clearActiveTracking();
    isDragging.value = false;
    if (!isCommitting.value) {
      dragOffsetX.value = 0;
    }
  }

  watch(
    () => options.enabled.value,
    (isEnabled) => {
      if (!isEnabled) {
        clearActiveTracking();
        isDragging.value = false;
        if (!isCommitting.value) {
          dragOffsetX.value = 0;
        }
      }
    },
  );

  onUnmounted(() => {
    clearActiveTracking();
  });

  const dragProgress = computed<number>(() => {
    const width = resolveContainerWidth();
    return Math.max(0, Math.min(1, dragOffsetX.value / width));
  });

  const panelStyle = computed<Record<string, string>>(() => {
    if (dragOffsetX.value <= 0) {
      return {} as Record<string, string>;
    }
    return {
      '--layer-drag-x': `${Math.round(dragOffsetX.value * 100) / 100}px`,
    };
  });

  return {
    isDragging,
    isCommitting,
    dragOffsetX,
    dragProgress,
    panelStyle,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
    },
    onBeforeEnter,
    onAfterLeave,
    reset,
  };
}
