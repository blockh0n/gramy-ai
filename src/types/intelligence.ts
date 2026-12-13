import type { CharacterMood, CharacterState, ReactionVariant } from './character';
import type {
  EmotionalRecoveryState,
  InteractionOutcome,
  InteractionRecord,
  InteractionStage,
  PersonalityProfile,
  PersonalityTraits,
} from './companion';
import type { ResponseLength, ResponseStyle } from './settings';
import type {
  BackendProviderId,
  CloudflareDiagnosticProbeMode,
  CloudflareDiagnosticsSnapshot,
  CompanionRequestDiagnostics,
  ProviderDescriptor,
} from '../../shared/companionApi';
import type {
  ConversationalIntentCategory,
  NormalizedCompanionResponse,
  StructuredConversationalIntent,
  StructuredEmotionalIntent,
} from '../../shared/companionResponseContract';
import type { ContextMonitoringSnapshot } from '../../shared/contextMonitoring';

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
  | 'INVALID_REQUEST'
  | 'INVALID_RESPONSE'
  | 'EMPTY_RESPONSE'
  | 'TIMEOUT'
  | 'RATE_LIMIT'
  | 'CANCELLED'
  | 'INVALID_CONFIG'
  | 'MESSAGE_LENGTH_EXCEEDED'
  | 'TOKEN_QUOTA_EXCEEDED'
  | 'SESSION_REQUIRED'
  | 'ENTITLEMENT_UNAVAILABLE';

export type MockFaultMode =
  | 'none'
  | 'network'
  | 'provider'
  | 'invalid-json'
  | 'empty'
  | 'timeout'
  | 'rate-limit';

export type ConversationalIntentType = ConversationalIntentCategory;

export type ResponseValidationStatus = 'idle' | 'valid' | 'sanitized' | 'invalid';

export type CoordinationDecision =
  | 'accepted'
  | 'adapted'
  | 'preserved'
  | 'ignored'
  | 'skipped';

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

export type ProposedEmotionalIntent = StructuredEmotionalIntent;

/**
 * Structured AI response contract returned by any AIProvider implementation.
 * Emotional intent is strictly a proposal evaluated by the Character Engine.
 */
export type CompanionAIResponse = NormalizedCompanionResponse;

