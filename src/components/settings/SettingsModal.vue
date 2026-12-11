<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import type {
  AppSettings,
  ResponseLength,
  ResponseStyle,
  SettingsSectionId,
  SubscriptionPlanId,
  ThemeAppearance,
} from '@/types/settings';
import { LANGUAGE_OPTIONS, VOICE_DEMO_OPTIONS } from '@/data/subscriptionPlans';
import SubscriptionPlans from './SubscriptionPlans.vue';

interface Props {
  isOpen: boolean;
  settings: AppSettings;
  initialSection?: SettingsSectionId;
}

const props = withDefaults(defineProps<Props>(), {
  initialSection: 'general',
});

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'select-plan', planId: SubscriptionPlanId): void;
}>();

interface NavItem {
  id: SettingsSectionId;
  label: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'general', label: 'General' },
  { id: 'character', label: 'Character' },
  { id: 'voice', label: 'Voice' },
  { id: 'assistant', label: 'AI Assistant' },
  { id: 'subscription', label: 'Subscription' },
];

const APPEARANCE_OPTIONS: { id: ThemeAppearance; label: string }[] = [
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'system', label: 'System' },
];

const STYLE_OPTIONS: { id: ResponseStyle; label: string; hint: string }[] = [
  { id: 'friendly', label: 'Friendly', hint: 'Warm and approachable' },
  { id: 'concise', label: 'Concise', hint: 'Direct and brief' },
  { id: 'playful', label: 'Playful', hint: 'Lighthearted and curious' },
  { id: 'thoughtful', label: 'Thoughtful', hint: 'Calm and reflective' },
];

const LENGTH_OPTIONS: { id: ResponseLength; label: string }[] = [
  { id: 'short', label: 'Short' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'detailed', label: 'Detailed' },
];

const activeSection = ref<SettingsSectionId>(props.initialSection);

watch(
  () => props.isOpen,
  (open) => {
    if (open && props.initialSection) {
      activeSection.value = props.initialSection;
    }
  },
);

function handleKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && props.isOpen) {
    event.preventDefault();
    emit('close');
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeyDown);
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown);
});
</script>

