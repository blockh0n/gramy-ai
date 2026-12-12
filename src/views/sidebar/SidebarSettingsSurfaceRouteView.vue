<script setup lang="ts">
import { computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import SettingsAppearanceSection from '@/components/settings/SettingsAppearanceSection.vue';
import SettingsAssistantSection from '@/components/settings/SettingsAssistantSection.vue';
import SettingsCharacterSection from '@/components/settings/SettingsCharacterSection.vue';
import SettingsGeneralSection from '@/components/settings/SettingsGeneralSection.vue';
import SettingsLanguageSection from '@/components/settings/SettingsLanguageSection.vue';
import SettingsVoiceSection from '@/components/settings/SettingsVoiceSection.vue';
import SubscriptionPlans from '@/components/settings/SubscriptionPlans.vue';
import { useSidebarState } from '@/composables/useSidebarState';
import { useWorkspaceContext } from '@/composables/useWorkspaceContext';
import type { SettingsSurfaceKey } from '@/router/types';

const route = useRoute();
const { layout, conversations, appSettings, intelligence } = useWorkspaceContext();
const sidebarState = useSidebarState({ conversations });

const surfaceKey = computed<SettingsSurfaceKey>(
  () => route.meta.settingsSurfaceKey ?? 'language',
);

const SURFACE_TITLES: Record<SettingsSurfaceKey, string> = {
  general: 'General',
  language: 'Language',
  appearance: 'Appearance',
  character: 'Character',
  voice: 'Voice',
  assistant: 'AI Assistant',
  subscription: 'Subscription',
};

const surfaceTitle = computed(() => SURFACE_TITLES[surfaceKey.value]);

watch(
  surfaceKey,
  (key) => {
    if (key === 'assistant') {
      void intelligence.refreshProviders();
    }
  },
  { immediate: true },
);
</script>

<template>
  <section
    class="sidebar-surface-layer"
    :aria-label="`${surfaceTitle} settings surface`"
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

      <h3 class="sidebar-surface-layer__title">{{ surfaceTitle }}</h3>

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
      <SettingsGeneralSection
        v-if="surfaceKey === 'general'"
        :settings="appSettings.settings"
      />

      <SettingsLanguageSection
        v-else-if="surfaceKey === 'language'"
        :settings="appSettings.settings"
      />

      <SettingsAppearanceSection
        v-else-if="surfaceKey === 'appearance'"
        :appearance="appSettings.settings.general.appearance"
        :resolved-theme="appSettings.resolvedTheme.value"
        @select-appearance="appSettings.setAppearance"
      />

      <SettingsCharacterSection
        v-else-if="surfaceKey === 'character'"
        :settings="appSettings.settings"
      />

      <SettingsVoiceSection
        v-else-if="surfaceKey === 'voice'"
        :settings="appSettings.settings"
      />

      <SettingsAssistantSection
        v-else-if="surfaceKey === 'assistant'"
        :settings="appSettings.settings"
        :provider-catalog="intelligence.diagnostics.value.providerCatalog"
        :provider-mode="intelligence.providerMode.value"
        :context-overview="intelligence.diagnostics.value.currentContextOverview"
        :latest-request-monitoring="intelligence.diagnostics.value.latestRequestMonitoring"
        @select-backend-provider="intelligence.selectBackendProvider"
        @select-backend-model="intelligence.selectBackendModel"
        @refresh-providers="intelligence.refreshProviders"
      />

      <SubscriptionPlans
        v-else-if="surfaceKey === 'subscription'"
        :current-plan="appSettings.settings.subscription.currentPlan"
        @select-plan="appSettings.selectSubscriptionPlan"
      />
    </div>
  </section>
</template>

<style scoped lang="scss">
.sidebar-surface-layer {
  flex: 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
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
    padding: 16px 14px 24px;
    overscroll-behavior: contain;
  }
}
</style>
