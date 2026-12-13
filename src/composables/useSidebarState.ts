import { computed, type ComputedRef } from 'vue';
import {
  useRouter,
  type NavigationFailure,
  type RouteLocationNormalizedLoaded,
  type Router,
} from 'vue-router';
import type { ConversationWorkspaceController } from '@/composables/useConversations';
import { extractConversationIdParam, resolveBackTarget } from '@/router/navigation';
import { ROUTE_NAMES, type NavigationLayer, type SettingsSurfaceKey } from '@/router/types';

export interface UseSidebarStateOptions {
  conversations: Pick<
    ConversationWorkspaceController,
    'activeConversationId' | 'activeConversation' | 'selectConversation' | 'getConversationById'
  >;
  router?: Router;
  route?: RouteLocationNormalizedLoaded;
}

export interface SidebarNavigationController {
  activeLayer: ComputedRef<NavigationLayer>;
  showSidebarChrome: ComputedRef<boolean>;
  isNavigationRoute: ComputedRef<boolean>;
  isConversationRoute: ComputedRef<boolean>;
  isSettingsRoute: ComputedRef<boolean>;
  isProfileRoute: ComputedRef<boolean>;
  isPlaygroundRoute: ComputedRef<boolean>;
  routeConversationId: ComputedRef<string | null>;
  openNavigation: () => Promise<NavigationFailure | void | undefined>;
  openConversation: (conversationId: string) => Promise<boolean>;
  openSettings: () => Promise<NavigationFailure | void | undefined>;
  openSettingsSurface: (surface: SettingsSurfaceKey) => Promise<NavigationFailure | void | undefined>;
  openProfile: () => Promise<NavigationFailure | void | undefined>;
  openPlayground: () => Promise<NavigationFailure | void | undefined>;
  navigateBack: () => Promise<NavigationFailure | void | undefined>;
  syncAfterConversationDeleted: (wasActive: boolean) => Promise<void>;
}

const SURFACE_ROUTE_MAP: Record<SettingsSurfaceKey, string> = {
  general: ROUTE_NAMES.settingsGeneral,
  language: ROUTE_NAMES.settingsLanguage,
  subscription: ROUTE_NAMES.settingsSubscription,
  appearance: ROUTE_NAMES.settingsAppearance,
  character: ROUTE_NAMES.settingsCharacter,
  voice: ROUTE_NAMES.settingsVoice,
  assistant: ROUTE_NAMES.settingsAssistant,
  cache: ROUTE_NAMES.settingsCache,
};

/**
 * Route-derived Sidebar navigation helper.
 *
 * Vue Router is the single source of truth for Sidebar navigation state; no separate
 * sidebarView ref exists that could disagree with the active route.
 */
export function useSidebarState(options: UseSidebarStateOptions): SidebarNavigationController {
  const router = options.router ?? useRouter();
  const activeRoute = computed<RouteLocationNormalizedLoaded>(
    () => options.route ?? router.currentRoute.value,
  );
  const { conversations } = options;

  const activeLayer = computed<NavigationLayer>(
    () => activeRoute.value.meta.layer ?? 'secondary',
  );

  const showSidebarChrome = computed<boolean>(() =>
    Boolean(activeRoute.value.meta.showSidebarChrome),
  );

  const isNavigationRoute = computed<boolean>(
    () => activeRoute.value.name === ROUTE_NAMES.navigation,
  );

  const isConversationRoute = computed<boolean>(
    () => activeRoute.value.name === ROUTE_NAMES.conversation,
  );

  const isSettingsRoute = computed<boolean>(
    () =>
      activeRoute.value.name === ROUTE_NAMES.settings ||
      activeRoute.value.meta.parentRouteName === ROUTE_NAMES.settings,
  );

  const isProfileRoute = computed<boolean>(
    () => activeRoute.value.name === ROUTE_NAMES.profile,
  );

  const isPlaygroundRoute = computed<boolean>(
    () => activeRoute.value.name === ROUTE_NAMES.playground,
  );

  const routeConversationId = computed<string | null>(() =>
    extractConversationIdParam(activeRoute.value),
  );

  function openNavigation(): Promise<NavigationFailure | void | undefined> {
    return router.push({ name: ROUTE_NAMES.navigation });
  }

  async function openConversation(conversationId: string): Promise<boolean> {
    if (!conversations.getConversationById(conversationId)) {
      return false;
    }
    conversations.selectConversation(conversationId);
    await router.push({
      name: ROUTE_NAMES.conversation,
      params: { conversationId },
    });
    return true;
  }

  function openSettings(): Promise<NavigationFailure | void | undefined> {
    return router.push({ name: ROUTE_NAMES.settings });
  }

  function openSettingsSurface(
    surface: SettingsSurfaceKey,
  ): Promise<NavigationFailure | void | undefined> {
    return router.push({ name: SURFACE_ROUTE_MAP[surface] });
  }

  function openProfile(): Promise<NavigationFailure | void | undefined> {
    return router.push({ name: ROUTE_NAMES.profile });
  }

  function openPlayground(): Promise<NavigationFailure | void | undefined> {
    return router.push({ name: ROUTE_NAMES.playground });
  }

  function navigateBack(): Promise<NavigationFailure | void | undefined> {
    return router.push(resolveBackTarget(activeRoute.value));
  }

  async function syncAfterConversationDeleted(wasActive: boolean): Promise<void> {
    if (!wasActive || !isConversationRoute.value) {
      return;
    }
    const nextActive = conversations.activeConversation.value;
    if (nextActive && (nextActive.messageCount ?? nextActive.messages.length) > 0) {
      await router.replace({
        name: ROUTE_NAMES.conversation,
        params: { conversationId: nextActive.id },
      });
      return;
    }
    await router.replace({ name: ROUTE_NAMES.navigation });
  }

  return {
    activeLayer,
    showSidebarChrome,
    isNavigationRoute,
    isConversationRoute,
    isSettingsRoute,
    isProfileRoute,
    isPlaygroundRoute,
    routeConversationId,
    openNavigation,
    openConversation,
    openSettings,
    openSettingsSurface,
    openProfile,
    openPlayground,
    navigateBack,
    syncAfterConversationDeleted,
  };
}