<template>
  <Teleport to="body">
    <Transition name="settings-modal">
      <div
        v-if="isOpen"
        class="settings-overlay"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        @click.self="emit('close')"
      >
        <div class="settings-window">
          <header class="settings-window__header">
            <h2 id="settings-modal-title" class="settings-window__title">Settings</h2>
            <button
              type="button"
              class="settings-window__close"
              aria-label="Close settings"
              @click="emit('close')"
            >
              <svg
                width="18"
                height="18"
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
          </header>

          <div class="settings-window__body">
            <nav class="settings-nav" aria-label="Settings sections">
              <button
                v-for="item in NAV_ITEMS"
                :key="item.id"
                type="button"
                class="settings-nav__item"
                :class="{ 'settings-nav__item--active': activeSection === item.id }"
                :aria-current="activeSection === item.id ? 'page' : undefined"
                @click="activeSection = item.id"
              >
                {{ item.label }}
              </button>
            </nav>

            <section class="settings-content">
              <!-- General -->
              <div v-if="activeSection === 'general'" class="settings-section">
                <h3 class="settings-section__heading">General</h3>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__info">
                    <label for="setting-char-name" class="setting-row__label">
                      Character name
                    </label>
                    <p class="setting-row__desc">
                      Personalize how your companion introduces itself.
                    </p>
                  </div>
                  <input
                    id="setting-char-name"
                    v-model="settings.general.characterName"
                    type="text"
                    class="setting-input"
                    maxlength="24"
                    placeholder="Gramy"
                  />
                </div>

                <div class="setting-row">
                  <div class="setting-row__info">
                    <label for="setting-language" class="setting-row__label">
                      Language
                    </label>
                    <p class="setting-row__desc">
                      Preferred interface and companion language.
                    </p>
                  </div>
                  <select
                    id="setting-language"
                    v-model="settings.general.language"
                    class="setting-select"
                  >
                    <option v-for="lang in LANGUAGE_OPTIONS" :key="lang" :value="lang">
                      {{ lang }}
                    </option>
                  </select>
                </div>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Appearance</span>
                    <p class="setting-row__desc">
                      Switch between dark, light, or your system appearance.
                    </p>
                  </div>
                  <div class="segmented-control" role="radiogroup" aria-label="Appearance">
                    <button
                      v-for="opt in APPEARANCE_OPTIONS"
                      :key="opt.id"
                      type="button"
                      class="segmented-control__btn"
                      :class="{
                        'segmented-control__btn--active':
                          settings.general.appearance === opt.id,
                      }"
                      @click="settings.general.appearance = opt.id"
                    >
                      {{ opt.label }}
                    </button>
                  </div>
                </div>

                <div class="setting-row">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Sound effects</span>
                    <p class="setting-row__desc">
                      Soft audio cues when entering or leaving voice mode.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    class="toggle-switch"
                    :class="{ 'toggle-switch--on': settings.general.soundEffects }"
                    :aria-checked="settings.general.soundEffects"
                    aria-label="Toggle sound effects"
                    @click="settings.general.soundEffects = !settings.general.soundEffects"
                  >
                    <span class="toggle-switch__thumb" />
                  </button>
                </div>
              </div>

              <!-- Character -->
              <div v-else-if="activeSection === 'character'" class="settings-section">
                <h3 class="settings-section__heading">Character</h3>

                <div class="setting-row">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Idle animations</span>
                    <p class="setting-row__desc">
                      Subtle floating, spontaneous glances, and quiet thoughts.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    class="toggle-switch"
                    :class="{ 'toggle-switch--on': settings.character.idleAnimationsEnabled }"
                    :aria-checked="settings.character.idleAnimationsEnabled"
                    aria-label="Toggle idle animations"
                    @click="
                      settings.character.idleAnimationsEnabled =
                        !settings.character.idleAnimationsEnabled
                    "
                  >
                    <span class="toggle-switch__thumb" />
                  </button>
                </div>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__top-line">
                    <label for="setting-anim-intensity" class="setting-row__label">
                      Animation intensity
                    </label>
                    <span class="setting-row__value">
                      {{ settings.character.animationIntensity.toFixed(2) }}×
                    </span>
                  </div>
                  <input
                    id="setting-anim-intensity"
                    v-model.number="settings.character.animationIntensity"
                    type="range"
                    min="0.4"
                    max="1.8"
                    step="0.05"
                    class="setting-slider"
                  />
                </div>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__top-line">
                    <label for="setting-sensitivity" class="setting-row__label">
                      Interaction sensitivity
                    </label>
                    <span class="setting-row__value">
                      {{ settings.character.interactionSensitivity.toFixed(2) }}×
                    </span>
                  </div>
                  <p class="setting-row__desc">
                    Adjusts cursor lean and gaze responsiveness.
                  </p>
                  <input
                    id="setting-sensitivity"
                    v-model.number="settings.character.interactionSensitivity"
                    type="range"
                    min="0.5"
                    max="1.6"
                    step="0.05"
                    class="setting-slider"
                  />
                </div>

                <div class="setting-row">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Automatic mood changes</span>
                    <p class="setting-row__desc">
                      Let your companion naturally express moods while interacting.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    class="toggle-switch"
                    :class="{ 'toggle-switch--on': settings.character.autoMoodEnabled }"
                    :aria-checked="settings.character.autoMoodEnabled"
                    aria-label="Toggle automatic mood changes"
                    @click="
                      settings.character.autoMoodEnabled = !settings.character.autoMoodEnabled
                    "
                  >
                    <span class="toggle-switch__thumb" />
                  </button>
                </div>
              </div>

              <!-- Voice -->
              <div v-else-if="activeSection === 'voice'" class="settings-section">
                <h3 class="settings-section__heading">Voice</h3>

                <div class="setting-row">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Voice responses</span>
                    <p class="setting-row__desc">
                      Enable spoken reply animations during voice mode.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    class="toggle-switch"
                    :class="{ 'toggle-switch--on': settings.voice.voiceResponsesEnabled }"
                    :aria-checked="settings.voice.voiceResponsesEnabled"
                    aria-label="Toggle voice responses"
                    @click="
                      settings.voice.voiceResponsesEnabled = !settings.voice.voiceResponsesEnabled
                    "
                  >
                    <span class="toggle-switch__thumb" />
                  </button>
                </div>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__top-line">
                    <label for="setting-voice-volume" class="setting-row__label">
                      Voice volume
                    </label>
                    <span class="setting-row__value">
                      {{ Math.round(settings.voice.volume * 100) }}%
                    </span>
                  </div>
                  <input
                    id="setting-voice-volume"
                    v-model.number="settings.voice.volume"
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    class="setting-slider"
                  />
                </div>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__top-line">
                    <label for="setting-voice-speed" class="setting-row__label">
                      Voice speed
                    </label>
                    <span class="setting-row__value">
                      {{ settings.voice.speed.toFixed(2) }}×
                    </span>
                  </div>
                  <input
                    id="setting-voice-speed"
                    v-model.number="settings.voice.speed"
                    type="range"
                    min="0.75"
                    max="1.4"
                    step="0.05"
                    class="setting-slider"
                  />
                </div>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Voice selection</span>
                    <p class="setting-row__desc">
                      Choose a conceptual voice profile for voice mode.
                    </p>
                  </div>
                  <div class="option-grid">
                    <button
                      v-for="voice in VOICE_DEMO_OPTIONS"
                      :key="voice.id"
                      type="button"
                      class="option-card"
                      :class="{
                        'option-card--active': settings.voice.selectedVoice === voice.id,
                      }"
                      @click="settings.voice.selectedVoice = voice.id"
                    >
                      <span class="option-card__title">{{ voice.name }}</span>
                      <span class="option-card__hint">{{ voice.tone }}</span>
                    </button>
                  </div>
                </div>
              </div>

              <!-- AI Assistant -->
              <div v-else-if="activeSection === 'assistant'" class="settings-section">
                <h3 class="settings-section__heading">AI Assistant</h3>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Response style</span>
                    <p class="setting-row__desc">
                      Shapes the tone of demo replies.
                    </p>
                  </div>
                  <div class="option-grid">
                    <button
                      v-for="style in STYLE_OPTIONS"
                      :key="style.id"
                      type="button"
                      class="option-card"
                      :class="{
                        'option-card--active': settings.assistant.responseStyle === style.id,
                      }"
                      @click="settings.assistant.responseStyle = style.id"
                    >
                      <span class="option-card__title">{{ style.label }}</span>
                      <span class="option-card__hint">{{ style.hint }}</span>
                    </button>
                  </div>
                </div>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Response length</span>
                    <p class="setting-row__desc">
                      Controls how brief or expanded demo replies feel.
                    </p>
                  </div>
                  <div class="segmented-control" role="radiogroup" aria-label="Response length">
                    <button
                      v-for="len in LENGTH_OPTIONS"
                      :key="len.id"
                      type="button"
                      class="segmented-control__btn"
                      :class="{
                        'segmented-control__btn--active':
                          settings.assistant.responseLength === len.id,
                      }"
                      @click="settings.assistant.responseLength = len.id"
                    >
                      {{ len.label }}
                    </button>
                  </div>
                </div>

                <div class="setting-row">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Web search</span>
                    <p class="setting-row__desc">
                      Demo toggle indicating future live web search capability.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    class="toggle-switch"
                    :class="{ 'toggle-switch--on': settings.assistant.webSearchEnabled }"
                    :aria-checked="settings.assistant.webSearchEnabled"
                    aria-label="Toggle web search demo"
                    @click="
                      settings.assistant.webSearchEnabled = !settings.assistant.webSearchEnabled
                    "
                  >
                    <span class="toggle-switch__thumb" />
                  </button>
                </div>
              </div>

              <!-- Subscription -->
              <div v-else-if="activeSection === 'subscription'" class="settings-section">
                <h3 class="settings-section__heading">Subscription</h3>
                <SubscriptionPlans
                  :current-plan="settings.subscription.currentPlan"
                  @select-plan="emit('select-plan', $event)"
                />
              </div>
            </section>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped lang="scss">
