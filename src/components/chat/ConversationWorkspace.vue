<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ChatSession } from '@/types/conversation';
import { DEFAULT_CONVERSATION_TITLE, formatMessageTimestamp } from '@/composables/useConversations';
import type { AppLocale } from '@/i18n';

interface Props {
  isOpen: boolean;
  activeConversation: ChatSession;
  characterName: string;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'back'): void;
  (e: 'close'): void;
  (e: 'rename-conversation', id: string, title: string): void;
  (e: 'delete-conversation', id: string): void;
}>();

const { t, locale } = useI18n();

const displayTitle = computed(() =>
  props.activeConversation.title === DEFAULT_CONVERSATION_TITLE
    ? t('conversations.newConversation')
    : props.activeConversation.title,
);

const isMenuOpen = ref(false);
const isConfirmingDelete = ref(false);
const isEditingTitle = ref(false);
const editingDraft = ref('');

const transcriptListRef = ref<HTMLElement | null>(null);
const headerRenameInputRef = ref<HTMLInputElement | null>(null);

function closeContextMenu(): void {
  isMenuOpen.value = false;
  isConfirmingDelete.value = false;
}

function toggleMenu(): void {
  if (isMenuOpen.value) {
    closeContextMenu();
  } else {
    isMenuOpen.value = true;
    isConfirmingDelete.value = false;
  }
}

function startRename(): void {
  closeContextMenu();
  isEditingTitle.value = true;
  editingDraft.value = props.activeConversation.title;
  void nextTick(() => {
    headerRenameInputRef.value?.focus();
    headerRenameInputRef.value?.select();
  });
}

function commitRename(): void {
  if (!isEditingTitle.value) {
    return;
  }
  const trimmed = editingDraft.value.trim();
  isEditingTitle.value = false;
  editingDraft.value = '';
  if (trimmed) {
    emit('rename-conversation', props.activeConversation.id, trimmed);
  }
}

function cancelRename(): void {
  isEditingTitle.value = false;
  editingDraft.value = '';
}

function confirmDelete(): void {
  closeContextMenu();
  cancelRename();
  emit('delete-conversation', props.activeConversation.id);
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

function handleGlobalKeyDown(event: KeyboardEvent): void {
  if (!props.isOpen || event.key !== 'Escape') {
    return;
  }
  if (isEditingTitle.value) {
    event.preventDefault();
    cancelRename();
    return;
  }
  if (isMenuOpen.value) {
    event.preventDefault();
    closeContextMenu();
  }
}

function handleDocumentClick(event: MouseEvent): void {
  if (!isMenuOpen.value) {
    return;
  }
  const target = event.target as HTMLElement | null;
  if (!target?.closest('[data-conv-header-menu]')) {
    closeContextMenu();
  }
}

watch(
  () => [props.activeConversation.id, props.activeConversation.messages.length] as const,
  ([nextId, nextLen], [prevId, prevLen]) => {
    if (nextId !== prevId) {
      closeContextMenu();
      cancelRename();
      scrollTranscriptToBottom(false);
      return;
    }
    scrollTranscriptToBottom(typeof prevLen === 'number' && nextLen > prevLen);
  },
  { flush: 'post' },
);

watch(
  () => props.isOpen,
  (open) => {
    if (open) {
      scrollTranscriptToBottom(false);
    } else {
      closeContextMenu();
      cancelRename();
    }
  },
);

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeyDown);
  document.addEventListener('click', handleDocumentClick);
  scrollTranscriptToBottom(false);
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleGlobalKeyDown);
  document.removeEventListener('click', handleDocumentClick);
});
</script>

