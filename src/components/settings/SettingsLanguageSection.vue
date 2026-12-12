<script setup lang="ts">
import type { AppSettings } from '@/types/settings';
import { LANGUAGE_OPTIONS } from '@/data/subscriptionPlans';

interface Props {
  settings: AppSettings;
}

defineProps<Props>();
</script>

<template>
  <div class="settings-section">
    <div class="setting-row setting-row--stacked">
      <div class="setting-row__info">
        <label for="setting-language" class="setting-row__label">
          Interface &amp; companion language
        </label>
        <p class="setting-row__desc">
          Choose the preferred language used across your companion workspace.
        </p>
      </div>
      <select
        id="setting-language"
        v-model="settings.general.language"
        class="setting-select setting-select--full"
      >
        <option v-for="lang in LANGUAGE_OPTIONS" :key="lang" :value="lang">
          {{ lang }}
        </option>
      </select>
    </div>

    <div class="language-list" role="radiogroup" aria-label="Language quick select">
      <button
        v-for="lang in LANGUAGE_OPTIONS"
        :key="lang"
        type="button"
        role="radio"
        :aria-checked="settings.general.language === lang"
        class="language-option"
        :class="{ 'language-option--active': settings.general.language === lang }"
        @click="settings.general.language = lang"
      >
        <span class="language-option__name">{{ lang }}</span>
        <span v-if="settings.general.language === lang" class="language-option__badge">
          Active
        </span>
      </button>
    </div>
  </div>
</template>

<style scoped lang="scss">
.settings-section {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.setting-row {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-bottom: 14px;
  border-bottom: 1px solid $color-border-subtle;

  &__info {
    display: flex;
    flex-direction: column;
    gap: 2px;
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

.setting-select {
  height: 40px;
  padding: 0 12px;
  border-radius: $radius-sm;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  color: $color-text-primary;
  font-size: $font-size-sm;
  outline: none;
  cursor: pointer;

  &--full {
    width: 100%;
  }

  &:hover {
    border-color: $color-border-hover;
  }

  &:focus {
    border-color: $color-border-focus;
    background-color: var(--control-subtle-hover);
  }

  option {
    background-color: $color-bg-elevated;
    color: $color-text-primary;
  }
}

.language-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.language-option {
  width: 100%;
  min-height: 40px;
  padding: 0 12px;
  border-radius: $radius-sm;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  color: $color-text-primary;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
  transition:
    background-color $duration-fast $ease-out-expo,
    border-color $duration-fast $ease-out-expo;

  &:hover {
    border-color: $color-border-hover;
    background-color: var(--control-subtle-hover);
  }

  &:focus-visible {
    @include focus-ring;
  }

  &--active {
    border-color: $color-border-focus;
    background-color: var(--control-subtle-hover);
  }

  &__name {
    font-size: $font-size-sm;
    font-weight: 500;
  }

  &__badge {
    font-size: 0.7rem;
    font-weight: 600;
    color: $color-accent-text;
  }
}
</style>
