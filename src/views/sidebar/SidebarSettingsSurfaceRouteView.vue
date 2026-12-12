<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useSidebarState } from '@/composables/useSidebarState';
import { useWorkspaceContext } from '@/composables/useWorkspaceContext';
import type { SettingsSectionId } from '@/types/settings';

const route = useRoute();
const { layout, conversations, appSettings, openSettingsModal } = useWorkspaceContext();
const sidebarState = useSidebarState({ conversations });

const surfaceKey = computed(() => route.meta.settingsSurfaceKey ?? 'language');

const surfaceMeta = computed<{
  title: string;
  currentValue: string;
  description: string;
  modalSection: SettingsSectionId;
}>(() => {
  switch (surfaceKey.value) {
    case 'subscription':
      return {
        title: 'Subscription',
        currentValue: `${appSettings.currentPlanMeta.value.name} (${appSettings.currentPlanMeta.value.priceMonthly}/mo)`,
        description: appSettings.currentPlanMeta.value.tagline,
        modalSection: 'subscription',
      };
    case 'appearance':
      return {
        title: 'Appearance',
        currentValue: `${appSettings.settings.general.appearance} (${appSettings.resolvedTheme.value} active)`,
        description: 'Controls the dark, light, or system Liquid Glass surface theme.',
        modalSection: 'general',
      };
    default:
      return {
        title: 'Language',
        currentValue: appSettings.settings.general.language,
        description: 'Preferred language used across your companion workspace.',
        modalSection: 'general',
      };
  }
});
</script>

<template>
  <section
    class="sidebar-surface-layer"
    :aria-label="`${surfaceMeta.title} settings surface`"
  >
    <header class="sidebar-surface-layer__header">
      <button
        type="button"
        class="sidebar-surface-layer__icon-btn"
        aria-label="Back to settings"
        title="Back to settings"
        @click="sidebarState.navigateBack()"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m15 18-6-6 6-6" />
        </svg>
      </button>

      <h3 class="sidebar-surface-layer__title">{{ surfaceMeta.title }}</h3>

      <button
        type="button"
        class="sidebar-surface-layer__icon-btn"
        aria-label="Close sidebar"
        title="Close sidebar"
        @click="layout.closeSidebar()"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.9"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <path d="M18 6 6 18" />
          <path d="m6 6 12 12" />
        </svg>
      </button>
    </header>

    <div class="sidebar-surface-layer__body">
      <div class="sidebar-surface-layer__card">
        <span class="sidebar-surface-layer__label">Current value</span>
        <strong class="sidebar-surface-layer__value">{{ surfaceMeta.currentValue }}</strong>
        <p class="sidebar-surface-layer__desc">{{ surfaceMeta.description }}</p>
      </div>

      <button
        type="button"
        class="sidebar-surface-layer__cta"
        @click="openSettingsModal(surfaceMeta.modalSection)"
      >
        Edit in Settings dialog
      </button>
    </div>
  </section>
</template>

<style scoped lang="scss">
.sidebar-surface-layer {
  position: absolute;
  inset: 0;
  z-index: 5;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background-color: $color-bg-elevated;

  &__header {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 16px 14px 12px 12px;
    border-bottom: 1px solid $color-border-subtle;
  }

  &__title {
    flex: 1;
    min-width: 0;
    font-size: $font-size-sm;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: $color-text-primary;
  }

  &__icon-btn {
    width: 34px;
    height: 34px;
    border-radius: 9px;
    border: 1px solid transparent;
    background: transparent;
    color: $color-text-secondary;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      color $duration-fast $ease-out-expo;

    @include mobile-only {
      width: 40px;
      height: 40px;
    }

    &:hover {
      background-color: var(--control-subtle-hover);
      color: $color-text-primary;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 14px 14px 20px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  &__card {
    padding: 14px;
    border-radius: 12px;
    border: 1px solid $color-border-subtle;
    background-color: var(--control-subtle-bg);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  &__label {
    font-size: 0.6875rem;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: $color-text-muted;
  }

  &__value {
    font-size: $font-size-sm;
    font-weight: 600;
    color: $color-text-primary;
    text-transform: capitalize;
  }

  &__desc {
    font-size: $font-size-xs;
    line-height: 1.45;
    color: $color-text-secondary;
  }

  &__cta {
    min-height: 38px;
    padding: 0 14px;
    border-radius: 10px;
    border: 1px solid $color-border-subtle;
    background-color: var(--control-subtle-hover);
    color: $color-text-primary;
    font-size: $font-size-xs;
    font-weight: 500;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      border-color $duration-fast $ease-out-expo;

    &:hover {
      border-color: $color-border-hover;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }
}
</style>
