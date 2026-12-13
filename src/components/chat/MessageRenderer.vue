<script setup lang="ts">
import { computed } from 'vue';
import {
  prepareMessageForRender,
  type MessageFormatMode,
} from '@/core/messageFormatting';

interface Props {
  content: string;
  format?: MessageFormatMode;
  role?: 'user' | 'assistant';
  inline?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  format: 'plain-text',
  role: undefined,
  inline: false,
});

const renderModel = computed(() =>
  prepareMessageForRender(props.content, props.format),
);
</script>

<template>
  <component
    :is="inline ? 'span' : 'div'"
    class="message-content"
    :class="{
      'message-content--inline': inline,
      'message-content--multiline': renderModel.hasLineBreaks,
      [`message-content--${role}`]: Boolean(role),
    }"
    :data-message-format="renderModel.format"
  >
    <template v-for="(block, index) in renderModel.blocks" :key="index">
      <span v-if="block.type === 'plain-text'" class="message-content__text">{{ block.text }}</span>
    </template>
  </component>
</template>

<style scoped lang="scss">
.message-content {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: normal;
  line-height: 1.55;
  min-width: 0;

  &--inline {
    display: inline;
  }

  &__text {
    white-space: inherit;
    overflow-wrap: inherit;
    word-break: inherit;
  }
}
</style>
