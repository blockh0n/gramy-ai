<script setup lang="ts">
import type { AppSettings } from '@/types/settings';

interface Props {
  settings: AppSettings;
}

defineProps<Props>();
</script>

<template>
  <div class="settings-section">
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
          settings.character.idleAnimationsEnabled = !settings.character.idleAnimationsEnabled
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
        @click="settings.character.autoMoodEnabled = !settings.character.autoMoodEnabled"
      >
        <span class="toggle-switch__thumb" />
      </button>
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