.settings-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background-color: var(--modal-scrim);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);

  @include mobile-only {
    padding: 12px;
    align-items: flex-end;
  }
}

.settings-window {
  width: min(860px, 100%);
  height: min(620px, calc(100dvh - 40px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  @include liquid-glass-elevated($radius-lg);

  @include mobile-only {
    height: min(86dvh, 660px);
    border-radius: 22px;
  }

  &__header {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 18px 22px;
    border-bottom: 1px solid $color-border-subtle;

    @include mobile-only {
      padding: 15px 18px;
    }
  }

  &__title {
    font-size: $font-size-md;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: $color-text-primary;
  }

  &__close {
    width: 38px;
    height: 38px;
    border-radius: 50%;
    border: 1px solid transparent;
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
      border-color: $color-border-subtle;
      color: $color-text-primary;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__body {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 188px minmax(0, 1fr);

    @media (max-width: 680px) {
      grid-template-columns: 1fr;
      grid-template-rows: auto minmax(0, 1fr);
    }
  }
}

.settings-nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px 12px;
  border-right: 1px solid $color-border-subtle;

  @media (max-width: 680px) {
    flex-direction: row;
    overflow-x: auto;
    border-right: none;
    border-bottom: 1px solid $color-border-subtle;
    padding: 10px 14px;
    gap: 6px;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  }

  &__item {
    min-height: 40px;
    padding: 0 12px;
    border-radius: $radius-sm;
    border: 1px solid transparent;
    background: transparent;
    color: $color-text-secondary;
    font-size: $font-size-sm;
    font-weight: 500;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      color $duration-fast $ease-out-expo,
      border-color $duration-fast $ease-out-expo;

    &:hover {
      background-color: var(--control-subtle-bg);
      color: $color-text-primary;
    }

    &:focus-visible {
      @include focus-ring;
    }

    &--active {
      background-color: var(--control-subtle-hover);
      border-color: $color-border-subtle;
      color: $color-text-primary;
      font-weight: 600;
    }
  }
}

.settings-content {
  overflow-y: auto;
  padding: 22px 26px 28px;

  @include mobile-only {
    padding: 18px 16px 24px;
  }
}

.settings-section {
  display: flex;
  flex-direction: column;
  gap: 20px;

  &__heading {
    font-size: $font-size-md;
    font-weight: 600;
    color: $color-text-primary;
    letter-spacing: -0.01em;
  }
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 18px;
  border-bottom: 1px solid $color-border-subtle;

  &:last-child {
    border-bottom: none;
    padding-bottom: 0;
  }

  &--stacked {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }

  &__info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  &__top-line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  &__label {
    font-size: $font-size-sm;
    font-weight: 500;
    color: $color-text-primary;
  }

  &__desc {
    font-size: $font-size-xs;
    line-height: 1.45;
    color: $color-text-secondary;
  }

  &__value {
    font-size: $font-size-xs;
    font-weight: 600;
    color: $color-accent-text;
    font-variant-numeric: tabular-nums;
  }
}

.setting-input,
.setting-select {
  height: 42px;
  padding: 0 13px;
  border-radius: $radius-sm;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  color: $color-text-primary;
  font-size: $font-size-sm;
  outline: none;
  transition:
    border-color $duration-fast $ease-out-expo,
    background-color $duration-fast $ease-out-expo;

  &:hover {
    border-color: $color-border-hover;
  }

  &:focus {
    border-color: $color-border-focus;
    background-color: var(--control-subtle-hover);
  }
}

.setting-select {
  min-width: 148px;
  cursor: pointer;

  option {
    background-color: $color-bg-elevated;
    color: $color-text-primary;
  }
}

.setting-slider {
  width: 100%;
  height: 4px;
  accent-color: $color-lavender-500;
  cursor: pointer;

  &:focus-visible {
    @include focus-ring;
  }
}

.segmented-control {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
  padding: 4px;
  border-radius: 12px;
  background-color: var(--control-subtle-bg);
  border: 1px solid $color-border-subtle;

  &__btn {
    min-height: 36px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid transparent;
    background: transparent;
    color: $color-text-secondary;
    font-size: $font-size-xs;
    font-weight: 500;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      color $duration-fast $ease-out-expo;

    &:hover {
      color: $color-text-primary;
    }

    &:focus-visible {
      @include focus-ring;
    }

    &--active {
      background-color: $color-accent-surface;
      color: $color-accent-ink;
      font-weight: 600;
    }
  }
}

.option-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;

  @include mobile-only {
    grid-template-columns: 1fr;
  }
}

.option-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 11px 13px;
  border-radius: $radius-sm;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  text-align: left;
  cursor: pointer;
  transition:
    border-color $duration-fast $ease-out-expo,
    background-color $duration-fast $ease-out-expo;

  &:hover {
    border-color: $color-border-hover;
    background-color: var(--control-subtle-hover);
  }

  &:focus-visible {
    @include focus-ring;
  }

  &--active {
    border-color: $color-border-focus;
    background: linear-gradient(
      180deg,
      rgba($color-lavender-300, 0.14) 0%,
      var(--control-subtle-hover) 100%
    );
  }

  &__title {
    font-size: $font-size-sm;
    font-weight: 600;
    color: $color-text-primary;
  }

  &__hint {
    font-size: $font-size-xs;
    color: $color-text-secondary;
  }
}

