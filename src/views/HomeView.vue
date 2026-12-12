<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useAppSettings } from '@/composables/useAppSettings';
import { useConversations } from '@/composables/useConversations';
import { useCharacter } from '@/composables/useCharacter';
import { useCompanionIntelligence } from '@/composables/useCompanionIntelligence';
import { useVoiceDemo } from '@/composables/useVoiceDemo';
import type { SettingsSectionId } from '@/types/settings';
import GramyCharacter from '@/components/character/GramyCharacter.vue';
import GramySpeechBubble from '@/components/character/GramySpeechBubble.vue';
import GramyChatInput from '@/components/chat/GramyChatInput.vue';
import ConversationWorkspace from '@/components/chat/ConversationWorkspace.vue';
import GramyVoiceBar from '@/components/voice/GramyVoiceBar.vue';
import CharacterStatus from '@/components/ui/CharacterStatus.vue';
import CharacterPlayground from '@/components/ui/CharacterPlayground.vue';
import SettingsModal from '@/components/settings/SettingsModal.vue';

const MOBILE_BREAKPOINT_PX = 900;

const { settings, displayName, selectSubscriptionPlan } = useAppSettings();
const conversations = useConversations();

const viewportWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 1280);
const viewportHeight = ref(typeof window !== 'undefined' ? window.innerHeight : 800);
const isMobileViewport = computed(() => viewportWidth.value <= MOBILE_BREAKPOINT_PX);

// Desktop starts with the subtle two-region workspace open; mobile defaults to full Companion View
const isSidebarOpen = ref(
  typeof window !== 'undefined' ? window.innerWidth > MOBILE_BREAKPOINT_PX : true,
);
const sidebarViewMode = ref<'list' | 'transcript'>('list');

const isMobileDrawerOpen = computed(() => isMobileViewport.value && isSidebarOpen.value);
const suppressSpeechBubble = computed(() => isSidebarOpen.value);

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

function handleViewportResize(): void {
  const wasMobile = viewportWidth.value <= MOBILE_BREAKPOINT_PX;
  viewportWidth.value = window.innerWidth;
  viewportHeight.value = window.innerHeight;
  const nowMobile = viewportWidth.value <= MOBILE_BREAKPOINT_PX;

  // Avoid unexpectedly covering mobile viewport when resizing down from desktop
  if (!wasMobile && nowMobile && isSidebarOpen.value) {
    isSidebarOpen.value = false;
  }
}

watch(isMobileDrawerOpen, (open) => {
  if (open) {
    character.resetPosition();
  }
});

// Smooth compositor-only transform placing Gramy in the upper-right visible margin on mobile
const mobileCharacterAnchorStyle = computed<Record<string, string>>(() => {
  if (!isMobileDrawerOpen.value) {
    return {};
  }
  const vw = Math.max(320, viewportWidth.value);
  const vh = Math.max(480, viewportHeight.value);
  const drawerW = Math.min(vw * 0.85, 400);
  const remainingW = Math.max(48, vw - drawerW);
  const baseStagePx = Math.max(210, Math.min(Math.min(vw, vh) * 0.34, 336));

  // Center of remaining visible right strip relative to viewport horizontal center = drawerW / 2
  const deltaX = drawerW / 2;
  const targetCloudPx = Math.min(112, Math.max(46, remainingW * 0.86));
  const compactScale = Math.max(0.28, Math.min(0.56, targetCloudPx / (baseStagePx * 0.76)));

  const targetCenterY = Math.max(58, Math.min(96, vh * 0.1));
  const currentCenterY = vh / 2 - 12;
  const deltaY = targetCenterY - currentCenterY;

  return {
    '--compact-x': `${deltaX.toFixed(1)}px`,
    '--compact-y': `${deltaY.toFixed(1)}px`,
    '--compact-scale': compactScale.toFixed(3),
  };
});

function openSettings(section: SettingsSectionId = 'general'): void {
  settingsInitialSection.value = section;
  if (isMobileViewport.value) {
    isSidebarOpen.value = false;
  }
  isSettingsOpen.value = true;
}

function toggleSidebar(): void {
  isSettingsOpen.value = false;
  if (isSidebarOpen.value) {
    isSidebarOpen.value = false;
  } else {
    sidebarViewMode.value = 'list';
    isSidebarOpen.value = true;
  }
}

function closeSidebar(): void {
  isSidebarOpen.value = false;
}

function handleNewConversation(): void {
  conversations.createConversation(true);
  sidebarViewMode.value = 'list';
  if (isMobileViewport.value) {
    isSidebarOpen.value = false;
  }
}

function handleSelectConversation(conversationId: string): void {
  if (conversations.selectConversation(conversationId)) {
    sidebarViewMode.value = 'transcript';
  }
}

function handleBackToList(): void {
  sidebarViewMode.value = 'list';
}

function handleRenameConversation(conversationId: string, title: string): void {
  conversations.renameConversation(conversationId, title);
}

function handleDeleteConversation(conversationId: string): void {
  const wasActive = conversations.activeConversationId.value === conversationId;
  conversations.deleteConversation(conversationId);
  if (wasActive && sidebarViewMode.value === 'transcript') {
    const active = conversations.activeConversation.value;
    if (!active || active.messages.length === 0) {
      sidebarViewMode.value = 'list';
    }
  }
}

