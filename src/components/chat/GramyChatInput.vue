<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';

interface Props {
  characterName?: string;
  isGenerating?: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  characterName: 'Gramy',
  isGenerating: false,
});

const emit = defineEmits<{
  (e: 'submit', message: string): void;
  (e: 'typing', value: string): void;
  (e: 'focus'): void;
  (e: 'blur'): void;
  (e: 'start-voice'): void;
  (e: 'cancel'): void;
}>();

const { t } = useI18n();

const draft = ref('');
const isFocused = ref(false);
const inputRef = ref<HTMLInputElement | null>(null);

const canSubmit = computed(() => !props.isGenerating && draft.value.trim().length > 0);
const placeholderText = computed(() =>
  props.isGenerating
    ? t('conversations.thinkingPlaceholder', { name: props.characterName })
    : t('conversations.inputPlaceholder', { name: props.characterName }),
);

function handleInput(event: Event): void {
  const target = event.target as HTMLInputElement;
  draft.value = target.value;
  emit('typing', draft.value);
}

function handleFocus(): void {
  isFocused.value = true;
  emit('focus');
}

function handleBlur(): void {
  isFocused.value = false;
  emit('blur');
}

function handleSubmit(): void {
  if (props.isGenerating) {
    return;
  }
  const value = draft.value.trim();
  if (!value) {
    return;
  }
  emit('submit', value);
  draft.value = '';
}
</script>

<template>
  <form
    class="chat-input"
    :class="{ 'chat-input--focused': isFocused }"
    @submit.prevent="handleSubmit"
  >
    <label for="gramy-message-input" class="sr-only">
      {{ placeholderText }}
    </label>

    <input
      id="gramy-message-input"
      ref="inputRef"
      :value="draft"
      type="text"
      class="chat-input__field"
      :placeholder="placeholderText"
      autocomplete="off"
      spellcheck="true"
      maxlength="240"
      @input="handleInput"
      @focus="handleFocus"
      @blur="handleBlur"
    />

    <div class="chat-input__actions">
      <button
        type="button"
        class="chat-input__mic"
        :disabled="isGenerating"
        :aria-label="t('conversations.startVoice')"
        :title="t('conversations.voiceMode')"
        @click="emit('start-voice')"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.9"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
          <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
          <line x1="12" x2="12" y1="19" y2="22" />
        </svg>
      </button>

      <button
        v-if="isGenerating"
        type="button"
        class="chat-input__cancel"
        :aria-label="t('conversations.cancelResponse')"
        :title="t('conversations.cancelResponse')"
        @click="emit('cancel')"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="currentColor"
          aria-hidden="true"
        >
          <rect x="5" y="5" width="14" height="14" rx="3" />
        </svg>
      </button>

      <button
        v-else
        type="submit"
        class="chat-input__send"
        :disabled="!canSubmit"
        :aria-label="t('conversations.sendMessage')"
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M12 19V5" />
          <path d="m5 12 7-7 7 7" />
        </svg>
      </button>
    </div>
  </form>
</template>

<style scoped lang="scss">
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.chat-input {
  width: 100%;
  max-width: 520px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 6px 6px 20px;
  @include liquid-glass-interactive($radius-pill);

  @include mobile-only {
    padding: 5px 5px 5px 16px;
  }

  &--focused {
    background: linear-gradient(180deg, $glass-highlight 0%, $glass-bg-focus 100%);
    border-color: $glass-border-focus;
    box-shadow:
      inset 0 1px 0 $glass-specular,
      0 12px 32px $glass-shadow,
      0 0 0 4px rgba($color-lavender-300, 0.11);
  }

  &__field {
    flex: 1;
    min-width: 0;
    height: 44px;
    border: none;
    background: transparent;
    color: $color-text-primary;
    font-size: $font-size-base;
    font-weight: 400;
    letter-spacing: 0.006em;
    outline: none;

    &::placeholder {
      color: $color-text-muted;
    }
  }

  &__actions {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 5px;
  }

  &__mic {
    width: 42px;
    height: 42px;
    border: 1px solid transparent;
    border-radius: 50%;
    background-color: var(--control-subtle-bg);
    color: $color-text-secondary;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      border-color $duration-fast $ease-out-expo,
      color $duration-fast $ease-out-expo,
      transform $duration-fast $ease-out-expo;

    &:hover:not(:disabled) {
      background-color: var(--control-subtle-hover);
      border-color: $color-border-subtle;
      color: $color-text-primary;
      transform: translateY(-1px);
    }

    &:active:not(:disabled) {
      transform: scale(0.95);
    }

    &:disabled {
      opacity: 0.45;
      cursor: default;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__cancel {
    flex-shrink: 0;
    width: 44px;
    height: 44px;
    border: 1px solid $color-border-hover;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background-color: var(--control-subtle-hover);
    color: $color-text-primary;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      border-color $duration-fast $ease-out-expo,
      transform $duration-fast $ease-out-expo;

    &:hover {
      background-color: $color-accent-surface;
      border-color: transparent;
      color: $color-accent-ink;
      transform: translateY(-1px);
    }

    &:active {
      transform: scale(0.95);
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__send {
    flex-shrink: 0;
    width: 44px;
    height: 44px;
    border: none;
    border-radius: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    background-color: $color-accent-surface;
    color: $color-accent-ink;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      transform $duration-fast $ease-out-expo,
      opacity $duration-fast $ease-out-expo;

    &:hover:not(:disabled) {
      background-color: $color-accent-surface-hover;
      transform: translateY(-1px);
    }

    &:active:not(:disabled) {
      transform: scale(0.95);
    }

    &:focus-visible {
      @include focus-ring;
    }

    &:disabled {
      background-color: var(--control-subtle-bg);
      color: $color-text-muted;
      cursor: default;
    }
  }

  @include reduced-motion {
    .chat-input__mic,
    .chat-input__cancel,
    .chat-input__send {
      transition: background-color $duration-fast linear, color $duration-fast linear;

      &:hover:not(:disabled),
      &:active:not(:disabled) {
        transform: none;
      }
    }
  }
}
</style>
