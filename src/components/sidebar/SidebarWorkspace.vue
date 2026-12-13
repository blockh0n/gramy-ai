<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterView, useRoute } from 'vue-router';
import { DEFAULT_CONVERSATION_TITLE } from '@/composables/useConversations';
import { useLayerSwipeBack } from '@/composables/useLayerSwipeBack';
import { useSidebarState } from '@/composables/useSidebarState';
import { useWorkspaceContext } from '@/composables/useWorkspaceContext';
import { resolveSecondaryTransitionKey } from '@/router/navigation';
import { ROUTE_NAMES } from '@/router/types';
import SidebarNavigationRouteView from '@/views/sidebar/SidebarNavigationRouteView.vue';
import SidebarApplicationMenu from './SidebarApplicationMenu.vue';
import SidebarNavigationContent from './SidebarNavigationContent.vue';
import SidebarSurfaceLayer from './SidebarSurfaceLayer.vue';
import SidebarUserProfile from './SidebarUserProfile.vue';

const { t } = useI18n();
const route = useRoute();
const { layout, conversations, appSettings, character, sessionEntitlements } =
  useWorkspaceContext();
const sidebarState = useSidebarState({ conversations });

const userDisplayName = computed(() => sessionEntitlements.profile.value?.displayName ?? 'Guest');

const activePlanName = computed<string | null>(() => {
  const planId = sessionEntitlements.activePlanId.value;
  return planId ? t(`settings.subscription.plans.${planId}.name`) : null;
});

const includesEstimatedUsage = computed<boolean>(() => {
  const source = sessionEntitlements.usage.value?.usageSource;
  return source === 'estimated' || source === 'mixed';
});

const pendingUndoTitle = computed(() => {
  const title = conversations.pendingUndo.value?.session.title;
  if (!title || title === DEFAULT_CONVERSATION_TITLE) {
    return t('conversations.newConversation');
  }
  return title;
});

const persistenceWarningText = computed<string | null>(() => {
  const err = conversations.lastPersistenceError.value;
  if (!err) {
    return null;
  }
  if (err.code === 'INDEXEDDB_UNAVAILABLE' || err.code === 'INITIALIZATION_FAILED') {
    return t('settings.cache.warnings.storageUnavailable');
  }
  if (err.code === 'QUOTA_EXCEEDED') {
    return t('settings.cache.warnings.quotaExceeded');
  }
  if (err.code === 'MIGRATION_FAILED') {
    return t('settings.cache.warnings.migrationFailed');
  }
  if (err.code === 'CORRUPTED_RECORD' || err.code === 'SCHEMA_INCOMPATIBLE') {
    return t('settings.cache.warnings.corruptedRecords');
  }
  return t('settings.cache.warnings.saveFailed');
});

const secondaryLayerRef = ref<HTMLElement | null>(null);

const isSecondaryActive = computed(() => !sidebarState.isNavigationRoute.value);
const isSurfaceActive = computed(() => route.meta.layer === 'surface');
const canSwipeSecondary = computed(() => isSecondaryActive.value && !isSurfaceActive.value);
const secondaryTransitionName = ref<'layer-slide' | 'layer-swap'>('layer-slide');

watch(
  [isSecondaryActive, () => resolveSecondaryTransitionKey(route)],
  ([nextActive, nextKey], [prevActive, prevKey]) => {
    secondaryTransitionName.value =
      nextActive && prevActive && nextKey !== prevKey ? 'layer-swap' : 'layer-slide';
  },
  { flush: 'sync' },
);

const secondarySwipe = useLayerSwipeBack({
  enabled: canSwipeSecondary,
  containerRef: secondaryLayerRef,
  prefersReducedMotion: character.prefersReducedMotion,
  onCommit: () => sidebarState.openNavigation(),
});

function isSecondaryRouteActive(activeRoute: {
  matched: readonly { name?: unknown }[];
  name?: unknown;
}): boolean {
  return resolveSecondaryTransitionKey(activeRoute) !== ROUTE_NAMES.navigation;
}

function handleNewConversation(): void {
  conversations.createConversation(true);
  void sidebarState.openNavigation();
  if (layout.isMobile.value) {
    layout.closeSidebar();
  }
}

