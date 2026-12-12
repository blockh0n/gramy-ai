<script setup lang="ts">
import ConversationList from '@/components/chat/ConversationList.vue';
import { useSidebarState } from '@/composables/useSidebarState';
import { useWorkspaceContext } from '@/composables/useWorkspaceContext';

const { layout, conversations } = useWorkspaceContext();
const sidebarState = useSidebarState({ conversations });

function handleNewConversation(): void {
  conversations.createConversation(true);
  if (layout.isMobile.value) {
    layout.closeSidebar();
  }
}

function handleSelectConversation(conversationId: string): void {
  void sidebarState.openConversation(conversationId);
}

function handleRenameConversation(conversationId: string, title: string): void {
  conversations.renameConversation(conversationId, title);
}

function handleDeleteConversation(conversationId: string): void {
  conversations.deleteConversation(conversationId);
}
</script>

<template>
  <ConversationList
    :is-open="layout.sidebarOpen.value && sidebarState.isNavigationRoute.value"
    :sessions="conversations.sortedSessions.value"
    :active-conversation-id="conversations.activeConversationId.value"
    @new-conversation="handleNewConversation"
    @select-conversation="handleSelectConversation"
    @rename-conversation="handleRenameConversation"
    @delete-conversation="handleDeleteConversation"
  />
</template>
