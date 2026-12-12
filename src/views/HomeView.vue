<script setup lang="ts">
import { computed, ref } from 'vue';
import { useAppLayout } from '@/composables/useAppLayout';
import { useAppSettings } from '@/composables/useAppSettings';
import { useConversations } from '@/composables/useConversations';
import { useSidebarState } from '@/composables/useSidebarState';
import { useCharacter } from '@/composables/useCharacter';
import { useCompanionIntelligence } from '@/composables/useCompanionIntelligence';
import { useVoiceDemo } from '@/composables/useVoiceDemo';
import type { SettingsSectionId } from '@/types/settings';
import AppLayout from '@/components/layout/AppLayout.vue';
import SidebarWorkspace from '@/components/sidebar/SidebarWorkspace.vue';
import GramyCharacter from '@/components/character/GramyCharacter.vue';
import GramySpeechBubble from '@/components/character/GramySpeechBubble.vue';
import GramyChatInput from '@/components/chat/GramyChatInput.vue';
import GramyVoiceBar from '@/components/voice/GramyVoiceBar.vue';
import CharacterStatus from '@/components/ui/CharacterStatus.vue';
import CharacterPlayground from '@/components/ui/CharacterPlayground.vue';
import SettingsModal from '@/components/settings/SettingsModal.vue';

const layout = useAppLayout();
const { settings, displayName, currentPlanMeta, selectSubscriptionPlan } = useAppSettings();
const conversations = useConversations();
const sidebarState = useSidebarState({ conversations });

const suppressSpeechBubble = computed(() => layout.sidebarOpen.value);

const character = useCharacter({
  settings,
  conversations,
  suppressSpeechBubble,
  sleepTimeoutMs: 15_000,
  reactionDurationMs: 1050,
  speechHoldDurationMs: 4400,
});

const intelligence = useCompanionIntelligence({
  conversations,
  character,
  settings,
});

const isActiveConversationGenerating = computed(
  () =>
    intelligence.isGenerating.value &&
    intelligence.generatingConversationId.value === conversations.activeConversationId.value,
);

const voice = useVoiceDemo(character, settings, conversations);

const isSettingsOpen = ref(false);
const settingsInitialSection = ref<SettingsSectionId>('general');

function openSettings(section: SettingsSectionId = 'general'): void {
  settingsInitialSection.value = section;
  if (layout.isMobile.value) {
    layout.closeSidebar();
  }
  isSettingsOpen.value = true;
}

function toggleSidebar(): void {
  isSettingsOpen.value = false;
  layout.toggleSidebar();
}

function closeSidebar(): void {
  layout.closeSidebar();
}

function handleNewConversation(): void {
  conversations.createConversation(true);
  sidebarState.returnToNavigation();
  if (layout.isMobile.value) {
    layout.closeSidebar();
  }
}

function handleSelectConversation(conversationId: string): void {
  sidebarState.openConversation(conversationId);
}

function handleBackToNavigation(): void {
  sidebarState.returnToNavigation();
}

function handleRenameConversation(conversationId: string, title: string): void {
  conversations.renameConversation(conversationId, title);
}

function handleDeleteConversation(conversationId: string): void {
  const wasActive = conversations.activeConversationId.value === conversationId;
  conversations.deleteConversation(conversationId);
  sidebarState.syncAfterConversationDeleted(wasActive);
}

function handleSubmitMessage(rawMessage: string): void {
  const trimmed = rawMessage.trim();
  if (!trimmed) {
    return;
  }
  const activeId = conversations.ensureActiveConversationId();
  void intelligence.sendMessage(trimmed, {
    conversationId: activeId,
    channel: 'text',
  });
}

const hintText = computed(() => {
  if (character.isDragging.value) {
    return 'Release to bounce back';
  }
  if (character.activeInteraction.value === 'hold') {
    return `${displayName.value} notices you · rub gently to pet`;
  }
  if (character.diagnostics.value.boundaries.pettingRefused) {
    return `${displayName.value} needs a little break`;
  }
  if (
    character.mood.value === 'annoyed' ||
    character.mood.value === 'upset' ||
    character.mood.value === 'uncomfortable'
  ) {
    return `${displayName.value} prefers a gentler touch`;
  }
  if (character.activeInteraction.value === 'pet') {
    return `${displayName.value} likes that`;
  }
  if (voice.phase.value === 'listening') {
    return `${displayName.value} is listening · tap Done to send`;
  }
  if (voice.phase.value === 'processing') {
    return `${displayName.value} is gathering a reply…`;
  }
  if (voice.phase.value === 'speaking') {
    return 'Tap Stop anytime to interrupt';
  }
  if (isActiveConversationGenerating.value) {
    return `${displayName.value} is thinking…`;
  }
  if (character.state.value === 'sleeping') {
    return `${displayName.value} drifted off · click or type to wake`;
  }
  if (!character.hasInteracted.value) {
    return `Tap, pet, or drag ${displayName.value} · or say hello below`;
  }
  return `Tap, pet, or drag ${displayName.value} anytime`;
});

