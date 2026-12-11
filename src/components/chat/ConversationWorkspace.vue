<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch, type DeepReadonly } from 'vue';
import type { ChatSession } from '@/types/conversation';
import {
  formatMessageTimestamp,
  formatRelativeTimestamp,
  type DeletedConversationSnapshot,
} from '@/composables/useConversations';

interface Props {
  isOpen: boolean;
  isMobile: boolean;
  viewMode: 'list' | 'transcript';
  sessions: readonly ChatSession[];
  activeConversation: ChatSession | null;
  activeConversationId: string | null;
  pendingUndo: DeepReadonly<DeletedConversationSnapshot> | null;
  characterName: string;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'new-conversation'): void;
  (e: 'select-conversation', id: string): void;
  (e: 'back-to-list'): void;
  (e: 'rename-conversation', id: string, title: string): void;
  (e: 'delete-conversation', id: string): void;
  (e: 'undo-delete'): void;
  (e: 'dismiss-undo'): void;
}>();

const openMenuId = ref<string | null>(null);
const confirmDeleteId = ref<string | null>(null);
const editingId = ref<string | null>(null);
const editingDraft = ref('');
const nowTick = ref(Date.now());

const transcriptListRef = ref<HTMLElement | null>(null);
const listRenameInputRef = ref<HTMLInputElement[] | HTMLInputElement | null>(null);
const headerRenameInputRef = ref<HTMLInputElement | null>(null);

// Lightweight touch swipe-left to close mobile drawer
let touchStartX: number | null = null;
let touchStartY: number | null = null;
let timeRefreshInterval: ReturnType<typeof setInterval> | null = null;

const isTranscriptActive = computed(
  () => props.viewMode === 'transcript' && props.activeConversation !== null,
);

function getLastMessagePreview(session: ChatSession): string {
  if (session.messages.length === 0) {
    return 'No messages yet';
  }
  const last = session.messages[session.messages.length - 1];
  const prefix = last.role === 'user' ? 'You: ' : '';
  return `${prefix}${last.content}`;
}

function getRelativeTime(timestamp: number): string {
  return formatRelativeTimestamp(timestamp, nowTick.value);
}

function closeContextMenu(): void {
  openMenuId.value = null;
  confirmDeleteId.value = null;
}

function toggleMenu(conversationId: string): void {
  if (openMenuId.value === conversationId) {
    closeContextMenu();
  } else {
    openMenuId.value = conversationId;
    confirmDeleteId.value = null;
  }
}

function startRename(session: ChatSession): void {
  closeContextMenu();
  editingId.value = session.id;
  editingDraft.value = session.title;
  void nextTick(() => {
    if (isTranscriptActive.value && headerRenameInputRef.value) {
      headerRenameInputRef.value.focus();
      headerRenameInputRef.value.select();
      return;
    }
    const el = Array.isArray(listRenameInputRef.value)
      ? listRenameInputRef.value[0]
      : listRenameInputRef.value;
    el?.focus();
    el?.select();
  });
}

function commitRename(conversationId: string): void {
  if (editingId.value !== conversationId) {
    return;
  }
  const trimmed = editingDraft.value.trim();
  editingId.value = null;
  editingDraft.value = '';
  if (trimmed) {
    emit('rename-conversation', conversationId, trimmed);
  }
}

function cancelRename(): void {
  editingId.value = null;
  editingDraft.value = '';
}

function requestDeleteConfirmation(conversationId: string): void {
  confirmDeleteId.value = conversationId;
}

function confirmDelete(conversationId: string): void {
  closeContextMenu();
  if (editingId.value === conversationId) {
    cancelRename();
  }
  emit('delete-conversation', conversationId);
}

function handleSelectRow(session: ChatSession): void {
  if (editingId.value === session.id) {
    return;
  }
  closeContextMenu();
  emit('select-conversation', session.id);
}

function scrollTranscriptToBottom(smooth = false): void {
  void nextTick(() => {
    const el = transcriptListRef.value;
    if (!el) {
      return;
    }
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    });
  });
}

function handleTouchStart(event: TouchEvent): void {
  if (!props.isMobile || event.touches.length !== 1) {
    return;
  }
  touchStartX = event.touches[0].clientX;
  touchStartY = event.touches[0].clientY;
}

