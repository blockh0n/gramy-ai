<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  countMessageCharacters,
  hasNonWhitespaceContent,
  normalizeLineEndings,
  normalizeOutgoingMessage,
} from '../../../shared/messageText';
import { DEFAULT_COMPOSER_DIMENSIONS } from '@/core/composerConfig';
import {
  detectTouchComposerDevice,
  resolveComposerKeyAction,
} from '@/core/composerKeyboard';
import { useTextareaAutosize } from '@/composables/useTextareaAutosize';

interface Props {
  characterName?: string;
  isGenerating?: boolean;
  maxMessageLength?: number | null;
  isQuotaExceeded?: boolean;
  isEntitlementUnavailable?: boolean;
  planName?: string | null;
  minHeightPx?: number;
  maxHeightPx?: number;
}

const props = withDefaults(defineProps<Props>(), {
  characterName: 'Gramy',
  isGenerating: false,
  maxMessageLength: null,
  isQuotaExceeded: false,
  isEntitlementUnavailable: false,
  planName: null,
  minHeightPx: DEFAULT_COMPOSER_DIMENSIONS.minHeightPx,
  maxHeightPx: DEFAULT_COMPOSER_DIMENSIONS.maxHeightPx,
});

const emit = defineEmits<{
  (e: 'submit', message: string): void;
  (e: 'typing', value: string): void;
  (e: 'focus'): void;
  (e: 'blur'): void;
  (e: 'start-voice'): void;
  (e: 'cancel'): void;
  (e: 'open-profile'): void;
}>();

const { t, n } = useI18n();

const draft = ref('');
const isFocused = ref(false);
const isTouchDevice = ref(detectTouchComposerDevice());
const textareaRef = ref<HTMLTextAreaElement | null>(null);

let pointerMediaQuery: MediaQueryList | null = null;
let isSubmittingGuard = false;

function handlePointerMediaChange(): void {
  isTouchDevice.value = detectTouchComposerDevice();
}

onMounted(() => {
  isTouchDevice.value = detectTouchComposerDevice();
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    pointerMediaQuery = window.matchMedia('(pointer: coarse)');
    pointerMediaQuery.addEventListener?.('change', handlePointerMediaChange);
  }
});

onUnmounted(() => {
  pointerMediaQuery?.removeEventListener?.('change', handlePointerMediaChange);
  pointerMediaQuery = null;
});

const {
  isScrollable,
  isMultiline,
  textareaStyle,
  recalculate: recalculateHeight,
  resetHeight,
} = useTextareaAutosize({
  textareaRef,
  content: draft,
  minHeight: () => props.minHeightPx,
  maxHeight: () => props.maxHeightPx,
  watchSources: [() => props.maxMessageLength, () => props.planName],
});

const currentLength = computed(() => countMessageCharacters(draft.value));
const hasContent = computed(() => hasNonWhitespaceContent(draft.value));
const effectiveMaxLength = computed<number | null>(() =>
  typeof props.maxMessageLength === 'number' && props.maxMessageLength > 0
    ? props.maxMessageLength
    : null,
);

const isOverLimit = computed<boolean>(
  () => effectiveMaxLength.value !== null && currentLength.value > effectiveMaxLength.value,
);

const isNearLimit = computed<boolean>(
  () =>
    effectiveMaxLength.value !== null &&
    !isOverLimit.value &&
    currentLength.value >= Math.floor(effectiveMaxLength.value * 0.85),
);

const isBlockedByEntitlement = computed<boolean>(
  () => props.isQuotaExceeded || props.isEntitlementUnavailable,
);

const canSubmit = computed<boolean>(
  () =>
    !props.isGenerating &&
    !isBlockedByEntitlement.value &&
    !isOverLimit.value &&
    hasContent.value,
);

const inputLabelText = computed(() =>
  t('conversations.messageInputLabel', { name: props.characterName }),
);

const placeholderText = computed(() =>
  props.isGenerating
    ? t('conversations.thinkingPlaceholder', { name: props.characterName })
    : t('conversations.inputPlaceholder', { name: props.characterName }),
);

const counterText = computed<string | null>(() => {
  if (effectiveMaxLength.value === null) {
    return null;
  }
  return t('conversations.charCounter', {
    current: n(currentLength.value, 'integer'),
    max: n(effectiveMaxLength.value, 'integer'),
  });
});

const counterAriaLabel = computed<string | undefined>(() => {
  if (effectiveMaxLength.value === null) {
    return undefined;
  }
  const key = isOverLimit.value
    ? 'conversations.charCounterExceededAria'
    : 'conversations.charCounterAria';
  return t(key, {
    current: n(currentLength.value, 'integer'),
    max: n(effectiveMaxLength.value, 'integer'),
  });
});

const validationNotice = computed<string | null>(() => {
  const activePlanLabel = props.planName ?? t('settings.subscription.plans.free.name');
  if (props.isEntitlementUnavailable) {
    return t('conversations.entitlementUnavailableNotice');
  }
  if (props.isQuotaExceeded) {
    return t('conversations.quotaExceededNotice', { plan: activePlanLabel });
  }
  if (isOverLimit.value && effectiveMaxLength.value !== null) {
    return t('conversations.charLimitExceeded', {
      plan: activePlanLabel,
      max: n(effectiveMaxLength.value, 'integer'),
      current: n(currentLength.value, 'integer'),
    });
  }
  return null;
});

const showShortcutHint = computed<boolean>(
  () => !validationNotice.value && !isTouchDevice.value,
);

const showMetaRow = computed<boolean>(
  () => Boolean(counterText.value || validationNotice.value || showShortcutHint.value),
);

