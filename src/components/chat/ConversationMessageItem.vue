<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ChatMessage } from '@/types/conversation';
import type { AppLocale } from '@/i18n';
import { formatMessageTimestamp } from '@/composables/useConversations';
import {
  buildCollapsedMessagePreview,
  USER_MESSAGE_COLLAPSE_THRESHOLD,
} from '@/core/messageCollapse';
import MessageRenderer from './MessageRenderer.vue';

interface Props {
  message: ChatMessage;
  characterName: string;
  expanded?: boolean;
  collapseThreshold?: number;
}

const props = withDefaults(defineProps<Props>(), {
  expanded: false,
  collapseThreshold: USER_MESSAGE_COLLAPSE_THRESHOLD,
});

const emit = defineEmits<{
  (e: 'toggle-expand', messageId: string): void;
}>();

const { t, locale } = useI18n();

const isUser = computed(() => props.message.role === 'user');

const collapseModel = computed(() =>
  buildCollapsedMessagePreview(props.message.content, props.message.role, {
    threshold: props.collapseThreshold,
  }),
);

const isCurrentlyExpanded = computed(
  () => !collapseModel.value.isCollapsible || props.expanded,
);

const displayedContent = computed(() =>
  isCurrentlyExpanded.value
    ? collapseModel.value.fullText
    : collapseModel.value.previewText,
);

const authorLabel = computed(() =>
  isUser.value ? t('common.you') : props.characterName,
);

const formattedTimestamp = computed(() =>
  formatMessageTimestamp(props.message.createdAt, locale.value as AppLocale),
);
</script>

<template>
  <div
    class="message-row"
    :class="`message-row--${message.role}`"
    :data-message-id="message.id"
    :data-message-role="message.role"
  >
    <article
      class="transcript-entry"
      :class="[
        `transcript-entry--${message.role}`,
        {
          'transcript-entry--collapsible': collapseModel.isCollapsible,
          'transcript-entry--expanded': collapseModel.isCollapsible && isCurrentlyExpanded,
        },
      ]"
    >
      <div class="transcript-entry__meta">
        <span class="transcript-entry__author">
          {{ authorLabel }}
        </span>
        <span v-if="message.channel === 'voice'" class="transcript-entry__channel">
          · {{ t('conversations.voiceChannelTag') }}
        </span>
        <time class="transcript-entry__time">
          {{ formattedTimestamp }}
        </time>
      </div>

      <div v-if="isUser" class="transcript-entry__bubble">
        <MessageRenderer
          class="transcript-entry__content"
          :content="displayedContent"
          role="user"
        />

        <button
          v-if="collapseModel.isCollapsible"
          type="button"
          class="transcript-entry__toggle"
          :aria-expanded="isCurrentlyExpanded"
          @click="emit('toggle-expand', message.id)"
        >
          {{ isCurrentlyExpanded ? t('conversations.showLess') : t('conversations.showMore') }}
        </button>
      </div>

      <div v-else class="transcript-entry__assistant-body">
        <MessageRenderer
          class="transcript-entry__content"
          :content="displayedContent"
          role="assistant"
        />
      </div>
    </article>
  </div>
</template>

<style scoped lang="scss">
.message-row {
  width: 100%;
  min-width: 0;
  display: flex;

  &--user {
    justify-content: flex-end;
  }

  &--assistant {
    justify-content: flex-start;
  }
}

.transcript-entry {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
  width: fit-content;

  &--user {
    align-items: flex-end;
    max-width: var(--transcript-user-max-width, 86%);
  }

  &--assistant {
    align-items: flex-start;
    max-width: var(--transcript-assistant-max-width, 88%);
  }

  &__meta {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 5px;
    padding: 0 2px;
    font-size: 0.6875rem;
    line-height: 1.3;
    color: $color-text-muted;
  }

  &--user &__meta {
    justify-content: flex-end;
  }

  &--assistant &__meta {
    justify-content: flex-start;
  }

  &__author {
    font-weight: 600;
    color: $color-text-secondary;
  }

  &__channel {
    color: $color-accent-text;
  }

  &__time {
    font-variant-numeric: tabular-nums;
  }

  &__bubble {
    width: fit-content;
    max-width: 100%;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    padding: 9px 13px;
    border-radius: 16px 16px 4px 16px;
    background: linear-gradient(180deg, $glass-highlight 0%, var(--control-subtle-hover) 100%);
    border: 1px solid $color-border-subtle;
    box-shadow: inset 0 1px 0 $glass-specular;
    text-align: left;
  }

  &__assistant-body {
    width: fit-content;
    max-width: 100%;
    min-width: 0;
    padding: 2px 2px 4px;
    text-align: left;
  }

  &__content {
    max-width: 100%;
    font-size: 0.84375rem;
    line-height: 1.54;
    color: $color-text-primary;
  }

  &__toggle {
    align-self: flex-start;
    margin-top: 6px;
    padding: 2px 0;
    border: none;
    border-radius: 4px;
    background: transparent;
    color: $color-accent-text;
    font-size: 0.75rem;
    font-weight: 500;
    line-height: 1.35;
    letter-spacing: 0.005em;
    cursor: pointer;
    transition:
      color $duration-fast $ease-out-expo,
      opacity $duration-fast $ease-out-expo;

    &:hover {
      color: $color-text-primary;
      text-decoration: underline;
      text-underline-offset: 2px;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }
}
</style>
