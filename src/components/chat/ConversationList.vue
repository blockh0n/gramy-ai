<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ChatSession } from '@/types/conversation';
import { DEFAULT_CONVERSATION_TITLE } from '@/composables/useConversations';
import { formatLocalizedRelativeTimestamp, type AppLocale } from '@/i18n';

interface Props {
  isOpen: boolean;
  sessions: readonly ChatSession[];
  activeConversationId: string | null;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'new-conversation'): void;
  (e: 'select-conversation', id: string): void;
  (e: 'rename-conversation', id: string, title: string): void;
  (e: 'delete-conversation', id: string): void;
}>();

const { t, locale } = useI18n();

const openMenuId = ref<string | null>(null);
const confirmDeleteId = ref<string | null>(null);
const editingId = ref<string | null>(null);
const editingDraft = ref('');
const nowTick = ref(Date.now());

const listRenameInputRef = ref<HTMLInputElement[] | HTMLInputElement | null>(null);

let timeRefreshInterval: ReturnType<typeof setInterval> | null = null;

function getDisplayTitle(session: ChatSession): string {
  return session.title === DEFAULT_CONVERSATION_TITLE
    ? t('conversations.newConversation')
    : session.title;
}

function getRelativeTime(timestamp: number): string {
  return formatLocalizedRelativeTimestamp(
    timestamp,
    locale.value as AppLocale,
    (key, named, plural) =>
      plural !== undefined ? t(key, named ?? {}, plural) : named ? t(key, named) : t(key),
    nowTick.value,
  );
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

function handleGlobalKeyDown(event: KeyboardEvent): void {
  if (!props.isOpen || event.key !== 'Escape') {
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
  () => props.isOpen,
  (open) => {
    if (open) {
      nowTick.value = Date.now();
    } else {
      closeContextMenu();
      cancelRename();
    }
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
  <div class="conversation-nav" :aria-label="t('conversations.title')">
    <div class="conversation-nav__section-header">
      <h2 class="conversation-nav__heading">{{ t('conversations.recentLabel') }}</h2>
      <span v-if="sessions.length > 0" class="conversation-nav__count">
        {{ sessions.length }}
      </span>
    </div>

    <div class="conversation-nav__scroll">
      <div v-if="sessions.length === 0" class="conversation-nav__empty">
        <p class="conversation-nav__empty-text">{{ t('conversations.emptyList') }}</p>
        <button
          type="button"
          class="conversation-nav__empty-cta"
          @click="emit('new-conversation')"
        >
          {{ t('conversations.newConversation') }}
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
          <form
            v-if="editingId === session.id"
            class="conversation-row__edit"
            @submit.prevent="commitRename(session.id)"
          >
            <input
              ref="listRenameInputRef"
              v-model="editingDraft"
              type="text"
              class="conversation-nav__rename-input"
              maxlength="64"
              :aria-label="t('conversations.renameConversation')"
              @keydown.escape.stop.prevent="cancelRename"
              @blur="commitRename(session.id)"
            />
          </form>

          <template v-else>
            <button
              type="button"
              class="conversation-row__select"
              :aria-current="session.id === activeConversationId ? 'true' : undefined"
              @click="handleSelectRow(session)"
            >
              <span class="conversation-row__title">{{ getDisplayTitle(session) }}</span>
              <span class="conversation-row__time">
                {{ getRelativeTime(session.updatedAt) }}
              </span>
            </button>

            <div class="conversation-row__menu-wrap" data-conv-menu>
              <button
                type="button"
                class="conversation-row__menu-btn"
                :aria-expanded="openMenuId === session.id"
                aria-haspopup="menu"
                :aria-label="t('conversations.optionsFor', { title: getDisplayTitle(session) })"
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
                class="conversation-popover"
                role="menu"
                @click.stop
              >
                <template v-if="confirmDeleteId === session.id">
                  <p class="conversation-popover__confirm-text">
                    {{ t('conversations.deleteConfirm') }}
                  </p>
                  <div class="conversation-popover__confirm-actions">
                    <button
                      type="button"
                      class="conversation-popover__btn conversation-popover__btn--danger"
                      @click="confirmDelete(session.id)"
                    >
                      {{ t('common.delete') }}
                    </button>
                    <button
                      type="button"
                      class="conversation-popover__btn"
                      @click="confirmDeleteId = null"
                    >
                      {{ t('common.cancel') }}
                    </button>
                  </div>
                </template>

                <template v-else>
                  <button
                    type="button"
                    class="conversation-popover__item"
                    role="menuitem"
                    @click="startRename(session)"
                  >
                    {{ t('common.rename') }}
                  </button>
                  <button
                    type="button"
                    class="conversation-popover__item conversation-popover__item--danger"
                    role="menuitem"
                    @click="requestDeleteConfirmation(session.id)"
                  >
                    {{ t('common.delete') }}
                  </button>
                </template>
              </div>
            </div>
          </template>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped lang="scss">
.conversation-nav {
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;

  &__section-header {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 16px 6px;
  }

  &__heading {
    font-size: 0.6875rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: $color-text-muted;
  }

  &__count {
    font-size: 0.6875rem;
    font-weight: 600;
    color: $color-text-muted;
    font-variant-numeric: tabular-nums;
  }

  &__scroll {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 4px 10px 16px;
    overscroll-behavior: contain;
  }

  &__empty {
    height: 100%;
    min-height: 160px;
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

  &__empty-cta {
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
}

.conversation-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.conversation-row {
  position: relative;
  display: flex;
  align-items: center;
  border-radius: 10px;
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
    padding: 6px 8px;
  }

  &__select {
    flex: 1;
    min-width: 0;
    padding: 9px 8px 9px 11px;
    border: none;
    background: transparent;
    text-align: left;
    cursor: pointer;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    border-radius: 10px;

    @include mobile-only {
      padding: 11px 8px 11px 11px;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__title {
    flex: 1;
    min-width: 0;
    font-size: 0.8125rem;
    font-weight: 500;
    color: $color-text-primary;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__time {
    flex-shrink: 0;
    font-size: 0.6875rem;
    color: $color-text-muted;
    font-variant-numeric: tabular-nums;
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

.conversation-popover {
  position: absolute;
  top: calc(100% + 4px);
  right: 4px;
  z-index: 30;
  min-width: 158px;
  padding: 5px;
  @include liquid-glass-elevated(12px);
  display: flex;
  flex-direction: column;
  gap: 2px;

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
</style>