function handleTouchEnd(event: TouchEvent): void {
  if (!props.isMobile || touchStartX === null || touchStartY === null) {
    return;
  }
  const touch = event.changedTouches[0];
  const dx = touch.clientX - touchStartX;
  const dy = Math.abs(touch.clientY - touchStartY);
  touchStartX = null;
  touchStartY = null;

  // Deliberate left swipe dismisses mobile drawer
  if (dx <= -68 && dy < 48) {
    emit('close');
  }
}

function handleGlobalKeyDown(event: KeyboardEvent): void {
  if (!props.isOpen) {
    return;
  }
  if (event.key !== 'Escape') {
    return;
  }
  if (editingId.value !== null) {
    event.preventDefault();
    cancelRename();
    return;
  }
  if (openMenuId.value !== null) {
    event.preventDefault();
    closeContextMenu();
    return;
  }
  if (props.isMobile) {
    event.preventDefault();
    emit('close');
  }
}

function handleDocumentClick(event: MouseEvent): void {
  if (openMenuId.value === null) {
    return;
  }
  const target = event.target as HTMLElement | null;
  if (!target?.closest('[data-conv-menu]')) {
    closeContextMenu();
  }
}

watch(
  () => [isTranscriptActive.value, props.activeConversation?.id, props.activeConversation?.messages.length],
  ([inTranscript], [, prevId, prevLen]) => {
    if (!inTranscript) {
      return;
    }
    const sameChat = prevId === props.activeConversation?.id;
    const grew = typeof prevLen === 'number' && (props.activeConversation?.messages.length ?? 0) > prevLen;
    scrollTranscriptToBottom(sameChat && grew);
  },
  { flush: 'post' },
);

watch(
  () => props.isOpen,
  (open) => {
    if (open) {
      nowTick.value = Date.now();
      if (isTranscriptActive.value) {
        scrollTranscriptToBottom(false);
      }
    } else {
      closeContextMenu();
      cancelRename();
    }
  },
);

watch(
  () => props.viewMode,
  () => {
    closeContextMenu();
    cancelRename();
  },
);

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeyDown);
  document.addEventListener('click', handleDocumentClick);
  timeRefreshInterval = setInterval(() => {
    if (props.isOpen) {
      nowTick.value = Date.now();
    }
  }, 30_000);
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleGlobalKeyDown);
  document.removeEventListener('click', handleDocumentClick);
  if (timeRefreshInterval !== null) {
    clearInterval(timeRefreshInterval);
    timeRefreshInterval = null;
  }
});
</script>

