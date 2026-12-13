import {
  computed,
  getCurrentInstance,
  nextTick,
  onMounted,
  onUnmounted,
  readonly,
  ref,
  toValue,
  watch,
  type ComputedRef,
  type MaybeRefOrGetter,
  type Ref,
  type WatchSource,
} from 'vue';
import { DEFAULT_COMPOSER_DIMENSIONS } from '@/core/composerConfig';

export interface TextareaAutosizeMetrics {
  heightPx: number;
  isScrollable: boolean;
  isMultiline: boolean;
}

export interface TextareaAutosizeElementLike {
  scrollHeight: number;
  style: {
    height: string;
    overflowY: string;
  };
}

export interface UseTextareaAutosizeOptions {
  /** Ref pointing to the target <textarea> element. */
  textareaRef: Ref<TextareaAutosizeElementLike | null>;
  /** Reactive source for the textarea text content. */
  content: MaybeRefOrGetter<string>;
  /** Minimum height in pixels (defaults to DEFAULT_COMPOSER_DIMENSIONS.minHeightPx). */
  minHeight?: MaybeRefOrGetter<number>;
  /** Maximum height in pixels before internal scrolling activates. */
  maxHeight?: MaybeRefOrGetter<number>;
  /** Optional extra reactive sources (e.g. active subscription plan limit) that should trigger recalculation. */
  watchSources?: WatchSource<unknown>[];
}

export interface UseTextareaAutosizeReturn {
  heightPx: Readonly<Ref<number>>;
  isScrollable: Readonly<Ref<boolean>>;
  isMultiline: Readonly<Ref<boolean>>;
  textareaStyle: ComputedRef<{
    height: string;
    minHeight: string;
    maxHeight: string;
    overflowY: 'auto' | 'hidden';
  }>;
  recalculate: () => void;
  resetHeight: () => void;
  dispose: () => void;
}

/**
 * Pure deterministic autosize math shared by runtime DOM measurements and unit tests.
 */
export function computeAutosizeMetrics(params: {
  scrollHeight: number;
  minHeightPx: number;
  maxHeightPx: number;
  isEmpty: boolean;
}): TextareaAutosizeMetrics {
  const safeMin = Math.max(1, Math.round(params.minHeightPx));
  const safeMax = Math.max(safeMin, Math.round(params.maxHeightPx));

  if (params.isEmpty) {
    return {
      heightPx: safeMin,
      isScrollable: false,
      isMultiline: false,
    };
  }

  const measured = Number.isFinite(params.scrollHeight)
    ? Math.max(safeMin, Math.ceil(params.scrollHeight))
    : safeMin;
  const heightPx = Math.min(measured, safeMax);
  const isScrollable = measured > safeMax;
  // Consider multiline once height grows noticeably above single-line minimum
  const isMultiline = heightPx > safeMin + 4;

  return {
    heightPx,
    isScrollable,
    isMultiline,
  };
}

/**
 * Lightweight Vue 3 composable for automatic textarea vertical resizing.
 *
 * - Starts at configurable minimum height.
 * - Expands naturally as lines are added and shrinks when text is removed.
 * - Caps height at configurable maximum and enables internal vertical scrolling.
 * - Recalculates on programmatic content changes, plan changes, and container resizes.
 * - Avoids unnecessary layout work on unrelated app updates.
 */
