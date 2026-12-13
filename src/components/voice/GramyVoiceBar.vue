<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { VoiceDemoPhase } from '@/composables/useVoiceDemo';

interface Props {
  phase: VoiceDemoPhase;
  formattedDuration: string;
  transcript: string;
  voiceName: string;
  characterName: string;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'finish-listening'): void;
  (e: 'interrupt-speaking'): void;
  (e: 'cancel'): void;
}>();

const { t } = useI18n();
const BARS = [0, 1, 2, 3, 4, 5, 6];

const phaseTitle = computed(() => {
  if (props.phase === 'listening') {
    return t('voice.listening', { duration: props.formattedDuration });
  }
  if (props.phase === 'processing') {
    return t('voice.thinking', { name: props.characterName });
  }
  if (props.phase === 'speaking') {
    return t('voice.speaking', { voice: props.voiceName });
  }
  return t('voice.modeLabel');
});

const phaseSubtext = computed(() => {
  if (props.phase === 'listening') {
    return t('voice.simulatedListeningNote');
  }
  if (props.phase === 'processing') {
    return t('voice.processingInput');
  }
  if (props.phase === 'speaking' && props.transcript) {
    return `“${props.transcript}”`;
  }
  return '';
});
</script>

<template>
  <div
    class="voice-bar"
    :class="`voice-bar--${phase}`"
    role="region"
    :aria-label="t('voice.controlsLabel')"
  >
    <div class="voice-bar__wave" aria-hidden="true">
      <span
        v-for="bar in BARS"
        :key="bar"
        class="voice-bar__bar"
        :class="`voice-bar__bar--${bar}`"
      />
    </div>

    <div class="voice-bar__info">
      <div class="voice-bar__status">{{ phaseTitle }}</div>
      <div v-if="phaseSubtext" class="voice-bar__subtext">
        {{ phaseSubtext }}
      </div>
    </div>

    <div class="voice-bar__actions">
      <button
        v-if="phase === 'listening'"
        type="button"
        class="voice-bar__primary-btn"
        :aria-label="t('voice.finishListening')"
        @click="emit('finish-listening')"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M20 6 9 17l-5-5" />
        </svg>
        <span>{{ t('common.done') }}</span>
      </button>

      <button
        v-else-if="phase === 'speaking'"
        type="button"
        class="voice-bar__primary-btn"
        :aria-label="t('voice.interruptSpeaking')"
        @click="emit('interrupt-speaking')"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
        >
          <rect x="6" y="6" width="12" height="12" rx="2.5" />
        </svg>
        <span>{{ t('common.stop') }}</span>
      </button>

      <button
        type="button"
        class="voice-bar__cancel-btn"
        :aria-label="t('voice.exitMode')"
        :title="t('voice.exitMode')"
        @click="emit('cancel')"
      >
        <svg
          width="17"
          height="17"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </svg>
      </button>
    </div>
  </div>
</template>

<style scoped lang="scss">
.voice-bar {
  width: 100%;
  max-width: 520px;
  min-height: 58px;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 7px 8px 7px 18px;
  @include liquid-glass($radius-pill);
  border-color: $glass-border-focus;
  transition:
    border-color $duration-base $ease-out-expo,
    box-shadow $duration-base $ease-out-expo;

  @include mobile-only {
    gap: 10px;
    padding: 7px 7px 7px 14px;
    border-radius: 26px;
  }

  &__wave {
    flex-shrink: 0;
    height: 28px;
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }

  &__bar {
    width: 3px;
    height: 22px;
    border-radius: 3px;
    background-color: $color-accent-text;
    transform-origin: center center;
    transform: scaleY(0.35);
    opacity: 0.72;
    will-change: transform, opacity;

    &--0 { height: 14px; animation-delay: 0ms; }
    &--1 { height: 22px; animation-delay: 110ms; }
    &--2 { height: 18px; animation-delay: 220ms; }
    &--3 { height: 26px; animation-delay: 70ms; }
    &--4 { height: 20px; animation-delay: 170ms; }
    &--5 { height: 16px; animation-delay: 260ms; }
    &--6 { height: 12px; animation-delay: 140ms; }
  }

  &--listening .voice-bar__bar {
    animation: gramy-voice-wave 920ms ease-in-out infinite;
  }

  &--processing .voice-bar__bar {
    animation: gramy-voice-think 1350ms ease-in-out infinite;
  }

  &--speaking .voice-bar__bar {
    animation: gramy-voice-wave 640ms ease-in-out infinite;
  }

  &__info {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }

  &__status {
    font-size: $font-size-sm;
    font-weight: 600;
    color: $color-text-primary;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__subtext {
    font-size: $font-size-xs;
    color: $color-text-secondary;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__actions {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 6px;
  }

  &__primary-btn {
    height: 42px;
    padding: 0 14px;
    border: none;
    border-radius: $radius-pill;
    background-color: $color-accent-surface;
    color: $color-accent-ink;
    font-size: $font-size-xs;
    font-weight: 600;
    letter-spacing: 0.01em;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      transform $duration-fast $ease-out-expo;

    &:hover {
      background-color: $color-accent-surface-hover;
      transform: translateY(-1px);
    }

    &:active {
      transform: scale(0.96);
    }

    &:focus-visible {
      @include focus-ring;
    }

    @include mobile-only {
      padding: 0 12px;
    }
  }

  &__cancel-btn {
    width: 42px;
    height: 42px;
    border: 1px solid $color-border-subtle;
    border-radius: 50%;
    background-color: var(--control-subtle-bg);
    color: $color-text-secondary;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      color $duration-fast $ease-out-expo,
      border-color $duration-fast $ease-out-expo;

    &:hover {
      background-color: var(--control-subtle-hover);
      border-color: $color-border-hover;
      color: $color-text-primary;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  @include reduced-motion {
    .voice-bar__bar {
      animation: none;
      transform: scaleY(0.55);
      opacity: 0.7;
    }

    .voice-bar__primary-btn:hover,
    .voice-bar__primary-btn:active {
      transform: none;
    }
  }
}
</style>
