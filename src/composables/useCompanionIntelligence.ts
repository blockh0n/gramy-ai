import {
  computed,
  onMounted,
  onUnmounted,
  readonly,
  ref,
  type ComputedRef,
  type DeepReadonly,
  type Ref,
} from 'vue';
import type { CharacterMood, CharacterState } from '@/types/character';
import type { AppSettings } from '@/types/settings';
import type { NormalizedCompanionResponse } from '../../shared/companionResponseContract';
import {
  CompanionAIError,
  type AIErrorCode,
  type AIProvider,
  type AIProviderMode,
  type BackendHealthSnapshot,
  type CompanionIntelligenceDiagnostics,
  type ContextLayerMetrics,
  type ConversationalIntentType,
  type ConversationStatus,
  type CoordinationDecision,
  type FailedConversationRequest,
  type MockFaultMode,
  type ResponseValidationStatus,
} from '@/types/intelligence';
import type { ConversationWorkspaceController } from './useConversations';
import type { CharacterController } from './useCharacter';
import {
  DEFAULT_CONTEXT_WINDOW_SIZE,
  buildCompanionAIRequest,
} from '@/intelligence/contextBuilder';
import { parseAndValidateAIResponse } from '@/intelligence/responseParser';
import { buildCoordinatedPayload } from '@/intelligence/responseCoordinator';
import { MockCompanionAIProvider } from '@/intelligence/providers/mockProvider';
import { BackendProxyAIProvider } from '@/intelligence/providers/aiProvider';

export interface CompanionIntelligenceOptions {
  conversations: ConversationWorkspaceController;
  character: CharacterController;
  settings: AppSettings;
  initialContextWindowSize?: number;
  realProxyEndpointUrl?: string;
  /** Optional provider overrides used by automated tests without changing production behavior */
  providers?: {
    mock?: AIProvider;
    real?: AIProvider;
  };
}

export interface CompanionIntelligenceController {
  status: DeepReadonly<Ref<ConversationStatus>>;
  isGenerating: ComputedRef<boolean>;
  generatingConversationId: DeepReadonly<Ref<string | null>>;
  providerMode: DeepReadonly<Ref<AIProviderMode>>;
  contextWindowSize: DeepReadonly<Ref<number>>;
  mockFaultMode: DeepReadonly<Ref<MockFaultMode>>;
  activeFailedRequest: ComputedRef<FailedConversationRequest | null>;
  diagnostics: ComputedRef<CompanionIntelligenceDiagnostics>;
  sendMessage: (
    rawMessage: string,
    options?: { conversationId?: string; channel?: 'text' | 'voice' },
  ) => Promise<void>;
  retryFailedMessage: (conversationId?: string) => Promise<void>;
  cancelGeneration: () => void;
  dismissError: (conversationId?: string) => void;
  setProviderMode: (mode: AIProviderMode) => void;
  setContextWindowSize: (size: number) => void;
  setMockFaultMode: (mode: MockFaultMode) => void;
  refreshBackendHealth: () => Promise<void>;
}

/**
 * Companion Intelligence v2 — Unified Conversation Orchestrator.
 *
 * Single owner of the AI conversation pipeline:
 * validate input -> resolve active conversation -> build 4-layer context ->
 * call active AIProvider -> parse & validate response -> save to originating chat ->
 * coordinate emotional intent & behavior with Character Engine.
 */
