<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import type { AppSettings } from '@/types/settings';
import { LANGUAGE_OPTIONS } from '@/data/subscriptionPlans';

interface Props {
  settings: AppSettings;
}

defineProps<Props>();

const { t } = useI18n();
</script>

<template>
  <div class="settings-section">
    <div class="setting-row setting-row--stacked">
      <div class="setting-row__info">
        <label for="setting-language" class="setting-row__label">
          {{ t('settings.language.title') }}
        </label>
        <p class="setting-row__desc">
          {{
            t('settings.language.description', {
              name: settings.general.characterName || 'Gramy',
            })
          }}
        </p>
      </div>
      <select
        id="setting-language"
        v-model="settings.general.language"
        class="setting-select setting-select--full"
        :aria-label="t('settings.language.selectLabel')"
      >
        <option v-for="lang in LANGUAGE_OPTIONS" :key="lang.id" :value="lang.id">
          {{ lang.nativeName }}
        </option>
      </select>
    </div>

    <div
      class="language-list"
      role="radiogroup"
      :aria-label="t('settings.language.selectLabel')"
    >
      <button
        v-for="lang in LANGUAGE_OPTIONS"
        :key="lang.id"
        type="button"
        role="radio"
        :aria-checked="settings.general.language === lang.id"
        class="language-option"
        :class="{ 'language-option--active': settings.general.language === lang.id }"
        :data-locale-option="lang.id"
        @click="settings.general.language = lang.id"
      >
        <span class="language-option__name">{{ lang.nativeName }}</span>
        <span v-if="settings.general.language === lang.id" class="language-option__badge">
          {{ t('common.active') }}
        </span>
      </button>
    </div>

    <p class="setting-row__desc">
      {{ t('settings.language.footnote') }}
    </p>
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