<template>
  <div class="focused-conversation" :aria-label="t('conversations.focusedConversation')">
    <header class="focused-conversation__header">
      <button
        type="button"
        class="focused-conversation__icon-btn"
        :aria-label="t('navigation.backToNavigation')"
        :title="t('navigation.backToNavigation')"
        @click="emit('back')"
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
        v-if="isEditingTitle"
        class="focused-conversation__edit-form"
        @submit.prevent="commitRename"
      >
        <input
          ref="headerRenameInputRef"
          v-model="editingDraft"
          type="text"
          class="focused-conversation__rename-input"
          maxlength="64"
          :aria-label="t('conversations.renameConversation')"
          @keydown.escape.stop.prevent="cancelRename"
          @blur="commitRename"
        />
      </form>

      <h2 v-else class="focused-conversation__title" :title="displayTitle">
        {{ displayTitle }}
      </h2>

      <div class="focused-conversation__actions">
        <div class="focused-conversation__menu-wrap" data-conv-header-menu>
          <button
            type="button"
            class="focused-conversation__icon-btn"
            :aria-expanded="isMenuOpen"
            aria-haspopup="menu"
            :aria-label="t('conversations.conversationOptions')"
            :title="t('conversations.conversationOptions')"
            @click.stop="toggleMenu"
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
            v-if="isMenuOpen"
            class="focused-conversation__popover"
            role="menu"
            @click.stop
          >
            <template v-if="isConfirmingDelete">
              <p class="focused-conversation__confirm-text">
                {{ t('conversations.deleteConfirm') }}
              </p>
              <div class="focused-conversation__confirm-actions">
                <button
                  type="button"
                  class="focused-conversation__popover-btn focused-conversation__popover-btn--danger"
                  @click="confirmDelete"
                >
                  {{ t('common.delete') }}
                </button>
                <button
                  type="button"
                  class="focused-conversation__popover-btn"
                  @click="isConfirmingDelete = false"
                >
                  {{ t('common.cancel') }}
                </button>
              </div>
            </template>

            <template v-else>
              <button
                type="button"
                class="focused-conversation__popover-item"
                role="menuitem"
                @click="startRename"
              >
                {{ t('common.rename') }}
              </button>
              <button
                type="button"
                class="focused-conversation__popover-item focused-conversation__popover-item--danger"
                role="menuitem"
                @click="isConfirmingDelete = true"
              >
                {{ t('common.delete') }}
              </button>
            </template>
          </div>
        </div>

        <button
          type="button"
          class="focused-conversation__icon-btn"
          :aria-label="t('navigation.closeSidebar')"
          :title="t('navigation.closeSidebar')"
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

    <div ref="transcriptListRef" class="focused-conversation__body">
      <div v-if="activeConversation.messages.length === 0" class="focused-conversation__empty">
        <p class="focused-conversation__empty-text">
          {{ t('conversations.emptyThread', { name: characterName }) }}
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
              {{ msg.role === 'user' ? t('common.you') : characterName }}
            </span>
            <span v-if="msg.channel === 'voice'" class="transcript-entry__channel">
              · {{ t('conversations.voiceChannelTag') }}
            </span>
            <time class="transcript-entry__time">
              {{ formatMessageTimestamp(msg.createdAt, locale as AppLocale) }}
            </time>
          </div>
          <p class="transcript-entry__content">{{ msg.content }}</p>
        </article>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.focused-conversation {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: $color-text-primary;

  &__header {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 16px 14px 12px 12px;
    border-bottom: 1px solid $color-border-subtle;
  }

  &__title {
    flex: 1;
    min-width: 0;
    font-size: $font-size-sm;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: $color-text-primary;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__edit-form {
    flex: 1;
    min-width: 0;
  }

  &__rename-input {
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

  &__actions {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 4px;
  }

  &__menu-wrap {
    position: relative;
  }

  &__icon-btn {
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
  }

  &__popover {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 30;
    min-width: 158px;
    padding: 5px;
    @include liquid-glass-elevated(12px);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  &__popover-item {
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

  &__popover-btn {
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

  &__body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 16px 16px 24px;
    overscroll-behavior: contain;
  }

  &__empty {
    height: 100%;
    min-height: 180px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 24px 16px;
    text-align: center;
  }

  &__empty-text {
    font-size: $font-size-xs;
    color: $color-text-muted;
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
</style>