export function useTextareaAutosize(
  options: UseTextareaAutosizeOptions,
): UseTextareaAutosizeReturn {
  const resolveMinHeight = (): number => {
    const val = toValue(options.minHeight);
    return typeof val === 'number' && Number.isFinite(val) && val > 0
      ? Math.round(val)
      : DEFAULT_COMPOSER_DIMENSIONS.minHeightPx;
  };

  const resolveMaxHeight = (): number => {
    const min = resolveMinHeight();
    const val = toValue(options.maxHeight);
    const candidate =
      typeof val === 'number' && Number.isFinite(val) && val > 0
        ? Math.round(val)
        : DEFAULT_COMPOSER_DIMENSIONS.maxHeightPx;
    return Math.max(min, candidate);
  };

  const heightPx = ref<number>(resolveMinHeight());
  const isScrollable = ref<boolean>(false);
  const isMultiline = ref<boolean>(false);

  let resizeObserver: ResizeObserver | null = null;
  let observedElement: Element | null = null;
  let lastObservedWidth: number | null = null;
  let listeningWindowResize = false;

  function applyMetrics(metrics: TextareaAutosizeMetrics, el: TextareaAutosizeElementLike | null): void {
    heightPx.value = metrics.heightPx;
    isScrollable.value = metrics.isScrollable;
    isMultiline.value = metrics.isMultiline;

    if (el) {
      el.style.height = `${metrics.heightPx}px`;
      el.style.overflowY = metrics.isScrollable ? 'auto' : 'hidden';
    }
  }

  function resetHeight(): void {
    const min = resolveMinHeight();
    const metrics = computeAutosizeMetrics({
      scrollHeight: min,
      minHeightPx: min,
      maxHeightPx: resolveMaxHeight(),
      isEmpty: true,
    });
    applyMetrics(metrics, options.textareaRef.value);
  }

  function recalculate(): void {
    const min = resolveMinHeight();
    const max = resolveMaxHeight();
    const text = toValue(options.content) ?? '';
    const el = options.textareaRef.value;

    if (text.length === 0) {
      applyMetrics(
        computeAutosizeMetrics({
          scrollHeight: min,
          minHeightPx: min,
          maxHeightPx: max,
          isEmpty: true,
        }),
        el,
      );
      return;
    }

    if (!el) {
      // Headless / pre-mount fallback
      applyMetrics(
        computeAutosizeMetrics({
          scrollHeight: min,
          minHeightPx: min,
          maxHeightPx: max,
          isEmpty: false,
        }),
        null,
      );
      return;
    }

    // Collapse to minHeight before reading scrollHeight so deleting lines shrinks accurately
    el.style.height = `${min}px`;
    const measuredScrollHeight = el.scrollHeight;
    const metrics = computeAutosizeMetrics({
      scrollHeight: measuredScrollHeight,
      minHeightPx: min,
      maxHeightPx: max,
      isEmpty: false,
    });
    applyMetrics(metrics, el);
  }

  function detachResizeListeners(): void {
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    observedElement = null;
    lastObservedWidth = null;
    if (listeningWindowResize && typeof window !== 'undefined') {
      window.removeEventListener('resize', handleWindowResize);
      listeningWindowResize = false;
    }
  }

  function handleWindowResize(): void {
    recalculate();
  }

  function attachResizeObserver(el: TextareaAutosizeElementLike | null): void {
    detachResizeListeners();
    if (!el) {
      return;
    }

    const isDomElement = typeof Element !== 'undefined' && el instanceof Element;
    if (isDomElement && typeof ResizeObserver !== 'undefined') {
      observedElement = el;
      resizeObserver = new ResizeObserver((entries) => {
        const entry = entries[0];
        if (!entry) {
          return;
        }
        const nextWidth = Math.round(entry.contentRect.width);
        // Only recalculate when available width changes (ignore our own vertical height updates!)
        if (lastObservedWidth === null) {
          lastObservedWidth = nextWidth;
          return;
        }
        if (nextWidth !== lastObservedWidth) {
          lastObservedWidth = nextWidth;
          recalculate();
        }
      });
      resizeObserver.observe(observedElement);
    } else if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', handleWindowResize, { passive: true });
      listeningWindowResize = true;
    }
  }

  const stopContentWatch = watch(
    () => [toValue(options.content), resolveMinHeight(), resolveMaxHeight()] as const,
    () => {
      recalculate();
    },
    { flush: 'post' },
  );

  const stopElementWatch = watch(
    options.textareaRef,
    (nextEl) => {
      attachResizeObserver(nextEl);
      void nextTick(() => {
        recalculate();
      });
    },
    { flush: 'post' },
  );

  const extraWatchStops: Array<() => void> = [];
  if (options.watchSources && options.watchSources.length > 0) {
    extraWatchStops.push(
      watch(
        options.watchSources,
        () => {
          recalculate();
        },
        { flush: 'post' },
      ),
    );
  }

  function dispose(): void {
    stopContentWatch();
    stopElementWatch();
    for (const stop of extraWatchStops) {
      stop();
    }
    extraWatchStops.length = 0;
    detachResizeListeners();
  }

  if (getCurrentInstance()) {
    onMounted(() => {
      attachResizeObserver(options.textareaRef.value);
      recalculate();
    });
    onUnmounted(() => {
      dispose();
    });
  }

  const textareaStyle = computed(() => ({
    height: `${heightPx.value}px`,
    minHeight: `${resolveMinHeight()}px`,
    maxHeight: `${resolveMaxHeight()}px`,
    overflowY: isScrollable.value ? ('auto' as const) : ('hidden' as const),
  }));

  return {
    heightPx: readonly(heightPx),
    isScrollable: readonly(isScrollable),
    isMultiline: readonly(isMultiline),
    textareaStyle,
    recalculate,
    resetHeight,
    dispose,
  };
}
