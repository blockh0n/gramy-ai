import {
  computed,
  getCurrentInstance,
  onMounted,
  onUnmounted,
  readonly,
  ref,
  watch,
  type ComputedRef,
  type DeepReadonly,
  type Ref,
} from 'vue';
import {
  CHARACTER_MOOD_MAP,
  CHARACTER_STATUS_MAP,
  type CharacterControllerOptions,
  type CharacterMood,
  type CharacterMoodMeta,
  type CharacterState,
  type CharacterStatusMeta,
  type DragPhysicsState,
  type MicroAnimationSignal,
  type MicroAnimationType,
  type PointerSnapshot,
  type ReactionVariant,
  type SpeakingSignal,
  type SpeechPayload,
} from '@/types/character';
import {
  BehaviorPriority,
  type ActiveInteractionType,
  type AutonomousActionId,
  type AutonomousTimingConfig,
  type CharacterDiagnostics,
  type CharacterEvent,
  type ConversationBehavioralContext,
  type ConversationIntent,
  type InteractionOutcome,
  type PersonalityProfile,
} from '@/types/companion';
import type { AppSettings } from '@/types/settings';
import type {
  CharacterCoordinationResult,
  CharacterEmotionalSnapshot,
  CoordinatedCharacterPayload,
  CoordinationDecision,
} from '@/types/intelligence';
import type { ConversationWorkspaceController } from './useConversations';
import {
  GRAMY_DEFAULT_PERSONALITY,
  computePersonalityEnergy,
  getPersonalityProfileById,
  selectContextualReaction,
} from '@/core/personalityEngine';
import {
  AUTONOMOUS_BEHAVIORS,
  DEFAULT_AUTONOMOUS_TIMING,
  pickAutonomousBehavior,
  sampleAutonomousDelayMs,
} from '@/core/autonomousBehavior';
import { demoConversationEngine } from '@/services/demoConversationEngine';
import { InteractionBoundaryController } from '@/core/interactionBoundaries';
import {
  EmotionalContinuityEngine,
  type ContextualMoodResolution,
} from '@/core/emotionalContinuity';
import {
  evaluateInteractionPolicy,
  type TurnInteractionCounters,
} from '@/core/interactionArbitration';
import { mapToCharacterConversationIntent } from '@/intelligence/responseCoordinator';
import { useCharacterActivity } from './useCharacterActivity';

const DEFAULT_REACTION_DURATION_MS = 950;
const DEFAULT_SPEECH_HOLD_DURATION_MS = 4400;
const THOUGHT_HOLD_DURATION_MS = 3400;
const BOUNDARY_SPEECH_HOLD_DURATION_MS = 2600;
const TYPING_PAUSE_TIMEOUT_MS = 2400;
const CONSECUTIVE_TAP_WINDOW_MS = 2800;
const FAST_TYPING_WINDOW_MS = 650;
const FAST_TYPING_MIN_KEYS = 5;
const RETURN_GREETING_MIN_AWAY_MS = 5000;
const PET_EVENT_COOLDOWN_MS = 800;
const POKE_EVENT_COOLDOWN_MS = 620;
const DEFAULT_THINKING_BUBBLE_DELAY_MS = 150;
const MAX_RELEASE_VELOCITY_PX_S = 620;
const RELEASE_VELOCITY_CARRY = 0.22;

const SPEECH_PRIORITY = {
  autonomous: 1,
  boundary: 2,
  conversation: 3,
} as const;

export interface ExtendedCharacterOptions extends CharacterControllerOptions {
  settings?: AppSettings;
  personality?: PersonalityProfile;
  autonomousTiming?: Partial<AutonomousTimingConfig>;
  conversations?: ConversationWorkspaceController;
  suppressSpeechBubble?: Ref<boolean>;
}