export interface ValidatedCompanionAIResponse {
  message: string;
  emotionalIntent: ProposedEmotionalIntent | null;
  conversationalIntent: ConversationalIntentType;
  conversationalIntentReason?: string;
  normalizedResponse: NormalizedCompanionResponse;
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

export interface CharacterBoundarySnapshot {
  tolerancePercent: number;
  accumulatedStress: number;
  stage: InteractionStage;
  pettingRefused: boolean;
  recoveryStatus: 'ready' | 'recovering' | 'cooling-down';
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
  interactionBoundaries?: CharacterBoundarySnapshot;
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

export interface ContextLayerMetrics {
  identityChars: number;
  emotionalContextChars: number;
  conversationChars: number;
  userContextChars: number;
  totalPromptChars: number;
  includedMessageCount: number;
  totalConversationMessages: number;
  windowLimit: number;
  layerTokens?: {
    characterIdentity: number;
    emotionalContext: number;
    currentConversation: number;
    userContext: number;
    totalEstimatedInput: number;
  };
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
  contextMetrics: ContextLayerMetrics;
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
  requestId?: string;
  requestSeq?: number;
  channel: 'text' | 'voice';
  proposedMood?: CharacterMood;
  proposedIntensity?: number;
  proposedReason?: string;
  emotionalTone: InteractionOutcome;
  emotionalImpact: number;
  reaction?: ReactionVariant;
  speakingDurationMs: number;
  conversationalIntent: ConversationalIntentType;
  conversationalIntentDetail?: StructuredConversationalIntent;
  applyToCharacter: boolean;
  skipReason?: string;
}

export interface CharacterCoordinationResult {
  moodBefore: CharacterMood;
  proposedMood: CharacterMood | null;
  proposedIntensity: number | null;
  decision: CoordinationDecision;
  finalMood: CharacterMood;
  finalState: CharacterState;
  triggeredEvent: string;
  emittedEvents: string[];
  note: string;
}

export interface FailedConversationRequest {
  requestId: string;
  conversationId: string;
  userMessage: string;
  userMessageId?: string;
  channel: 'text' | 'voice';
  errorCode: AIErrorCode;
  errorMessage: string;
  retryable: boolean;
  timestamp: number;
}

export interface BackendHealthSnapshot {
  reachable: boolean;
  checking: boolean;
  apiVersion: string | null;
  healthStatus: 'ok' | 'degraded' | 'unreachable' | 'unknown';
  activeProvider: string | null;
  providerMode: AIProviderMode | null;
  model: string | null;
  activeModelId: string | null;
  modelDisplayName: string | null;
  thinkingLevel: string | null;
  configured: boolean;
  configurationStatus: AIProviderConnectionStatus;
  configurationNote: string;
  checkedAt: number | null;
}

export interface ProviderUsageDiagnostics {
  provider: string | null;
  model: string;
  thinkingLevel: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  thinkingTokens: number | null;
  totalTokens: number | null;
  durationMs: number | null;
  providerStatus: number | null;
}

export interface ProviderCatalogState {
  activeProvider: BackendProviderId | null;
  startupProvider: BackendProviderId | null;
  activeModelId: string | null;
  activeApiModelId: string | null;
  activeModelDisplayName: string | null;
  startupModelId: string | null;
  providers: ProviderDescriptor[];
  runtimeSwitchingEnabled: boolean;
  loading: boolean;
  switchingTo: BackendProviderId | null;
  switchingModelId: string | null;
  statusNotice: string | null;
  error: string | null;
}

export interface CloudflareDiagnosticsState {
  snapshot: CloudflareDiagnosticsSnapshot | null;
  loading: boolean;
  runningMode: CloudflareDiagnosticProbeMode | null;
  error: string | null;
}

export interface CompanionIntelligenceDiagnostics {
  // Backend Status
  backend: BackendHealthSnapshot;
  providerCatalog: ProviderCatalogState;
  cloudflareDiagnostics: CloudflareDiagnosticsState;
  // AI Configuration
  activeProvider: string;
  activeModel: string;
  thinkingLevel: string | null;
  providerMode: AIProviderMode;
  connectionStatus: AIProviderConnectionStatus;
  configurationNote: string | null;
  // Context Diagnostics
  personalityProfile: string;
  activeConversationId: string | null;
  lastRequestConversationId: string | null;
  contextMessageCount: number;
  totalConversationMessages: number;
  contextWindowSize: number;
  contextMetrics: ContextLayerMetrics | null;
  // AI Response Diagnostics (normalized, never raw provider internals)
  lastNormalizedResponse: NormalizedCompanionResponse | null;
  lastParsedMessage: string | null;
  lastConversationalIntent: ConversationalIntentType | null;
  lastConversationalIntentReason: string | null;
  // Generation & Request Diagnostics
  currentRequestId: string | null;
  status: ConversationStatus;
  lastDurationMs: number | null;
  lastResponseStatus: number | null;
  lastUsage: ProviderUsageDiagnostics | null;
  lastRequestDiagnostics: CompanionRequestDiagnostics | null;
  currentContextOverview: ContextMonitoringSnapshot | null;
  activeConversationMonitoring: ContextMonitoringSnapshot | null;
  latestRequestMonitoring: ContextMonitoringSnapshot | null;
  lastErrorCode: AIErrorCode | null;
  validationStatus: ResponseValidationStatus;
  validationNotes: string[];
  lastError: string | null;
  // Character Coordination Diagnostics
  moodBeforeResponse: CharacterMood | null;
  proposedEmotionalIntent: string | null;
  coordinationDecision: CoordinationDecision | null;
  finalMoodAfterEvaluation: CharacterMood | null;
  finalStateAfterEvaluation: CharacterState | null;
  triggeredCharacterEvent: string | null;
  emittedCharacterEvents: string[];
  coordinationNote: string | null;
}