</script>

<template>
  <AppLayout
    :sidebar-open="layout.sidebarOpen.value"
    :sidebar-width="layout.sidebarWidth.value"
    :viewport-mode="layout.viewportMode.value"
    :is-resizing="layout.isResizing.value"
    @close-sidebar="closeSidebar"
  >
    <template #sidebar>
      <SidebarWorkspace
        :is-open="layout.sidebarOpen.value"
        :is-mobile="layout.isMobile.value"
        :sidebar-view="sidebarState.view.value"
        :sessions="conversations.sortedSessions.value"
        :active-conversation="conversations.activeConversation.value"
        :active-conversation-id="sidebarState.selectedConversationId.value"
        :pending-undo="conversations.pendingUndo.value"
        :character-name="displayName"
        :plan-name="currentPlanMeta.name"
        @close="closeSidebar"
        @new-conversation="handleNewConversation"
        @select-conversation="handleSelectConversation"
        @back-to-navigation="handleBackToNavigation"
        @rename-conversation="handleRenameConversation"
        @delete-conversation="handleDeleteConversation"
        @undo-delete="conversations.undoDelete"
        @dismiss-undo="conversations.dismissUndo"
        @open-settings="openSettings"
      />
    </template>

    <template #primary>
      <div
        class="companion-region"
        :class="{ 'companion-region--dragging': character.isDragging.value }"
      >
      <header class="home-header">
        <div class="home-header__left">
          <button
            type="button"
            class="header-icon-btn header-icon-btn--sidebar"
            :class="{ 'header-icon-btn--active': layout.sidebarOpen.value }"
            :aria-label="layout.sidebarOpen.value ? 'Close sidebar' : 'Open sidebar'"
            :title="layout.sidebarOpen.value ? 'Close sidebar' : 'Open sidebar'"
            :aria-expanded="layout.sidebarOpen.value"
            aria-controls="app-sidebar-region"
            @click="toggleSidebar"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.85"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="3" width="18" height="18" rx="3" />
              <path
                v-if="layout.sidebarOpen.value"
                d="M3 6a3 3 0 0 1 3-3h3v18H6a3 3 0 0 1-3-3V6Z"
                fill="currentColor"
                fill-opacity="0.22"
                stroke="none"
              />
              <path d="M9 3v18" />
            </svg>
            <span
              v-if="conversations.sortedSessions.value.length > 0"
              class="header-icon-btn__count"
            >
              {{ conversations.sortedSessions.value.length }}
            </span>
          </button>

          <div class="home-header__identity">
            <h1 class="brand-mark">{{ displayName }} AI</h1>
            <CharacterStatus
              :status="character.statusMeta.value"
              :mood="character.moodMeta.value"
            />
          </div>
        </div>

        <div class="home-header__actions">
          <button
            type="button"
            class="header-icon-btn"
            :class="{ 'header-icon-btn--active': isSettingsOpen }"
            aria-label="Open settings"
            title="Settings"
            @click="openSettings('general')"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.85"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="3" />
              <path
                d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"
              />
            </svg>
          </button>
        </div>
      </header>

      <main class="home-stage">
        <div class="companion-focus">
          <GramySpeechBubble
            :speech="suppressSpeechBubble ? null : character.currentSpeech.value"
            :reduced-motion="character.prefersReducedMotion.value"
            @typing-complete="character.handleSpeechTypingComplete"
          />

          <div class="character-anchor">
            <GramyCharacter
              :state="character.state"
              :mood="character.mood"
              :character-name="displayName"
              :reaction-variant="character.reactionVariant"
              :reaction-nonce="character.reactionNonce"
              :micro-signal="character.microSignal"
              :typing-progress="character.typingProgress"
              :is-dragging="character.isDragging"
              :avoid-pointer="character.avoidPointer"
              :drag-disabled="layout.isMobile.value && layout.sidebarOpen.value"
              :animation-intensity="character.animationIntensity"
              :idle-animations-enabled="character.idleAnimationsEnabled"
              :interaction-sensitivity="character.interactionSensitivity"
              :prefers-reduced-motion="character.prefersReducedMotion"
              :is-document-hidden="character.isDocumentHidden"
              :pointer="character.pointer"
              :drag-physics="character.dragPhysics"
              :speaking-signal="character.speakingSignal"
              @interact="character.triggerReaction"
              @double-tap="character.handleDoubleTap"
              @hold-change="character.handleHoldChange"
              @pet="character.handlePet"
              @poke="character.handlePoke"
              @press-change="character.handlePressChange"
              @drag-start="character.handleDragStart"
              @drag-move="character.handleDragMove"
              @drag-end="character.handleDragEnd"
              @cursor-near-face="character.handleCursorNearFace"
            />
          </div>

          <p
            class="interaction-hint"
            :class="{
              'interaction-hint--quiet':
                character.hasInteracted.value &&
                character.state.value !== 'sleeping' &&
                !character.isDragging.value &&
                !voice.isVoiceActive.value &&
                !isActiveConversationGenerating,
            }"
          >
            {{ hintText }}
          </p>
        </div>
      </main>

      <footer class="home-footer">
        <div class="footer-stack">
          <Transition name="error-banner">
            <div
              v-if="intelligence.activeFailedRequest.value && !voice.isVoiceActive.value"
              class="intelligence-error"
              role="status"
              aria-live="polite"
            >
              <span class="intelligence-error__text">
                {{ intelligence.activeFailedRequest.value.errorMessage }}
              </span>
              <div class="intelligence-error__actions">
                <button
                  v-if="intelligence.activeFailedRequest.value.retryable"
                  type="button"
                  class="intelligence-error__retry"
                  @click="intelligence.retryFailedMessage()"
                >
                  Retry
                </button>
                <button
                  type="button"
                  class="intelligence-error__dismiss"
                  aria-label="Dismiss error"
                  @click="intelligence.dismissError()"
                >
                  ×
                </button>
              </div>
            </div>
          </Transition>

          <Transition name="dock-swap" mode="out-in">
            <GramyVoiceBar
              v-if="voice.isVoiceActive.value"
              key="voice-bar"
              :phase="voice.phase.value"
              :formatted-duration="voice.formattedDuration.value"
              :transcript="voice.lastTranscript.value"
              :voice-name="voice.selectedVoiceMeta.value.name"
              :character-name="displayName"
              @finish-listening="voice.finishListening"
              @interrupt-speaking="voice.interruptSpeaking"
              @cancel="voice.cancelVoice"
            />

            <GramyChatInput
              v-else
              key="chat-input"
              :character-name="displayName"
              :is-generating="isActiveConversationGenerating"
              @submit="handleSubmitMessage"
              @typing="character.handleInputTyping"
              @focus="character.handleInputFocus"
              @blur="character.handleInputBlur"
              @start-voice="voice.startVoice"
              @cancel="intelligence.cancelGeneration"
            />
          </Transition>
        </div>
      </footer>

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
          @open-ai-settings="openSettings('assistant')"
          @refresh-providers="intelligence.refreshProviders"
          @refresh-cloudflare-diagnostics="intelligence.refreshCloudflareDiagnostics"
          @run-cloudflare-diagnostic-test="intelligence.runCloudflareDiagnosticTest"
          @select-context-window="intelligence.setContextWindowSize"
          @select-mock-fault="intelligence.setMockFaultMode"
          @refresh-backend-health="intelligence.refreshBackendHealth"
          @send-test-message="handleSubmitMessage"
          @reset-default="character.resetToDefault"
        />
      </div>
    </template>
  </AppLayout>

  <SettingsModal
    :is-open="isSettingsOpen"
    :settings="settings"
    :initial-section="settingsInitialSection"
    :provider-catalog="intelligence.diagnostics.value.providerCatalog"
    :provider-mode="intelligence.providerMode.value"
    :context-overview="intelligence.diagnostics.value.currentContextOverview"
    :latest-request-monitoring="intelligence.diagnostics.value.latestRequestMonitoring"
    @close="isSettingsOpen = false"
    @select-plan="selectSubscriptionPlan"
    @select-backend-provider="intelligence.selectBackendProvider"
    @select-backend-model="intelligence.selectBackendModel"
    @refresh-providers="intelligence.refreshProviders"
  />
