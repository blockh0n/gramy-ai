import { computed, onUnmounted, readonly, ref, type ComputedRef, type DeepReadonly, type Ref } from 'vue';
import type { CharacterMood } from '@/types/character';
import type { AppSettings } from '@/types/settings';
import {
  CompanionAIError,
  type AIProvider,
  type AIProviderMode,
  type CompanionIntelligenceDiagnostics,
  type ConversationStatus,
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
}

/**
 * Companion Intelligence v1 — Unified Conversation Orchestrator.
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

  const mockProvider = new MockCompanionAIProvider();
  const realProvider = new BackendProxyAIProvider({
    endpointUrl: options.realProxyEndpointUrl,
  });

  const providerMode = ref<AIProviderMode>('mock');
  const mockFaultMode = ref<MockFaultMode>('none');
  const contextWindowSize = ref<number>(
    options.initialContextWindowSize ?? DEFAULT_CONTEXT_WINDOW_SIZE,
  );

  const status = ref<ConversationStatus>('idle');
  const generatingConversationId = ref<string | null>(null);
  const currentRequestId = ref<string | null>(null);
  const lastDurationMs = ref<number | null>(null);
  const lastContextMessageCount = ref<number>(0);
  const lastValidationStatus = ref<ResponseValidationStatus>('idle');
  const lastValidationNotes = ref<string[]>([]);
  const lastErrorText = ref<string | null>(null);

  const moodBeforeResponse = ref<CharacterMood | null>(null);
  const proposedEmotionalIntent = ref<string | null>(null);
  const finalMoodAfterEvaluation = ref<CharacterMood | null>(null);
  const triggeredCharacterEvent = ref<string | null>(null);
  const coordinationNote = ref<string | null>(null);

  // Per-conversation failed request state so retries stay isolated and never duplicate user messages
  const failedByConversation = ref<Record<string, FailedConversationRequest>>({});

  let requestCounter = 0;
  let latestRequestSeq = 0;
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

  function nextRequestId(): string {
    requestCounter += 1;
    return `req-${requestCounter}-${Math.random().toString(36).slice(2, 6)}`;
  }

  async function executePipeline(params: {
    userMessage: string;
    conversationId: string;
    channel: 'text' | 'voice';
    appendUserMessage: boolean;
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
    if (params.appendUserMessage) {
      conversations.appendMessageToConversation(
        originConversationId,
        'user',
        trimmed,
        params.channel,
      );
    }

    const session = conversations.getConversationById(originConversationId);
    if (!session) {
      return;
    }

    const reqId = nextRequestId();
    latestRequestSeq += 1;
    const reqSeq = latestRequestSeq;
    const startedAt = performance.now();

    currentRequestId.value = reqId;
    generatingConversationId.value = originConversationId;
    status.value = 'preparing';
    lastErrorText.value = null;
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
    });

    lastContextMessageCount.value = request.conversationContext.messages.length;

    const abortController = new AbortController();
    activeControllers.set(reqId, abortController);
    status.value = 'generating';

    try {
      // 4. Invoke provider adapter
      const rawOutput = await provider.generateResponse(request, {
        signal: abortController.signal,
        timeoutMs: request.generationConfig.timeoutMs,
      });

      // 5. Parse and strictly validate untrusted provider output
      const validated = parseAndValidateAIResponse(rawOutput);
      const durationMs = Math.round(performance.now() - startedAt);
      lastDurationMs.value = durationMs;
      lastValidationStatus.value = validated.validationStatus;
      lastValidationNotes.value = validated.validationNotes;

      // 6. Save assistant message strictly to the originating conversation (safe no-op if deleted)
      const savedMessage = conversations.appendMessageToConversation(
        originConversationId,
        'assistant',
        validated.message,
        params.channel,
      );

      // 7. Coordinate validated emotional intent & reaction with Character Engine
      const coordinated = buildCoordinatedPayload({
        validated,
        originConversationId,
        activeConversationId: conversations.activeConversationId.value,
        requestSeq: reqSeq,
        latestRequestSeq,
        channel: params.channel,
      });

      const proposedLabel = validated.emotionalIntent?.mood
        ? `${validated.emotionalIntent.mood}${
            validated.emotionalIntent.intensity !== undefined
              ? ` (${Math.round(validated.emotionalIntent.intensity * 100)}%)`
              : ''
          }`
        : 'none (neutral)';
      proposedEmotionalIntent.value = proposedLabel;

      if (!savedMessage) {
        moodBeforeResponse.value = character.mood.value;
        finalMoodAfterEvaluation.value = character.mood.value;
        triggeredCharacterEvent.value = 'SKIPPED (chat deleted)';
        coordinationNote.value = 'Originating conversation was deleted during generation';
      } else if (!coordinated.applyToCharacter) {
        moodBeforeResponse.value = character.mood.value;
        finalMoodAfterEvaluation.value = character.mood.value;
        triggeredCharacterEvent.value = 'SAVED_BACKGROUND';
        coordinationNote.value = coordinated.skipReason ?? 'Applied to background conversation only';
      } else {
        const result = character.applyOrchestratedResponse(coordinated);
        moodBeforeResponse.value = result.moodBefore;
        finalMoodAfterEvaluation.value = result.finalMood;
        triggeredCharacterEvent.value = result.triggeredEvent;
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

      if (normalized.code === 'CANCELLED') {
        if (currentRequestId.value === reqId) {
          status.value = 'cancelled';
          generatingConversationId.value = null;
          lastErrorText.value = null;
        }
        character.handleConversationInterrupted('cancelled', originConversationId);
        return;
      }

      if (normalized.code === 'INVALID_RESPONSE' || normalized.code === 'EMPTY_RESPONSE') {
        lastValidationStatus.value = 'invalid';
        lastValidationNotes.value = [normalized.message];
      }

      lastErrorText.value = `${normalized.code}: ${normalized.message}`;

      // Keep user message intact in history and expose a safe non-duplicating Retry action
      setConversationError({
        requestId: reqId,
        conversationId: originConversationId,
        userMessage: trimmed,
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

  function setProviderMode(mode: AIProviderMode): void {
    providerMode.value = mode;
    if (mode === 'mock' && lastErrorText.value?.startsWith('INVALID_CONFIG')) {
      lastErrorText.value = null;
    }
  }

  function setContextWindowSize(size: number): void {
    contextWindowSize.value = Math.max(2, Math.min(40, Math.round(size)));
  }

  function setMockFaultMode(mode: MockFaultMode): void {
    mockFaultMode.value = mode;
    mockProvider.setFaultMode(mode);
  }

  const diagnostics = computed<CompanionIntelligenceDiagnostics>(() => {
    const provider = activeProvider.value;
    const active = conversations.activeConversation.value;

    return {
      activeProvider: provider.name,
      activeModel: provider.model,
      providerMode: provider.mode,
      connectionStatus: provider.connectionStatus,
      configurationNote: provider.configurationNote ?? null,
      activeConversationId: active?.id ?? null,
      contextMessageCount: lastContextMessageCount.value,
      totalConversationMessages: active?.messages.length ?? 0,
      contextWindowSize: contextWindowSize.value,
      currentRequestId: currentRequestId.value,
      status: status.value,
      lastDurationMs: lastDurationMs.value,
      validationStatus: lastValidationStatus.value,
      validationNotes: lastValidationNotes.value,
      lastError: lastErrorText.value,
      moodBeforeResponse: moodBeforeResponse.value,
      proposedEmotionalIntent: proposedEmotionalIntent.value,
      finalMoodAfterEvaluation: finalMoodAfterEvaluation.value,
      triggeredCharacterEvent: triggeredCharacterEvent.value,
      coordinationNote: coordinationNote.value,
    };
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
  };
}
