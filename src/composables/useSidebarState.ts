import { computed, readonly, ref, type ComputedRef, type DeepReadonly, type Ref } from 'vue';
import type { ChatSession } from '@/types/conversation';
import type { ConversationWorkspaceController } from '@/composables/useConversations';

export type SidebarView = 'navigation' | 'conversation';

export interface SidebarViewState {
  view: SidebarView;
  selectedConversationId: string | null;
}

export interface UseSidebarStateOptions {
  conversations: Pick<
    ConversationWorkspaceController,
    'activeConversationId' | 'activeConversation' | 'selectConversation' | 'getConversationById'
  >;
  initialView?: SidebarView;
}

export interface SidebarStateController {
  state: ComputedRef<SidebarViewState>;
  view: DeepReadonly<Ref<SidebarView>>;
  selectedConversationId: ComputedRef<string | null>;
  selectedConversation: ComputedRef<ChatSession | null>;
  isNavigationView: ComputedRef<boolean>;
  isFocusedConversationView: ComputedRef<boolean>;
  openNavigation: () => void;
  openConversation: (conversationId: string) => boolean;
  returnToNavigation: () => void;
  syncAfterConversationDeleted: (wasActive: boolean) => void;
}

/**
 * Centralized Sidebar view state for Stage 2 navigation architecture.
 *
 * Keeps Sidebar view transitions ('navigation' vs 'conversation') independent from
 * Sidebar open/closed visibility and viewport sizing in useAppLayout, while referencing
 * useConversations as the single source of truth for conversation selection and data.
 */
export function useSidebarState(options: UseSidebarStateOptions): SidebarStateController {
  const { conversations } = options;

  const view = ref<SidebarView>(options.initialView ?? 'navigation');

  const selectedConversationId = computed<string | null>(
    () => conversations.activeConversationId.value,
  );

  const selectedConversation = computed<ChatSession | null>(
    () => conversations.activeConversation.value,
  );

  const isNavigationView = computed<boolean>(
    () => view.value === 'navigation' || selectedConversation.value === null,
  );

  const isFocusedConversationView = computed<boolean>(
    () => view.value === 'conversation' && selectedConversation.value !== null,
  );

  const state = computed<SidebarViewState>(() => ({
    view: isFocusedConversationView.value ? 'conversation' : 'navigation',
    selectedConversationId: selectedConversationId.value,
  }));

  function openNavigation(): void {
    view.value = 'navigation';
  }

  function openConversation(conversationId: string): boolean {
    const selected = conversations.selectConversation(conversationId);
    if (!selected) {
      return false;
    }
    view.value = 'conversation';
    return true;
  }

  function returnToNavigation(): void {
    view.value = 'navigation';
  }

  function syncAfterConversationDeleted(wasActive: boolean): void {
    if (!wasActive || view.value !== 'conversation') {
      return;
    }
    const active = conversations.activeConversation.value;
    if (!active || active.messages.length === 0) {
      view.value = 'navigation';
    }
  }

  return {
    state,
    view: readonly(view),
    selectedConversationId,
    selectedConversation,
    isNavigationView,
    isFocusedConversationView,
    openNavigation,
    openConversation,
    returnToNavigation,
    syncAfterConversationDeleted,
  };
}