<template>
  <!-- Mobile scrim backdrop (keeps upper-right character visible above z-index 48) -->
  <Transition name="workspace-scrim">
    <div
      v-if="isMobile && isOpen"
      class="workspace-scrim"
      aria-hidden="true"
      @click="emit('close')"
    />
  </Transition>

  <Transition :name="isMobile ? 'workspace-drawer' : 'workspace-rail'">
    <aside
      v-if="isOpen"
      class="workspace-sidebar"
      :class="{
        'workspace-sidebar--mobile': isMobile,
        'workspace-sidebar--desktop': !isMobile,
      }"
      :role="isMobile ? 'dialog' : 'complementary'"
      :aria-modal="isMobile ? 'true' : undefined"
      aria-label="Conversation workspace"
      @touchstart.passive="handleTouchStart"
      @touchend.passive="handleTouchEnd"
    >
      <!-- VIEW A: CONVERSATION LIST -->
      <div v-if="!isTranscriptActive" class="workspace-pane">
        <header class="workspace-header">
          <h2 class="workspace-header__title">Conversations</h2>

          <div class="workspace-header__actions">
            <button
              type="button"
              class="workspace-icon-btn workspace-icon-btn--accent"
              aria-label="New conversation"
              title="New conversation"
              @click="emit('new-conversation')"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M12 5v14" />
                <path d="M5 12h14" />
              </svg>
            </button>

            <button
              type="button"
              class="workspace-icon-btn"
              aria-label="Close sidebar"
              title="Close sidebar"
              @click="emit('close')"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.9"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </button>
          </div>
        </header>

        <div class="workspace-body">
          <!-- Minimal empty state -->
          <div v-if="sessions.length === 0" class="workspace-empty">
            <p class="workspace-empty__text">No conversations yet</p>
            <button
              type="button"
              class="workspace-empty__cta"
              @click="emit('new-conversation')"
            >
              New conversation
            </button>
          </div>

          <ul v-else class="conversation-list" role="list">
            <li
              v-for="session in sessions"
              :key="session.id"
              class="conversation-row"
              :class="{
                'conversation-row--active': session.id === activeConversationId,
                'conversation-row--menu-open': openMenuId === session.id,
              }"
            >
              <!-- Inline rename mode -->
              <form
                v-if="editingId === session.id"
                class="conversation-row__edit"
                @submit.prevent="commitRename(session.id)"
              >
                <input
                  ref="listRenameInputRef"
                  v-model="editingDraft"
                  type="text"
                  class="workspace-rename-input"
                  maxlength="64"
                  aria-label="Rename conversation"
                  @keydown.escape.stop.prevent="cancelRename"
                  @blur="commitRename(session.id)"
                />
              </form>

              <!-- Standard selectable conversation row -->
              <template v-else>
                <button
                  type="button"
                  class="conversation-row__select"
                  :aria-current="session.id === activeConversationId ? 'true' : undefined"
                  @click="handleSelectRow(session)"
                >
                  <div class="conversation-row__top">
                    <span class="conversation-row__title">{{ session.title }}</span>
                    <span class="conversation-row__time">
                      {{ getRelativeTime(session.updatedAt) }}
                    </span>
                  </div>
                  <p class="conversation-row__preview">
                    {{ getLastMessagePreview(session) }}
                  </p>
                </button>

                <div class="conversation-row__menu-wrap" data-conv-menu>
                  <button
                    type="button"
                    class="conversation-row__menu-btn"
                    :aria-expanded="openMenuId === session.id"
                    aria-haspopup="menu"
                    :aria-label="`Options for ${session.title}`"
                    @click.stop="toggleMenu(session.id)"
                  >
                    <svg
                      width="15"
                      height="15"
                      viewBox="0 0 24 24"
                      fill="currentColor"
                      aria-hidden="true"
                    >
                      <circle cx="5" cy="12" r="1.75" />
                      <circle cx="12" cy="12" r="1.75" />
                      <circle cx="19" cy="12" r="1.75" />
                    </svg>
                  </button>

                  <div
                    v-if="openMenuId === session.id"
                    class="workspace-popover"
                    role="menu"
                    @click.stop
                  >
                    <template v-if="confirmDeleteId === session.id">
                      <p class="workspace-popover__confirm-text">Delete this chat?</p>
                      <div class="workspace-popover__confirm-actions">
                        <button
                          type="button"
                          class="workspace-popover__btn workspace-popover__btn--danger"
                          @click="confirmDelete(session.id)"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          class="workspace-popover__btn"
                          @click="confirmDeleteId = null"
                        >
                          Cancel
                        </button>
                      </div>
                    </template>

                    <template v-else>
                      <button
                        type="button"
                        class="workspace-popover__item"
                        role="menuitem"
                        @click="startRename(session)"
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        class="workspace-popover__item workspace-popover__item--danger"
                        role="menuitem"
                        @click="requestDeleteConfirmation(session.id)"
                      >
                        Delete
                      </button>
                    </template>
                  </div>
                </div>
              </template>
            </li>
          </ul>
        </div>
      </div>

      <!-- VIEW B: CONVERSATION TRANSCRIPT -->
      <div v-else-if="activeConversation" class="workspace-pane">
        <header class="workspace-header workspace-header--transcript">
          <button
            type="button"
            class="workspace-icon-btn"
            aria-label="Back to conversations"
            title="Back to conversations"
            @click="emit('back-to-list')"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button>

          <form
            v-if="editingId === activeConversation.id"
            class="workspace-header__edit-form"
            @submit.prevent="commitRename(activeConversation.id)"
          >
            <input
              ref="headerRenameInputRef"
              v-model="editingDraft"
              type="text"
              class="workspace-rename-input"
              maxlength="64"
              aria-label="Rename conversation"
              @keydown.escape.stop.prevent="cancelRename"
              @blur="commitRename(activeConversation.id)"
            />
          </form>

          <h2
            v-else
            class="workspace-header__title workspace-header__title--truncate"
            :title="activeConversation.title"
          >
            {{ activeConversation.title }}
          </h2>

          <div class="workspace-header__actions">
            <div class="workspace-header__menu-wrap" data-conv-menu>
              <button
                type="button"
                class="workspace-icon-btn"
                :aria-expanded="openMenuId === activeConversation.id"
                aria-haspopup="menu"
                aria-label="Conversation options"
                title="Conversation options"
                @click.stop="toggleMenu(activeConversation.id)"
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <circle cx="5" cy="12" r="1.75" />
                  <circle cx="12" cy="12" r="1.75" />
                  <circle cx="19" cy="12" r="1.75" />
                </svg>
              </button>

              <div
                v-if="openMenuId === activeConversation.id"
                class="workspace-popover workspace-popover--header"
                role="menu"
                @click.stop
              >
                <template v-if="confirmDeleteId === activeConversation.id">
                  <p class="workspace-popover__confirm-text">Delete this chat?</p>
                  <div class="workspace-popover__confirm-actions">
                    <button
                      type="button"
                      class="workspace-popover__btn workspace-popover__btn--danger"
                      @click="confirmDelete(activeConversation.id)"
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      class="workspace-popover__btn"
                      @click="confirmDeleteId = null"
                    >
                      Cancel
                    </button>
                  </div>
                </template>

                <template v-else>
                  <button
                    type="button"
                    class="workspace-popover__item"
                    role="menuitem"
                    @click="startRename(activeConversation)"
                  >
                    Rename
                  </button>
                  <button
                    type="button"
                    class="workspace-popover__item workspace-popover__item--danger"
                    role="menuitem"
                    @click="requestDeleteConfirmation(activeConversation.id)"
                  >
                    Delete
                  </button>
                </template>
              </div>
            </div>

            <button
              type="button"
              class="workspace-icon-btn"
              aria-label="Close sidebar"
              title="Close sidebar"
              @click="emit('close')"
            >
              <svg
                width="16"
                height="16"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.9"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </button>
          </div>
        </header>

        <div ref="transcriptListRef" class="workspace-body workspace-body--transcript">
          <div v-if="activeConversation.messages.length === 0" class="workspace-empty">
            <p class="workspace-empty__text">
              Start chatting with {{ characterName }} below.
            </p>
          </div>

          <div v-else class="transcript-list">
            <article
              v-for="msg in activeConversation.messages"
              :key="msg.id"
              class="transcript-entry"
              :class="`transcript-entry--${msg.role}`"
            >
              <div class="transcript-entry__meta">
                <span class="transcript-entry__author">
                  {{ msg.role === 'user' ? 'You' : characterName }}
                </span>
                <span v-if="msg.channel === 'voice'" class="transcript-entry__channel">
                  · Voice
                </span>
                <time class="transcript-entry__time">
                  {{ formatMessageTimestamp(msg.createdAt) }}
                </time>
              </div>
              <p class="transcript-entry__content">{{ msg.content }}</p>
            </article>
          </div>
        </div>
      </div>

      <!-- Safe undo bar after deleting a conversation -->
      <Transition name="undo-fade">
        <div v-if="pendingUndo" class="workspace-undo" role="status" aria-live="polite">
          <span class="workspace-undo__text">
            Deleted “{{ pendingUndo.session.title }}”
          </span>
          <button
            type="button"
            class="workspace-undo__action"
            @click="emit('undo-delete')"
          >
            Undo
          </button>
          <button
            type="button"
            class="workspace-undo__dismiss"
            aria-label="Dismiss"
            @click="emit('dismiss-undo')"
          >
            ×
          </button>
        </div>
      </Transition>
    </aside>
  </Transition>
