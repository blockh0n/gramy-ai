<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import type { AppSettings, ThemeAppearance } from '@/types/settings';
import { LANGUAGE_OPTIONS } from '@/data/subscriptionPlans';

interface Props {
  settings: AppSettings;
}

defineProps<Props>();

const { t } = useI18n();

const APPEARANCE_IDS: ThemeAppearance[] = ['dark', 'light', 'system'];
</script>

<template>
  <div class="settings-section">
    <div class="setting-row setting-row--stacked">
      <div class="setting-row__info">
        <label for="setting-char-name" class="setting-row__label">
          {{ t('settings.general.characterName') }}
        </label>
        <p class="setting-row__desc">
          {{ t('settings.general.characterNameHint') }}
        </p>
      </div>
      <input
        id="setting-char-name"
        v-model="settings.general.characterName"
        type="text"
        class="setting-input"
        maxlength="24"
        :placeholder="t('settings.general.characterNamePlaceholder')"
      />
    </div>

    <div class="setting-row setting-row--stacked">
      <div class="setting-row__info">
        <label for="setting-general-language" class="setting-row__label">
          {{ t('settings.general.language') }}
        </label>
        <p class="setting-row__desc">
          {{ t('settings.general.languageHint') }}
        </p>
      </div>
      <select
        id="setting-general-language"
        v-model="settings.general.language"
        class="setting-select setting-select--full"
      >
        <option v-for="lang in LANGUAGE_OPTIONS" :key="lang.id" :value="lang.id">
          {{ lang.nativeName }}
        </option>
      </select>
    </div>

    <div class="setting-row setting-row--stacked">
      <div class="setting-row__info">
        <span class="setting-row__label">{{ t('settings.general.appearance') }}</span>
        <p class="setting-row__desc">
          {{ t('settings.general.appearanceHint') }}
        </p>
      </div>
      <div
        class="segmented-control"
        role="radiogroup"
        :aria-label="t('settings.general.appearance')"
      >
        <button
          v-for="optId in APPEARANCE_IDS"
          :key="optId"
          type="button"
          role="radio"
          :aria-checked="settings.general.appearance === optId"
          class="segmented-control__btn"
          :class="{
            'segmented-control__btn--active': settings.general.appearance === optId,
          }"
          @click="settings.general.appearance = optId"
        >
          {{ t(`settings.appearance.${optId}`) }}
        </button>
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-row__info">
        <span class="setting-row__label">{{ t('settings.general.soundEffects') }}</span>
        <p class="setting-row__desc">
          {{ t('settings.general.soundEffectsHint') }}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        class="toggle-switch"
        :class="{ 'toggle-switch--on': settings.general.soundEffects }"
        :aria-checked="settings.general.soundEffects"
        :aria-label="t('settings.general.toggleSoundAria')"
        @click="settings.general.soundEffects = !settings.general.soundEffects"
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
}

.setting-input,
.setting-select {
  height: 40px;
  padding: 0 12px;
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
  cursor: pointer;

  &--full {
    width: 100%;
  }

  option {
    background-color: $color-bg-elevated;
    color: $color-text-primary;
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
    padding: 4px 6px;
    border-radius: 8px;
    border: 1px solid transparent;
    background: transparent;
    color: $color-text-secondary;
    font-size: $font-size-xs;
    font-weight: 500;
    cursor: pointer;
    overflow-wrap: anywhere;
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
