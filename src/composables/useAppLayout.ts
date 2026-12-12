import {
  computed,
  getCurrentInstance,
  onMounted,
  onUnmounted,
  readonly,
  ref,
  type ComputedRef,
  type DeepReadonly,
  type Ref,
} from 'vue';

export type ViewportMode = 'mobile' | 'tablet' | 'desktop';

export interface AppLayoutState {
  sidebarOpen: boolean;
  sidebarWidth: number;
  viewportMode: ViewportMode;
}

export interface UseAppLayoutOptions {
  initialWidth?: number;
  initialSidebarOpen?: boolean;
}

export interface AppLayoutController {
  state: ComputedRef<AppLayoutState>;
  sidebarOpen: DeepReadonly<Ref<boolean>>;
  sidebarWidth: ComputedRef<number>;
  viewportMode: ComputedRef<ViewportMode>;
  viewportWidth: DeepReadonly<Ref<number>>;
  isMobile: ComputedRef<boolean>;
  isTablet: ComputedRef<boolean>;
  isDesktop: ComputedRef<boolean>;
  isResizing: DeepReadonly<Ref<boolean>>;
  openSidebar: () => void;
  closeSidebar: () => void;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  updateViewportWidth: (width: number) => void;
}

export const LAYOUT_BREAKPOINTS = {
  mobileMax: 600,
  smallTabletMax: 768,
  tabletMax: 1024,
  largeDesktopMin: 1440,
} as const;

export const SIDEBAR_MIN_WIDTH_PX = 280;
export const SIDEBAR_MAX_DESKTOP_WIDTH_PX = 440;
const RESIZE_SETTLE_MS = 140;

export function resolveViewportMode(viewportWidth: number): ViewportMode {
  const safeWidth = Number.isFinite(viewportWidth) ? Math.max(0, viewportWidth) : 1280;
  if (safeWidth <= LAYOUT_BREAKPOINTS.mobileMax) {
    return 'mobile';
  }
  if (safeWidth <= LAYOUT_BREAKPOINTS.tabletMax) {
    return 'tablet';
  }
  return 'desktop';
}

/**
 * Responsive push-sidebar width calculation:
 * - Mobile (<= 600px): 95vw (leaves ~5% Primary peek strip while keeping Primary dimensions stable)
 * - Small tablet (601–768px): up to 52vw (capped at 380px) so Primary remains meaningfully visible
 * - Large tablet (769–1024px): 380–440px (scales smoothly with viewport)
 * - Standard desktop (1025–1439px): 360–440px
 * - Large desktop (>= 1440px): 380–440px (hard max 440px)
 */
export function computeSidebarWidth(viewportWidth: number): number {
  const safeWidth = Number.isFinite(viewportWidth) ? Math.max(320, viewportWidth) : 1280;

  if (safeWidth <= LAYOUT_BREAKPOINTS.mobileMax) {
    return Math.round(safeWidth * 0.95);
  }

  if (safeWidth <= LAYOUT_BREAKPOINTS.smallTabletMax) {
    return Math.round(Math.max(SIDEBAR_MIN_WIDTH_PX, Math.min(380, safeWidth * 0.52)));
  }

  if (safeWidth <= LAYOUT_BREAKPOINTS.tabletMax) {
    return Math.round(Math.max(380, Math.min(SIDEBAR_MAX_DESKTOP_WIDTH_PX, safeWidth * 0.42)));
  }

  if (safeWidth < LAYOUT_BREAKPOINTS.largeDesktopMin) {
    return Math.round(Math.max(360, Math.min(SIDEBAR_MAX_DESKTOP_WIDTH_PX, safeWidth * 0.3)));
  }

  return Math.round(Math.max(380, Math.min(SIDEBAR_MAX_DESKTOP_WIDTH_PX, safeWidth * 0.28)));
}

/**
 * Single source of truth for application layout state across mobile, tablet, and desktop.
 */
export function useAppLayout(options: UseAppLayoutOptions = {}): AppLayoutController {
  const initialWidth =
    options.initialWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 1280);

  const viewportWidth = ref(initialWidth);
  const viewportMode = computed<ViewportMode>(() => resolveViewportMode(viewportWidth.value));
  const sidebarWidth = computed<number>(() => computeSidebarWidth(viewportWidth.value));

  const sidebarOpen = ref<boolean>(
    options.initialSidebarOpen ?? viewportMode.value === 'desktop',
  );
  const isResizing = ref(false);

  const isMobile = computed(() => viewportMode.value === 'mobile');
  const isTablet = computed(() => viewportMode.value === 'tablet');
  const isDesktop = computed(() => viewportMode.value === 'desktop');

  const state = computed<AppLayoutState>(() => ({
    sidebarOpen: sidebarOpen.value,
    sidebarWidth: sidebarWidth.value,
    viewportMode: viewportMode.value,
  }));

  let resizeTimer: ReturnType<typeof setTimeout> | null = null;

  function clearResizeTimer(): void {
    if (resizeTimer !== null) {
      clearTimeout(resizeTimer);
      resizeTimer = null;
    }
  }

  function openSidebar(): void {
    sidebarOpen.value = true;
  }

  function closeSidebar(): void {
    sidebarOpen.value = false;
  }

  function toggleSidebar(): void {
    sidebarOpen.value = !sidebarOpen.value;
  }

  function setSidebarOpen(open: boolean): void {
    sidebarOpen.value = open;
  }

  function updateViewportWidth(width: number): void {
    if (!Number.isFinite(width) || width <= 0) {
      return;
    }
    viewportWidth.value = width;
  }

  function handleWindowResize(): void {
    if (typeof window === 'undefined') {
      return;
    }
    isResizing.value = true;
    updateViewportWidth(window.innerWidth);
    clearResizeTimer();
    resizeTimer = setTimeout(() => {
      resizeTimer = null;
      isResizing.value = false;
    }, RESIZE_SETTLE_MS);
  }

  if (getCurrentInstance()) {
    onMounted(() => {
      if (typeof window !== 'undefined') {
        updateViewportWidth(window.innerWidth);
        window.addEventListener('resize', handleWindowResize, { passive: true });
      }
    });

    onUnmounted(() => {
      clearResizeTimer();
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', handleWindowResize);
      }
    });
  }

  return {
    state,
    sidebarOpen: readonly(sidebarOpen),
    sidebarWidth,
    viewportMode,
    viewportWidth: readonly(viewportWidth),
    isMobile,
    isTablet,
    isDesktop,
    isResizing: readonly(isResizing),
    openSidebar,
    closeSidebar,
    toggleSidebar,
    setSidebarOpen,
    updateViewportWidth,
  };
}
