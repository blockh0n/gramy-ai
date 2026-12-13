<script setup lang="ts">
import { onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import UserProfilePanel from '@/components/profile/UserProfilePanel.vue';
import { useSidebarState } from '@/composables/useSidebarState';
import { useWorkspaceContext } from '@/composables/useWorkspaceContext';

const { t } = useI18n();
const { layout, conversations, appSettings, sessionEntitlements } = useWorkspaceContext();
const sidebarState = useSidebarState({ conversations });

onMounted(() => {
  void sessionEntitlements.refresh();
});
</script>

<template>
  <section class="sidebar-profile-route" :aria-label="t('profile.ariaLabel')">
    <header class="sidebar-profile-route__header">
      <button
        type="button"
        class="sidebar-profile-route__icon-btn"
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

      <h2 class="sidebar-profile-route__title">{{ t('profile.title') }}</h2>

      <button
        type="button"
        class="sidebar-profile-route__icon-btn"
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

    <div class="sidebar-profile-route__body">
      <UserProfilePanel
        :profile="sessionEntitlements.profile.value"
        :entitlements="sessionEntitlements.entitlements.value"
        :usage="sessionEntitlements.usage.value"
        :available-plans="sessionEntitlements.availablePlans.value"
        :session-id="sessionEntitlements.sessionId.value"
        :character-name="appSettings.displayName.value"
        :is-loading="sessionEntitlements.isLoading.value"
        :is-updating-plan="sessionEntitlements.isUpdatingPlan.value"
        :is-updating-profile="sessionEntitlements.isUpdatingProfile.value"
        :load-error="sessionEntitlements.loadError.value"
        :mutation-error="sessionEntitlements.mutationError.value"
        @update-display-name="sessionEntitlements.updateDisplayName"
        @select-plan="sessionEntitlements.switchPlan"
        @refresh="sessionEntitlements.refresh"
      />
    </div>
  </section>
</template>

<style scoped lang="scss">
.sidebar-profile-route {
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
    padding: 16px 14px 28px;
    overscroll-behavior: contain;
  }
}
</style>