function handleGlobalKeyDown(event: KeyboardEvent): void {
  if (
    !layout.sidebarOpen.value ||
    !layout.isMobile.value ||
    event.key !== 'Escape' ||
    event.defaultPrevented
  ) {
    return;
  }
  event.preventDefault();
  layout.closeSidebar();
}

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeyDown);
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleGlobalKeyDown);
});
</script>

<template>
  <div class="sidebar-workspace" :aria-label="t('navigation.sidebarWorkspace')">
    <div
      class="navigation-layer"
      :aria-hidden="isSecondaryActive || undefined"
      :inert="isSecondaryActive || undefined"
    >
      <SidebarApplicationMenu
        :character-name="appSettings.displayName.value"
        @close="layout.closeSidebar()"
        @new-conversation="handleNewConversation"
        @open-settings="sidebarState.openSettings()"
        @open-playground="sidebarState.openPlayground()"
      />

      <SidebarNavigationContent>
        <SidebarNavigationRouteView />
      </SidebarNavigationContent>

      <!-- Non-intrusive notice only when local IndexedDB persistence is unavailable or encountered an error -->
      <Transition name="undo-fade">
        <div
          v-if="persistenceWarningText"
          class="sidebar-workspace__storage-warning"
          role="status"
          aria-live="polite"
        >
          <span class="sidebar-workspace__storage-warning-text">
            {{ persistenceWarningText }}
          </span>
          <button
            v-if="conversations.lastPersistenceError.value?.retryable"
            type="button"
            class="sidebar-workspace__undo-action"
            @click="conversations.retryPendingWrites()"
          >
            {{ t('common.retry') }}
          </button>
          <button
            type="button"
            class="sidebar-workspace__undo-dismiss"
            :aria-label="t('common.dismiss')"
            @click="conversations.dismissPersistenceError()"
          >
            ×
          </button>
        </div>
      </Transition>

      <!-- Safe undo bar after deleting a conversation -->
      <Transition name="undo-fade">
        <div
          v-if="conversations.pendingUndo.value"
          class="sidebar-workspace__undo"
          role="status"
          aria-live="polite"
        >
          <span class="sidebar-workspace__undo-text">
            {{ t('notifications.conversationDeleted', { title: pendingUndoTitle }) }}
          </span>
          <button
            type="button"
            class="sidebar-workspace__undo-action"
            @click="conversations.undoDelete()"
          >
            {{ t('common.undo') }}
          </button>
          <button
            type="button"
            class="sidebar-workspace__undo-dismiss"
            :aria-label="t('common.dismiss')"
            @click="conversations.dismissUndo()"
          >
            ×
          </button>
        </div>
      </Transition>

      <SidebarUserProfile
        :display-name="userDisplayName"
        :plan-name="activePlanName"
        :remaining-tokens="sessionEntitlements.remainingTokens.value"
        :token-quota="sessionEntitlements.tokenQuota.value"
        :consumed-tokens="sessionEntitlements.consumedTokens.value"
        :remaining-percentage="sessionEntitlements.remainingPercentage.value"
        :is-quota-exceeded="sessionEntitlements.isQuotaExceeded.value"
        :is-loading="sessionEntitlements.isLoading.value"
        :is-unavailable="sessionEntitlements.isEntitlementUnavailable.value"
        :includes-estimated-usage="includesEstimatedUsage"
        @open-profile="sidebarState.openProfile()"
      />
    </div>

    <div
      ref="secondaryLayerRef"
      class="secondary-layer"
      :class="{ 'secondary-layer--active': isSecondaryActive }"
      :data-layer-swiping="secondarySwipe.isDragging.value ? 'true' : undefined"
      :aria-hidden="!isSecondaryActive || isSurfaceActive || undefined"
      :inert="!isSecondaryActive || isSurfaceActive || undefined"
      @pointerdown="secondarySwipe.handlers.onPointerDown"
      @pointermove="secondarySwipe.handlers.onPointerMove"
      @pointerup="secondarySwipe.handlers.onPointerUp"
      @pointercancel="secondarySwipe.handlers.onPointerCancel"
    >
      <RouterView v-slot="{ Component, route: activeRoute }">
        <Transition
          :name="secondaryTransitionName"
          @before-enter="secondarySwipe.onBeforeEnter"
          @after-leave="secondarySwipe.onAfterLeave"
        >
          <div
            v-if="isSecondaryRouteActive(activeRoute) && Component"
            :key="resolveSecondaryTransitionKey(activeRoute)"
            class="secondary-layer__panel"
            :class="{ 'layer-panel--dragging': secondarySwipe.isDragging.value }"
            :style="secondarySwipe.panelStyle.value"
          >
            <component :is="Component" />
          </div>
        </Transition>
      </RouterView>
    </div>

    <SidebarSurfaceLayer />
  </div>