function handleInput(event: Event): void {
  const target = event.target as HTMLTextAreaElement;
  draft.value = normalizeLineEndings(target.value);
  emit('typing', draft.value);
}

function handleKeyDown(event: KeyboardEvent): void {
  const action = resolveComposerKeyAction(event, {
    isTouchDevice: isTouchDevice.value,
  });

  if (action === 'submit') {
    event.preventDefault();
    handleSubmit();
  }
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
  if (isSubmittingGuard || !canSubmit.value) {
    return;
  }

  const value = normalizeOutgoingMessage(draft.value);
  if (!value) {
    return;
  }

  if (effectiveMaxLength.value !== null && currentLength.value > effectiveMaxLength.value) {
    return;
  }

  isSubmittingGuard = true;
  try {
    draft.value = '';
    resetHeight();
    emit('submit', value);
  } finally {
    isSubmittingGuard = false;
  }
}

function setDraft(value: string): void {
  draft.value = normalizeLineEndings(value);
  recalculateHeight();
}

function focus(): void {
  textareaRef.value?.focus();
}

defineExpose({
  setDraft,
  focus,
  recalculateHeight,
});
</script>

<template>
  <div class="chat-composer">
    <form
      class="chat-input"
      :class="{
        'chat-input--focused': isFocused,
        'chat-input--invalid': isOverLimit || isBlockedByEntitlement,
        'chat-input--multiline': isMultiline,
        'chat-input--scrollable': isScrollable,
      }"
      @submit.prevent="handleSubmit"
    >
      <label for="gramy-message-input" class="sr-only">
        {{ inputLabelText }}
      </label>

      <textarea
        id="gramy-message-input"
        ref="textareaRef"
        :value="draft"
        rows="1"
        class="chat-input__field"
        :style="textareaStyle"
        :placeholder="placeholderText"
        :aria-invalid="isOverLimit || isBlockedByEntitlement ? 'true' : undefined"
        :aria-describedby="validationNotice ? 'gramy-message-validation' : undefined"
        autocomplete="off"
        spellcheck="true"
        :enterkeyhint="isTouchDevice ? 'enter' : 'send'"
        @input="handleInput"
        @keydown="handleKeyDown"
        @focus="handleFocus"
        @blur="handleBlur"
      />

      <div class="chat-input__actions">
        <button
          type="button"
          class="chat-input__mic"
          :disabled="isGenerating || isBlockedByEntitlement"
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

    <div v-if="showMetaRow" class="chat-composer__meta">
      <div
        v-if="validationNotice"
        id="gramy-message-validation"
        class="chat-composer__validation"
        role="alert"
        aria-live="polite"
      >
        <span>{{ validationNotice }}</span>
        <button
          v-if="isQuotaExceeded || isOverLimit"
          type="button"
          class="chat-composer__profile-link"
          @click="emit('open-profile')"
        >
          {{ t('conversations.openProfileAction') }}
        </button>
      </div>

      <span v-else-if="showShortcutHint" class="chat-composer__hint">
        {{ t('conversations.composerShortcutHint') }}
      </span>

      <span
        v-if="counterText"
        class="chat-composer__counter"
        :class="{
          'chat-composer__counter--warn': isNearLimit,
          'chat-composer__counter--exceeded': isOverLimit,
        }"
        :aria-label="counterAriaLabel"
        aria-live="polite"
      >
        {{ counterText }}
      </span>
    </div>
  </div>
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

.chat-composer {
  width: 100%;
  max-width: 520px;
  display: flex;
  flex-direction: column;
  gap: 6px;

  &__meta {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    padding: 0 14px;
    min-height: 16px;

    @include mobile-only {
      padding: 0 10px;
    }
  }

  &__hint {
    flex: 1;
    min-width: 0;
    font-size: 0.6875rem;
    line-height: 1.35;
    color: $color-text-muted;
    opacity: 0.78;
    user-select: none;

    @include mobile-only {
      display: none;
    }
  }

  &__validation {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    font-size: 0.72rem;
    line-height: 1.38;
    color: #f08e9a;
  }

  &__profile-link {
    border: none;
    background: transparent;
    padding: 0;
    color: $color-accent-text;
    font-size: 0.72rem;
    font-weight: 600;
    cursor: pointer;
    text-decoration: underline;
    text-underline-offset: 2px;

    &:hover {
      color: $color-text-primary;
    }

    &:focus-visible {
      @include focus-ring;
      border-radius: 4px;
    }
  }

  &__counter {
    margin-left: auto;
    flex-shrink: 0;
    font-size: 0.6875rem;
    line-height: 1.35;
    color: $color-text-muted;
    font-variant-numeric: tabular-nums;
    user-select: none;
    transition: color $duration-fast $ease-out-expo;

    &--warn {
      color: #f2c46d;
    }

    &--exceeded {
      color: #f08e9a;
      font-weight: 600;
    }
  }
}

.chat-input {
  width: 100%;
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 6px 6px 6px 20px;
  // 28px forms a full capsule at 1-line height (~56px) and stays clean when expanding upward.
  @include liquid-glass-interactive(28px);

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

  &--invalid {
    border-color: rgba(240, 142, 154, 0.55);
  }

  &__field {
    flex: 1;
    min-width: 0;
    display: block;
    border: none;
    background: transparent;
    color: $color-text-primary;
    font-family: inherit;
    font-size: $font-size-base;
    font-weight: 400;
    line-height: 24px;
    letter-spacing: 0.006em;
    padding: 10px 4px 10px 0;
    margin: 0;
    outline: none;
    resize: none;
    overflow-x: hidden;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    scrollbar-color: $color-border-hover transparent;

    &::placeholder {
      color: $color-text-muted;
    }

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