</template>

<style scoped lang="scss">
.companion-region {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto 1fr auto;

  &--dragging {
    user-select: none;
    -webkit-user-select: none;
    cursor: grabbing;
  }
}

.home-header {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: calc(22px + env(safe-area-inset-top, 0px)) calc(32px + env(safe-area-inset-right, 0px))
    22px calc(24px + env(safe-area-inset-left, 0px));
  z-index: 25;

  @include mobile-only {
    padding: calc(16px + env(safe-area-inset-top, 0px)) calc(16px + env(safe-area-inset-right, 0px))
      12px calc(16px + env(safe-area-inset-left, 0px));
    gap: 12px;
  }

  &__left {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }

  &__identity {
    display: flex;
    align-items: baseline;
    flex-wrap: wrap;
    gap: 4px 14px;
    min-width: 0;

    @include mobile-only {
      flex-direction: column;
      align-items: flex-start;
      gap: 2px;
    }
  }

  &__actions {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 8px;
  }
}

.brand-mark {
  font-size: $font-size-base;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: $color-text-primary;
  white-space: nowrap;
  user-select: none;
}

.header-icon-btn {
  position: relative;
  min-width: 40px;
  height: 40px;
  padding: 0 10px;
  border-radius: $radius-pill;
  @include liquid-glass-interactive($radius-pill);
  color: $color-text-secondary;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;

  &:hover,
  &--active {
    color: $color-text-primary;
    border-color: $glass-border-hover;
  }

  &:active {
    transform: scale(0.96);
  }

  &:focus-visible {
    @include focus-ring;
  }

  &__count {
    font-size: 0.72rem;
    font-weight: 600;
    color: $color-accent-text;
    font-variant-numeric: tabular-nums;
  }
}