export function useCompanionIntelligence(
  options: CompanionIntelligenceOptions,
): CompanionIntelligenceController {
  const { conversations, character, settings } = options;

  const defaultMockProvider = new MockCompanionAIProvider();
  const defaultRealProvider = new BackendProxyAIProvider({
    endpointUrl: options.realProxyEndpointUrl,
  });

  const mockProvider: AIProvider = options.providers?.mock ?? defaultMockProvider;
  const realProvider: AIProvider = options.providers?.real ?? defaultRealProvider;

  const providerMode = ref<AIProviderMode>('mock');
  const mockFaultMode = ref<MockFaultMode>('none');
  const contextWindowSize = ref<number>(
    options.initialContextWindowSize ?? DEFAULT_CONTEXT_WINDOW_SIZE,
  );

  const status = ref<ConversationStatus>('idle');
  const generatingConversationId = ref<string | null>(null);
  const currentRequestId = ref<string | null>(null);
  const lastRequestConversationId = ref<string | null>(null);
  const lastDurationMs = ref<number | null>(null);
  const lastResponseStatus = ref<number | null>(null);
  const lastErrorCode = ref<AIErrorCode | null>(null);
  const lastContextMessageCount = ref<number>(0);
  const lastContextMetrics = ref<ContextLayerMetrics | null>(null);
  const lastValidationStatus = ref<ResponseValidationStatus>('idle');
  const lastValidationNotes = ref<string[]>([]);
  const lastErrorText = ref<string | null>(null);

  const lastNormalizedResponse = ref<NormalizedCompanionResponse | null>(null);
  const lastParsedMessage = ref<string | null>(null);
  const lastConversationalIntent = ref<ConversationalIntentType | null>(null);
  const lastConversationalIntentReason = ref<string | null>(null);

  const backendHealth = ref<BackendHealthSnapshot>({
    reachable: false,
    checking: false,
    apiVersion: null,
    healthStatus: 'unknown',
    activeProvider: null,
    providerMode: null,
    model: null,
    configured: false,
    configurationStatus: 'unconfigured',
    configurationNote: 'Checking backend health…',
    checkedAt: null,
  });

  const moodBeforeResponse = ref<CharacterMood | null>(null);
  const proposedEmotionalIntent = ref<string | null>(null);
  const coordinationDecision = ref<CoordinationDecision | null>(null);
  const finalMoodAfterEvaluation = ref<CharacterMood | null>(null);
  const finalStateAfterEvaluation = ref<CharacterState | null>(null);
  const triggeredCharacterEvent = ref<string | null>(null);
  const emittedCharacterEvents = ref<string[]>([]);
  const coordinationNote = ref<string | null>(null);

  // Per-conversation failed request state so retries stay isolated and never duplicate user messages
  const failedByConversation = ref<Record<string, FailedConversationRequest>>({});

  // Track message IDs from failed or cancelled turns per conversation so future prompts stay clean
  const excludedMessageIdsByConversation = new Map<string, Set<string>>();

  let requestCounter = 0;
  let latestRequestSeq = 0;
  const latestRequestSeqByConversation = new Map<string, number>();
  const activeControllers = new Map<string, AbortController>();

  const activeProvider = computed<AIProvider>(() =>
    providerMode.value === 'real' ? realProvider : mockProvider,
  );

  const isGenerating = computed<boolean>(
    () => status.value === 'preparing' || status.value === 'generating',
  );

  const activeFailedRequest = computed<FailedConversationRequest | null>(() => {
    const activeId = conversations.activeConversationId.value;
    if (!activeId) {
      return null;
    }
    return failedByConversation.value[activeId] ?? null;
  });

  function clearConversationError(conversationId: string): void {
    if (conversationId in failedByConversation.value) {
      const next = { ...failedByConversation.value };
      delete next[conversationId];
      failedByConversation.value = next;
    }
  }

  function setConversationError(failure: FailedConversationRequest): void {
    failedByConversation.value = {
      ...failedByConversation.value,
      [failure.conversationId]: failure,
    };
  }

  function markMessageExcluded(conversationId: string, messageId?: string): void {
    if (!messageId) {
      return;
    }
    let set = excludedMessageIdsByConversation.get(conversationId);
    if (!set) {
      set = new Set<string>();
      excludedMessageIdsByConversation.set(conversationId, set);
    }
    set.add(messageId);
  }

  function unmarkMessageExcluded(conversationId: string, messageId?: string): void {
    if (!messageId) {
      return;
    }
    const set = excludedMessageIdsByConversation.get(conversationId);
    if (set) {
      set.delete(messageId);
      if (set.size === 0) {
        excludedMessageIdsByConversation.delete(conversationId);
      }
    }
  }

  function getExcludedMessageIdsForBuild(
    conversationId: string,
    activeMessageId?: string,
  ): ReadonlySet<string> | undefined {
    const existing = excludedMessageIdsByConversation.get(conversationId);
    if (!existing || existing.size === 0) {
      return undefined;
    }
    if (!activeMessageId || !existing.has(activeMessageId)) {
      return existing;
    }
    const filtered = new Set(existing);
    filtered.delete(activeMessageId);
    return filtered.size > 0 ? filtered : undefined;
  }

  function nextRequestId(): string {
    requestCounter += 1;
    return `req-${requestCounter}-${Math.random().toString(36).slice(2, 6)}`;
  }

  async function executePipeline(params: {
    userMessage: string;
    conversationId: string;
    channel: 'text' | 'voice';
    appendUserMessage: boolean;
    existingUserMessageId?: string;
  }): Promise<void> {
    const trimmed = params.userMessage.trim();
    if (!trimmed) {
      return;
    }

    const originConversationId = params.conversationId;

    // Prevent accidental duplicate submissions within the same conversation while generating
    if (generatingConversationId.value === originConversationId && isGenerating.value) {
      return;
    }

    clearConversationError(originConversationId);

    // 1. Persist user message strictly to originating conversation (skipped on retry!)
    let activeUserMessageId = params.existingUserMessageId;
    if (params.appendUserMessage) {
      const savedUserMessage = conversations.appendMessageToConversation(
        originConversationId,
        'user',
        trimmed,
        params.channel,
      );
      activeUserMessageId = savedUserMessage?.id;
    }

    const session = conversations.getConversationById(originConversationId);
    if (!session) {
      return;
    }

    const reqId = nextRequestId();
    latestRequestSeq += 1;
    const reqSeq = latestRequestSeq;
    latestRequestSeqByConversation.set(originConversationId, reqSeq);
    const startedAt = performance.now();

    currentRequestId.value = reqId;
    lastRequestConversationId.value = originConversationId;
    generatingConversationId.value = originConversationId;
    status.value = 'preparing';
    lastErrorText.value = null;
    lastErrorCode.value = null;
    lastResponseStatus.value = null;
    lastValidationStatus.value = 'idle';
    lastValidationNotes.value = [];

    // 2. Notify Character Engine that user spoke so Gramy reacts & enters thinking organically
    character.beginConversationTurn(trimmed, originConversationId);

    // 3. Build 4-layer context request from active conversation + read-only Character snapshot
    const provider = activeProvider.value;
    const emotionalSnapshot = character.getEmotionalSnapshot();
    const request = buildCompanionAIRequest({
      requestId: reqId,
      conversation: session,
      userMessage: trimmed,
      channel: params.channel,
      personality: character.personality.value,
      emotionalSnapshot,
      settings,
      model: provider.model,
      contextWindowSize: contextWindowSize.value,
      excludedMessageIds: getExcludedMessageIdsForBuild(
        originConversationId,
        activeUserMessageId,
      ),
    });

    lastContextMessageCount.value = request.conversationContext.messages.length;
    lastContextMetrics.value = request.contextMetrics;

    const abortController = new AbortController();
    activeControllers.set(reqId, abortController);
    status.value = 'generating';

    try {
      // 4. Invoke provider adapter
      const rawOutput = await provider.generateResponse(request, {
        signal: abortController.signal,
        timeoutMs: request.generationConfig.timeoutMs,
      });

      // Guard against race where abort happened just as provider promise resolved
      if (abortController.signal.aborted) {
        throw new CompanionAIError('CANCELLED', 'Generation was cancelled.', false);
      }

      // 5. Parse and strictly validate untrusted provider output via shared contract
      const upstreamNotes =
        provider.mode === 'real' && realProvider instanceof BackendProxyAIProvider
          ? realProvider.lastValidationNotes
          : [];
      const validated = parseAndValidateAIResponse(rawOutput, upstreamNotes);
      const durationMs = Math.round(performance.now() - startedAt);
      lastDurationMs.value = durationMs;
      lastResponseStatus.value =
        provider.mode === 'real' && realProvider instanceof BackendProxyAIProvider
          ? (realProvider.lastHttpStatus ?? 200)
          : 200;
      lastValidationStatus.value = validated.validationStatus;
      lastValidationNotes.value = validated.validationNotes;

      lastNormalizedResponse.value = validated.normalizedResponse;
      lastParsedMessage.value = validated.message;
      lastConversationalIntent.value = validated.conversationalIntent;
      lastConversationalIntentReason.value = validated.conversationalIntentReason ?? null;

      // Clear any previous failure marker on this user turn now that it succeeded
      unmarkMessageExcluded(originConversationId, activeUserMessageId);

      // 6. Save assistant message strictly to the originating conversation (safe no-op if deleted)
      const savedMessage = conversations.appendMessageToConversation(
        originConversationId,
        'assistant',
        validated.message,
        params.channel,
      );

      // 7. Coordinate validated emotional intent & reaction with Character Engine
      const latestSeqForOrigin =
        latestRequestSeqByConversation.get(originConversationId) ?? latestRequestSeq;
      const effectiveLatestSeq = Math.max(latestRequestSeq, latestSeqForOrigin);

      const coordinated = buildCoordinatedPayload({
        validated,
        originConversationId,
        activeConversationId: conversations.activeConversationId.value,
        requestSeq: reqSeq,
        latestRequestSeq: effectiveLatestSeq,
        channel: params.channel,
      });

      const proposedEmotion =
        validated.emotionalIntent?.emotion ?? validated.emotionalIntent?.mood;
      const proposedLabel = proposedEmotion
        ? `${proposedEmotion}${
            validated.emotionalIntent?.intensity !== undefined
              ? ` (${Math.round(validated.emotionalIntent.intensity * 100)}%)`
              : ''
          }`
        : 'none (neutral)';
      proposedEmotionalIntent.value = proposedLabel;

      if (!savedMessage) {
        moodBeforeResponse.value = character.mood.value;
        coordinationDecision.value = 'skipped';
        finalMoodAfterEvaluation.value = character.mood.value;
        finalStateAfterEvaluation.value = character.state.value;
        triggeredCharacterEvent.value = 'SKIPPED (chat deleted)';
        emittedCharacterEvents.value = [];
        coordinationNote.value = 'Originating conversation was deleted during generation';
      } else if (!coordinated.applyToCharacter) {
        moodBeforeResponse.value = character.mood.value;
        coordinationDecision.value = 'skipped';
        finalMoodAfterEvaluation.value = character.mood.value;
        finalStateAfterEvaluation.value = character.state.value;
        triggeredCharacterEvent.value = 'SAVED_BACKGROUND';
        emittedCharacterEvents.value = [];
        coordinationNote.value = coordinated.skipReason ?? 'Applied to background conversation only';
      } else {
        const result = character.applyOrchestratedResponse(coordinated);
        moodBeforeResponse.value = result.moodBefore;
        coordinationDecision.value = result.decision;
        finalMoodAfterEvaluation.value = result.finalMood;
        finalStateAfterEvaluation.value = result.finalState;
        triggeredCharacterEvent.value = result.triggeredEvent;
        emittedCharacterEvents.value = result.emittedEvents;
        coordinationNote.value = result.note;
      }

      if (currentRequestId.value === reqId) {
        status.value = 'completed';
        generatingConversationId.value = null;
      }
    } catch (error) {
      const durationMs = Math.round(performance.now() - startedAt);
      lastDurationMs.value = durationMs;

      const normalized =
        error instanceof CompanionAIError
          ? error
          : new CompanionAIError(
              'PROVIDER_ERROR',
              'Something went wrong while generating a response. Please retry.',
              true,
              error,
            );

      // Mark failed or cancelled user turn so subsequent unrelated prompts stay clean
      markMessageExcluded(originConversationId, activeUserMessageId);

      if (normalized.code === 'CANCELLED') {
        if (currentRequestId.value === reqId) {
          status.value = 'cancelled';
          generatingConversationId.value = null;
          lastErrorText.value = null;
          lastErrorCode.value = 'CANCELLED';
        }
        character.handleConversationInterrupted('cancelled', originConversationId);
        return;
      }

      if (normalized.code === 'INVALID_RESPONSE' || normalized.code === 'EMPTY_RESPONSE') {
        lastValidationStatus.value = 'invalid';
        lastValidationNotes.value = [normalized.message];
      }

      lastErrorCode.value = normalized.code;
      lastResponseStatus.value =
        provider.mode === 'real' && realProvider instanceof BackendProxyAIProvider
          ? realProvider.lastHttpStatus
          : null;
      lastErrorText.value = `${normalized.code}: ${normalized.message}`;

      // Keep user message intact in history and expose a safe non-duplicating Retry action
      setConversationError({
        requestId: reqId,
        conversationId: originConversationId,
        userMessage: trimmed,
        userMessageId: activeUserMessageId,
        channel: params.channel,
        errorCode: normalized.code,
        errorMessage: normalized.message,
        retryable: normalized.retryable,
        timestamp: Date.now(),
      });

      if (currentRequestId.value === reqId) {
        status.value = 'error';
        generatingConversationId.value = null;
      }
      character.handleConversationInterrupted('error', originConversationId);
    } finally {
      activeControllers.delete(reqId);
    }
  }

  async function sendMessage(
    rawMessage: string,
    opts?: { conversationId?: string; channel?: 'text' | 'voice' },
  ): Promise<void> {
    const trimmed = rawMessage.trim();
    if (!trimmed) {
      return;
    }
    const targetConversationId = opts?.conversationId ?? conversations.ensureActiveConversationId();
    await executePipeline({
      userMessage: trimmed,
      conversationId: targetConversationId,
      channel: opts?.channel ?? 'text',
      appendUserMessage: true,
    });
  }

  async function retryFailedMessage(conversationId?: string): Promise<void> {
    const targetId = conversationId ?? conversations.activeConversationId.value;
    if (!targetId) {
      return;
    }
    const failed = failedByConversation.value[targetId];
    if (!failed) {
      return;
    }
    // Retry strictly WITHOUT duplicating the already-saved user message
    await executePipeline({
      userMessage: failed.userMessage,
      conversationId: failed.conversationId,
      channel: failed.channel,
      appendUserMessage: false,
      existingUserMessageId: failed.userMessageId,
    });
  }

  function cancelGeneration(): void {
    const reqId = currentRequestId.value;
    if (!reqId) {
      return;
    }
    const controller = activeControllers.get(reqId);
    if (controller) {
      controller.abort();
    }
  }

  function dismissError(conversationId?: string): void {
    const targetId = conversationId ?? conversations.activeConversationId.value;
    if (targetId) {
      clearConversationError(targetId);
    }
    if (status.value === 'error') {
      status.value = 'idle';
    }
  }

  async function refreshBackendHealth(): Promise<void> {
    if (!(realProvider instanceof BackendProxyAIProvider)) {
      return;
    }
    backendHealth.value = {
      ...backendHealth.value,
      checking: true,
    };
    const snapshot = await realProvider.checkHealth();
    backendHealth.value = snapshot;
  }

  function setProviderMode(mode: AIProviderMode): void {
    providerMode.value = mode;
    if (mode === 'mock' && lastErrorText.value?.startsWith('INVALID_CONFIG')) {
      lastErrorText.value = null;
      lastErrorCode.value = null;
    }
    if (mode === 'real') {
      void refreshBackendHealth();
    }
  }

  function setContextWindowSize(size: number): void {
    contextWindowSize.value = Math.max(2, Math.min(40, Math.round(size)));
  }

  function setMockFaultMode(mode: MockFaultMode): void {
    mockFaultMode.value = mode;
    if (mockProvider instanceof MockCompanionAIProvider) {
      mockProvider.setFaultMode(mode);
    }
  }

  const diagnostics = computed<CompanionIntelligenceDiagnostics>(() => {
    const provider = activeProvider.value;
    const active = conversations.activeConversation.value;
    const health = backendHealth.value;

    const isReal = provider.mode === 'real';
    const effectiveModel = isReal ? (health.model ?? provider.model) : provider.model;
    const effectiveConnStatus = isReal ? health.configurationStatus : provider.connectionStatus;
    const effectiveConfigNote = isReal
      ? health.configurationNote
      : (provider.configurationNote ?? null);

    return {
      backend: health,
      activeProvider:
        isReal && health.activeProvider
          ? `${provider.name} (${health.activeProvider})`
          : provider.name,
      activeModel: effectiveModel,
      providerMode: provider.mode,
      connectionStatus: effectiveConnStatus,
      configurationNote: effectiveConfigNote,
      personalityProfile: character.personality.value.name,
      activeConversationId: active?.id ?? null,
      lastRequestConversationId: lastRequestConversationId.value,
      contextMessageCount: lastContextMessageCount.value,
      totalConversationMessages: active?.messages.length ?? 0,
      contextWindowSize: contextWindowSize.value,
      contextMetrics: lastContextMetrics.value,
      lastNormalizedResponse: lastNormalizedResponse.value,
      lastParsedMessage: lastParsedMessage.value,
      lastConversationalIntent: lastConversationalIntent.value,
      lastConversationalIntentReason: lastConversationalIntentReason.value,
      currentRequestId: currentRequestId.value,
      status: status.value,
      lastDurationMs: lastDurationMs.value,
      lastResponseStatus: lastResponseStatus.value,
      lastErrorCode: lastErrorCode.value,
      validationStatus: lastValidationStatus.value,
      validationNotes: lastValidationNotes.value,
      lastError: lastErrorText.value,
      moodBeforeResponse: moodBeforeResponse.value,
      proposedEmotionalIntent: proposedEmotionalIntent.value,
      coordinationDecision: coordinationDecision.value,
      finalMoodAfterEvaluation: finalMoodAfterEvaluation.value,
      finalStateAfterEvaluation: finalStateAfterEvaluation.value,
      triggeredCharacterEvent: triggeredCharacterEvent.value,
      emittedCharacterEvents: emittedCharacterEvents.value,
      coordinationNote: coordinationNote.value,
    };
  });

  onMounted(() => {
    void refreshBackendHealth();
  });

  onUnmounted(() => {
    for (const controller of activeControllers.values()) {
      controller.abort();
    }
    activeControllers.clear();
  });

  return {
    status: readonly(status),
    isGenerating,
    generatingConversationId: readonly(generatingConversationId),
    providerMode: readonly(providerMode),
    contextWindowSize: readonly(contextWindowSize),
    mockFaultMode: readonly(mockFaultMode),
    activeFailedRequest,
    diagnostics,
    sendMessage,
    retryFailedMessage,
    cancelGeneration,
    dismissError,
    setProviderMode,
    setContextWindowSize,
    setMockFaultMode,
    refreshBackendHealth,
  };
}
