import type {
  CharacterMood,
  CharacterState,
  MicroAnimationType,
  ReactionVariant,
} from './character';

/**
 * Configurable weighted personality traits (0..1).
 * Personality shapes behavior selection and reaction style without replacing Mood or State.
 */
export interface PersonalityTraits {
  curious: number;
  friendly: number;
  playful: number;
  calm: number;
}

export interface PersonalityProfile {
  id: string;
  name: string;
  traits: PersonalityTraits;
}

export type AutonomousActionId =
  | 'look-left'
  | 'look-right'
  | 'look-up'
  | 'soft-blink'
  | 'gentle-sway'
  | 'stretch'
  | 'happy-bounce'
  | 'look-at-user'
  | 'become-sleepy'
  | 'settle-neutral';

export interface AutonomousBehaviorDefinition {
  id: AutonomousActionId;
  label: string;
  state: CharacterState;
  mood?: CharacterMood;
  moodDecayMs?: number;
  durationMs: number;
  cooldownMs: number;
  micro?: MicroAnimationType;
  reaction?: ReactionVariant;
  baseWeight: number;
  traitWeights: Partial<Record<keyof PersonalityTraits, number>>;
  allowedStates: CharacterState[];
  /** Suitable when the user has been quiet for a short moment */
  preferredInShortInactivity?: boolean;
}

export interface AutonomousTimingConfig {
  minIntervalMs: number;
  maxIntervalMs: number;
  shortInactivityMs: number;
  sleepTimeoutMs: number;
  thoughtMinMs: number;
  thoughtMaxMs: number;
}

export type ActiveInteractionType = 'none' | 'hold' | 'pet' | 'drag';

export type ConversationBehavioralContext = 'idle' | 'thinking' | 'responding';

export type ConversationIntent =
  | 'greeting'
  | 'positive'
  | 'question'
  | 'supportive'
  | 'casual';

export type InteractionOutcome = 'positive' | 'neutral' | 'negative';

export type EmotionalRecoveryState = 'stable' | 'recovering' | 'soothing' | 'reserved';

export interface InteractionRecord {
  id: number;
  type: string;
  label: string;
  timestamp: number;
  /** Normalized interaction intensity (0..1) */
  intensity: number;
  outcome: InteractionOutcome;
  moodImpact?: CharacterMood;
}

export interface EmotionalContext {
  currentMood: CharacterMood;
  /** Temporary comfort level (0..100, calm baseline ~72) */
  comfort: number;
  /** Accumulated recent positive warmth (0..100) */
  positiveExperience: number;
  /** Accumulated recent discomfort / friction (0..100) */
  negativeExperience: number;
  lastInteractionAt: number | null;
  lastEmotionalEventAt: number | null;
  recentInteractions: InteractionRecord[];
}

export interface EmotionalTransitionInfo {
  fromMood: CharacterMood;
  toMood: CharacterMood;
  reason: string;
  at: number;
}

export interface EmotionalContinuityDiagnostics {
  comfort: number;
  positiveExperience: number;
  negativeExperience: number;
  recentRecordCount: number;
  recentInteractions: InteractionRecord[];
  lastInteractionLabel: string | null;
  lastEmotionalEventLabel: string | null;
  recoveryStatus: EmotionalRecoveryState;
  activeTransition: string | null;
}

export interface ConversationReply {
  intent: ConversationIntent;
  text: string;
  suggestedMood: CharacterMood;
  emotionalTone: InteractionOutcome;
  /** Normalized emotional influence (0..1) suggested to the Character Engine */
  emotionalImpact: number;
  reaction?: ReactionVariant;
  speakingDurationMs: number;
}

// --- Interaction Boundaries & Tolerance System ---

export type BoundaryInteractionType = 'shaking' | 'petting';

export type InteractionIntensity = 'normal' | 'prolonged' | 'excessive';

export type InteractionStage =
  | 'idle'
  | 'stage-1'
  | 'stage-2-warning'
  | 'stage-3-excessive'
  | 'recovering';

export type BoundaryReactionPhase =
  | 'during-stage-1'
  | 'during-stage-2'
  | 'during-stage-3'
  | 'release'
  | 'recovery';

export interface InteractionSession {
  type: BoundaryInteractionType;
  startedAt: number;
  lastActivityAt: number;
  durationMs: number;
  intensity: InteractionIntensity;
  stage: InteractionStage;
  accumulatedStress: number;
  directionChanges: number;
  contactCount: number;
  warningShown: boolean;
  excessiveTriggered: boolean;
}