.home-stage {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 20px;
  min-width: 0;
  min-height: 0;

  @include mobile-only {
    padding: 0 14px;
  }
}

.companion-focus {
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding-bottom: 24px;

  @include mobile-only {
    padding-bottom: 12px;
  }
}

.character-anchor {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
}

.interaction-hint {
  margin-top: 26px;
  font-size: $font-size-xs;
  font-weight: 400;
  color: $color-text-secondary;
  letter-spacing: 0.015em;
  text-align: center;
  user-select: none;
  transition: opacity 320ms $ease-out-expo, color 320ms $ease-out-expo;

  &--quiet {
    opacity: 0.45;
  }

  @include mobile-only {
    margin-top: 18px;
  }
}

.home-footer {
  position: relative;
  display: flex;
  justify-content: center;
  min-width: 0;
  padding: 12px 20px calc(28px + env(safe-area-inset-bottom, 0px));
  z-index: 10;

  @include mobile-only {
    padding: 10px 14px calc(18px + env(safe-area-inset-bottom, 0px));
  }
}

.footer-stack {
  width: 100%;
  min-width: 0;
  max-width: 520px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.intelligence-error {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 12px 9px 16px;
  @include liquid-glass-elevated($radius-sm);
  font-size: $font-size-xs;
  color: $color-text-primary;

  &__text {
    flex: 1;
    min-width: 0;
    line-height: 1.4;
    color: $color-text-secondary;
  }

  &__actions {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  &__retry {
    height: 28px;
    padding: 0 11px;
    border-radius: 7px;
    border: 1px solid $color-border-hover;
    background-color: var(--control-subtle-hover);
    color: $color-text-primary;
    font-size: $font-size-xs;
    font-weight: 500;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      border-color $duration-fast $ease-out-expo,
      color $duration-fast $ease-out-expo;

    &:hover {
      background-color: $color-accent-surface;
      border-color: transparent;
      color: $color-accent-ink;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__dismiss {
    width: 26px;
    height: 26px;
    border: none;
    border-radius: 6px;
    background: transparent;
    color: $color-text-muted;
    font-size: 1rem;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition: color $duration-fast $ease-out-expo, background-color $duration-fast $ease-out-expo;

    &:hover {
      color: $color-text-primary;
      background-color: var(--control-subtle-hover);
    }

    &:focus-visible {
      @include focus-ring;
    }
  }
}

.error-banner-enter-active,
.error-banner-leave-active {
  transition:
    opacity 180ms $ease-out-expo,
    transform 200ms $ease-out-expo;
}

.error-banner-enter-from,
.error-banner-leave-to {
  opacity: 0;
  transform: translate3d(0, 6px, 0);
}

.dock-swap-enter-active,
.dock-swap-leave-active {
  transition:
    opacity 180ms $ease-out-expo,
    transform 220ms $ease-out-expo;
}

.dock-swap-enter-from {
  opacity: 0;
  transform: translate3d(0, 8px, 0) scale(0.98);
}

.dock-swap-leave-to {
  opacity: 0;
  transform: translate3d(0, -6px, 0) scale(0.98);
}

@include reduced-motion {
  .header-icon-btn:active {
    transform: none;
  }

  .error-banner-enter-active,
  .error-banner-leave-active,
  .dock-swap-enter-active,
  .dock-swap-leave-active {
    transition: opacity 120ms linear;
  }

  .error-banner-enter-from,
  .error-banner-leave-to,
  .dock-swap-enter-from,
  .dock-swap-leave-to {
    transform: none;
  }
}
</style>