</template>

<style scoped lang="scss">
.workspace-scrim {
  position: fixed;
  inset: 0;
  z-index: 48;
  background-color: var(--modal-scrim);
  backdrop-filter: blur(4px);
  -webkit-backdrop-filter: blur(4px);
}

.workspace-sidebar {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  color: $color-text-primary;

  &--desktop {
    position: relative;
    z-index: 20;
    width: 304px;
    flex-shrink: 0;
    height: 100%;
    background: linear-gradient(180deg, $glass-highlight 0%, $glass-bg 100%);
    border-right: 1px solid $color-border-subtle;
    backdrop-filter: blur(18px) saturate(130%);
    -webkit-backdrop-filter: blur(18px) saturate(130%);
  }

  &--mobile {
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    z-index: 52;
    width: min(85vw, 400px);
    height: 100dvh;
    padding-top: env(safe-area-inset-top, 0px);
    padding-bottom: env(safe-area-inset-bottom, 0px);
    background: linear-gradient(180deg, $glass-highlight 0%, $glass-bg-elevated 100%);
    border-right: 1px solid $glass-border;
    box-shadow: 16px 0 48px $glass-shadow-elevated;
    backdrop-filter: blur(22px) saturate(140%);
    -webkit-backdrop-filter: blur(22px) saturate(140%);
  }
}