export interface BoundaryReactionDefinition {
  id: string;
  compatibleTypes: BoundaryInteractionType[];
  phase: BoundaryReactionPhase;
  mood: CharacterMood;
  minIntensity: InteractionIntensity;
  maxIntensity?: InteractionIntensity;
  speech?: string;
  /** Probability (0..1) of displaying speech when defined, keeping speech sparing */
  speechProbability?: number;
  reaction?: ReactionVariant;
  micro?: MicroAnimationType;
  moodDecayMs: number;
  cooldownMs: number;
  weight: number;
}

export interface BoundaryReactionOutcome {
  id: string;
  interactionType: BoundaryInteractionType;
  phase: BoundaryReactionPhase;
  stage: InteractionStage;
  intensity: InteractionIntensity;
  mood: CharacterMood;
  moodDecayMs: number;
  speech?: string;
  reaction?: ReactionVariant;
  micro?: MicroAnimationType;
  shouldAvoidPointer?: boolean;
  refusesPetting?: boolean;
}

export interface BoundaryDiagnostics {
  interactionType: BoundaryInteractionType | 'none';
  durationMs: number;
  intensity: InteractionIntensity;
  accumulatedStress: number;
  tolerancePercent: number;
  stage: InteractionStage;
  warningShown: boolean;
  lastReactionId: string | null;
  recoveryStatus: 'ready' | 'recovering' | 'cooling-down';
  pettingRefused: boolean;
}

/**
 * Unified typed Character Event System.
 * All user interactions, conversation steps, voice lifecycle, inactivity,
 * boundary transitions, and autonomous actions flow through this union.
 */
export type CharacterEvent =
  | { type: 'USER_TAP'; consecutiveCount?: number }
  | { type: 'USER_DOUBLE_TAP' }
  | { type: 'USER_HOLD'; active?: boolean }
  | { type: 'USER_PET'; intensity?: number }
  | { type: 'USER_POKE' }
  | { type: 'USER_DRAG_START' }
  | { type: 'USER_DRAG_END'; releaseVx?: number; releaseVy?: number; cancelled?: boolean }
  | { type: 'USER_MESSAGE'; text: string; channel?: 'text' | 'voice'; conversationId?: string }
  | { type: 'ASSISTANT_THINKING'; conversationId?: string; requestId?: string; requestSeq?: number }
  | {
      type: 'ASSISTANT_RESPONSE';
      text: string;
      conversationId?: string;
      requestId?: string;
      requestSeq?: number;
      mood?: CharacterMood;
      proposedIntensity?: number;
      intent?: ConversationIntent;
      emotionalTone?: InteractionOutcome;
      emotionalImpact?: number;
      reaction?: ReactionVariant;
      speakingDurationMs?: number;
      channel?: 'text' | 'voice';
      /** When true, Conversation Orchestrator already persisted the assistant message */
      skipHistoryAppend?: boolean;
      /** When true and mood is omitted, preserve current Mood without forcing a shift */
      preserveMoodIfUnset?: boolean;
    }
  | { type: 'VOICE_STARTED' }
  | { type: 'VOICE_FINISHED' }
  | { type: 'USER_INACTIVE'; level?: 'short' | 'sleep' }
  | { type: 'USER_RETURNED'; awayDurationMs?: number }
  | { type: 'AUTONOMOUS_ACTION'; actionId: AutonomousActionId }
  | { type: 'CURSOR_NEAR_FACE' }
  | { type: 'BOUNDARY_REACTION'; outcome: BoundaryReactionOutcome }
  | { type: 'BOUNDARY_RECOVERED' }
  | { type: 'EMOTIONAL_RECOVERY'; nextMood: CharacterMood; reason: string };

export enum BehaviorPriority {
  Idle = 1,
  Autonomous = 2,
  Interaction = 3,
  Conversation = 4,
  Protected = 5,
}

export interface BehaviorDecision {
  state?: CharacterState;
  mood?: CharacterMood;
  moodDecayMs?: number;
  reaction?: ReactionVariant;
  micro?: MicroAnimationType;
  durationMs?: number;
  priority: BehaviorPriority;
}

export interface CharacterDiagnostics {
  state: CharacterState;
  mood: CharacterMood;
  conversationPhase?: ConversationBehavioralContext;
  thinkingBubblesVisible?: boolean;
  lastEventType: string;
  lastEventDetail: string;
  lastEventAt: string;
  currentAutonomousAction: string | null;
  activeInteraction: ActiveInteractionType;
  personalityName: string;
  boundaries: BoundaryDiagnostics;
  continuity: EmotionalContinuityDiagnostics;
}
