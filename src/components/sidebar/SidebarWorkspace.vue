<script setup lang="ts">
import { computed, onMounted, onUnmounted, type DeepReadonly } from 'vue';
import type { SidebarView } from '@/composables/useSidebarState';
import type { DeletedConversationSnapshot } from '@/composables/useConversations';
import type { ChatSession } from '@/types/conversation';
import type { SettingsSectionId } from '@/types/settings';
import SidebarApplicationMenu from './SidebarApplicationMenu.vue';
import SidebarNavigationContent from './SidebarNavigationContent.vue';
import SidebarUserProfile from './SidebarUserProfile.vue';
import ConversationList from '@/components/chat/ConversationList.vue';
import ConversationWorkspace from '@/components/chat/ConversationWorkspace.vue';

interface Props {
  isOpen: boolean;
  isMobile: boolean;
  sidebarView: SidebarView;
  sessions: readonly ChatSession[];
  activeConversation: ChatSession | null;
  activeConversationId: string | null;
  pendingUndo: DeepReadonly<DeletedConversationSnapshot> | null;
  characterName: string;
  planName: string;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'new-conversation'): void;
  (e: 'select-conversation', id: string): void;
  (e: 'back-to-navigation'): void;
  (e: 'rename-conversation', id: string, title: string): void;
  (e: 'delete-conversation', id: string): void;
  (e: 'undo-delete'): void;
  (e: 'dismiss-undo'): void;
  (e: 'open-settings', section?: SettingsSectionId): void;
}>();

const isFocusedConversation = computed(
  () => props.sidebarView === 'conversation' && props.activeConversation !== null,
);

function handleGlobalKeyDown(event: KeyboardEvent): void {
  if (!props.isOpen || !props.isMobile || event.key !== 'Escape' || event.defaultPrevented) {
    return;
  }
  event.preventDefault();
  emit('close');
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
    <Transition name="sidebar-view" mode="out-in">
      <!-- DEFAULT NAVIGATION VIEW: Application Menu + Conversations + User Profile -->
      <div
        v-if="!isFocusedConversation"
        key="navigation"
        class="sidebar-workspace__pane"
      >
        <SidebarApplicationMenu
          :character-name="characterName"
          @close="emit('close')"
          @new-conversation="emit('new-conversation')"
          @open-settings="emit('open-settings', $event)"
        />

        <SidebarNavigationContent>
          <ConversationList
            :is-open="isOpen"
            :sessions="sessions"
            :active-conversation-id="activeConversationId"
            @new-conversation="emit('new-conversation')"
            @select-conversation="emit('select-conversation', $event)"
            @rename-conversation="(id, title) => emit('rename-conversation', id, title)"
            @delete-conversation="emit('delete-conversation', $event)"
          />
        </SidebarNavigationContent>

        <SidebarUserProfile
          :plan-name="planName"
          @open-profile-settings="emit('open-settings', 'subscription')"
        />
      </div>

      <!-- FOCUSED CONVERSATION VIEW: Full-height Conversation Workspace -->
      <div
        v-else-if="activeConversation"
        key="conversation"
        class="sidebar-workspace__pane"
      >
        <SidebarNavigationContent>
          <ConversationWorkspace
            :is-open="isOpen"
            :active-conversation="activeConversation"
            :character-name="characterName"
            @back="emit('back-to-navigation')"
            @close="emit('close')"
            @rename-conversation="(id, title) => emit('rename-conversation', id, title)"
            @delete-conversation="emit('delete-conversation', $event)"
          />
        </SidebarNavigationContent>
      </div>
    </Transition>

    <!-- Safe undo bar after deleting a conversation -->
    <Transition name="undo-fade">
      <div v-if="pendingUndo" class="sidebar-workspace__undo" role="status" aria-live="polite">
        <span class="sidebar-workspace__undo-text">
          Deleted “{{ pendingUndo.session.title }}”
        </span>
        <button
          type="button"
          class="sidebar-workspace__undo-action"
          @click="emit('undo-delete')"
        >
          Undo
        </button>
        <button
          type="button"
          class="sidebar-workspace__undo-dismiss"
          aria-label="Dismiss"
          @click="emit('dismiss-undo')"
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

  &__pane {
    flex: 1;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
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