.toggle-switch {
  flex-shrink: 0;
  width: 46px;
  height: 26px;
  padding: 3px;
  border-radius: $radius-pill;
  border: 1px solid $color-border-hover;
  background-color: var(--control-subtle-bg);
  display: inline-flex;
  align-items: center;
  cursor: pointer;
  transition:
    background-color $duration-fast $ease-out-expo,
    border-color $duration-fast $ease-out-expo;

  &:focus-visible {
    @include focus-ring;
  }

  &__thumb {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background-color: $color-text-secondary;
    transform: translateX(0);
    transition:
      transform $duration-fast $ease-out-expo,
      background-color $duration-fast $ease-out-expo;
  }

  &--on {
    background-color: $color-accent-surface;
    border-color: transparent;

    .toggle-switch__thumb {
      transform: translateX(20px);
      background-color: $color-accent-ink;
    }
  }
}

.settings-modal-enter-active,
.settings-modal-leave-active {
  transition: opacity 220ms $ease-out-expo;

  .settings-window {
    transition:
      transform 260ms $ease-out-expo,
      opacity 220ms $ease-out-expo;
  }
}

.settings-modal-enter-from,
.settings-modal-leave-to {
  opacity: 0;

  .settings-window {
    opacity: 0;
    transform: translate3d(0, 14px, 0) scale(0.97);
  }
}

@include reduced-motion {
  .settings-modal-enter-active,
  .settings-modal-leave-active,
  .settings-modal-enter-active .settings-window,
  .settings-modal-leave-active .settings-window {
    transition: opacity 140ms linear;
  }

  .settings-modal-enter-from .settings-window,
  .settings-modal-leave-to .settings-window {
    transform: none;
  }
}
</style>