export interface CharacterController {
  state: DeepReadonly<Ref<CharacterState>>;
  mood: DeepReadonly<Ref<CharacterMood>>;
  personality: DeepReadonly<Ref<PersonalityProfile>>;
  statusMeta: ComputedRef<CharacterStatusMeta>;
  moodMeta: ComputedRef<CharacterMoodMeta>;
  diagnostics: ComputedRef<CharacterDiagnostics>;
  currentSpeech: DeepReadonly<Ref<SpeechPayload | null>>;
  reactionVariant: DeepReadonly<Ref<ReactionVariant>>;
  reactionNonce: DeepReadonly<Ref<number>>;
  microSignal: DeepReadonly<Ref<MicroAnimationSignal>>;
  typingProgress: DeepReadonly<Ref<number>>;
  hasInteracted: DeepReadonly<Ref<boolean>>;
  isDragging: DeepReadonly<Ref<boolean>>;
  avoidPointer: ComputedRef<boolean>;
  activeInteraction: DeepReadonly<Ref<ActiveInteractionType>>;
  currentAutonomousAction: DeepReadonly<Ref<AutonomousActionId | null>>;
  thinkingBubblesVisible: DeepReadonly<Ref<boolean>>;
  conversationPhase: ComputedRef<ConversationBehavioralContext>;
  pinnedState: DeepReadonly<Ref<CharacterState | null>>;
  pinnedMood: DeepReadonly<Ref<CharacterMood | null>>;
  animationIntensity: Ref<number>;
  idleAnimationsEnabled: Ref<boolean>;
  interactionSensitivity: Ref<number>;
  prefersReducedMotion: Ref<boolean>;
  isDocumentHidden: Ref<boolean>;
  pointer: PointerSnapshot;
  dragPhysics: DragPhysicsState;
  speakingSignal: SpeakingSignal;
  // Unified Character Event System entrypoint
  dispatchEvent: (event: CharacterEvent) => void;
  // Interaction & UI hooks routing cleanly through dispatchEvent
  triggerReaction: () => void;
  handlePressChange: (pressed: boolean) => void;
  handleHoldChange: (holding: boolean) => void;
  handlePet: (intensity?: number) => void;
  handlePoke: () => void;
  handleDoubleTap: () => void;
  handleDragStart: () => void;
  handleDragMove: (offsetX: number, offsetY: number, speed: number) => void;
  handleDragEnd: (releaseVx: number, releaseVy: number, cancelled?: boolean) => void;
  handleCursorNearFace: () => void;
  handleInputFocus: () => void;
  handleInputTyping: (draft: string) => void;
  handleInputBlur: () => void;
  submitMessage: (rawMessage: string, conversationId?: string) => void;
  handleSpeechTypingComplete: (speechId: number) => void;
  wakeUp: () => void;
  // Companion Intelligence v1 coordination boundary (Character Engine stays authoritative)
  getEmotionalSnapshot: () => CharacterEmotionalSnapshot;
  setPersonalityProfile: (profileId: string) => void;
  beginConversationTurn: (
    userText: string,
    conversationId: string,
    requestMeta?: { requestId?: string; requestSeq?: number },
  ) => void;
  applyOrchestratedResponse: (payload: CoordinatedCharacterPayload) => CharacterCoordinationResult;
  handleConversationInterrupted: (
    reason: 'error' | 'cancelled',
    conversationId: string,
    requestMeta?: { requestId?: string; requestSeq?: number },
  ) => void;
  completeBackgroundTurn: (
    conversationId: string,
    requestMeta?: { requestId?: string; requestSeq?: number },
  ) => void;
  // Voice lifecycle hooks (decoupled from voice UI, backed by CharacterEvent)
  enterVoiceListening: () => void;
  enterVoiceProcessing: () => void;
  startVoiceSpeaking: (
    transcript: string,
    replyText: string,
    replyMood: CharacterMood,
    reaction?: ReactionVariant,
    meta?: {
      conversationId?: string;
      intent?: ConversationIntent;
      emotionalTone?: InteractionOutcome;
      emotionalImpact?: number;
    },
  ) => number;
  stopSpeaking: () => void;
  exitVoiceMode: () => void;
  // Developer playground controls
  setPinnedState: (next: CharacterState | null) => void;
  setPinnedMood: (next: CharacterMood | null) => void;
  triggerMicroAnimation: (type: MicroAnimationType) => void;
  triggerAutonomousAction: (actionId: AutonomousActionId) => void;
  triggerAutonomousThought: () => void;
  simulateInactivity: (level: 'short' | 'sleep') => void;
  simulateUserReturn: () => void;
  simulateShaking: (severity: 'prolonged' | 'aggressive') => void;
  simulatePetting: (severity: 'prolonged' | 'excessive') => void;
  resetInteractionTolerance: () => void;
  simulatePositiveInteraction: () => void;
  simulateNegativeInteraction: () => void;
  adjustComfort: (delta: number) => void;
  triggerEmotionalRecovery: () => void;
  resetEmotionalContext: () => void;
  resetPosition: () => void;
  resetToDefault: () => void;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function formatEventTime(): string {
  const now = new Date();
  return now.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function describeEventDetail(event: CharacterEvent): string {
  switch (event.type) {
    case 'USER_MESSAGE':
      return event.text.length > 26 ? `“${event.text.slice(0, 26)}…”` : `“${event.text}”`;
    case 'ASSISTANT_RESPONSE':
      return event.mood ? `mood: ${event.mood}` : 'reply';
    case 'AUTONOMOUS_ACTION':
      return AUTONOMOUS_BEHAVIORS[event.actionId]?.label ?? event.actionId;
    case 'USER_INACTIVE':
      return event.level === 'sleep' ? 'sleep' : 'short pause';
    case 'USER_HOLD':
      return event.active === false ? 'released' : 'active';
    case 'BOUNDARY_REACTION':
      return `${event.outcome.interactionType} · ${event.outcome.id}`;
    case 'BOUNDARY_RECOVERED':
      return 'tolerance restored';
    case 'EMOTIONAL_RECOVERY':
      return event.reason;
    default:
      return '';
  }
}

/**
 * Companion Core v1 — Centralized Character Engine Controller.
 * Coordinates PersonalityEngine, AutonomousBehavior, DemoConversationEngine,
 * and the unified Character Event System with strict priority & stability rules.
 */
export function useCharacter(
  options: ExtendedCharacterOptions = {},
): CharacterController {
  const timing: AutonomousTimingConfig = {
    ...DEFAULT_AUTONOMOUS_TIMING,
    ...options.autonomousTiming,
    sleepTimeoutMs: options.sleepTimeoutMs ?? DEFAULT_AUTONOMOUS_TIMING.sleepTimeoutMs,
  };
  const reactionDurationMs = options.reactionDurationMs ?? DEFAULT_REACTION_DURATION_MS;
  const speechHoldDurationMs = options.speechHoldDurationMs ?? DEFAULT_SPEECH_HOLD_DURATION_MS;
  const thinkingBubbleDelayMs = Math.max(
    0,
    options.thinkingBubbleDelayMs ?? DEFAULT_THINKING_BUBBLE_DELAY_MS,
  );
  const appSettings = options.settings;
  const conversations = options.conversations;
  const suppressSpeechBubble = options.suppressSpeechBubble;

  const personality = ref<PersonalityProfile>(
    options.personality ?? {
      ...GRAMY_DEFAULT_PERSONALITY,
      traits: { ...GRAMY_DEFAULT_PERSONALITY.traits },
    },
  );

  const continuityTick = ref(0);
  const continuityEngine = new EmotionalContinuityEngine({
    onRecoveryTransition: (nextMood, reason) => {
      dispatchEvent({ type: 'EMOTIONAL_RECOVERY', nextMood, reason });
    },
    onStateChanged: () => {
      continuityTick.value += 1;
    },
  });
  continuityEngine.setActiveStateSignals({ calmTrait: personality.value.traits.calm });

  const state = ref<CharacterState>('idle');
  const mood = ref<CharacterMood>(continuityEngine.getContext().currentMood);
  const currentSpeech = ref<SpeechPayload | null>(null);
  const reactionVariant = ref<ReactionVariant>('joyful-hop');
  const reactionNonce = ref(0);
  const microSignal = ref<MicroAnimationSignal>({ type: 'none', nonce: 0 });
  const typingProgress = ref(0);
  const hasInteracted = ref(false);
  const isDragging = ref(false);
  const activeInteraction = ref<ActiveInteractionType>('none');
  const currentAutonomousAction = ref<AutonomousActionId | null>(null);
  const thinkingBubblesVisible = ref(false);
  const pinnedState = ref<CharacterState | null>(null);
  const pinnedMood = ref<CharacterMood | null>(null);

  const lastEventType = ref<string>('READY');
  const lastEventDetail = ref<string>('');
  const lastEventAt = ref<string>(formatEventTime());
  const boundaryTick = ref(0);

  const boundaryController = new InteractionBoundaryController({
    onOutcome: (outcome) => {
      dispatchEvent({ type: 'BOUNDARY_REACTION', outcome });
    },
    onRecovered: () => {
      dispatchEvent({ type: 'BOUNDARY_RECOVERED' });
    },
    onStateChanged: () => {
      boundaryTick.value += 1;
      continuityEngine.setActiveStateSignals({
        boundaryStress: boundaryController.getDiagnostics().accumulatedStress,
      });
    },
  });

  watch([isDragging, activeInteraction], ([dragging, active]) => {
    continuityEngine.setActiveStateSignals({
      isInteracting: dragging || active !== 'none',
    });
  });

  const animationIntensity = ref(appSettings?.character.animationIntensity ?? 1.0);
  const idleAnimationsEnabled = ref(appSettings?.character.idleAnimationsEnabled ?? true);
  const interactionSensitivity = ref(appSettings?.character.interactionSensitivity ?? 1.0);

  if (appSettings) {
    watch(
      () => appSettings.character.animationIntensity,
      (val) => {
        animationIntensity.value = val;
      },
    );
    watch(animationIntensity, (val) => {
      if (Math.abs(appSettings.character.animationIntensity - val) > 0.001) {
        appSettings.character.animationIntensity = val;
      }
    });
    watch(
      () => appSettings.character.idleAnimationsEnabled,
      (val) => {
        idleAnimationsEnabled.value = val;
        if (val) {
          scheduleNextAutonomousBehavior();
        } else {
          clearAutonomousTimers();
          currentAutonomousAction.value = null;
        }
      },
    );
    watch(
      () => appSettings.character.interactionSensitivity,
      (val) => {
        interactionSensitivity.value = val;
      },
    );
    watch(
      () => appSettings.voice.speed,
      (speed) => {
        speakingSignal.speedMultiplier = speed;
      },
    );
  }

  // Plain mutable 60fps channels
  const dragPhysics: DragPhysicsState = {
    isPressed: false,
    isDragging: false,
    targetX: 0,
    targetY: 0,
    currentX: 0,
    currentY: 0,
    velocityX: 0,
    velocityY: 0,
    pressAmount: 0,
  };

  const speakingSignal: SpeakingSignal = {
    active: false,
    externalAmplitude: null,
    speedMultiplier: appSettings?.voice.speed ?? 1.0,
  };

  // Internal non-reactive state for cooldowns, repetition tracking, and single-owner timers
  const autonomousCooldowns = new Map<AutonomousActionId, number>();
  const recentAutonomousIds: AutonomousActionId[] = [];
  const recentReactionIds: string[] = [];

  let speechCounter = 0;
  let currentSpeechConversationId: string | null = null;
  let isInputFocused = false;
  let isVoiceSessionActive = false;
  let isVoiceThinking = false;
  let isDragBoundaryTrackingActive = false;
  let previousDraftLength = 0;
  let consecutiveTaps = 0;
  let lastTapAt = 0;
  let lastPetAt = 0;
  let lastPokeAt = 0;
  let lastFaceReactionAt = 0;
  let keystrokeTimestamps: number[] = [];
  let lastAssistantMoodResolution: ContextualMoodResolution | null = null;
  let lastAssistantEmittedEvents: string[] = [];
  let turnInteractionCounters: TurnInteractionCounters = {
    taps: 0,
    pokes: 0,
    pets: 0,
  };

  interface InFlightTurnRecord {
    conversationId: string;
    requestId?: string;
    requestSeq?: number;
    startedAt: number;
  }

  const inFlightTurnsByConversation = new Map<string, InFlightTurnRecord>();
  const highestSeenSeqByConversation = new Map<string, number>();

  let reactionTimer: ReturnType<typeof setTimeout> | null = null;
  let petActiveClearTimer: ReturnType<typeof setTimeout> | null = null;
  let moodDecayTimer: ReturnType<typeof setTimeout> | null = null;
  let replyDelayTimer: ReturnType<typeof setTimeout> | null = null;
  let speechDismissTimer: ReturnType<typeof setTimeout> | null = null;
  let typingPauseTimer: ReturnType<typeof setTimeout> | null = null;
  let thinkingBubbleTimer: ReturnType<typeof setTimeout> | null = null;
  let autonomousScheduleTimer: ReturnType<typeof setTimeout> | null = null;
  let autonomousFinishTimer: ReturnType<typeof setTimeout> | null = null;
  let autonomousThoughtTimer: ReturnType<typeof setTimeout> | null = null;
  // Tracks per-conversation async reply timers so switching chats never drops or leaks replies
  const inFlightReplyTimers = new Set<ReturnType<typeof setTimeout>>();

  function clearTimer(timer: ReturnType<typeof setTimeout> | null): null {
    if (timer !== null) {
      clearTimeout(timer);
    }
    return null;
  }

  function clearInFlightReplyTimers(): void {
    for (const timer of inFlightReplyTimers) {
      clearTimeout(timer);
    }
    inFlightReplyTimers.clear();
  }

  function clearTransientTimers(): void {
    reactionTimer = clearTimer(reactionTimer);
    replyDelayTimer = clearTimer(replyDelayTimer);
    speechDismissTimer = clearTimer(speechDismissTimer);
    typingPauseTimer = clearTimer(typingPauseTimer);
    petActiveClearTimer = clearTimer(petActiveClearTimer);
  }

  function clearAutonomousTimers(): void {
    autonomousScheduleTimer = clearTimer(autonomousScheduleTimer);
    autonomousFinishTimer = clearTimer(autonomousFinishTimer);
    autonomousThoughtTimer = clearTimer(autonomousThoughtTimer);
  }

  function resetTurnInteractionCounters(): void {
    turnInteractionCounters = {
      taps: 0,
      pokes: 0,
      pets: 0,
    };
  }

  function getBehavioralContext(): ConversationBehavioralContext {
    if (state.value === 'thinking' || isVoiceThinking) {
      return 'thinking';
    }
    if (state.value === 'speaking') {
      return 'responding';
    }
    return 'idle';
  }

  function syncThinkingVisuals(shouldThink: boolean, immediate = false): void {
    thinkingBubbleTimer = clearTimer(thinkingBubbleTimer);
    if (!shouldThink) {
      thinkingBubblesVisible.value = false;
      return;
    }
    if (immediate || thinkingBubbleDelayMs === 0) {
      thinkingBubblesVisible.value = true;
      return;
    }
    if (thinkingBubblesVisible.value) {
      return;
    }
    thinkingBubbleTimer = setTimeout(() => {
      thinkingBubbleTimer = null;
      if (state.value === 'thinking') {
        thinkingBubblesVisible.value = true;
      }
    }, thinkingBubbleDelayMs);
  }

  function isStaleRequest(
    conversationId: string | undefined,
    requestMeta?: { requestId?: string; requestSeq?: number },
  ): boolean {
    if (!conversationId || !requestMeta) {
      return false;
    }
    const activeTurn = inFlightTurnsByConversation.get(conversationId);
    if (activeTurn) {
      if (
        requestMeta.requestId !== undefined &&
        activeTurn.requestId !== undefined &&
        requestMeta.requestId !== activeTurn.requestId
      ) {
        return true;
      }
      if (
        requestMeta.requestSeq !== undefined &&
        activeTurn.requestSeq !== undefined &&
        requestMeta.requestSeq < activeTurn.requestSeq
      ) {
        return true;
      }
      return false;
    }
    const highestSeq = highestSeenSeqByConversation.get(conversationId) ?? 0;
    if (requestMeta.requestSeq !== undefined && highestSeq > requestMeta.requestSeq) {
      return true;
    }
    return false;
  }

  function recordDiagnosticEvent(event: CharacterEvent): void {
    lastEventType.value = event.type;
    lastEventDetail.value = describeEventDetail(event);
    lastEventAt.value = formatEventTime();
  }

  function pushRecent(list: string[], id: string, limit = 4): void {
    list.push(id);
    if (list.length > limit) {
      list.shift();
    }
  }

  function isProtectedState(): boolean {
    return (
      isDragging.value ||
      isVoiceSessionActive ||
      state.value === 'speaking' ||
      state.value === 'listening' ||
      state.value === 'thinking'
    );
  }

  function isAutoMoodAllowed(): boolean {
    if (pinnedMood.value !== null) {
      return false;
    }
    return appSettings ? appSettings.character.autoMoodEnabled : true;
  }

  function isAutonomousEligible(): boolean {
    if (activity.isDocumentHidden.value) {
      return false;
    }
    if (pinnedState.value !== null || isProtectedState()) {
      return false;
    }
    if (activeInteraction.value !== 'none' || dragPhysics.isPressed) {
      return false;
    }
    if (currentSpeech.value !== null) {
      return false;
    }
    if (!idleAnimationsEnabled.value) {
      return false;
    }
    if (boundaryController.isPettingRefused() || boundaryController.getDiagnostics().accumulatedStress >= 55) {
      return false;
    }
    return state.value === 'idle' || state.value === 'watching';
  }

  function isConversationActive(conversationId?: string): boolean {
    if (!conversations || !conversationId) {
      return true;
    }
    return conversations.activeConversationId.value === conversationId;
  }

  function appendConversationMessage(
    conversationId: string | undefined,
    role: 'user' | 'assistant',
    text: string,
    channel: 'text' | 'voice',
  ): string | undefined {
    if (!conversations) {
      return conversationId;
    }
    const targetId = conversationId ?? conversations.ensureActiveConversationId();
    conversations.appendMessageToConversation(targetId, role, text, channel);
    return targetId;
  }

  function setState(next: CharacterState): void {
    if (pinnedState.value !== null && next !== pinnedState.value) {
      return;
    }
    if (state.value === next) {
      if (next === 'thinking') {
        syncThinkingVisuals(true, pinnedState.value === 'thinking');
      }
      return;
    }
    const prev = state.value;
    state.value = next;
    speakingSignal.active = next === 'speaking';

    if (next === 'thinking') {
      syncThinkingVisuals(true, pinnedState.value === 'thinking');
    } else {
      syncThinkingVisuals(false);
    }

    if ((prev === 'thinking' || prev === 'speaking') && next !== 'thinking' && next !== 'speaking') {
      resetTurnInteractionCounters();
    }

    if (
      next === 'thinking' ||
      next === 'speaking' ||
      next === 'reacting' ||
      next === 'listening' ||
      pinnedState.value !== null ||
      isVoiceSessionActive
    ) {
      activity.pauseSleepTimer();
    } else if (next !== 'sleeping') {
      activity.resumeSleepTimer();
    }
  }

  function scheduleMoodDecay(targetMood: CharacterMood, delayMs: number): void {
    moodDecayTimer = clearTimer(moodDecayTimer);
    moodDecayTimer = setTimeout(() => {
      moodDecayTimer = null;
      if (pinnedMood.value !== null || mood.value !== targetMood) {
        return;
      }
      // Pause mood decay during active conversational thinking or speaking so emotional continuity holds steady
      if (state.value === 'thinking' || state.value === 'speaking') {
        scheduleMoodDecay(targetMood, 1200);
        return;
      }
      const ctx = continuityEngine.getContext();
      if ((targetMood === 'annoyed' || targetMood === 'upset') && (ctx.negativeExperience >= 26 || ctx.comfort <= 50)) {
        setMood('uncomfortable', 4800);
        return;
      }
      if (targetMood === 'uncomfortable' && ctx.negativeExperience >= 22) {
        // Stay slightly reserved a bit longer while continuity recovery brings negativeExperience down
        setMood('uncomfortable', 3600);
        return;
      }
      mood.value = 'neutral';
      continuityEngine.syncCurrentMood('neutral');
    }, delayMs);
  }

  function setMood(next: CharacterMood, autoDecayMs?: number): void {
    if (pinnedMood.value !== null && next !== pinnedMood.value) {
      return;
    }
    moodDecayTimer = clearTimer(moodDecayTimer);
    mood.value = next;
    continuityEngine.syncCurrentMood(next);

    // Contextual settle timer: negative moods step down gradually instead of snapping instantly
    if (autoDecayMs && next !== 'neutral') {
      const calmFactor = 1.15 - personality.value.traits.calm * 0.25;
      scheduleMoodDecay(next, Math.round(autoDecayMs * calmFactor));
    }
  }

  function applyAutoMood(next: CharacterMood, autoDecayMs = 4500): void {
    if (!isAutoMoodAllowed()) {
      return;
    }
    setMood(next, autoDecayMs);
  }

  function applyContextualMood(params: {
    candidateMood: CharacterMood;
    source: 'interaction' | 'petting' | 'boundary' | 'conversation' | 'return' | 'autonomous';
    baseDecayMs?: number;
    conversationIntent?: ConversationIntent;
    emotionalTone?: InteractionOutcome;
    proposedIntensity?: number;
    interactionBoundaryActive?: boolean;
    isImmediateReaction?: boolean;
  }): ContextualMoodResolution | null {
    if (!isAutoMoodAllowed()) {
      return null;
    }
    const resolved = continuityEngine.resolveContextualMood({
      ...params,
      currentMood: mood.value,
      traits: personality.value.traits,
    });
    setMood(resolved.mood, resolved.moodDecayMs);
    return resolved;
  }

  function emitMicroAnimation(type: MicroAnimationType): void {
    microSignal.value = {
      type,
      nonce: microSignal.value.nonce + 1,
    };
  }

  function triggerVisualReaction(variant: ReactionVariant): void {
    reactionVariant.value = variant;
    reactionNonce.value += 1;
    pushRecent(recentReactionIds, variant);
  }

  function interruptAutonomousAction(): void {
    autonomousFinishTimer = clearTimer(autonomousFinishTimer);
    currentAutonomousAction.value = null;
  }

  function settleToPassiveState(): void {
    if (pinnedState.value !== null) {
      state.value = pinnedState.value;
      speakingSignal.active = state.value === 'speaking';
      syncThinkingVisuals(state.value === 'thinking', true);
      return;
    }
    if (isVoiceSessionActive) {
      setState(isVoiceThinking ? 'thinking' : 'listening');
      return;
    }
    if (isInputFocused) {
      setState('listening');
      return;
    }
    setState(activity.pointer.isActive ? 'watching' : 'idle');
  }

  function showSpeechBubble(payload: {
    text: string;
    kind: SpeechPayload['kind'];
    source: SpeechPayload['source'];
    priority: number;
    conversationId?: string | null;
  }): boolean {
    if (suppressSpeechBubble?.value) {
      return false;
    }
    if (currentSpeech.value !== null) {
      const currentPriority = currentSpeech.value.priority ?? SPEECH_PRIORITY.conversation;
      if (currentPriority > payload.priority) {
        return false;
      }
    }
    speechDismissTimer = clearTimer(speechDismissTimer);
    speechCounter += 1;
    currentSpeechConversationId = payload.conversationId ?? null;
    currentSpeech.value = {
      id: speechCounter,
      text: payload.text,
      kind: payload.kind,
      source: payload.source,
      priority: payload.priority,
      createdAt: Date.now(),
    };
    return true;
  }

  function showThoughtBubble(text: string): void {
    showSpeechBubble({
      text,
      kind: 'thought',
      source: 'autonomous',
      priority: SPEECH_PRIORITY.autonomous,
    });
  }

  // Keep speech bubbles suppressed cleanly when the conversation sidebar opens
  if (suppressSpeechBubble) {
    watch(suppressSpeechBubble, (suppressed) => {
      if (!suppressed) {
        return;
      }
      const wasSpeakingText =
        state.value === 'speaking' &&
        !isVoiceSessionActive &&
        pinnedState.value === null &&
        currentSpeech.value?.source === 'text';

      currentSpeech.value = null;
      currentSpeechConversationId = null;

      if (wasSpeakingText) {
        speechDismissTimer = clearTimer(speechDismissTimer);
        speechDismissTimer = setTimeout(() => {
          speechDismissTimer = null;
          if (!isVoiceSessionActive && pinnedState.value === null && state.value === 'speaking') {
            settleToPassiveState();
          }
        }, 1600);
      }
    });
  }

  // Switching conversations keeps Mood, Personality, Tolerance, and Continuity completely intact;
  // it dismisses lingering speech bubbles from the prior chat and binds Thinking strictly to the active chat's turn.
  if (conversations) {
    watch(
      () => conversations.activeConversationId.value,
      (nextId) => {
        if (
          currentSpeech.value !== null &&
          currentSpeechConversationId !== null &&
          currentSpeechConversationId !== nextId
        ) {
          speechDismissTimer = clearTimer(speechDismissTimer);
          currentSpeech.value = null;
          currentSpeechConversationId = null;
          if (!isVoiceSessionActive && pinnedState.value === null && state.value === 'speaking') {
            settleToPassiveState();
          }
        }

        if (pinnedState.value === null && !isVoiceSessionActive) {
          const nextInFlight = nextId ? inFlightTurnsByConversation.get(nextId) : undefined;
          if (nextInFlight) {
            resetTurnInteractionCounters();
            setState('thinking');
          } else if (state.value === 'thinking') {
            syncThinkingVisuals(false);
            settleToPassiveState();
          }
        }
      },
    );
  }

  // --- Single Autonomous Behavior Scheduler (no duplicate timers) ---
  function scheduleNextAutonomousBehavior(): void {
    autonomousScheduleTimer = clearTimer(autonomousScheduleTimer);
    if (activity.isDocumentHidden.value || !idleAnimationsEnabled.value) {
      return;
    }

    const delay = sampleAutonomousDelayMs(timing, personality.value.traits);
    autonomousScheduleTimer = setTimeout(() => {
      autonomousScheduleTimer = null;
      if (isAutonomousEligible() && !activity.prefersReducedMotion.value) {
        const picked = pickAutonomousBehavior({
          currentState: state.value,
          currentMood: mood.value,
          emotionalContext: continuityEngine.getContext(),
          traits: personality.value.traits,
          nowMs: Date.now(),
          cooldownMap: autonomousCooldowns,
          recentActions: recentAutonomousIds,
        });
        if (picked) {
          dispatchEvent({ type: 'AUTONOMOUS_ACTION', actionId: picked.id });
        }
      }
      scheduleNextAutonomousBehavior();
    }, delay);
  }

  function scheduleNextAutonomousThought(): void {
    autonomousThoughtTimer = clearTimer(autonomousThoughtTimer);
    if (activity.isDocumentHidden.value || !idleAnimationsEnabled.value) {
      return;
    }
    const span = Math.max(2000, timing.thoughtMaxMs - timing.thoughtMinMs);
    const delay = timing.thoughtMinMs + Math.random() * span;

    autonomousThoughtTimer = setTimeout(() => {
      autonomousThoughtTimer = null;
      if (isAutonomousEligible()) {
        showThoughtBubble(demoConversationEngine.generateAutonomousThought(mood.value));
      }
      scheduleNextAutonomousThought();
    }, delay);
  }

  /**
   * Executes a single autonomous action with cooldown tracking and safe completion.
   */
  function executeAutonomousAction(actionId: AutonomousActionId, forceManual = false): void {
    const def = AUTONOMOUS_BEHAVIORS[actionId];
    if (!def) {
      return;
    }
    if (!forceManual && !isAutonomousEligible()) {
      return;
    }
    if (forceManual && (isDragging.value || isVoiceSessionActive)) {
      return;
    }

    autonomousCooldowns.set(actionId, Date.now());
    pushRecent(recentAutonomousIds, actionId, 3);

    autonomousFinishTimer = clearTimer(autonomousFinishTimer);
    currentAutonomousAction.value = actionId;

    if (def.state === 'sleeping') {
      currentSpeech.value = null;
      setState('sleeping');
      setMood('neutral');
      autonomousFinishTimer = setTimeout(() => {
        autonomousFinishTimer = null;
        if (currentAutonomousAction.value === actionId) {
          currentAutonomousAction.value = null;
        }
      }, def.durationMs);
      return;
    }

    if (def.mood) {
      applyContextualMood({
        candidateMood: def.mood,
        source: 'autonomous',
        baseDecayMs: def.moodDecayMs ?? 3200,
      });
    }
    if (def.micro) {
      emitMicroAnimation(def.micro);
    }
    if (def.reaction) {
      triggerVisualReaction(def.reaction);
    }

    autonomousFinishTimer = setTimeout(() => {
      autonomousFinishTimer = null;
      if (currentAutonomousAction.value === actionId) {
        currentAutonomousAction.value = null;
      }
      if (!isProtectedState() && state.value !== 'sleeping' && pinnedState.value === null) {
        settleToPassiveState();
      }
    }, def.durationMs);
  }

  /**
   * Unified Character Event System processor.
   * Flow: Event -> Priority check -> PersonalityEngine decision -> Mood/State/Animation update.
   */
  function dispatchEvent(event: CharacterEvent): void {
    recordDiagnosticEvent(event);

    // Clear autonomous thought bubbles on user-initiated actions
    if (
      event.type !== 'AUTONOMOUS_ACTION' &&
      event.type !== 'USER_INACTIVE' &&
      event.type !== 'BOUNDARY_RECOVERED' &&
      event.type !== 'EMOTIONAL_RECOVERY' &&
      currentSpeech.value?.kind === 'thought'
    ) {
      speechDismissTimer = clearTimer(speechDismissTimer);
      currentSpeech.value = null;
    }

    if (event.type === 'AUTONOMOUS_ACTION') {
      executeAutonomousAction(event.actionId, false);
      return;
    }

    if (event.type === 'BOUNDARY_REACTION') {
      const { outcome } = event;
      const context = getBehavioralContext();
      const boundaryPolicy = evaluateInteractionPolicy({
        context,
        eventType: 'BOUNDARY_REACTION',
        currentMood: mood.value,
        turnCounters: turnInteractionCounters,
      });

      if (
        boundaryPolicy.tier === 'ignored' ||
        isVoiceSessionActive ||
        state.value === 'listening'
      ) {
        return;
      }

      interruptAutonomousAction();

      const boundaryStress = boundaryController.getDiagnostics().accumulatedStress;
      continuityEngine.recordBoundaryOutcome(outcome, boundaryStress);

      const isGentlePetStage1 =
        outcome.interactionType === 'petting' && outcome.phase === 'during-stage-1';

      const resolved = applyContextualMood({
        candidateMood: outcome.mood,
        source: isGentlePetStage1 ? 'petting' : 'boundary',
        baseDecayMs: outcome.moodDecayMs,
        isImmediateReaction: !isGentlePetStage1,
      });

      if (isGentlePetStage1 && resolved?.softenedFromPositive) {
        // Still cautious after recent negative experience: gently relax instead of immediately nuzzling happily
        if (resolved.mood === 'uncomfortable') {
          emitMicroAnimation('pull-away');
          if (Math.random() < 0.65) {
            showSpeechBubble({
              text: 'Easy... still catching my breath.',
              kind: 'speech',
              source: 'boundary',
              priority: SPEECH_PRIORITY.boundary,
            });
          }
        } else {
          triggerVisualReaction('gentle-sigh');
          if (Math.random() < 0.55) {
            showSpeechBubble({
              text: 'Okay... that is gentler.',
              kind: 'speech',
              source: 'boundary',
              priority: SPEECH_PRIORITY.boundary,
            });
          }
        }
        return;
      }

      if (outcome.reaction) {
        triggerVisualReaction(outcome.reaction);
      } else if (outcome.micro) {
        emitMicroAnimation(outcome.micro);
      }

      if (outcome.speech) {
        showSpeechBubble({
          text: outcome.speech,
          kind: 'speech',
          source: 'boundary',
          priority: SPEECH_PRIORITY.boundary,
        });
      }

      if (
        outcome.phase === 'release' &&
        !isDragging.value &&
        pinnedState.value === null &&
        state.value !== 'speaking'
      ) {
        reactionTimer = clearTimer(reactionTimer);
        setState('reacting');
        reactionTimer = setTimeout(() => {
          reactionTimer = null;
          settleToPassiveState();
        }, 880);
      }
      return;
    }

    if (event.type === 'BOUNDARY_RECOVERED') {
      continuityEngine.setActiveStateSignals({ boundaryStress: 0 });
      if (
        !isProtectedState() &&
        pinnedMood.value === null &&
        (mood.value === 'uncomfortable' || mood.value === 'annoyed' || mood.value === 'upset')
      ) {
        const ctx = continuityEngine.getContext();
        if (ctx.negativeExperience <= 24) {
          setMood('neutral');
          emitMicroAnimation('recover-sigh');
        } else if (mood.value === 'annoyed' || mood.value === 'upset') {
          setMood('uncomfortable', 4500);
          emitMicroAnimation('recover-sigh');
        }
      }
      return;
    }

    if (event.type === 'EMOTIONAL_RECOVERY') {
      if (
        !isProtectedState() &&
        pinnedMood.value === null &&
        activeInteraction.value === 'none'
      ) {
        const wasNegative =
          mood.value === 'annoyed' || mood.value === 'upset' || mood.value === 'uncomfortable';
        setMood(event.nextMood, event.nextMood === 'neutral' ? undefined : 4600);
        if (wasNegative && event.nextMood === 'neutral') {
          emitMicroAnimation('recover-sigh');
        }
      }
      return;
    }

    const behavioralContext = getBehavioralContext();
    const emotionalContext = continuityEngine.getContext();
    const energyScale = computePersonalityEnergy(personality.value.traits);
    const decision = selectContextualReaction(event, {
      state: state.value,
      mood: mood.value,
      traits: personality.value.traits,
      consecutiveTaps,
      recentReactionIds,
      emotionalContext,
    });

    // Enforce strict priority gating so low-priority events never interrupt protected states
    if (decision && decision.priority <= BehaviorPriority.Autonomous && isProtectedState()) {
      return;
    }
    if (decision && decision.priority >= BehaviorPriority.Interaction && behavioralContext === 'idle') {
      interruptAutonomousAction();
    }

    switch (event.type) {
      case 'USER_TAP': {
        hasInteracted.value = true;
        activity.resetInactivity();

        if (behavioralContext !== 'idle') {
          turnInteractionCounters.taps += 1;
          const policy = evaluateInteractionPolicy({
            context: behavioralContext,
            eventType: 'USER_TAP',
            currentMood: mood.value,
            consecutiveTaps: turnInteractionCounters.taps,
            turnCounters: turnInteractionCounters,
          });
          if (policy.tier === 'limited' && policy.limitedMicro) {
            emitMicroAnimation(policy.limitedMicro);
          }
          return;
        }

        const now = Date.now();
        if (now - lastTapAt <= CONSECUTIVE_TAP_WINDOW_MS) {
          consecutiveTaps = consecutiveTaps >= 6 ? 1 : consecutiveTaps + 1;
        } else {
          consecutiveTaps = 1;
        }
        lastTapAt = now;

        const tapDecision = selectContextualReaction(
          { type: 'USER_TAP', consecutiveCount: consecutiveTaps },
          {
            state: state.value,
            mood: mood.value,
            traits: personality.value.traits,
            consecutiveTaps,
            recentReactionIds,
            emotionalContext,
          },
        );

        continuityEngine.recordInteraction({
          type: 'tap',
          label: consecutiveTaps >= 3 ? 'Playful taps' : 'Gentle tap',
          intensity: 0.34,
          outcome: 'positive',
          moodImpact: tapDecision?.mood,
        });

        if (pinnedState.value !== null) {
          triggerVisualReaction(tapDecision?.reaction ?? 'joyful-hop');
          if (tapDecision?.mood) {
            applyContextualMood({
              candidateMood: tapDecision.mood,
              source: 'interaction',
              baseDecayMs: tapDecision.moodDecayMs,
              isImmediateReaction: tapDecision.mood === 'surprised',
            });
          }
          return;
        }

        reactionTimer = clearTimer(reactionTimer);
        if (tapDecision?.reaction) {
          triggerVisualReaction(tapDecision.reaction);
        }
        if (tapDecision?.mood && !boundaryController.isPettingRefused()) {
          applyContextualMood({
            candidateMood: tapDecision.mood,
            source: 'interaction',
            baseDecayMs: tapDecision.moodDecayMs ?? 4200,
            isImmediateReaction: tapDecision.mood === 'surprised',
          });
        }

        if (!isProtectedState()) {
          setState('reacting');
          const dur = Math.round((tapDecision?.durationMs ?? reactionDurationMs) / energyScale);
          reactionTimer = setTimeout(() => {
            reactionTimer = null;
            settleToPassiveState();
          }, clamp(dur, 720, 1150));
        }
        return;
      }

      case 'USER_DOUBLE_TAP': {
        hasInteracted.value = true;
        activity.resetInactivity();

        if (behavioralContext !== 'idle') {
          turnInteractionCounters.taps += 1;
          const policy = evaluateInteractionPolicy({
            context: behavioralContext,
            eventType: 'USER_DOUBLE_TAP',
            currentMood: mood.value,
            consecutiveTaps: turnInteractionCounters.taps,
            turnCounters: turnInteractionCounters,
          });
          if (policy.tier === 'limited' && policy.limitedMicro) {
            emitMicroAnimation(policy.limitedMicro);
          }
          return;
        }

        consecutiveTaps = 0;

        continuityEngine.recordInteraction({
          type: 'double-tap',
          label: 'Double tap',
          intensity: 0.46,
          outcome: 'positive',
          moodImpact: decision?.mood,
        });

        if (decision?.reaction) {
          triggerVisualReaction(decision.reaction);
        }
        if (decision?.mood && !boundaryController.isPettingRefused()) {
          applyContextualMood({
            candidateMood: decision.mood,
            source: 'interaction',
            baseDecayMs: decision.moodDecayMs ?? 4600,
            isImmediateReaction: decision.mood === 'surprised',
          });
        }

        if (pinnedState.value === null && !isProtectedState()) {
          reactionTimer = clearTimer(reactionTimer);
          setState('reacting');
          reactionTimer = setTimeout(() => {
            reactionTimer = null;
            settleToPassiveState();
          }, decision?.durationMs ?? 1020);
        }
        return;
      }

      case 'USER_HOLD': {
        hasInteracted.value = true;
        activity.resetInactivity();
        const isHolding = event.active !== false;

        if (behavioralContext !== 'idle') {
          const policy = evaluateInteractionPolicy({
            context: behavioralContext,
            eventType: 'USER_HOLD',
            currentMood: mood.value,
            turnCounters: turnInteractionCounters,
            holdActive: isHolding,
          });
          if (policy.tier === 'limited' && policy.limitedMicro) {
            emitMicroAnimation(policy.limitedMicro);
          }
          if (!isHolding && activeInteraction.value === 'hold') {
            activeInteraction.value = 'none';
          }
          return;
        }

        if (isHolding) {
          activeInteraction.value = 'hold';
          continuityEngine.recordInteraction({
            type: 'hold',
            label: 'Gentle hold',
            intensity: 0.25,
            outcome: 'positive',
            moodImpact: decision?.mood,
          });
          if (state.value === 'sleeping') {
            emitMicroAnimation('wake-stretch');
            setState('watching');
          } else if (!isProtectedState() && pinnedState.value === null) {
            setState('watching');
          }
          if (decision?.mood && !boundaryController.isPettingRefused()) {
            applyContextualMood({
              candidateMood: decision.mood,
              source: 'interaction',
              baseDecayMs: decision.moodDecayMs ?? 4200,
            });
          }
          emitMicroAnimation('hold-notice');
        } else {
          if (activeInteraction.value === 'hold') {
            activeInteraction.value = 'none';
          }
          emitMicroAnimation('settle-pose');
          if (!isProtectedState() && pinnedState.value === null) {
            settleToPassiveState();
          }
        }
        return;
      }

      case 'USER_PET': {
        const now = Date.now();
        if (now - lastPetAt < PET_EVENT_COOLDOWN_MS) {
          return;
        }
        lastPetAt = now;
        hasInteracted.value = true;
        activity.resetInactivity();

        if (behavioralContext !== 'idle') {
          turnInteractionCounters.pets += 1;
          const policy = evaluateInteractionPolicy({
            context: behavioralContext,
            eventType: 'USER_PET',
            currentMood: mood.value,
            turnCounters: turnInteractionCounters,
            pettingRefused: boundaryController.isPettingRefused(now),
          });
          if (policy.tier === 'limited') {
            if (policy.limitedMicro) {
              emitMicroAnimation(policy.limitedMicro);
            }
            if (policy.allowPetIndicator) {
              activeInteraction.value = 'pet';
              petActiveClearTimer = clearTimer(petActiveClearTimer);
              petActiveClearTimer = setTimeout(() => {
                petActiveClearTimer = null;
                if (activeInteraction.value === 'pet') {
                  activeInteraction.value = 'none';
                }
              }, 950);
            }
          } else if (activeInteraction.value === 'pet') {
            activeInteraction.value = 'none';
          }
          return;
        }

        if (state.value === 'sleeping') {
          emitMicroAnimation('wake-stretch');
          setState('idle');
        }

        const wasRefusedBefore = boundaryController.isPettingRefused(now);
        boundaryController.recordPettingContact(event.intensity ?? 1, mood.value);

        if (!wasRefusedBefore && !boundaryController.isPettingRefused()) {
          activeInteraction.value = 'pet';
          petActiveClearTimer = clearTimer(petActiveClearTimer);
          petActiveClearTimer = setTimeout(() => {
            petActiveClearTimer = null;
            if (activeInteraction.value === 'pet') {
              activeInteraction.value = 'none';
            }
          }, 1200);
        } else if (activeInteraction.value === 'pet') {
          activeInteraction.value = 'none';
        }
        return;
      }

      case 'USER_POKE': {
        const now = Date.now();
        if (now - lastPokeAt < POKE_EVENT_COOLDOWN_MS) {
          return;
        }
        lastPokeAt = now;
        hasInteracted.value = true;
        activity.resetInactivity();

        if (behavioralContext !== 'idle') {
          turnInteractionCounters.pokes += 1;
          const policy = evaluateInteractionPolicy({
            context: behavioralContext,
            eventType: 'USER_POKE',
            currentMood: mood.value,
            turnCounters: turnInteractionCounters,
          });
          if (policy.tier === 'limited' && policy.limitedMicro) {
            emitMicroAnimation(policy.limitedMicro);
          }
          return;
        }

        if (state.value === 'sleeping') {
          emitMicroAnimation('wake-stretch');
        }

        continuityEngine.recordInteraction({
          type: 'poke',
          label: 'Face poke',
          intensity: 0.35,
          outcome: 'neutral',
          moodImpact: decision?.mood,
        });

        if (decision?.reaction) {
          triggerVisualReaction(decision.reaction);
        }
        if (decision?.mood) {
          applyContextualMood({
            candidateMood: decision.mood,
            source: 'interaction',
            baseDecayMs: decision.moodDecayMs ?? 3200,
            isImmediateReaction: decision.mood === 'surprised',
          });
        }

        if (pinnedState.value === null && !isProtectedState()) {
          reactionTimer = clearTimer(reactionTimer);
          setState('reacting');
          reactionTimer = setTimeout(() => {
            reactionTimer = null;
            settleToPassiveState();
          }, decision?.durationMs ?? 860);
        }
        return;
      }

      case 'USER_DRAG_START': {
        hasInteracted.value = true;
        isDragging.value = true;
        dragPhysics.isDragging = true;
        dragPhysics.velocityX = 0;
        dragPhysics.velocityY = 0;
        activity.pauseSleepTimer();
        reactionTimer = clearTimer(reactionTimer);

        const policy = evaluateInteractionPolicy({
          context: behavioralContext,
          eventType: 'USER_DRAG_START',
          currentMood: mood.value,
          turnCounters: turnInteractionCounters,
        });

        isDragBoundaryTrackingActive = policy.allowBoundaryTracking;

        if (!policy.allowBoundaryTracking || !policy.allowStateChange) {
          if (policy.limitedMicro) {
            emitMicroAnimation(policy.limitedMicro);
          }
          return;
        }

        activeInteraction.value = 'drag';
        boundaryController.beginShakingWatch(dragPhysics.currentX, dragPhysics.currentY);

        if (pinnedState.value === null && state.value !== 'speaking') {
          setState('watching');
        }
        if (
          decision?.mood &&
          boundaryController.getDiagnostics().accumulatedStress < 22 &&
          !boundaryController.isPettingRefused()
        ) {
          applyAutoMood(decision.mood, decision.moodDecayMs ?? 4000);
        }
        if (decision?.micro) {
          emitMicroAnimation(decision.micro);
        }
        return;
      }

      case 'USER_DRAG_END': {
        isDragging.value = false;
        if (activeInteraction.value === 'drag') {
          activeInteraction.value = 'none';
        }
        dragPhysics.isDragging = false;
        dragPhysics.isPressed = false;
        dragPhysics.targetX = 0;
        dragPhysics.targetY = 0;

        if (event.cancelled) {
          dragPhysics.velocityX = 0;
          dragPhysics.velocityY = 0;
        } else {
          const clampedVx = clamp(
            event.releaseVx ?? 0,
            -MAX_RELEASE_VELOCITY_PX_S,
            MAX_RELEASE_VELOCITY_PX_S,
          );
          const clampedVy = clamp(
            event.releaseVy ?? 0,
            -MAX_RELEASE_VELOCITY_PX_S,
            MAX_RELEASE_VELOCITY_PX_S,
          );
          dragPhysics.velocityX = clampedVx * RELEASE_VELOCITY_CARRY;
          dragPhysics.velocityY = clampedVy * RELEASE_VELOCITY_CARRY;
        }

        activity.resumeSleepTimer();

        const wasBoundaryTracked = isDragBoundaryTrackingActive;
        isDragBoundaryTrackingActive = false;

        const policy = evaluateInteractionPolicy({
          context: behavioralContext,
          eventType: 'USER_DRAG_END',
          currentMood: mood.value,
          turnCounters: turnInteractionCounters,
        });

        if (
          !wasBoundaryTracked ||
          !policy.allowBoundaryTracking ||
          !policy.allowMoodChange ||
          !policy.allowStateChange
        ) {
          if (policy.limitedMicro) {
            emitMicroAnimation(policy.limitedMicro);
          }
          return;
        }

        // Evaluate shaking severity first so aggressive handling NEVER triggers a joyful release mood
        const releaseOutcome = boundaryController.finalizeShakingSession(
          mood.value,
          Boolean(event.cancelled),
        );

        const canPlayGentleRelease =
          !event.cancelled &&
          !releaseOutcome &&
          boundaryController.getDiagnostics().accumulatedStress < 18 &&
          !boundaryController.isPettingRefused();

        if (canPlayGentleRelease) {
          continuityEngine.recordInteraction({
            type: 'glide',
            label: 'Gentle glide',
            intensity: 0.32,
            outcome: 'positive',
            moodImpact: decision?.mood,
          });
          if (decision?.mood) {
            applyContextualMood({
              candidateMood: decision.mood,
              source: 'interaction',
              baseDecayMs: decision.moodDecayMs ?? 3400,
            });
          }
          if (decision?.micro) {
            emitMicroAnimation(decision.micro);
          }
        }

        if (
          !releaseOutcome &&
          pinnedState.value === null &&
          state.value !== 'speaking' &&
          state.value !== 'reacting'
        ) {
          settleToPassiveState();
        }
        return;
      }

      case 'USER_MESSAGE': {
        const trimmed = event.text.trim();
        if (!trimmed) {
          return;
        }
        hasInteracted.value = true;
        previousDraftLength = 0;
        keystrokeTimestamps = [];
        typingProgress.value = 0;
        activity.resetInactivity();

        clearTransientTimers();
        currentSpeech.value = null;
        currentSpeechConversationId = null;

        const channel = event.channel ?? 'text';
        const originConversationId = appendConversationMessage(
          event.conversationId,
          'user',
          trimmed,
          channel,
        );

        const reply = demoConversationEngine.generateReply(trimmed, {
          characterName: appSettings?.general.characterName,
          style: appSettings?.assistant.responseStyle,
          length: appSettings?.assistant.responseLength,
          webSearchEnabled: appSettings?.assistant.webSearchEnabled,
          emotionalContext: continuityEngine.getContext(),
        });

        if (pinnedState.value !== null) {
          dispatchEvent({
            type: 'ASSISTANT_RESPONSE',
            text: reply.text,
            conversationId: originConversationId,
            mood: reply.suggestedMood,
            intent: reply.intent,
            emotionalTone: reply.emotionalTone,
            emotionalImpact: reply.emotionalImpact,
            reaction: reply.reaction,
            speakingDurationMs: reply.speakingDurationMs,
            channel,
          });
          return;
        }

        // Step 1: Acknowledge user message (curious glance / brief reaction)
        if (decision?.reaction) {
          triggerVisualReaction(decision.reaction);
        }
        if (decision?.micro) {
          emitMicroAnimation(decision.micro);
        }
        if (decision?.mood) {
          applyContextualMood({
            candidateMood: decision.mood,
            source: 'conversation',
            baseDecayMs: decision.moodDecayMs ?? 4000,
            conversationIntent: reply.intent,
            emotionalTone: reply.emotionalTone,
          });
        }
        setState('reacting');

        const reactBeatMs = activity.prefersReducedMotion.value ? 120 : 340;
        const thinkBeatMs = activity.prefersReducedMotion.value ? 140 : 420;

        // Step 2: Transition cleanly to Thinking -> Response, bound strictly to originConversationId
        const thinkTimer = setTimeout(() => {
          inFlightReplyTimers.delete(thinkTimer);
          if (isConversationActive(originConversationId)) {
            dispatchEvent({
              type: 'ASSISTANT_THINKING',
              conversationId: originConversationId,
            });
          }

          const responseTimer = setTimeout(() => {
            inFlightReplyTimers.delete(responseTimer);
            dispatchEvent({
              type: 'ASSISTANT_RESPONSE',
              text: reply.text,
              conversationId: originConversationId,
              mood: reply.suggestedMood,
              intent: reply.intent,
              emotionalTone: reply.emotionalTone,
              emotionalImpact: reply.emotionalImpact,
              reaction: reply.reaction,
              speakingDurationMs: reply.speakingDurationMs,
              channel,
            });
          }, thinkBeatMs);
          inFlightReplyTimers.add(responseTimer);
        }, reactBeatMs);
        inFlightReplyTimers.add(thinkTimer);
        return;
      }

      case 'ASSISTANT_THINKING': {
        if (!isConversationActive(event.conversationId)) {
          return;
        }
        if (
          isStaleRequest(event.conversationId, {
            requestId: event.requestId,
            requestSeq: event.requestSeq,
          })
        ) {
          return;
        }
        if (pinnedState.value === null) {
          setState('thinking');
        }
        // Thinking is an ongoing processing state, not a Mood; preserve existing conversational Mood.
        return;
      }

      case 'ASSISTANT_RESPONSE': {
        const channel = event.channel ?? (isVoiceSessionActive ? 'voice' : 'text');
        const targetConversationId = event.conversationId;

        if (
          isStaleRequest(targetConversationId, {
            requestId: event.requestId,
            requestSeq: event.requestSeq,
          })
        ) {
          lastAssistantEmittedEvents = [];
          return;
        }

        if (targetConversationId) {
          inFlightTurnsByConversation.delete(targetConversationId);
        }

        // Commit response strictly to its originating conversation unless orchestrator already saved it
        if (!event.skipHistoryAppend) {
          if (conversations && targetConversationId) {
            conversations.appendMessageToConversation(
              targetConversationId,
              'assistant',
              event.text,
              channel,
            );
          } else {
            appendConversationMessage(targetConversationId, 'assistant', event.text, channel);
          }
        }

        // If user switched to a different conversation while this reply was in flight,
        // do not display it in the newly active conversation or interrupt its UI.
        if (!isConversationActive(targetConversationId)) {
          return;
        }

        isVoiceThinking = false;
        resetTurnInteractionCounters();

        const tone = event.emotionalTone ?? 'neutral';
        const impact = event.emotionalImpact ?? 0.32;
        const shouldPreserveNeutralMood = Boolean(event.preserveMoodIfUnset && !event.mood);
        const emittedEvents: string[] = ['ASSISTANT_RESPONSE'];
        const prevMood = mood.value;

        // Only record meaningful emotional impact; calm factual turns gently log neutral chat without shifting mood
        continuityEngine.recordInteraction({
          type: channel === 'voice' ? 'voice-chat' : 'chat',
          label: event.intent ? `Chat (${event.intent})` : 'Conversation',
          intensity: shouldPreserveNeutralMood ? Math.min(0.12, impact) : impact,
          outcome: tone,
          moodImpact: event.mood,
        });

        const showedBubble = showSpeechBubble({
          text: event.text,
          kind: 'speech',
          source: channel,
          priority: SPEECH_PRIORITY.conversation,
          conversationId: targetConversationId ?? null,
        });
        if (showedBubble) {
          emittedEvents.push('SPEECH_BUBBLE');
        }

        let resolvedMood: ContextualMoodResolution | null = null;
        if (!shouldPreserveNeutralMood) {
          const candidateMood = event.mood ?? decision?.mood;
          if (candidateMood) {
            const boundaryDiag = boundaryController.getDiagnostics();
            resolvedMood = applyContextualMood({
              candidateMood,
              source: 'conversation',
              baseDecayMs: decision?.moodDecayMs ?? 6000,
              conversationIntent: event.intent,
              emotionalTone: tone,
              proposedIntensity: event.proposedIntensity,
              interactionBoundaryActive:
                boundaryDiag.pettingRefused || boundaryDiag.accumulatedStress >= 48,
            });
            if (mood.value !== prevMood) {
              emittedEvents.push(`MOOD:${prevMood}->${mood.value}`);
            }
          }
        }
        lastAssistantMoodResolution = resolvedMood;

        let effectiveReaction = event.reaction;
        if (
          resolvedMood?.softenedFromPositive &&
          effectiveReaction &&
          (effectiveReaction === 'joyful-hop' ||
            effectiveReaction === 'bubbly-bounce' ||
            effectiveReaction === 'giggle-squish' ||
            effectiveReaction === 'pet-nuzzle' ||
            effectiveReaction === 'shy-tuck')
        ) {
          effectiveReaction = resolvedMood.mood === 'uncomfortable' ? undefined : 'gentle-sigh';
        }

        if (effectiveReaction && channel === 'text') {
          triggerVisualReaction(effectiveReaction);
          emittedEvents.push(`REACTION:${effectiveReaction}`);
        }

        if (pinnedState.value === null) {
          setState('speaking');
          emittedEvents.push('STATE:speaking');
          // When speech bubbles are suppressed (sidebar open), run speaking animation cleanly and settle on timer
          if (!showedBubble && channel === 'text') {
            speechDismissTimer = clearTimer(speechDismissTimer);
            const fallbackDuration = clamp(event.speakingDurationMs ?? 2400, 1400, 4000);
            speechDismissTimer = setTimeout(() => {
              speechDismissTimer = null;
              if (pinnedState.value === null && !isVoiceSessionActive && state.value === 'speaking') {
                settleToPassiveState();
              }
            }, fallbackDuration);
          }
        }
        lastAssistantEmittedEvents = emittedEvents;
        return;
      }

      case 'VOICE_STARTED': {
        hasInteracted.value = true;
        isVoiceSessionActive = true;
        isVoiceThinking = false;
        syncThinkingVisuals(false);
        clearTransientTimers();
        currentSpeech.value = null;
        activity.pauseSleepTimer();
        setState('listening');
        if (decision?.mood) {
          applyAutoMood(decision.mood, decision.moodDecayMs ?? 12_000);
        }
        emitMicroAnimation('look-at-user');
        return;
      }

      case 'VOICE_FINISHED': {
        isVoiceSessionActive = false;
        isVoiceThinking = false;
        syncThinkingVisuals(false);
        clearTransientTimers();
        if (currentSpeech.value?.source === 'voice') {
          currentSpeech.value = null;
        }
        speakingSignal.active = false;
        activity.resumeSleepTimer();
        if (pinnedState.value === null) {
          setState('idle');
        }
        return;
      }

      case 'USER_INACTIVE': {
        if (isProtectedState() || pinnedState.value !== null || activeInteraction.value !== 'none') {
          return;
        }
        if (event.level === 'sleep') {
          executeAutonomousAction('become-sleepy', true);
          return;
        }
        // Short inactivity: pick a subtle curious look-around action without looking sad
        const picked = pickAutonomousBehavior({
          currentState: state.value,
          currentMood: mood.value,
          emotionalContext: continuityEngine.getContext(),
          traits: personality.value.traits,
          nowMs: Date.now(),
          cooldownMap: autonomousCooldowns,
          recentActions: recentAutonomousIds,
          shortInactivityOnly: true,
        });
        if (picked) {
          executeAutonomousAction(picked.id, true);
        } else if (decision?.micro) {
          emitMicroAnimation(decision.micro);
        }
        return;
      }

      case 'USER_RETURNED': {
        if (pinnedState.value !== null || isVoiceSessionActive || isDragging.value) {
          return;
        }
        const returnPolicy = evaluateInteractionPolicy({
          context: behavioralContext,
          eventType: 'USER_RETURNED',
          currentMood: mood.value,
          turnCounters: turnInteractionCounters,
        });
        if (returnPolicy.tier === 'ignored') {
          return;
        }

        activity.resetInactivity();
        continuityEngine.recordInteraction({
          type: 'return',
          label: 'Returned after pause',
          intensity: 0.28,
          outcome: 'neutral',
          moodImpact: decision?.mood,
        });

        if (state.value === 'sleeping') {
          setState('idle');
          emitMicroAnimation('wake-stretch');
        } else if (decision?.micro) {
          emitMicroAnimation(decision.micro);
        }
        if (decision?.reaction) {
          triggerVisualReaction(decision.reaction);
        }
        if (decision?.mood) {
          applyContextualMood({
            candidateMood: decision.mood,
            source: 'return',
            baseDecayMs: decision.moodDecayMs ?? 3800,
          });
        }
        return;
      }

      case 'CURSOR_NEAR_FACE': {
        if (
          !isAutoMoodAllowed() ||
          isProtectedState() ||
          behavioralContext !== 'idle' ||
          state.value === 'sleeping' ||
          state.value === 'reacting' ||
          activeInteraction.value !== 'none' ||
          boundaryController.shouldAvoidPointer() ||
          boundaryController.getDiagnostics().accumulatedStress >= 25
        ) {
          return;
        }
        const now = Date.now();
        if (now - lastFaceReactionAt < 5200) {
          return;
        }
        lastFaceReactionAt = now;
        if (decision?.mood) {
          applyAutoMood(decision.mood, decision.moodDecayMs ?? 2600);
        }
        return;
      }

      default: {
        // Exhaustive safety guard
        const _exhaustive: never = event;
        void _exhaustive;
      }
    }
  }

  // --- Activity & Browser Visibility Integration ---
  const activity = useCharacterActivity({
    shortInactivityMs: timing.shortInactivityMs,
    sleepTimeoutMs: timing.sleepTimeoutMs,
    onPointerActive: () => {
      if (pinnedState.value !== null || isDragging.value || isVoiceSessionActive) {
        return;
      }
      if (state.value === 'sleeping') {
        dispatchEvent({ type: 'USER_RETURNED', awayDurationMs: timing.sleepTimeoutMs });
        return;
      }
      if (!isProtectedState() && state.value !== 'reacting') {
        setState('watching');
      }
    },
    onPointerStill: () => {
      if (pinnedState.value !== null || isDragging.value || isVoiceSessionActive) {
        return;
      }
      if (state.value === 'watching' && activeInteraction.value === 'none') {
        setState('idle');
      }
    },
    onMeaningfulInteraction: () => {
      if (pinnedState.value !== null) {
        return;
      }
      if (state.value === 'sleeping') {
        dispatchEvent({ type: 'USER_RETURNED', awayDurationMs: timing.sleepTimeoutMs });
      }
    },
    onShortInactivity: () => {
      if (isAutonomousEligible() && state.value !== 'sleeping') {
        dispatchEvent({ type: 'USER_INACTIVE', level: 'short' });
      }
    },
    onSleepTimeout: () => {
      if (!isProtectedState() && pinnedState.value === null && activeInteraction.value === 'none') {
        dispatchEvent({ type: 'USER_INACTIVE', level: 'sleep' });
      }
    },
    onVisibilityHidden: () => {
      clearAutonomousTimers();
      interruptAutonomousAction();
      boundaryController.pauseForHiddenTab();
      continuityEngine.pauseForHiddenTab();
      reactionTimer = clearTimer(reactionTimer);

      if (dragPhysics.isDragging || dragPhysics.isPressed || activeInteraction.value !== 'none') {
        isDragging.value = false;
        activeInteraction.value = 'none';
        dragPhysics.isDragging = false;
        dragPhysics.isPressed = false;
        dragPhysics.targetX = 0;
        dragPhysics.targetY = 0;
        dragPhysics.velocityX = 0;
        dragPhysics.velocityY = 0;
        dragPhysics.pressAmount = 0;
      }

      if (pinnedState.value === null && state.value === 'reacting') {
        setState('idle');
      }
    },
    onVisibilityRestored: (awayDurationMs: number) => {
      dragPhysics.velocityX = 0;
      dragPhysics.velocityY = 0;
      dragPhysics.pressAmount = 0;
      activeInteraction.value = 'none';
      boundaryController.resumeFromHiddenTab();
      continuityEngine.resumeFromHiddenTab();

      // Safely restart single autonomous schedulers (never firing bursts)
      scheduleNextAutonomousBehavior();
      scheduleNextAutonomousThought();

      if (pinnedState.value !== null || isVoiceSessionActive) {
        return;
      }

      if (awayDurationMs >= RETURN_GREETING_MIN_AWAY_MS || state.value === 'sleeping') {
        dispatchEvent({ type: 'USER_RETURNED', awayDurationMs });
      } else if (!isProtectedState() && !isInputFocused) {
        setState('idle');
      }
    },
  });

  // --- Interaction & UI Adapter Methods (all delegate cleanly to dispatchEvent) ---
  function wakeUp(): void {
    activity.resetInactivity();
    if (state.value === 'sleeping') {
      dispatchEvent({ type: 'USER_RETURNED', awayDurationMs: timing.sleepTimeoutMs });
    }
  }

  function triggerReaction(): void {
    dispatchEvent({ type: 'USER_TAP' });
  }

  function handleDoubleTap(): void {
    dispatchEvent({ type: 'USER_DOUBLE_TAP' });
  }

  function handlePressChange(pressed: boolean): void {
    dragPhysics.isPressed = pressed;
    if (pressed) {
      hasInteracted.value = true;
      activity.resetInactivity();
      if (state.value === 'sleeping') {
        dispatchEvent({ type: 'USER_RETURNED', awayDurationMs: timing.sleepTimeoutMs });
      }
    }
  }

  function handleHoldChange(holding: boolean): void {
    dispatchEvent({ type: 'USER_HOLD', active: holding });
  }

  function handlePet(intensity = 1): void {
    dispatchEvent({ type: 'USER_PET', intensity });
  }

  function handlePoke(): void {
    dispatchEvent({ type: 'USER_POKE' });
  }

  function handleDragStart(): void {
    if (dragPhysics.isDragging) {
      return;
    }
    dispatchEvent({ type: 'USER_DRAG_START' });
  }

  function handleDragMove(offsetX: number, offsetY: number, speed: number): void {
    if (!dragPhysics.isDragging) {
      return;
    }

    dragPhysics.targetX = offsetX;
    dragPhysics.targetY = offsetY;

    if (isDragBoundaryTrackingActive && getBehavioralContext() === 'idle') {
      boundaryController.recordDragSample(offsetX, offsetY, speed, mood.value);
    }
  }

  function handleDragEnd(releaseVx: number, releaseVy: number, cancelled = false): void {
    if (!dragPhysics.isDragging && !isDragging.value) {
      return;
    }
    dispatchEvent({ type: 'USER_DRAG_END', releaseVx, releaseVy, cancelled });
  }

  function handleCursorNearFace(): void {
    dispatchEvent({ type: 'CURSOR_NEAR_FACE' });
  }

  function handleInputFocus(): void {
    isInputFocused = true;
    activity.resetInactivity();

    if (pinnedState.value !== null || isVoiceSessionActive) {
      return;
    }
    if (state.value === 'sleeping') {
      dispatchEvent({ type: 'USER_RETURNED', awayDurationMs: timing.sleepTimeoutMs });
    }
    // Draft input focus enters 'listening', never 'thinking', and never overrides active Thinking/Speaking
    if (state.value !== 'thinking' && state.value !== 'speaking' && state.value !== 'reacting') {
      setState('listening');
    }
  }

  function handleInputTyping(draft: string): void {
    const prevLen = previousDraftLength;
    previousDraftLength = draft.length;
    hasInteracted.value = true;
    activity.resetInactivity();

    typingProgress.value = Math.min(1, draft.length / 36);
    typingPauseTimer = clearTimer(typingPauseTimer);

    if (pinnedState.value !== null || isVoiceSessionActive) {
      return;
    }

    // Do not interrupt active Thinking or overwrite its state/mood while an AI request is in flight
    if (state.value === 'thinking') {
      return;
    }

    if (currentSpeech.value !== null && draft.length > 0) {
      speechDismissTimer = clearTimer(speechDismissTimer);
      currentSpeech.value = null;
      if (state.value === 'speaking') {
        setState('listening');
      }
    }

    if (draft.trim().length === 0) {
      keystrokeTimestamps = [];
      if (prevLen >= 3 && state.value !== 'reacting' && state.value !== 'speaking') {
        setState(isInputFocused ? 'listening' : 'idle');
        applyAutoMood('confused', 2800);
      } else if (state.value !== 'reacting' && state.value !== 'speaking') {
        setState(isInputFocused ? 'listening' : 'idle');
      }
      return;
    }

    const now = Date.now();
    keystrokeTimestamps.push(now);
    keystrokeTimestamps = keystrokeTimestamps.filter((ts) => now - ts <= FAST_TYPING_WINDOW_MS);

    const lastChar = draft.slice(-1);
    const addedChars = draft.length > prevLen;

    if (state.value !== 'reacting' && state.value !== 'speaking') {
      // Typing in the input box keeps Gramy attentively 'listening' (thinking is strictly reserved for real AI generation)
      setState('listening');

      if (addedChars && lastChar === '?') {
        applyAutoMood('surprised', 2600);
      } else if (addedChars && lastChar === '!') {
        applyAutoMood('excited', 2600);
      } else if (keystrokeTimestamps.length >= FAST_TYPING_MIN_KEYS) {
        applyAutoMood('curious', 3000);
      }
    }

    typingPauseTimer = setTimeout(() => {
      typingPauseTimer = null;
      if (pinnedState.value === null && state.value === 'listening' && !isInputFocused) {
        setState(activity.pointer.isActive ? 'watching' : 'idle');
      }
    }, TYPING_PAUSE_TIMEOUT_MS);
  }

  function handleInputBlur(): void {
    isInputFocused = false;
    typingPauseTimer = clearTimer(typingPauseTimer);
    if (
      pinnedState.value === null &&
      !isVoiceSessionActive &&
      replyDelayTimer === null &&
      state.value === 'listening'
    ) {
      setState(activity.pointer.isActive ? 'watching' : 'idle');
    }
  }

  function submitMessage(rawMessage: string, conversationId?: string): void {
    dispatchEvent({
      type: 'USER_MESSAGE',
      text: rawMessage,
      channel: 'text',
      conversationId,
    });
  }

  /**
   * Read-only emotional context snapshot supplied to Companion Intelligence.
   * Keeps Character Engine as the single authoritative owner of Mood, State, and Continuity.
   */
  function getEmotionalSnapshot(): CharacterEmotionalSnapshot {
    const ctx = continuityEngine.getContext();
    const diag = continuityEngine.getDiagnostics();
    const boundaryDiag = boundaryController.getDiagnostics();
    const intensity = clamp(
      Math.max(ctx.negativeExperience, ctx.positiveExperience, Math.abs(ctx.comfort - 72) * 1.4) /
        100,
      0.1,
      1,
    );
    return {
      currentMood: mood.value,
      currentState: state.value,
      comfort: ctx.comfort,
      positiveExperience: ctx.positiveExperience,
      negativeExperience: ctx.negativeExperience,
      emotionalIntensity: Number(intensity.toFixed(2)),
      recoveryStatus: diag.recoveryStatus,
      recentInteractions: ctx.recentInteractions,
      interactionBoundaries: {
        tolerancePercent: boundaryDiag.tolerancePercent,
        accumulatedStress: boundaryDiag.accumulatedStress,
        stage: boundaryDiag.stage,
        pettingRefused: boundaryDiag.pettingRefused,
        recoveryStatus: boundaryDiag.recoveryStatus,
      },
    };
  }

  /**
   * Switches stable Personality profile without erasing current temporary Mood or Emotional Continuity.
   */
  function setPersonalityProfile(profileId: string): void {
    const next = getPersonalityProfileById(profileId);
    personality.value = next;
    continuityEngine.setActiveStateSignals({ calmTrait: next.traits.calm });
    lastEventType.value = 'PERSONALITY_SET';
    lastEventDetail.value = next.name;
    lastEventAt.value = formatEventTime();
  }

  /**
   * Transitions Gramy synchronously into the Thinking state when Companion Intelligence begins
   * generating a real response, binding the lifecycle to conversationId & request identifiers.
   */
  function beginConversationTurn(
    userText: string,
    conversationId: string,
    requestMeta?: { requestId?: string; requestSeq?: number },
  ): void {
    hasInteracted.value = true;
    previousDraftLength = 0;
    keystrokeTimestamps = [];
    typingProgress.value = 0;
    activity.resetInactivity();
    interruptAutonomousAction();

    clearTransientTimers();
    currentSpeech.value = null;
    currentSpeechConversationId = null;
    resetTurnInteractionCounters();

    if (requestMeta?.requestSeq !== undefined) {
      const prevHighest = highestSeenSeqByConversation.get(conversationId) ?? 0;
      if (requestMeta.requestSeq > prevHighest) {
        highestSeenSeqByConversation.set(conversationId, requestMeta.requestSeq);
      }
    }

    inFlightTurnsByConversation.set(conversationId, {
      conversationId,
      requestId: requestMeta?.requestId,
      requestSeq: requestMeta?.requestSeq,
      startedAt: Date.now(),
    });

    recordDiagnosticEvent({
      type: 'USER_MESSAGE',
      text: userText,
      channel: 'text',
      conversationId,
    });

    if (pinnedState.value !== null || !isConversationActive(conversationId)) {
      return;
    }

    emitMicroAnimation('look-at-user');
    dispatchEvent({
      type: 'ASSISTANT_THINKING',
      conversationId,
      requestId: requestMeta?.requestId,
      requestSeq: requestMeta?.requestSeq,
    });
  }

  /**
   * Evaluates a validated AI response payload through the Character Event System & Emotional Continuity.
   * Returns exact before/after mood telemetry for Developer Playground diagnostics.
   */
  function applyOrchestratedResponse(
    payload: CoordinatedCharacterPayload,
  ): CharacterCoordinationResult {
    const moodBefore = mood.value;

    if (
      isStaleRequest(payload.conversationId, {
        requestId: payload.requestId,
        requestSeq: payload.requestSeq,
      })
    ) {
      return {
        moodBefore,
        proposedMood: payload.proposedMood ?? null,
        proposedIntensity: payload.proposedIntensity ?? null,
        decision: 'ignored',
        finalMood: mood.value,
        finalState: state.value,
        triggeredEvent: 'IGNORED_STALE',
        emittedEvents: [],
        note: 'Ignored stale response from superseded request',
      };
    }

    const mappedIntent = mapToCharacterConversationIntent(
      payload.conversationalIntent,
      payload.emotionalTone,
    );

    reactionTimer = clearTimer(reactionTimer);
    lastAssistantMoodResolution = null;
    lastAssistantEmittedEvents = [];

    dispatchEvent({
      type: 'ASSISTANT_RESPONSE',
      text: payload.text,
      conversationId: payload.conversationId,
      requestId: payload.requestId,
      requestSeq: payload.requestSeq,
      mood: payload.proposedMood,
      proposedIntensity: payload.proposedIntensity,
      intent: mappedIntent,
      emotionalTone: payload.emotionalTone,
      emotionalImpact: payload.emotionalImpact,
      reaction: payload.reaction,
      speakingDurationMs: payload.speakingDurationMs,
      channel: payload.channel,
      skipHistoryAppend: true,
      preserveMoodIfUnset: payload.proposedMood === undefined,
    });

    const finalMood = mood.value;
    const finalState = state.value;
    const resolution = lastAssistantMoodResolution as ContextualMoodResolution | null;

    let decision: CoordinationDecision;
    let note: string;

    if (payload.proposedMood === undefined) {
      decision = 'preserved';
      note = `Neutral turn preserved ${finalMood} mood`;
    } else if (!isAutoMoodAllowed()) {
      decision = 'ignored';
      note = `Ignored proposed ${payload.proposedMood} (${
        pinnedMood.value !== null ? 'mood pinned' : 'auto-mood disabled'
      })`;
    } else if (finalMood === payload.proposedMood) {
      decision = 'accepted';
      note = `Accepted proposed ${payload.proposedMood}`;
    } else if (
      finalMood === moodBefore &&
      payload.proposedIntensity !== undefined &&
      payload.proposedIntensity < 0.25
    ) {
      decision = 'preserved';
      note = resolution?.transitionReason ?? `Preserved ${finalMood} (low-intensity ${payload.proposedMood})`;
    } else {
      decision = 'adapted';
      note = resolution?.transitionReason ?? `Continuity adapted ${payload.proposedMood} → ${finalMood}`;
    }

    return {
      moodBefore,
      proposedMood: payload.proposedMood ?? null,
      proposedIntensity: payload.proposedIntensity ?? null,
      decision,
      finalMood,
      finalState,
      triggeredEvent: 'ASSISTANT_RESPONSE',
      emittedEvents:
        lastAssistantEmittedEvents.length > 0
          ? [...lastAssistantEmittedEvents]
          : ['ASSISTANT_RESPONSE'],
      note,
    };
  }

  /**
   * Settles Gramy gently back to passive state when a provider request fails or is cancelled,
   * preserving Mood and Emotional Continuity cleanly.
   */
  function handleConversationInterrupted(
    reason: 'error' | 'cancelled',
    conversationId: string,
    requestMeta?: { requestId?: string; requestSeq?: number },
  ): void {
    if (isStaleRequest(conversationId, requestMeta)) {
      return;
    }

    inFlightTurnsByConversation.delete(conversationId);
    isVoiceThinking = false;
    resetTurnInteractionCounters();

    if (!isConversationActive(conversationId)) {
      return;
    }

    reactionTimer = clearTimer(reactionTimer);
    syncThinkingVisuals(false);
    if (pinnedState.value === null && (state.value === 'thinking' || state.value === 'reacting')) {
      settleToPassiveState();
    }
    if (reason === 'error') {
      emitMicroAnimation('tilt-nod');
    } else {
      emitMicroAnimation('settle-pose');
    }
    lastEventType.value = reason === 'error' ? 'AI_ERROR' : 'AI_CANCELLED';
    lastEventDetail.value = reason === 'error' ? 'awaiting retry' : 'generation cancelled';
    lastEventAt.value = formatEventTime();
  }

  /**
   * Clears in-flight thinking tracking when a request completes for a background or deleted chat.
   */
  function completeBackgroundTurn(
    conversationId: string,
    requestMeta?: { requestId?: string; requestSeq?: number },
  ): void {
    if (isStaleRequest(conversationId, requestMeta)) {
      return;
    }
    inFlightTurnsByConversation.delete(conversationId);
    if (
      isConversationActive(conversationId) &&
      !isVoiceThinking &&
      pinnedState.value === null &&
      state.value === 'thinking'
    ) {
      syncThinkingVisuals(false);
      settleToPassiveState();
    }
  }

  function handleSpeechTypingComplete(speechId: number): void {
    if (currentSpeech.value?.id !== speechId) {
      return;
    }
    const payload = currentSpeech.value;
    if (payload.source === 'voice') {
      return;
    }

    const isThought = payload.kind === 'thought';
    const isBoundary = payload.source === 'boundary';
    const holdDuration = isThought
      ? THOUGHT_HOLD_DURATION_MS
      : isBoundary
        ? BOUNDARY_SPEECH_HOLD_DURATION_MS
        : speechHoldDurationMs;

    speechDismissTimer = clearTimer(speechDismissTimer);
    speechDismissTimer = setTimeout(() => {
      speechDismissTimer = null;
      if (currentSpeech.value?.id !== speechId) {
        return;
      }
      currentSpeech.value = null;

      if (pinnedState.value !== null) {
        return;
      }

      if (!isThought && !isBoundary && state.value === 'speaking') {
        settleToPassiveState();
      }
    }, holdDuration);
  }

  // --- Voice Demo lifecycle hooks (routed through CharacterEvent) ---
  function enterVoiceListening(): void {
    isVoiceThinking = false;
    syncThinkingVisuals(false);
    dispatchEvent({ type: 'VOICE_STARTED' });
  }

  function enterVoiceProcessing(): void {
    isVoiceSessionActive = true;
    isVoiceThinking = true;
    resetTurnInteractionCounters();
    clearTransientTimers();
    dispatchEvent({ type: 'ASSISTANT_THINKING' });
  }

  function startVoiceSpeaking(
    transcript: string,
    replyText: string,
    replyMood: CharacterMood,
    reaction?: ReactionVariant,
    meta?: {
      conversationId?: string;
      intent?: ConversationIntent;
      emotionalTone?: InteractionOutcome;
      emotionalImpact?: number;
    },
  ): number {
    isVoiceSessionActive = true;
    isVoiceThinking = false;
    syncThinkingVisuals(false);
    clearTransientTimers();

    const originConversationId = meta?.conversationId ?? conversations?.ensureActiveConversationId();

    if (transcript.trim()) {
      appendConversationMessage(originConversationId, 'user', transcript.trim(), 'voice');
    }

    dispatchEvent({
      type: 'ASSISTANT_RESPONSE',
      text: replyText,
      conversationId: originConversationId,
      mood: replyMood,
      intent: meta?.intent,
      emotionalTone: meta?.emotionalTone,
      emotionalImpact: meta?.emotionalImpact,
      reaction,
      channel: 'voice',
    });

    return speechCounter;
  }

  function stopSpeaking(): void {
    isVoiceThinking = false;
    syncThinkingVisuals(false);
    clearTransientTimers();
    currentSpeech.value = null;
    speakingSignal.active = false;
    if (pinnedState.value === null && (state.value === 'speaking' || state.value === 'thinking')) {
      setState(isVoiceSessionActive ? 'listening' : 'idle');
    }
  }

  function exitVoiceMode(): void {
    isVoiceThinking = false;
    syncThinkingVisuals(false);
    dispatchEvent({ type: 'VOICE_FINISHED' });
  }

  // --- Developer Playground controls (respect state safety & never spawn conflicting loops) ---
  function setPinnedState(next: CharacterState | null): void {
    if (isDragging.value) {
      return;
    }
    clearTransientTimers();
    interruptAutonomousAction();
    pinnedState.value = next;

    if (next === null) {
      syncThinkingVisuals(false);
      if (currentSpeech.value?.kind === 'thought') {
        currentSpeech.value = null;
      }
      speakingSignal.active = false;
      activity.resumeSleepTimer();
      settleToPassiveState();
      return;
    }

    activity.pauseSleepTimer();
    state.value = next;
    speakingSignal.active = next === 'speaking';
    syncThinkingVisuals(next === 'thinking', true);

    if (next === 'reacting') {
      triggerVisualReaction('joyful-hop');
    } else if (next === 'speaking' && !currentSpeech.value) {
      showSpeechBubble({
        text: 'Testing my voice! Everything sounds nice and cloud-clear.',
        kind: 'speech',
        source: 'text',
        priority: SPEECH_PRIORITY.conversation,
      });
    } else if (next !== 'speaking' && currentSpeech.value?.kind === 'speech') {
      currentSpeech.value = null;
    }
  }

  function setPinnedMood(next: CharacterMood | null): void {
    moodDecayTimer = clearTimer(moodDecayTimer);
    pinnedMood.value = next;
    mood.value = next ?? 'neutral';
    continuityEngine.syncCurrentMood(mood.value);
  }

  function triggerMicroAnimation(type: MicroAnimationType): void {
    activity.resetInactivity();
    emitMicroAnimation(type);
  }

  function triggerAutonomousAction(actionId: AutonomousActionId): void {
    recordDiagnosticEvent({ type: 'AUTONOMOUS_ACTION', actionId });
    executeAutonomousAction(actionId, true);
  }

  function triggerAutonomousThought(): void {
    activity.resetInactivity();
    showThoughtBubble(demoConversationEngine.generateAutonomousThought(mood.value));
  }

  function simulateInactivity(level: 'short' | 'sleep'): void {
    if (isDragging.value || isVoiceSessionActive) {
      return;
    }
    pinnedState.value = null;
    dispatchEvent({ type: 'USER_INACTIVE', level });
  }

  function simulateUserReturn(): void {
    if (isDragging.value || isVoiceSessionActive) {
      return;
    }
    pinnedState.value = null;
    dispatchEvent({ type: 'USER_RETURNED', awayDurationMs: timing.sleepTimeoutMs });
  }

  function simulateShaking(severity: 'prolonged' | 'aggressive'): void {
    if (isDragging.value || isVoiceSessionActive) {
      return;
    }
    hasInteracted.value = true;
    activity.resetInactivity();
    pinnedState.value = null;
    pinnedMood.value = null;
    boundaryController.simulateShaking(severity, mood.value);
  }

  function simulatePetting(severity: 'prolonged' | 'excessive'): void {
    if (isDragging.value || isVoiceSessionActive) {
      return;
    }
    hasInteracted.value = true;
    activity.resetInactivity();
    pinnedState.value = null;
    pinnedMood.value = null;
    boundaryController.simulatePetting(severity, mood.value);
  }

  function resetInteractionTolerance(): void {
    boundaryController.resetTolerance();
    if (
      pinnedMood.value === null &&
      (mood.value === 'uncomfortable' || mood.value === 'annoyed' || mood.value === 'upset')
    ) {
      setMood('neutral');
      emitMicroAnimation('recover-sigh');
    }
    if (currentSpeech.value?.source === 'boundary') {
      speechDismissTimer = clearTimer(speechDismissTimer);
      currentSpeech.value = null;
    }
    lastEventType.value = 'TOLERANCE_RESET';
    lastEventDetail.value = '100% comfort';
    lastEventAt.value = formatEventTime();
  }

  function simulatePositiveInteraction(): void {
    if (isDragging.value || isVoiceSessionActive) {
      return;
    }
    hasInteracted.value = true;
    activity.resetInactivity();
    pinnedMood.value = null;

    continuityEngine.recordInteraction({
      type: 'positive-sim',
      label: 'Warm affection',
      intensity: 0.72,
      outcome: 'positive',
      moodImpact: 'happy',
    });

    const resolved = applyContextualMood({
      candidateMood: 'happy',
      source: 'petting',
      baseDecayMs: 5200,
    });

    if (resolved?.softenedFromPositive) {
      triggerVisualReaction('gentle-sigh');
    } else {
      triggerVisualReaction('pet-nuzzle');
    }

    lastEventType.value = 'SIM_POSITIVE';
    lastEventDetail.value = resolved ? `→ ${resolved.mood}` : 'warm affection';
    lastEventAt.value = formatEventTime();
  }

  function simulateNegativeInteraction(): void {
    if (isDragging.value || isVoiceSessionActive) {
      return;
    }
    hasInteracted.value = true;
    activity.resetInactivity();
    pinnedMood.value = null;

    continuityEngine.recordInteraction({
      type: 'negative-sim',
      label: 'Rough interaction',
      intensity: 0.82,
      outcome: 'negative',
      moodImpact: 'annoyed',
    });

    const ctx = continuityEngine.getContext();
    const targetMood: CharacterMood = ctx.negativeExperience >= 55 ? 'annoyed' : 'uncomfortable';
    applyContextualMood({
      candidateMood: targetMood,
      source: 'boundary',
      baseDecayMs: 6200,
      isImmediateReaction: true,
    });

    triggerVisualReaction(targetMood === 'annoyed' ? 'annoyed-huff' : 'boundary-recoil');
    lastEventType.value = 'SIM_NEGATIVE';
    lastEventDetail.value = `→ ${targetMood}`;
    lastEventAt.value = formatEventTime();
  }

  function adjustComfort(delta: number): void {
    continuityEngine.adjustComfort(delta);
    const ctx = continuityEngine.getContext();
    if (pinnedMood.value === null && !isProtectedState()) {
      if (delta < 0 && ctx.comfort <= 36) {
        setMood(ctx.comfort <= 24 ? 'annoyed' : 'uncomfortable', 5600);
        emitMicroAnimation('pull-away');
      } else if (delta > 0 && ctx.comfort >= 78 && ctx.negativeExperience <= 18) {
        setMood('happy', 4600);
        emitMicroAnimation('recover-sigh');
      } else if (delta > 0 && (mood.value === 'annoyed' || mood.value === 'upset') && ctx.comfort >= 48) {
        setMood('uncomfortable', 4200);
        emitMicroAnimation('recover-sigh');
      }
    }
    lastEventType.value = 'COMFORT_ADJUST';
    lastEventDetail.value = `${delta > 0 ? '+' : ''}${delta} (${ctx.comfort}%)`;
    lastEventAt.value = formatEventTime();
  }

  function triggerEmotionalRecovery(): void {
    const result = continuityEngine.triggerManualRecovery();
    if (!result.suggestedMood && pinnedMood.value === null && !isProtectedState()) {
      emitMicroAnimation('recover-sigh');
    }
    lastEventType.value = 'EMOTIONAL_RECOVERY';
    lastEventDetail.value = result.reason ?? 'comfort eased';
    lastEventAt.value = formatEventTime();
  }

  function resetEmotionalContext(): void {
    continuityEngine.resetContext();
    moodDecayTimer = clearTimer(moodDecayTimer);
    if (pinnedMood.value === null) {
      mood.value = 'neutral';
    }
    emitMicroAnimation('settle-pose');
    lastEventType.value = 'CONTEXT_RESET';
    lastEventDetail.value = 'calm baseline';
    lastEventAt.value = formatEventTime();
  }

  function resetPosition(): void {
    dragPhysics.isDragging = false;
    dragPhysics.isPressed = false;
    dragPhysics.targetX = 0;
    dragPhysics.targetY = 0;
    dragPhysics.velocityX = 0;
    dragPhysics.velocityY = 0;
    dragPhysics.pressAmount = 0;
    isDragging.value = false;
    if (activeInteraction.value === 'drag') {
      activeInteraction.value = 'none';
    }
  }

  function resetToDefault(): void {
    clearTransientTimers();
    clearInFlightReplyTimers();
    inFlightTurnsByConversation.clear();
    highestSeenSeqByConversation.clear();
    isVoiceThinking = false;
    isDragBoundaryTrackingActive = false;
    resetTurnInteractionCounters();
    syncThinkingVisuals(false);
    interruptAutonomousAction();
    boundaryController.resetTolerance();
    continuityEngine.resetContext();
    moodDecayTimer = clearTimer(moodDecayTimer);
    pinnedState.value = null;
    pinnedMood.value = null;
    currentSpeech.value = null;
    currentSpeechConversationId = null;
    speakingSignal.active = false;
    activeInteraction.value = 'none';
    consecutiveTaps = 0;
    resetPosition();
    state.value = 'idle';
    mood.value = 'neutral';
    activity.resumeSleepTimer();
    emitMicroAnimation('settle-pose');
    lastEventType.value = 'RESET';
    lastEventDetail.value = 'default idle';
    lastEventAt.value = formatEventTime();
  }

  const statusMeta = computed<CharacterStatusMeta>(() => CHARACTER_STATUS_MAP[state.value]);
  const moodMeta = computed<CharacterMoodMeta>(() => CHARACTER_MOOD_MAP[mood.value]);
  const conversationPhase = computed<ConversationBehavioralContext>(() => {
    if (state.value === 'thinking' || isVoiceThinking) {
      return 'thinking';
    }
    if (state.value === 'speaking') {
      return 'responding';
    }
    return 'idle';
  });
  const avoidPointer = computed<boolean>(() => {
    void boundaryTick.value;
    void continuityTick.value;
    return (
      boundaryController.shouldAvoidPointer() ||
      continuityEngine.getContext().comfort <= 34
    );
  });

  const diagnostics = computed<CharacterDiagnostics>(() => {
    void boundaryTick.value;
    void continuityTick.value;
    return {
      state: state.value,
      mood: mood.value,
      conversationPhase: conversationPhase.value,
      thinkingBubblesVisible: thinkingBubblesVisible.value,
      lastEventType: lastEventType.value,
      lastEventDetail: lastEventDetail.value,
      lastEventAt: lastEventAt.value,
      currentAutonomousAction: currentAutonomousAction.value
        ? AUTONOMOUS_BEHAVIORS[currentAutonomousAction.value]?.label ?? currentAutonomousAction.value
        : null,
      activeInteraction: activeInteraction.value,
      personalityName: personality.value.name,
      boundaries: boundaryController.getDiagnostics(),
      continuity: continuityEngine.getDiagnostics(),
    };
  });

  if (getCurrentInstance()) {
    onMounted(() => {
      scheduleNextAutonomousBehavior();
      scheduleNextAutonomousThought();
    });

    onUnmounted(() => {
      clearTransientTimers();
      clearInFlightReplyTimers();
      clearAutonomousTimers();
      syncThinkingVisuals(false);
      boundaryController.dispose();
      continuityEngine.dispose();
      moodDecayTimer = clearTimer(moodDecayTimer);
    });
  }

  return {
    state: readonly(state),
    mood: readonly(mood),
    personality: readonly(personality),
    statusMeta,
    moodMeta,
    diagnostics,
    currentSpeech: readonly(currentSpeech),
    reactionVariant: readonly(reactionVariant),
    reactionNonce: readonly(reactionNonce),
    microSignal: readonly(microSignal),
    typingProgress: readonly(typingProgress),
    hasInteracted: readonly(hasInteracted),
    isDragging: readonly(isDragging),
    avoidPointer,
    activeInteraction: readonly(activeInteraction),
    currentAutonomousAction: readonly(currentAutonomousAction),
    thinkingBubblesVisible: readonly(thinkingBubblesVisible),
    conversationPhase,
    pinnedState: readonly(pinnedState),
    pinnedMood: readonly(pinnedMood),
    animationIntensity,
    idleAnimationsEnabled,
    interactionSensitivity,
    prefersReducedMotion: activity.prefersReducedMotion,
    isDocumentHidden: activity.isDocumentHidden,
    pointer: activity.pointer,
    dragPhysics,
    speakingSignal,
    dispatchEvent,
    triggerReaction,
    handlePressChange,
    handleHoldChange,
    handlePet,
    handlePoke,
    handleDoubleTap,
    handleDragStart,
    handleDragMove,
    handleDragEnd,
    handleCursorNearFace,
    handleInputFocus,
    handleInputTyping,
    handleInputBlur,
    submitMessage,
    handleSpeechTypingComplete,
    wakeUp,
    getEmotionalSnapshot,
    setPersonalityProfile,
    beginConversationTurn,
    applyOrchestratedResponse,
    handleConversationInterrupted,
    completeBackgroundTurn,
    enterVoiceListening,
    enterVoiceProcessing,
    startVoiceSpeaking,
    stopSpeaking,
    exitVoiceMode,
    setPinnedState,
    setPinnedMood,
    triggerMicroAnimation,
    triggerAutonomousAction,
    triggerAutonomousThought,
    simulateInactivity,
    simulateUserReturn,
    simulateShaking,
    simulatePetting,
    resetInteractionTolerance,
    simulatePositiveInteraction,
    simulateNegativeInteraction,
    adjustComfort,
    triggerEmotionalRecovery,
    resetEmotionalContext,
    resetPosition,
    resetToDefault,
  };
}
