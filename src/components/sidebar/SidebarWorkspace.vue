<script setup lang="ts">
import { onMounted, onUnmounted } from 'vue';
import { RouterView } from 'vue-router';
import { useSidebarState } from '@/composables/useSidebarState';
import { useWorkspaceContext } from '@/composables/useWorkspaceContext';
import { resolveSecondaryTransitionKey } from '@/router/navigation';
import SidebarApplicationMenu from './SidebarApplicationMenu.vue';
import SidebarNavigationContent from './SidebarNavigationContent.vue';
import SidebarUserProfile from './SidebarUserProfile.vue';

const { layout, conversations, appSettings } = useWorkspaceContext();
const sidebarState = useSidebarState({ conversations });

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
  <div class="sidebar-workspace" aria-label="Sidebar workspace">
    <SidebarApplicationMenu
      v-if="sidebarState.showSidebarChrome.value"
      :character-name="appSettings.displayName.value"
      @close="layout.closeSidebar()"
      @new-conversation="handleNewConversation"
      @open-settings="sidebarState.openSettings()"
      @open-playground="sidebarState.openPlayground()"
    />

    <SidebarNavigationContent>
      <RouterView v-slot="{ Component, route: activeRoute }">
        <Transition name="sidebar-view" mode="out-in">
          <component
            :is="Component"
            v-if="Component"
            :key="resolveSecondaryTransitionKey(activeRoute)"
          />
        </Transition>
      </RouterView>
    </SidebarNavigationContent>

    <SidebarUserProfile
      v-if="sidebarState.showSidebarChrome.value"
      :plan-name="appSettings.currentPlanMeta.value.name"
      @open-profile="sidebarState.openSettingsSurface('subscription')"
    />

    <!-- Safe undo bar after deleting a conversation -->
    <Transition name="undo-fade">
      <div
        v-if="conversations.pendingUndo.value"
        class="sidebar-workspace__undo"
        role="status"
        aria-live="polite"
      >
        <span class="sidebar-workspace__undo-text">
          Deleted “{{ conversations.pendingUndo.value.session.title }}”
        </span>
        <button
          type="button"
          class="sidebar-workspace__undo-action"
          @click="conversations.undoDelete()"
        >
          Undo
        </button>
        <button
          type="button"
          class="sidebar-workspace__undo-dismiss"
          aria-label="Dismiss"
          @click="conversations.dismissUndo()"
        >
          ×
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped lang="scss">
.sidebar-workspace {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: $color-text-primary;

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

.sidebar-view-enter-active,
.sidebar-view-leave-active {
  transition:
    opacity 160ms $ease-out-expo,
    transform 180ms $ease-out-expo;
}

.sidebar-view-enter-from {
  opacity: 0;
  transform: translate3d(8px, 0, 0);
}

.sidebar-view-leave-to {
  opacity: 0;
  transform: translate3d(-6px, 0, 0);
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
  .sidebar-view-enter-active,
  .sidebar-view-leave-active,
  .undo-fade-enter-active,
  .undo-fade-leave-active {
    transition: opacity 120ms linear;
  }

  .sidebar-view-enter-from,
  .sidebar-view-leave-to,
  .undo-fade-enter-from,
  .undo-fade-leave-to {
    transform: none;
  }
}
</style>
