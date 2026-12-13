<script setup lang="ts">
import { onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import CharacterPlayground from '@/components/ui/CharacterPlayground.vue';
import { useSidebarState } from '@/composables/useSidebarState';
import { useWorkspaceContext } from '@/composables/useWorkspaceContext';

const { t } = useI18n();
const { layout, conversations, character, intelligence, sendMessage } = useWorkspaceContext();
const sidebarState = useSidebarState({ conversations });

onMounted(() => {
  void intelligence.refreshProviders();
  void intelligence.refreshCloudflareDiagnostics();
});
</script>

<template>
  <section class="sidebar-playground-route" :aria-label="t('navigation.developerPlayground')">
    <header class="sidebar-playground-route__header">
      <button
        type="button"
        class="sidebar-playground-route__icon-btn"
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

      <h2 class="sidebar-playground-route__title">{{ t('navigation.developerPlayground') }}</h2>

      <button
        type="button"
        class="sidebar-playground-route__icon-btn"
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

    <div class="sidebar-playground-route__body">
      <CharacterPlayground
        :active-state="character.state.value"
        :pinned-state="character.pinnedState.value"
        :active-mood="character.mood.value"
        :pinned-mood="character.pinnedMood.value"
        :animation-intensity="character.animationIntensity.value"
        :is-dragging="character.isDragging.value"
        :diagnostics="character.diagnostics.value"
        :conversation-diagnostics="conversations.diagnostics.value"
        :personality-id="character.personality.value.id"
        :intelligence-diagnostics="intelligence.diagnostics.value"
        :mock-fault-mode="intelligence.mockFaultMode.value"
        @select-state="character.setPinnedState"
        @select-mood="character.setPinnedMood"
        @update-intensity="character.animationIntensity.value = $event"
        @dispatch-event="character.dispatchEvent"
        @trigger-autonomous="character.triggerAutonomousAction"
        @trigger-thought="character.triggerAutonomousThought"
        @simulate-inactivity="character.simulateInactivity"
        @simulate-return="character.simulateUserReturn"
        @simulate-shaking="character.simulateShaking"
        @simulate-petting="character.simulatePetting"
        @reset-tolerance="character.resetInteractionTolerance"
        @simulate-positive="character.simulatePositiveInteraction"
        @simulate-negative="character.simulateNegativeInteraction"
        @adjust-comfort="character.adjustComfort"
        @trigger-recovery="character.triggerEmotionalRecovery"
        @reset-continuity="character.resetEmotionalContext"
        @select-personality="character.setPersonalityProfile"
        @select-provider-mode="intelligence.setProviderMode"
        @open-ai-settings="sidebarState.openSettingsSurface('assistant')"
        @refresh-providers="intelligence.refreshProviders"
        @refresh-cloudflare-diagnostics="intelligence.refreshCloudflareDiagnostics"
        @run-cloudflare-diagnostic-test="intelligence.runCloudflareDiagnosticTest"
        @select-context-window="intelligence.setContextWindowSize"
        @select-mock-fault="intelligence.setMockFaultMode"
        @refresh-backend-health="intelligence.refreshBackendHealth"
        @send-test-message="sendMessage"
        @reset-default="character.resetToDefault"
      />
    </div>
  </section>
</template>

<style scoped lang="scss">
.sidebar-playground-route {
  flex: 1;
  width: 100%;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;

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
    padding: 14px 14px 24px;
    overscroll-behavior: contain;
  }
}
</style>
