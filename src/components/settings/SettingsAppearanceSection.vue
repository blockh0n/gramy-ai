<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { ThemeAppearance } from '@/types/settings';

interface Props {
  appearance: ThemeAppearance;
  resolvedTheme: 'dark' | 'light';
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'select-appearance', appearance: ThemeAppearance): void;
}>();

const { t } = useI18n();

const appearanceOptions = computed<{ id: ThemeAppearance; label: string; hint: string }[]>(() => [
  { id: 'dark', label: t('settings.appearance.dark'), hint: t('settings.appearance.darkHint') },
  { id: 'light', label: t('settings.appearance.light'), hint: t('settings.appearance.lightHint') },
  {
    id: 'system',
    label: t('settings.appearance.system'),
    hint: t('settings.appearance.systemHint'),
  },
]);

const resolvedThemeName = computed(() =>
  props.resolvedTheme === 'dark'
    ? t('settings.appearance.darkThemeName')
    : t('settings.appearance.lightThemeName'),
);
</script>

<template>
  <div class="settings-section">
    <div class="setting-row setting-row--stacked">
      <div class="setting-row__info">
        <span class="setting-row__label">{{ t('settings.appearance.title') }}</span>
        <p class="setting-row__desc">
          {{ t('settings.appearance.description', { theme: resolvedThemeName }) }}
        </p>
      </div>

      <div
        class="segmented-control"
        role="radiogroup"
        :aria-label="t('settings.categories.appearance')"
      >
        <button
          v-for="opt in appearanceOptions"
          :key="opt.id"
          type="button"
          role="radio"
          :aria-checked="appearance === opt.id"
          class="segmented-control__btn"
          :class="{
            'segmented-control__btn--active': appearance === opt.id,
          }"
          @click="emit('select-appearance', opt.id)"
        >
          {{ opt.label }}
        </button>
      </div>
    </div>

    <div class="appearance-cards">
      <button
        v-for="opt in appearanceOptions"
        :key="`card-${opt.id}`"
        type="button"
        class="appearance-card"
        :class="{ 'appearance-card--active': appearance === opt.id }"
        @click="emit('select-appearance', opt.id)"
      >
        <div class="appearance-card__head">
          <span class="appearance-card__title">{{ opt.label }}</span>
          <span v-if="appearance === opt.id" class="appearance-card__active">
            {{ t('common.active') }}
          </span>
        </div>
        <span class="appearance-card__hint">{{ opt.hint }}</span>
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

  &__highlight {
    color: $color-accent-text;
    text-transform: capitalize;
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

.appearance-cards {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.appearance-card {
  width: 100%;
  padding: 11px 13px;
  border-radius: $radius-sm;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  display: flex;
  flex-direction: column;
  gap: 3px;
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

  &__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  &__title {
    font-size: $font-size-sm;
    font-weight: 600;
    color: $color-text-primary;
  }

  &__active {
    font-size: 0.7rem;
    font-weight: 600;
    color: $color-accent-text;
  }

  &__hint {
    font-size: $font-size-xs;
    color: $color-text-secondary;
  }
}
</style>
