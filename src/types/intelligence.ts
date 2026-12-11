import type { CharacterMood, CharacterState, ReactionVariant } from './character';
import type {
  EmotionalRecoveryState,
  InteractionOutcome,
  InteractionRecord,
  PersonalityProfile,
  PersonalityTraits,
} from './companion';
import type { ResponseLength, ResponseStyle } from './settings';

export type ConversationStatus =
  | 'idle'
  | 'preparing'
  | 'generating'
  | 'completed'
  | 'error'
  | 'cancelled';

export type AIProviderMode = 'mock' | 'real';

export type AIProviderConnectionStatus = 'ready' | 'unconfigured' | 'error';

export type AIErrorCode =
  | 'NETWORK_ERROR'
  | 'PROVIDER_ERROR'
  | 'INVALID_RESPONSE'
  | 'EMPTY_RESPONSE'
  | 'TIMEOUT'
  | 'RATE_LIMIT'
  | 'CANCELLED'
  | 'INVALID_CONFIG';

export type MockFaultMode =
  | 'none'
  | 'network'
  | 'provider'
  | 'invalid-json'
  | 'empty'
  | 'timeout'
  | 'rate-limit';

export type ConversationalIntentType =
  | 'answer'
  | 'question'
  | 'support'
  | 'joke'
  | 'reaction'
  | 'suggestion';

export type ResponseValidationStatus = 'idle' | 'valid' | 'sanitized' | 'invalid';

export class CompanionAIError extends Error {
  readonly code: AIErrorCode;
  readonly retryable: boolean;

  constructor(code: AIErrorCode, message: string, retryable = true, cause?: unknown) {
    super(message);
    this.name = 'CompanionAIError';
    this.code = code;
    this.retryable = retryable;
    if (cause !== undefined) {
      (this as { cause?: unknown }).cause = cause;
    }
  }
}

export interface ProposedEmotionalIntent {
  mood?: CharacterMood;
  /** Normalized proposed intensity (0..1) */
  intensity?: number;
  reason?: string;
}

/**
 * Structured AI response contract returned by any AIProvider implementation.
 * Emotional intent is strictly a proposal evaluated by the Character Engine.
 */
export interface CompanionAIResponse {
  message: string;
  emotionalIntent?: ProposedEmotionalIntent;
  conversationalIntent?: {
    type: ConversationalIntentType;
  };
}

export interface ValidatedCompanionAIResponse {
  message: string;
  emotionalIntent: ProposedEmotionalIntent | null;
  conversationalIntent: ConversationalIntentType;
  validationStatus: Exclude<ResponseValidationStatus, 'idle' | 'invalid'>;
  validationNotes: string[];
}

// --- 4-Layer Context Model ---

export interface CharacterIdentityContext {
  characterName: string;
  personality: PersonalityProfile;
  dominantTrait: keyof PersonalityTraits;
  responseStyle: ResponseStyle;
  responseLength: ResponseLength;
}

export interface CharacterEmotionalSnapshot {
  currentMood: CharacterMood;
  currentState: CharacterState;
  comfort: number;
  positiveExperience: number;
  negativeExperience: number;
  /** Normalized intensity of current emotional state (0..1) */
  emotionalIntensity: number;
  recoveryStatus: EmotionalRecoveryState;
  recentInteractions: readonly InteractionRecord[];
}

export interface ContextMessageItem {
  role: 'user' | 'assistant';
  content: string;
  createdAt: number;
}

export interface ConversationWindowContext {
  conversationId: string;
  totalMessageCount: number;
  windowLimit: number;
  messages: ContextMessageItem[];
  summary?: string;
  currentTopic?: string;
}

export interface UserRuntimeContext {
  language: string;
  responseStyle: ResponseStyle;
  responseLength: ResponseLength;
  channel: 'text' | 'voice';
}

export interface GenerationConfig {
  maxHistoryMessages: number;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
}

export interface CompanionAIRequest {
  requestId: string;
  conversationId: string;
  userMessage: string;
  systemPrompt: string;
  identity: CharacterIdentityContext;
  emotionalSnapshot: CharacterEmotionalSnapshot;
  conversationContext: ConversationWindowContext;
  userContext: UserRuntimeContext;
  model: string;
  generationConfig: GenerationConfig;
}

export interface GenerationOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Streaming hook reserved for real streaming providers without fake client simulation */
  onChunk?: (chunk: string) => void;
}

export interface AIProvider {
  readonly id: string;
  readonly name: string;
  readonly mode: AIProviderMode;
  readonly model: string;
  readonly connectionStatus: AIProviderConnectionStatus;
  readonly supportsStreaming: boolean;
  readonly configurationNote?: string;
  generateResponse(
    request: CompanionAIRequest,
    options?: GenerationOptions,
  ): Promise<unknown>;
}

export interface CoordinatedCharacterPayload {
  text: string;
  conversationId: string;
  channel: 'text' | 'voice';
  proposedMood?: CharacterMood;
  emotionalTone: InteractionOutcome;
  emotionalImpact: number;
  reaction?: ReactionVariant;
  speakingDurationMs: number;
  conversationalIntent: ConversationalIntentType;
  applyToCharacter: boolean;
  skipReason?: string;
}

export interface CharacterCoordinationResult {
  moodBefore: CharacterMood;
  proposedMood: CharacterMood | null;
  finalMood: CharacterMood;
  triggeredEvent: string;
  note: string;
}

export interface FailedConversationRequest {
  requestId: string;
  conversationId: string;
  userMessage: string;
  channel: 'text' | 'voice';
  errorCode: AIErrorCode;
  errorMessage: string;
  retryable: boolean;
  timestamp: number;
}

export interface CompanionIntelligenceDiagnostics {
  // AI Configuration
  activeProvider: string;
  activeModel: string;
  providerMode: AIProviderMode;
  connectionStatus: AIProviderConnectionStatus;
  configurationNote: string | null;
  // Conversation Diagnostics
  activeConversationId: string | null;
  contextMessageCount: number;
  totalConversationMessages: number;
  contextWindowSize: number;
  // Generation Diagnostics
  currentRequestId: string | null;
  status: ConversationStatus;
  lastDurationMs: number | null;
  validationStatus: ResponseValidationStatus;
  validationNotes: string[];
  lastError: string | null;
  // Character Coordination
  moodBeforeResponse: CharacterMood | null;
  proposedEmotionalIntent: string | null;
  finalMoodAfterEvaluation: CharacterMood | null;
  triggeredCharacterEvent: string | null;
  coordinationNote: string | null;
}
