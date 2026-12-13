<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import type { AppSettings } from '@/types/settings';
import { VOICE_DEMO_OPTIONS } from '@/data/subscriptionPlans';

interface Props {
  settings: AppSettings;
}

defineProps<Props>();

const { t, n } = useI18n();
</script>

<template>
  <div class="settings-section">
    <div class="setting-row">
      <div class="setting-row__info">
        <span class="setting-row__label">{{ t('settings.voice.responses') }}</span>
        <p class="setting-row__desc">
          {{ t('settings.voice.responsesHint') }}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        class="toggle-switch"
        :class="{ 'toggle-switch--on': settings.voice.voiceResponsesEnabled }"
        :aria-checked="settings.voice.voiceResponsesEnabled"
        :aria-label="t('settings.voice.toggleResponsesAria')"
        @click="settings.voice.voiceResponsesEnabled = !settings.voice.voiceResponsesEnabled"
      >
        <span class="toggle-switch__thumb" />
      </button>
    </div>

    <div class="setting-row setting-row--stacked">
      <div class="setting-row__top-line">
        <label for="setting-voice-volume" class="setting-row__label">
          {{ t('settings.voice.volume') }}
        </label>
        <span class="setting-row__value">
          {{ n(settings.voice.volume, 'percent') }}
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
          {{ t('settings.voice.speed') }}
        </label>
        <span class="setting-row__value">
          {{ n(settings.voice.speed, 'decimal2') }}×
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
        <span class="setting-row__label">{{ t('settings.voice.selection') }}</span>
        <p class="setting-row__desc">
          {{ t('settings.voice.selectionHint') }}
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
          <span class="option-card__title">
            {{ t(`settings.voice.profiles.${voice.id}.name`) }}
          </span>
          <span class="option-card__hint">
            {{ t(`settings.voice.profiles.${voice.id}.tone`) }}
          </span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.settings-section {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding-bottom: 16px;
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

.setting-slider {
  width: 100%;
  height: 4px;
  accent-color: $color-lavender-500;
  cursor: pointer;

  &:focus-visible {
    @include focus-ring;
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
  padding: 11px 12px;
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
</style>
