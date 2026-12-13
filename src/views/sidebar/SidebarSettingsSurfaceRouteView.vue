<script setup lang="ts">
import { computed, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRoute } from 'vue-router';
import SettingsAppearanceSection from '@/components/settings/SettingsAppearanceSection.vue';
import SettingsAssistantSection from '@/components/settings/SettingsAssistantSection.vue';
import SettingsCacheSection from '@/components/settings/SettingsCacheSection.vue';
import SettingsCharacterSection from '@/components/settings/SettingsCharacterSection.vue';
import SettingsGeneralSection from '@/components/settings/SettingsGeneralSection.vue';
import SettingsLanguageSection from '@/components/settings/SettingsLanguageSection.vue';
import SettingsVoiceSection from '@/components/settings/SettingsVoiceSection.vue';
import SubscriptionPlans from '@/components/settings/SubscriptionPlans.vue';
import { useSidebarState } from '@/composables/useSidebarState';
import { useWorkspaceContext } from '@/composables/useWorkspaceContext';
import type { SettingsSurfaceKey } from '@/router/types';
import type { CacheClearScope } from '@/services/storage/storageTypes';

const { t } = useI18n();
const route = useRoute();
const { layout, conversations, appSettings, intelligence, sessionEntitlements } =
  useWorkspaceContext();
const sidebarState = useSidebarState({ conversations });

const surfaceKey = computed<SettingsSurfaceKey>(
  () => route.meta.settingsSurfaceKey ?? 'language',
);

const surfaceTitle = computed(() => t(`settings.categories.${surfaceKey.value}`));

watch(
  surfaceKey,
  (key) => {
    if (key === 'assistant') {
      void intelligence.refreshProviders();
    } else if (key === 'subscription') {
      void sessionEntitlements.refresh();
    } else if (key === 'cache') {
      void conversations.refreshCacheUsage(false);
    }
  },
  { immediate: true },
);

async function handleClearCache(scope: CacheClearScope): Promise<void> {
  await conversations.clearCache(scope);
}
</script>

<template>
  <section class="sidebar-surface-layer" :aria-label="surfaceTitle">
    <header class="sidebar-surface-layer__header">
      <button
        type="button"
        class="sidebar-surface-layer__icon-btn"
        :aria-label="t('navigation.backToSettings')"
        :title="t('navigation.backToSettings')"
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
        :aria-label="t('navigation.closeSidebar')"
        :title="t('navigation.closeSidebar')"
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

      <SettingsCacheSection
        v-else-if="surfaceKey === 'cache'"
        :report="conversations.cacheUsageReport.value"
        :is-inspecting="conversations.isInspectingCache.value"
        :is-clearing="conversations.isClearingCache.value"
        :storage-available="conversations.isStorageAvailable.value"
        :last-error="conversations.lastPersistenceError.value"
        :clear-handler="handleClearCache"
        @refresh-usage="conversations.refreshCacheUsage($event)"
        @request-persistent-storage="conversations.requestPersistentStorage()"
      />

      <SubscriptionPlans
        v-else-if="surfaceKey === 'subscription'"
        :current-plan="sessionEntitlements.activePlanId.value"
        :plans="sessionEntitlements.availablePlans.value"
        :consumed-tokens="sessionEntitlements.consumedTokens.value"
        :is-updating="sessionEntitlements.isUpdatingPlan.value"
        :error-message="
          sessionEntitlements.mutationError.value ?? sessionEntitlements.loadError.value
        "
        @select-plan="sessionEntitlements.switchPlan"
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
