<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue';
import MessageRenderer from './MessageRenderer.vue';

interface Props {
  messageId: number;
  text: string;
  reducedMotion?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  reducedMotion: false,
});

const emit = defineEmits<{
  (e: 'complete', messageId: number): void;
}>();

const displayedText = ref('');
const isTyping = ref(false);

let timerId: ReturnType<typeof setTimeout> | null = null;

function clearTypingTimer(): void {
  if (timerId !== null) {
    clearTimeout(timerId);
    timerId = null;
  }
}

function getCharacterDelay(char: string): number {
  if (char === '\n') {
    return 60;
  }
  if (char === '.' || char === '!' || char === '?') {
    return 145;
  }
  if (char === ',' || char === '—') {
    return 95;
  }
  if (char === ' ') {
    return 20;
  }
  return 26;
}

function startTypewriter(id: number, fullText: string): void {
  clearTypingTimer();

  if (props.reducedMotion || !fullText) {
    displayedText.value = fullText;
    isTyping.value = false;
    emit('complete', id);
    return;
  }

  displayedText.value = '';
  isTyping.value = true;
  let index = 0;

  function tick(): void {
    index += 1;
    displayedText.value = fullText.slice(0, index);

    if (index >= fullText.length) {
      isTyping.value = false;
      timerId = null;
      emit('complete', id);
      return;
    }

    const nextChar = fullText[index - 1] ?? '';
    timerId = setTimeout(tick, getCharacterDelay(nextChar));
  }

  timerId = setTimeout(tick, 45);
}

watch(
  () => [props.messageId, props.text, props.reducedMotion] as const,
  ([id, text]) => {
    startTypewriter(id, text);
  },
  { immediate: true },
);

onUnmounted(() => {
  clearTypingTimer();
});
</script>

<template>
  <div class="gramy-message" aria-live="polite">
    <MessageRenderer
      :content="displayedText"
      role="assistant"
      inline
    /><span
      v-if="isTyping"
      class="gramy-message__caret"
      aria-hidden="true"
    />
  </div>
</template>

<style scoped lang="scss">
.gramy-message {
  font-size: $font-size-base;
  font-weight: 400;
  line-height: 1.55;
  color: $color-text-primary;
  letter-spacing: 0.008em;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: normal;
  min-width: 0;

  &__caret {
    display: inline-block;
    width: 2px;
    height: 1.05em;
    margin-left: 3px;
    vertical-align: -0.15em;
    border-radius: 2px;
    background-color: $color-accent-text;
    animation: gramy-cursor-blink 820ms steps(1) infinite;

    @include reduced-motion {
      display: none;
    }
  }
}
</style>
