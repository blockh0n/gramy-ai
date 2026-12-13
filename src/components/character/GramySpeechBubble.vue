<script setup lang="ts">
import type { SpeechPayload } from '@/types/character';
import GramyChatMessage from '@/components/chat/GramyChatMessage.vue';

interface Props {
  speech: SpeechPayload | null;
  reducedMotion?: boolean;
}

withDefaults(defineProps<Props>(), {
  reducedMotion: false,
});

const emit = defineEmits<{
  (e: 'typing-complete', speechId: number): void;
}>();

function handleComplete(id: number): void {
  emit('typing-complete', id);
}
</script>

<template>
  <div class="speech-slot">
    <Transition name="speech-bubble" mode="out-in">
      <div
        v-if="speech"
        :key="speech.id"
        class="speech-bubble"
        :class="{
          'speech-bubble--thought': speech.kind === 'thought',
          'speech-bubble--boundary': speech.source === 'boundary',
          'speech-bubble--multiline': speech.text.includes('\n'),
        }"
        role="status"
      >
        <div class="speech-bubble__content">
          <GramyChatMessage
            :message-id="speech.id"
            :text="speech.text"
            :reduced-motion="reducedMotion"
            @complete="handleComplete"
          />
        </div>

        <!-- Soft cloud-echoing tail -->
        <div class="speech-bubble__tail" aria-hidden="true">
          <span class="speech-bubble__dot speech-bubble__dot--lg" />
          <span class="speech-bubble__dot speech-bubble__dot--sm" />
          <span
            v-if="speech.kind === 'thought'"
            class="speech-bubble__dot speech-bubble__dot--xs"
          />
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped lang="scss">
.speech-slot {
  width: 100%;
  min-height: 82px;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: 0 16px;
  margin-bottom: 14px;
  pointer-events: none;

  @include mobile-only {
    min-height: 76px;
    margin-bottom: 10px;
  }
}

.speech-bubble {
  position: relative;
  max-width: min(420px, 100%);
  padding: 14px 20px;
  border-radius: 22px;
  background: linear-gradient(
    180deg,
    var(--bubble-bg-top) 0%,
    var(--bubble-bg-bottom) 100%
  );
  border: 1px solid var(--bubble-border);
  box-shadow:
    inset 0 1px 0 $glass-specular,
    0 14px 36px $glass-shadow;
  backdrop-filter: blur(16px) saturate(130%);
  -webkit-backdrop-filter: blur(16px) saturate(130%);
  text-align: center;
  pointer-events: auto;
  transform-origin: center bottom;

  &--thought {
    padding: 11px 18px;
    border-radius: 26px;
    background: var(--bubble-thought-bg);
    border-color: $glass-border;
    box-shadow: 0 10px 26px $glass-shadow;

    :deep(.gramy-message) {
      font-size: $font-size-sm;
      color: $color-text-secondary;
      font-style: italic;
    }

    .speech-bubble__tail {
      bottom: -20px;
    }
  }

  &--boundary {
    padding: 11px 18px;
    border-radius: 20px;
  }

  &--multiline {
    text-align: left;
  }

  &__content {
    max-height: min(40vh, 260px);
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    scrollbar-color: $color-border-hover transparent;

    &::-webkit-scrollbar {
      width: 5px;
    }

    &::-webkit-scrollbar-track {
      background: transparent;
    }

    &::-webkit-scrollbar-thumb {
      background-color: $color-border-hover;
      border-radius: 999px;
    }
  }

  &__tail {
    position: absolute;
    left: 50%;
    bottom: -14px;
    transform: translateX(-50%);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
  }

  &__dot {
    display: block;
    border-radius: 50%;
    background-color: var(--bubble-bg-bottom);
    border: 1px solid var(--bubble-border);

    &--lg {
      width: 9px;
      height: 9px;
    }

    &--sm {
      width: 5px;
      height: 5px;
      opacity: 0.85;
    }

    &--xs {
      width: 3.5px;
      height: 3.5px;
      opacity: 0.65;
    }
  }
}

.speech-bubble-enter-active {
  transition:
    opacity 300ms $ease-out-expo,
    transform 360ms $ease-spring-soft;
}

.speech-bubble-leave-active {
  transition:
    opacity 240ms $ease-out-expo,
    transform 240ms $ease-out-expo;
}

.speech-bubble-enter-from {
  opacity: 0;
  transform: translate3d(0, 12px, 0) scale(0.92);
}

.speech-bubble-leave-to {
  opacity: 0;
  transform: translate3d(0, -6px, 0) scale(0.96);
}

@include reduced-motion {
  .speech-bubble-enter-active,
  .speech-bubble-leave-active {
    transition: opacity 150ms linear;
  }

  .speech-bubble-enter-from,
  .speech-bubble-leave-to {
    transform: none;
  }
}
</style>