.workspace-pane {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.workspace-header {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 18px 16px 14px;
  border-bottom: 1px solid $color-border-subtle;

  &--transcript {
    padding-left: 12px;
  }

  &__title {
    font-size: $font-size-sm;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: $color-text-primary;
    min-width: 0;

    &--truncate {
      flex: 1;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }

  &__edit-form {
    flex: 1;
    min-width: 0;
  }

  &__actions {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 4px;
  }

  &__menu-wrap {
    position: relative;
  }
}

.workspace-icon-btn {
  width: 34px;
  height: 34px;
  border-radius: 9px;
  border: 1px solid transparent;
  background: transparent;
  color: $color-text-secondary;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  cursor: pointer;
  transition:
    background-color $duration-fast $ease-out-expo,
    color $duration-fast $ease-out-expo,
    border-color $duration-fast $ease-out-expo;

  @include mobile-only {
    width: 40px;
    height: 40px;
  }

  &:hover {
    background-color: var(--control-subtle-hover);
    color: $color-text-primary;
  }

  &:focus-visible {
    @include focus-ring;
  }

  &--accent {
    color: $color-text-primary;
    background-color: var(--control-subtle-bg);
    border-color: $color-border-subtle;

    &:hover {
      border-color: $color-border-hover;
      background-color: var(--control-subtle-hover);
    }
  }
}

.workspace-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 10px 18px;
  overscroll-behavior: contain;

  &--transcript {
    padding: 16px 16px 24px;
  }
}

.workspace-empty {
  height: 100%;
  min-height: 180px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 24px 16px;
  text-align: center;

  &__text {
    font-size: $font-size-xs;
    color: $color-text-muted;
  }

  &__cta {
    min-height: 38px;
    padding: 0 14px;
    border-radius: 10px;
    border: 1px solid $color-border-subtle;
    background-color: var(--control-subtle-bg);
    color: $color-text-primary;
    font-size: $font-size-xs;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      border-color $duration-fast $ease-out-expo;

    &:hover {
      background-color: var(--control-subtle-hover);
      border-color: $color-border-hover;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }
}

.conversation-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.conversation-row {
  position: relative;
  display: flex;
  align-items: center;
  border-radius: 11px;
  transition: background-color $duration-fast $ease-out-expo;

  &:hover,
  &--menu-open {
    background-color: var(--control-subtle-bg);

    .conversation-row__menu-btn {
      opacity: 1;
    }
  }

  &--active {
    background-color: var(--control-subtle-hover);

    .conversation-row__title {
      color: $color-text-primary;
      font-weight: 600;
    }
  }

  &__edit {
    flex: 1;
    padding: 8px 10px;
  }

  &__select {
    flex: 1;
    min-width: 0;
    padding: 10px 8px 10px 12px;
    border: none;
    background: transparent;
    text-align: left;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 3px;
    border-radius: 11px;

    @include mobile-only {
      padding: 12px 8px 12px 12px;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }

  &__title {
    font-size: 0.8125rem;
    font-weight: 500;
    color: $color-text-primary;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
  }

  &__time {
    flex-shrink: 0;
    font-size: 0.6875rem;
    color: $color-text-muted;
    font-variant-numeric: tabular-nums;
  }

  &__preview {
    font-size: $font-size-xs;
    color: $color-text-secondary;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: 1.35;
  }

  &__menu-wrap {
    position: relative;
    flex-shrink: 0;
    padding-right: 4px;
  }

  &__menu-btn {
    width: 32px;
    height: 32px;
    border-radius: 8px;
    border: none;
    background: transparent;
    color: $color-text-muted;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    opacity: 0;
    transition:
      opacity $duration-fast $ease-out-expo,
      background-color $duration-fast $ease-out-expo,
      color $duration-fast $ease-out-expo;

    @media (hover: none), (max-width: $bp-md) {
      opacity: 0.72;
      width: 38px;
      height: 38px;
    }

    &:hover,
    &:focus-visible {
      opacity: 1;
      color: $color-text-primary;
      background-color: var(--control-subtle-hover);
    }

    &:focus-visible {
      @include focus-ring;
    }
  }
}

.workspace-rename-input {
  width: 100%;
  height: 32px;
  padding: 0 9px;
  border-radius: 8px;
  border: 1px solid $color-border-focus;
  background-color: $color-bg-elevated;
  color: $color-text-primary;
  font-size: 0.8125rem;
  font-weight: 500;
  outline: none;
}

.workspace-popover {
  position: absolute;
  top: calc(100% + 4px);
  right: 4px;
  z-index: 30;
  min-width: 138px;
  padding: 5px;
  @include liquid-glass-elevated(12px);
  display: flex;
  flex-direction: column;
  gap: 2px;

  &--header {
    right: 0;
  }

  &__item {
    width: 100%;
    height: 32px;
    padding: 0 10px;
    border: none;
    border-radius: 7px;
    background: transparent;
    color: $color-text-primary;
    font-size: $font-size-xs;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
    transition: background-color $duration-fast $ease-out-expo;

    &:hover {
      background-color: var(--control-subtle-hover);
    }

    &:focus-visible {
      @include focus-ring;
    }

    &--danger {
      color: #f08e9a;
    }
  }

  &__confirm-text {
    padding: 5px 8px 4px;
    font-size: 0.72rem;
    color: $color-text-secondary;
  }

  &__confirm-actions {
    display: flex;
    gap: 5px;
    padding: 2px 4px 4px;
  }

  &__btn {
    flex: 1;
    height: 28px;
    padding: 0 8px;
    border-radius: 7px;
    border: 1px solid $color-border-subtle;
    background-color: var(--control-subtle-bg);
    color: $color-text-secondary;
    font-size: 0.72rem;
    font-weight: 500;
    cursor: pointer;
    transition: background-color $duration-fast $ease-out-expo, color $duration-fast $ease-out-expo;

    &:hover {
      background-color: var(--control-subtle-hover);
      color: $color-text-primary;
    }

    &--danger {
      border-color: rgba(240, 142, 154, 0.32);
      color: #f08e9a;
    }
  }
}

.transcript-list {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.transcript-entry {
  display: flex;
  flex-direction: column;
  gap: 4px;

  &--user {
    padding: 10px 12px;
    border-radius: 12px;
    background-color: var(--control-subtle-bg);
  }

  &--assistant {
    padding: 2px 2px 4px;
  }

  &__meta {
    display: flex;
    align-items: baseline;
    gap: 5px;
    font-size: 0.6875rem;
    color: $color-text-muted;
  }

  &__author {
    font-weight: 600;
    color: $color-text-secondary;
  }

  &__channel {
    color: $color-accent-text;
  }

  &__time {
    margin-left: auto;
    font-variant-numeric: tabular-nums;
  }

  &__content {
    font-size: 0.84375rem;
    line-height: 1.54;
    color: $color-text-primary;
    word-break: break-word;
    white-space: pre-wrap;
  }
}

.workspace-undo {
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

  &__text {
    flex: 1;
    min-width: 0;
    color: $color-text-secondary;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__action {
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

  &__dismiss {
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
  }
}

// Desktop rail transition
.workspace-rail-enter-active,
.workspace-rail-leave-active {
  transition:
    opacity 220ms $ease-out-expo,
    transform 240ms $ease-out-expo;
}

.workspace-rail-enter-from,
.workspace-rail-leave-to {
  opacity: 0;
  transform: translate3d(-16px, 0, 0);
}

// Mobile overlay drawer transition
.workspace-drawer-enter-active,
.workspace-drawer-leave-active {
  transition: transform 280ms $ease-out-expo;
}

.workspace-drawer-enter-from,
.workspace-drawer-leave-to {
  transform: translate3d(-100%, 0, 0);
}

.workspace-scrim-enter-active,
.workspace-scrim-leave-active {
  transition: opacity 220ms $ease-out-expo;
}

.workspace-scrim-enter-from,
.workspace-scrim-leave-to {
  opacity: 0;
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
  .workspace-rail-enter-active,
  .workspace-rail-leave-active,
  .workspace-drawer-enter-active,
  .workspace-drawer-leave-active,
  .workspace-scrim-enter-active,
  .workspace-scrim-leave-active,
  .undo-fade-enter-active,
  .undo-fade-leave-active {
    transition: opacity 140ms linear;
  }

  .workspace-rail-enter-from,
  .workspace-rail-leave-to,
  .workspace-drawer-enter-from,
  .workspace-drawer-leave-to,
  .undo-fade-enter-from,
  .undo-fade-leave-to {
    transform: none;
  }
}
</style>