function handleSubmitMessage(rawMessage: string): void {
  const trimmed = rawMessage.trim();
  if (!trimmed) {
    return;
  }
  const activeId = conversations.ensureActiveConversationId();
  if (isSidebarOpen.value && sidebarViewMode.value === 'list') {
    sidebarViewMode.value = 'transcript';
  }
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

onMounted(() => {
  window.addEventListener('resize', handleViewportResize, { passive: true });
});

onUnmounted(() => {
  window.removeEventListener('resize', handleViewportResize);
});
</script>

<template>
  <div
    class="home-view"
    :class="{
      'home-view--dragging': character.isDragging.value,
      'home-view--mobile-drawer-open': isMobileDrawerOpen,
    }"
  >
    <!-- Left Region (Desktop) / Overlay Drawer (Mobile): Conversation Workspace -->
    <ConversationWorkspace
      :is-open="isSidebarOpen"
      :is-mobile="isMobileViewport"
      :view-mode="sidebarViewMode"
      :sessions="conversations.sortedSessions.value"
      :active-conversation="conversations.activeConversation.value"
      :active-conversation-id="conversations.activeConversationId.value"
      :pending-undo="conversations.pendingUndo.value"
      :character-name="displayName"
      @close="closeSidebar"
      @new-conversation="handleNewConversation"
      @select-conversation="handleSelectConversation"
      @back-to-list="handleBackToList"
      @rename-conversation="handleRenameConversation"
      @delete-conversation="handleDeleteConversation"
      @undo-delete="conversations.undoDelete"
      @dismiss-undo="conversations.dismissUndo"
    />

    <!-- Right Region (Desktop) / Primary Stage (Mobile): Companion View -->
    <div class="companion-region">
      <header class="home-header">
        <div class="home-header__identity">
          <h1 class="brand-mark">{{ displayName }} AI</h1>
          <CharacterStatus
            :status="character.statusMeta.value"
            :mood="character.moodMeta.value"
          />
        </div>

        <div class="home-header__actions">
          <button
            type="button"
            class="header-icon-btn"
            :class="{ 'header-icon-btn--active': isSidebarOpen }"
            aria-label="Conversations"
            title="Conversations"
            :aria-expanded="isSidebarOpen"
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
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
            <span
              v-if="conversations.sortedSessions.value.length > 0"
              class="header-icon-btn__count"
            >
              {{ conversations.sortedSessions.value.length }}
            </span>
          </button>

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

          <div
            class="character-anchor"
            :class="{ 'character-anchor--mobile-compact': isMobileDrawerOpen }"
            :style="mobileCharacterAnchorStyle"
          >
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
              :drag-disabled="isMobileDrawerOpen"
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
              'interaction-hint--hidden': isMobileDrawerOpen,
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
    </div>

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

<style scoped lang="scss">
.home-view {
  position: relative;
  width: 100%;
  height: 100dvh;
  display: flex;
  flex-direction: row;
  background:
    radial-gradient(
      62% 54% at 50% 47%,
      var(--stage-radial-inner) 0%,
      var(--stage-radial-mid) 45%,
      transparent 76%
    ),
    $color-bg-base;
  overflow: hidden;
  transition: background-color $duration-base $ease-out-expo;

  &--dragging {
    user-select: none;
    -webkit-user-select: none;
    cursor: grabbing;
  }
}

.companion-region {
  position: relative;
  flex: 1;
  min-width: 0;
  height: 100%;
  display: grid;
  grid-template-rows: auto 1fr auto;
}

.home-header {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 22px 32px;
  z-index: 10;

  @include mobile-only {
    padding: 16px 16px 12px;
    gap: 12px;
  }

  &__identity {
    display: flex;
    align-items: baseline;
    gap: 14px;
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
  min-height: 0;

  @include mobile-only {
    padding: 0 14px;
  }
}

.companion-focus {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding-bottom: 24px;

  @include mobile-only {
    padding-bottom: 12px;
  }
}

// Smooth GPU-composited anchor that scales & moves Gramy to upper-right when mobile drawer opens.
// Intentionally avoids creating a lower stacking context on ancestors so z-index: 54 stays above scrim (48).
.character-anchor {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  transform: translate3d(0, 0, 0) scale(1);
  transform-origin: center center;
  transition: transform 360ms $ease-out-expo;
  will-change: transform;

  &--mobile-compact {
    z-index: 54;
    transform: translate3d(var(--compact-x, 148px), var(--compact-y, -260px), 0)
      scale(var(--compact-scale, 0.34));
  }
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

  &--hidden {
    opacity: 0;
    pointer-events: none;
  }

  @include mobile-only {
    margin-top: 18px;
  }
}

.home-footer {
  position: relative;
  display: flex;
  justify-content: center;
  padding: 12px 20px calc(28px + env(safe-area-inset-bottom, 0px));
  z-index: 10;

  @include mobile-only {
    padding: 10px 14px calc(18px + env(safe-area-inset-bottom, 0px));
  }
}

.footer-stack {
  width: 100%;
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

  .character-anchor {
    transition: transform 140ms linear;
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
