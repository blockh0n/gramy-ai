<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { CHARACTER_SIZE_OPTIONS } from '@/core/characterScale';
import type { AppSettings, CharacterSize } from '@/types/settings';

interface Props {
  settings: AppSettings;
}

const props = defineProps<Props>();

const { t, n } = useI18n();

function selectCharacterSize(size: CharacterSize): void {
  props.settings.character.characterSize = size;
}
</script>

<template>
  <div class="settings-section">
    <div class="setting-row setting-row--stacked">
      <div class="setting-row__info">
        <span id="setting-character-size-label" class="setting-row__label">
          {{ t('settings.character.size.title') }}
        </span>
        <p class="setting-row__desc">
          {{ t('settings.character.size.description') }}
        </p>
      </div>

      <div
        class="size-option-list"
        role="radiogroup"
        aria-labelledby="setting-character-size-label"
      >
        <button
          v-for="opt in CHARACTER_SIZE_OPTIONS"
          :key="opt.id"
          type="button"
          role="radio"
          :aria-checked="settings.character.characterSize === opt.id"
          class="size-option-card"
          :class="{
            'size-option-card--active': settings.character.characterSize === opt.id,
          }"
          :data-size-option="opt.id"
          @click="selectCharacterSize(opt.id)"
        >
          <span
            class="size-option-card__preview"
            :class="`size-option-card__preview--${opt.id}`"
            aria-hidden="true"
          />
          <div class="size-option-card__content">
            <div class="size-option-card__head">
              <div class="size-option-card__titles">
                <span class="size-option-card__title">
                  {{ t(`settings.character.size.options.${opt.id}.label`) }}
                </span>
                <span class="size-option-card__code">{{ opt.shortLabel }}</span>
              </div>
              <span
                v-if="settings.character.characterSize === opt.id"
                class="size-option-card__active"
              >
                {{ t('common.active') }}
              </span>
            </div>
            <span class="size-option-card__desc">
              {{ t(`settings.character.size.options.${opt.id}.description`) }}
            </span>
          </div>
        </button>
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-row__info">
        <span class="setting-row__label">{{ t('settings.character.idleAnimations') }}</span>
        <p class="setting-row__desc">
          {{ t('settings.character.idleAnimationsHint') }}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        class="toggle-switch"
        :class="{ 'toggle-switch--on': settings.character.idleAnimationsEnabled }"
        :aria-checked="settings.character.idleAnimationsEnabled"
        :aria-label="t('settings.character.toggleIdleAria')"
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
          {{ t('settings.character.animationIntensity') }}
        </label>
        <span class="setting-row__value">
          {{ n(settings.character.animationIntensity, 'decimal2') }}×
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
          {{ t('settings.character.interactionSensitivity') }}
        </label>
        <span class="setting-row__value">
          {{ n(settings.character.interactionSensitivity, 'decimal2') }}×
        </span>
      </div>
      <p class="setting-row__desc">
        {{ t('settings.character.interactionSensitivityHint') }}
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
        <span class="setting-row__label">{{ t('settings.character.autoMood') }}</span>
        <p class="setting-row__desc">
          {{ t('settings.character.autoMoodHint') }}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        class="toggle-switch"
        :class="{ 'toggle-switch--on': settings.character.autoMoodEnabled }"
        :aria-checked="settings.character.autoMoodEnabled"
        :aria-label="t('settings.character.toggleAutoMoodAria')"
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

.size-option-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.size-option-card {
  width: 100%;
  padding: 11px 13px;
  border-radius: $radius-sm;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  display: flex;
  align-items: center;
  gap: 12px;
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

    .size-option-card__preview {
      background-color: $color-accent-surface;
      border-color: transparent;
    }
  }

  &__preview {
    flex-shrink: 0;
    border-radius: 50%;
    border: 1.5px solid $color-border-hover;
    background-color: var(--control-subtle-hover);
    transition:
      background-color $duration-fast $ease-out-expo,
      border-color $duration-fast $ease-out-expo;

    &--sm {
      width: 12px;
      height: 12px;
    }

    &--md {
      width: 16px;
      height: 16px;
    }

    &--lg {
      width: 21px;
      height: 21px;
    }
  }

  &__content {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  &__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  &__titles {
    display: inline-flex;
    align-items: baseline;
    gap: 6px;
  }

  &__title {
    font-size: $font-size-sm;
    font-weight: 600;
    color: $color-text-primary;
  }

  &__code {
    font-size: 0.68rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    color: $color-text-muted;
  }

  &__active {
    font-size: 0.7rem;
    font-weight: 600;
    color: $color-accent-text;
  }

  &__desc {
    font-size: $font-size-xs;
    line-height: 1.4;
    color: $color-text-secondary;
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
