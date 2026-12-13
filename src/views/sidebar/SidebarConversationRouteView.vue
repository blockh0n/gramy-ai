<script setup lang="ts">
import { computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ConversationWorkspace from '@/components/chat/ConversationWorkspace.vue';
import { useSidebarState } from '@/composables/useSidebarState';
import { useWorkspaceContext } from '@/composables/useWorkspaceContext';
import { extractConversationIdParam } from '@/router/navigation';
import { ROUTE_NAMES } from '@/router/types';

const route = useRoute();
const router = useRouter();
const { layout, conversations, appSettings } = useWorkspaceContext();
const sidebarState = useSidebarState({ conversations });

const routeConversationId = computed(() => extractConversationIdParam(route));

const resolvedConversation = computed(() => {
  const id = routeConversationId.value;
  if (!id) {
    return null;
  }
  return conversations.getConversationById(id);
});

watch(
  [routeConversationId, () => conversations.isInitialized.value, resolvedConversation],
  ([conversationId, initialized, resolved]) => {
    if (!conversationId) {
      void router.replace({ name: ROUTE_NAMES.navigation });
      return;
    }
    if (!initialized) {
      return;
    }
    if (!resolved) {
      void router.replace({ name: ROUTE_NAMES.navigation });
      return;
    }
    conversations.selectConversation(conversationId);
  },
  { immediate: true },
);

function handleBack(): void {
  void sidebarState.navigateBack();
}

function handleClose(): void {
  layout.closeSidebar();
}

function handleRename(conversationId: string, title: string): void {
  conversations.renameConversation(conversationId, title);
}

function handleDelete(conversationId: string): void {
  const wasActive = conversations.activeConversationId.value === conversationId;
  conversations.deleteConversation(conversationId);
  void sidebarState.syncAfterConversationDeleted(wasActive);
}
</script>

<template>
  <ConversationWorkspace
    v-if="resolvedConversation"
    :is-open="layout.sidebarOpen.value"
    :active-conversation="resolvedConversation"
    :character-name="appSettings.displayName.value"
    :is-loading="conversations.isLoadingActiveConversation.value"
    @back="handleBack"
    @close="handleClose"
    @rename-conversation="handleRename"
    @delete-conversation="handleDelete"
  />
</template>