</template>

<style scoped lang="scss">
.sidebar-workspace {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: $color-text-primary;

  &__storage-warning {
    flex-shrink: 0;
    margin: 0 10px 8px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid rgba(240, 179, 108, 0.34);
    background-color: rgba(240, 179, 108, 0.08);
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: $font-size-xs;
  }

  &__storage-warning-text {
    flex: 1;
    min-width: 0;
    line-height: 1.35;
    color: $color-text-secondary;
  }

  &__undo {
    flex-shrink: 0;
    margin: 0 10px 10px;
    padding: 9px 11px;
    border-radius: 11px;
    border: 1px solid $color-border-subtle;
    background-color: var(--control-subtle-hover);
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: $font-size-xs;
  }

  &__undo-text {
    flex: 1;
    min-width: 0;
    color: $color-text-secondary;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__undo-action {
    flex-shrink: 0;
    border: none;
    background: transparent;
    color: $color-accent-text;
    font-size: $font-size-xs;
    font-weight: 600;
    cursor: pointer;
    padding: 2px 4px;

    &:hover {
      text-decoration: underline;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__undo-dismiss {
    flex-shrink: 0;
    border: none;
    background: transparent;
    color: $color-text-muted;
    font-size: 1rem;
    line-height: 1;
    cursor: pointer;
    padding: 0 3px;

    &:hover {
      color: $color-text-primary;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }
}

.navigation-layer {
  position: absolute;
  inset: 0;
  z-index: 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.secondary-layer {
  position: absolute;
  inset: 0;
  z-index: 2;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  pointer-events: none;

  &--active {
    pointer-events: auto;
  }

  &__panel {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background-color: $color-bg-elevated;
    box-shadow: -10px 0 28px $glass-shadow;
    touch-action: pan-y;
    will-change: transform;
    transform: translate3d(var(--layer-drag-x, 0px), 0, 0);
    transition: transform 300ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
}

.layer-panel--dragging {
  transition: none !important;
  user-select: none;
  -webkit-user-select: none;
}

.layer-slide-enter-active,
.layer-slide-leave-active {
  transition: transform 300ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.layer-slide-leave-active {
  pointer-events: none;
}

.layer-slide-enter-from {
  transform: translate3d(100%, 0, 0);
}

.layer-slide-leave-to {
  transform: translate3d(100%, 0, 0);
}

.layer-swap-enter-active {
  z-index: 2;
  transition: transform 300ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.layer-swap-leave-active {
  z-index: 1;
  pointer-events: none;
  transition:
    transform 300ms cubic-bezier(0.2, 0.8, 0.2, 1),
    opacity 240ms cubic-bezier(0.2, 0.8, 0.2, 1);
}

.layer-swap-enter-from {
  transform: translate3d(100%, 0, 0);
}

.layer-swap-leave-to {
  opacity: 0.4;
  transform: translate3d(-12%, 0, 0);
}

.undo-fade-enter-active,
.undo-fade-leave-active {
  transition: opacity 180ms $ease-out-expo, transform 180ms $ease-out-expo;
}

.undo-fade-enter-from,
.undo-fade-leave-to {
  opacity: 0;
  transform: translate3d(0, 6px, 0);
}

@include reduced-motion {
  .secondary-layer__panel {
    transition: none;
  }

  .layer-slide-enter-active,
  .layer-slide-leave-active,
  .layer-swap-enter-active,
  .layer-swap-leave-active,
  .undo-fade-enter-active,
  .undo-fade-leave-active {
    transition: opacity 120ms linear;
  }

  .layer-slide-enter-from,
  .layer-slide-leave-to,
  .layer-swap-enter-from,
  .layer-swap-leave-to,
  .undo-fade-enter-from,
  .undo-fade-leave-to {
    opacity: 0;
    transform: none;
  }
}
</style>
