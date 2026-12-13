<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { RouterLink } from 'vue-router';
import { useSidebarState } from '@/composables/useSidebarState';
import { useWorkspaceContext } from '@/composables/useWorkspaceContext';
import { getLocaleNativeName } from '@/i18n';
import { ROUTE_NAMES } from '@/router/types';

import { formatByteSize } from '@/services/storage/cacheManager';

const { t, n, locale } = useI18n();
const { layout, conversations, appSettings, intelligence, sessionEntitlements } =
  useWorkspaceContext();
const sidebarState = useSidebarState({ conversations });

const activeProviderName = computed(() => {
  const catalog = intelligence.diagnostics.value.providerCatalog;
  const match = catalog.providers.find((p) => p.id === catalog.activeProvider);
  return match?.name ?? intelligence.diagnostics.value.activeProvider;
});

const cacheSummaryValue = computed(() => {
  if (!conversations.isStorageAvailable.value) {
    return t('common.unavailable');
  }
  const report = conversations.cacheUsageReport.value;
  if (report) {
    const loc = locale.value === 'ru' ? 'ru' : 'en';
    return formatByteSize(report.totalManagedEstimatedBytes, loc);
  }
  const count = conversations.sortedSessions.value.length;
  return t('conversations.conversationCount', { count }, count);
});

const surfaceItems = computed(() => [
  {
    routeName: ROUTE_NAMES.settingsGeneral,
    label: t('settings.categories.general'),
    value: appSettings.displayName.value,
  },
  {
    routeName: ROUTE_NAMES.settingsLanguage,
    label: t('settings.categories.language'),
    value: getLocaleNativeName(appSettings.settings.general.language),
  },
  {
    routeName: ROUTE_NAMES.settingsAppearance,
    label: t('settings.categories.appearance'),
    value: t(`settings.appearance.${appSettings.settings.general.appearance}`),
  },
  {
    routeName: ROUTE_NAMES.settingsCharacter,
    label: t('settings.categories.character'),
    value: t('settings.character.summary', {
      size: t(`settings.character.size.options.${appSettings.settings.character.characterSize}.label`),
      intensity: n(appSettings.settings.character.animationIntensity, 'decimal1'),
    }),
  },
  {
    routeName: ROUTE_NAMES.settingsVoice,
    label: t('settings.categories.voice'),
    value: appSettings.settings.voice.voiceResponsesEnabled
      ? t('common.on')
      : t('common.muted'),
  },
  {
    routeName: ROUTE_NAMES.settingsAssistant,
    label: t('settings.categories.assistant'),
    value: activeProviderName.value,
  },
  {
    routeName: ROUTE_NAMES.settingsCache,
    label: t('settings.categories.cache'),
    value: cacheSummaryValue.value,
  },
  {
    routeName: ROUTE_NAMES.settingsSubscription,
    label: t('settings.categories.subscription'),
    value: sessionEntitlements.activePlanId.value
      ? t(`settings.subscription.plans.${sessionEntitlements.activePlanId.value}.name`)
      : t('common.unavailable'),
  },
]);
</script>

<template>
  <div class="sidebar-settings-route" :aria-label="t('settings.navigationLabel')">
    <div class="sidebar-settings-route__base">
      <header class="sidebar-route-header">
        <button
          type="button"
          class="sidebar-route-header__icon-btn"
          :aria-label="t('navigation.backToNavigation')"
          :title="t('navigation.backToNavigation')"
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

        <h2 class="sidebar-route-header__title">{{ t('settings.title') }}</h2>

        <button
          type="button"
          class="sidebar-route-header__icon-btn"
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

      <div class="sidebar-settings-route__body">
        <nav class="sidebar-settings-route__list" :aria-label="t('settings.categoriesLabel')">
          <RouterLink
            v-for="item in surfaceItems"
            :key="item.routeName"
            :to="{ name: item.routeName }"
            class="sidebar-settings-route__row"
          >
            <span class="sidebar-settings-route__row-label">{{ item.label }}</span>
            <span class="sidebar-settings-route__row-meta">
              <span class="sidebar-settings-route__row-value">{{ item.value }}</span>
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.85"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="m9 18 6-6-6-6" />
              </svg>
            </span>
          </RouterLink>
        </nav>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.sidebar-settings-route {
  position: relative;
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;

  &__base {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }

  &__body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 12px 20px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    overscroll-behavior: contain;
  }

  &__list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  &__row {
    width: 100%;
    min-height: 46px;
    padding: 0 12px;
    border-radius: 10px;
    border: 1px solid $color-border-subtle;
    background-color: var(--control-subtle-bg);
    color: $color-text-primary;
    text-decoration: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    transition:
      background-color $duration-fast $ease-out-expo,
      border-color $duration-fast $ease-out-expo;

    &:hover {
      background-color: var(--control-subtle-hover);
      border-color: $color-border-hover;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__row-label {
    font-size: 0.8125rem;
    font-weight: 500;
  }

  &__row-meta {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    color: $color-text-muted;
  }

  &__row-value {
    max-width: 148px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: $font-size-xs;
  }
}

.sidebar-route-header {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 16px 14px 12px 12px;
  border-bottom: 1px solid $color-border-subtle;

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
}

</style>
