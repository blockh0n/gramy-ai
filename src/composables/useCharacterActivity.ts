import { onMounted, onUnmounted, ref, type Ref } from 'vue';
import type { PointerSnapshot } from '@/types/character';

export interface CharacterActivityOptions {
  shortInactivityMs?: number;
  sleepTimeoutMs: number;
  watchingIdleMs?: number;
  onPointerActive?: () => void;
  onPointerStill?: () => void;
  onMeaningfulInteraction?: () => void;
  onShortInactivity?: () => void;
  onSleepTimeout?: () => void;
  onVisibilityHidden?: () => void;
  onVisibilityRestored?: (awayDurationMs: number) => void;
}

export interface CharacterActivityReturn {
  pointer: PointerSnapshot;
  prefersReducedMotion: Ref<boolean>;
  isDocumentHidden: Ref<boolean>;
  resetInactivity: () => void;
  pauseSleepTimer: () => void;
  resumeSleepTimer: () => void;
}

const MEANINGFUL_MOVE_THRESHOLD_PX = 14;

/**
 * Tracks global pointer coordinates, user activity, browser tab visibility,
 * two-stage inactivity tracking (short pause + prolonged sleep), and reduced motion.
 * Suspends all timers while hidden so returning never triggers queued bursts.
 */
export function useCharacterActivity(
  options: CharacterActivityOptions,
): CharacterActivityReturn {
  const watchingIdleMs = options.watchingIdleMs ?? 2800;
  const shortInactivityMs = options.shortInactivityMs ?? 7500;

  // Non-reactive snapshot updated at pointer event frequency to avoid unnecessary Vue renders
  const pointer: PointerSnapshot = {
    clientX: typeof window !== 'undefined' ? window.innerWidth / 2 : 0,
    clientY: typeof window !== 'undefined' ? window.innerHeight / 2 : 0,
    isActive: false,
    lastMovedAt: 0,
  };

  const prefersReducedMotion = ref(false);
  const isDocumentHidden = ref(typeof document !== 'undefined' ? document.hidden : false);

  let shortInactivityTimer: ReturnType<typeof setTimeout> | null = null;
  let sleepTimer: ReturnType<typeof setTimeout> | null = null;
  let stillnessTimer: ReturnType<typeof setTimeout> | null = null;
  let isInactivityPaused = false;
  let lastSignificantX = pointer.clientX;
  let lastSignificantY = pointer.clientY;
  let hiddenAt: number | null = null;
  let mediaQueryList: MediaQueryList | null = null;

  function clearShortInactivityTimer(): void {
    if (shortInactivityTimer !== null) {
      clearTimeout(shortInactivityTimer);
      shortInactivityTimer = null;
    }
  }

  function clearSleepTimer(): void {
    if (sleepTimer !== null) {
      clearTimeout(sleepTimer);
      sleepTimer = null;
    }
  }

  function clearStillnessTimer(): void {
    if (stillnessTimer !== null) {
      clearTimeout(stillnessTimer);
      stillnessTimer = null;
    }
  }

  function scheduleInactivityTimers(): void {
    clearShortInactivityTimer();
    clearSleepTimer();
    if (isInactivityPaused || isDocumentHidden.value) {
      return;
    }

    if (shortInactivityMs > 0 && shortInactivityMs < options.sleepTimeoutMs) {
      shortInactivityTimer = setTimeout(() => {
        shortInactivityTimer = null;
        if (!isDocumentHidden.value && !isInactivityPaused) {
          options.onShortInactivity?.();
        }
      }, shortInactivityMs);
    }

    sleepTimer = setTimeout(() => {
      sleepTimer = null;
      if (!isDocumentHidden.value && !isInactivityPaused) {
        options.onSleepTimeout?.();
      }
    }, options.sleepTimeoutMs);
  }

  function resetInactivity(): void {
    scheduleInactivityTimers();
  }

  function pauseSleepTimer(): void {
    isInactivityPaused = true;
    clearShortInactivityTimer();
    clearSleepTimer();
  }

  function resumeSleepTimer(): void {
    isInactivityPaused = false;
    scheduleInactivityTimers();
  }

  function handlePointerMove(event: PointerEvent): void {
    if (isDocumentHidden.value) {
      return;
    }

    pointer.clientX = event.clientX;
    pointer.clientY = event.clientY;
    pointer.isActive = true;
    pointer.lastMovedAt = performance.now();

    const delta = Math.hypot(
      event.clientX - lastSignificantX,
      event.clientY - lastSignificantY,
    );

    if (delta >= MEANINGFUL_MOVE_THRESHOLD_PX) {
      lastSignificantX = event.clientX;
      lastSignificantY = event.clientY;
      resetInactivity();
      options.onPointerActive?.();

      clearStillnessTimer();
      stillnessTimer = setTimeout(() => {
        stillnessTimer = null;
        options.onPointerStill?.();
      }, watchingIdleMs);
    }
  }

  function handlePointerLeave(): void {
    pointer.isActive = false;
    clearStillnessTimer();
    options.onPointerStill?.();
  }

  function handleUserInteraction(): void {
    if (isDocumentHidden.value) {
      return;
    }
    resetInactivity();
    options.onMeaningfulInteraction?.();
  }

  function handleKeyDown(event: KeyboardEvent): void {
    if (isDocumentHidden.value) {
      return;
    }
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) {
      return;
    }
    resetInactivity();
    options.onMeaningfulInteraction?.();
  }

  function handleVisibilityChange(): void {
    if (document.hidden) {
      isDocumentHidden.value = true;
      hiddenAt = Date.now();
      pointer.isActive = false;
      clearShortInactivityTimer();
      clearSleepTimer();
      clearStillnessTimer();
      options.onVisibilityHidden?.();
    } else {
      isDocumentHidden.value = false;
      const awayDuration = hiddenAt !== null ? Date.now() - hiddenAt : 0;
      hiddenAt = null;
      scheduleInactivityTimers();
      options.onVisibilityRestored?.(awayDuration);
    }
  }

  function handleReducedMotionChange(event: MediaQueryListEvent): void {
    prefersReducedMotion.value = event.matches;
  }

  onMounted(() => {
    pointer.clientX = window.innerWidth / 2;
    pointer.clientY = window.innerHeight / 2;
    lastSignificantX = pointer.clientX;
    lastSignificantY = pointer.clientY;
    isDocumentHidden.value = document.hidden;

    mediaQueryList = window.matchMedia('(prefers-reduced-motion: reduce)');
    prefersReducedMotion.value = mediaQueryList.matches;
    mediaQueryList.addEventListener('change', handleReducedMotionChange);

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    document.addEventListener('pointerleave', handlePointerLeave, { passive: true });
    window.addEventListener('pointerdown', handleUserInteraction, { passive: true });
    window.addEventListener('keydown', handleKeyDown, { passive: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);

    scheduleInactivityTimers();
  });

  onUnmounted(() => {
    clearShortInactivityTimer();
    clearSleepTimer();
    clearStillnessTimer();
    window.removeEventListener('pointermove', handlePointerMove);
    document.removeEventListener('pointerleave', handlePointerLeave);
    window.removeEventListener('pointerdown', handleUserInteraction);
    window.removeEventListener('keydown', handleKeyDown);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    mediaQueryList?.removeEventListener('change', handleReducedMotionChange);
  });

  return {
    pointer,
    prefersReducedMotion,
    isDocumentHidden,
    resetInactivity,
    pauseSleepTimer,
    resumeSleepTimer,
  };
}
