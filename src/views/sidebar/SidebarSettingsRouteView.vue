<script setup lang="ts">
import { computed } from 'vue';
import { RouterLink, RouterView } from 'vue-router';
import { useSidebarState } from '@/composables/useSidebarState';
import { useWorkspaceContext } from '@/composables/useWorkspaceContext';
import { ROUTE_NAMES } from '@/router/types';

const { layout, conversations, appSettings, openSettingsModal } = useWorkspaceContext();
const sidebarState = useSidebarState({ conversations });

const surfaceItems = computed(() => [
  {
    routeName: ROUTE_NAMES.settingsLanguage,
    label: 'Language',
    value: appSettings.settings.general.language,
  },
  {
    routeName: ROUTE_NAMES.settingsSubscription,
    label: 'Subscription',
    value: appSettings.currentPlanMeta.value.name,
  },
  {
    routeName: ROUTE_NAMES.settingsAppearance,
    label: 'Appearance',
    value: appSettings.settings.general.appearance,
  },
]);
</script>

<template>
  <div class="sidebar-settings-route" aria-label="Settings navigation">
    <div class="sidebar-settings-route__base">
      <header class="sidebar-route-header">
        <button
          type="button"
          class="sidebar-route-header__icon-btn"
          aria-label="Back to navigation"
          title="Back to navigation"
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

        <h2 class="sidebar-route-header__title">Settings</h2>

        <button
          type="button"
          class="sidebar-route-header__icon-btn"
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

      <div class="sidebar-settings-route__body">
        <nav class="sidebar-settings-route__list" aria-label="Settings categories">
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

        <div class="sidebar-settings-route__footer-card">
          <p class="sidebar-settings-route__note">
            Full settings panels remain in the Settings modal until Stage 4 migration.
          </p>
          <button
            type="button"
            class="sidebar-settings-route__cta"
            @click="openSettingsModal('general')"
          >
            Open full Settings
          </button>
        </div>
      </div>
    </div>

    <RouterView v-slot="{ Component, route: surfaceRoute }">
      <Transition name="surface-slide">
        <component :is="Component" v-if="Component" :key="surfaceRoute.name ?? surfaceRoute.path" />
      </Transition>
    </RouterView>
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
    gap: 16px;
    overscroll-behavior: contain;
  }

  &__list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  &__row {
    width: 100%;
    min-height: 44px;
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
    color: $color-text-muted;
  }

  &__row-value {
    font-size: $font-size-xs;
    text-transform: capitalize;
  }

  &__footer-card {
    padding: 12px;
    border-radius: 12px;
    border: 1px solid $color-border-subtle;
    background-color: var(--control-subtle-bg);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  &__note {
    font-size: $font-size-xs;
    line-height: 1.45;
    color: $color-text-secondary;
  }

  &__cta {
    min-height: 36px;
    padding: 0 12px;
    border-radius: 9px;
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

.surface-slide-enter-active,
.surface-slide-leave-active {
  transition:
    opacity 180ms $ease-out-expo,
    transform 220ms $ease-out-expo;
}

.surface-slide-enter-from,
.surface-slide-leave-to {
  opacity: 0;
  transform: translate3d(18px, 0, 0);
}

@include reduced-motion {
  .surface-slide-enter-active,
  .surface-slide-leave-active {
    transition: opacity 120ms linear;
  }

  .surface-slide-enter-from,
  .surface-slide-leave-to {
    transform: none;
  }
}
</style>
