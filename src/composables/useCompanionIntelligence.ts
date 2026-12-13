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
import type {
  BackendProviderId,
  CloudflareDiagnosticProbeMode,
  CompanionRequestDiagnostics,
} from '../../shared/companionApi';
import {
  findCatalogModelByApiId,
  migrateLegacyProviderSelection,
  resolveModelContextCapabilities,
  type AIModelContextCapabilities,
} from '../../shared/aiModelCatalog';
import {
  buildContextMonitoringSnapshot,
  collectPreparedContextComposition,
  estimatedMetric,
  unavailableMetric,
  type ContextMonitoringSnapshot,
} from '../../shared/contextMonitoring';
import type { NormalizedCompanionResponse } from '../../shared/companionResponseContract';
import { normalizeOutgoingMessage } from '../../shared/messageText';
import type {
  EffectiveEntitlements,
  TokenUsageMetrics,
} from '../../shared/subscription/subscriptionTypes';
import {
  CompanionAIError,
  type AIErrorCode,
  type AIProvider,
  type AIProviderMode,
  type BackendHealthSnapshot,
  type CloudflareDiagnosticsState,
  type CompanionIntelligenceDiagnostics,
  type ContextLayerMetrics,
  type ConversationalIntentType,
  type ConversationStatus,
  type CoordinationDecision,
  type FailedConversationRequest,
  type MockFaultMode,
  type ProviderCatalogState,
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

export const RUNTIME_AI_SELECTION_STORAGE_KEY = 'gramy.ai.runtime.v1';

export type RuntimeSelectionStorageAdapter = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface PersistedRuntimeAISelection {
  providerId: BackendProviderId;
  modelId: string | null;
}

export interface PersistedAISelectionMigrationOutcome {
  selection: PersistedRuntimeAISelection | null;
  migrated: boolean;
  reason: string | null;
}

function resolveDefaultStorage(): RuntimeSelectionStorageAdapter | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function readLegacySelectionFromAppSettings(
  storage: RuntimeSelectionStorageAdapter,
): { providerId: string | null; modelId: string | null; rawSettings: Record<string, unknown> } | null {
  try {
    const raw = storage.getItem('gramy.settings.v1');
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const assistant =
      typeof record.assistant === 'object' &&
      record.assistant !== null &&
      !Array.isArray(record.assistant)
        ? (record.assistant as Record<string, unknown>)
        : null;
    if (!assistant) {
      return null;
    }
    const providerId =
      typeof assistant.provider === 'string'
        ? assistant.provider
        : typeof assistant.activeProvider === 'string'
          ? assistant.activeProvider
          : null;
    const modelId =
      typeof assistant.model === 'string'
        ? assistant.model
        : typeof assistant.activeModelId === 'string'
          ? assistant.activeModelId
          : null;
    if (!providerId && !modelId) {
      return null;
    }
    return { providerId, modelId, rawSettings: record };
  } catch {
    return null;
  }
}

/**
 * Loads persisted runtime AI provider/model selection and deterministically migrates
 * removed standalone Google AI Studio references (`gemini`, `google-ai-studio`, etc.)
 * to Cloudflare AI Gateway (`cloudflare`). Idempotent on repeated execution.
 */
export function loadAndMigratePersistedAISelection(
  storage: RuntimeSelectionStorageAdapter | null = resolveDefaultStorage(),
): PersistedAISelectionMigrationOutcome {
  if (!storage) {
    return { selection: null, migrated: false, reason: null };
  }

  let rawProviderId: string | null = null;
  let rawModelId: string | null = null;
  let cameFromLegacySettings = false;
  let legacySettingsRecord: Record<string, unknown> | null = null;

  try {
    const raw = storage.getItem(RUNTIME_AI_SELECTION_STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        const rec = parsed as Record<string, unknown>;
        rawProviderId = typeof rec.providerId === 'string' ? rec.providerId : null;
        rawModelId = typeof rec.modelId === 'string' ? rec.modelId : null;
      }
    }
  } catch {
    // Ignore malformed storage entries and fall through cleanly.
  }

  if (!rawProviderId && !rawModelId) {
    const legacy = readLegacySelectionFromAppSettings(storage);
    if (legacy) {
      rawProviderId = legacy.providerId;
      rawModelId = legacy.modelId;
      cameFromLegacySettings = true;
      legacySettingsRecord = legacy.rawSettings;
    }
  }

  if (!rawProviderId && !rawModelId) {
    return { selection: null, migrated: false, reason: null };
  }

  const migratedResult = migrateLegacyProviderSelection({
    providerId: rawProviderId,
    modelId: rawModelId,
  });

  const selection: PersistedRuntimeAISelection = {
    providerId: migratedResult.providerId,
    modelId: migratedResult.modelId,
  };

  if (migratedResult.migrated || cameFromLegacySettings) {
    try {
      storage.setItem(RUNTIME_AI_SELECTION_STORAGE_KEY, JSON.stringify(selection));
      if (cameFromLegacySettings && legacySettingsRecord) {
        const assistant = legacySettingsRecord.assistant as Record<string, unknown>;
        delete assistant.provider;
        delete assistant.activeProvider;
        delete assistant.model;
        delete assistant.activeModelId;
        storage.setItem('gramy.settings.v1', JSON.stringify(legacySettingsRecord));
      }
    } catch {
      // Non-fatal if storage is read-only or unavailable.
    }
  }

  return {
    selection,
    migrated: migratedResult.migrated || cameFromLegacySettings,
    reason: migratedResult.reason,
  };
}

export function savePersistedAISelection(
  selection: PersistedRuntimeAISelection,
  storage: RuntimeSelectionStorageAdapter | null = resolveDefaultStorage(),
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(RUNTIME_AI_SELECTION_STORAGE_KEY, JSON.stringify(selection));
  } catch {
    // Ignore storage quota or privacy-mode failures.
  }
}

export interface CompanionIntelligenceOptions {
  conversations: ConversationWorkspaceController;
  character: CharacterController;
  settings: AppSettings;
  initialProviderMode?: AIProviderMode;
  initialContextWindowSize?: number;
  realProxyEndpointUrl?: string;
  storage?: RuntimeSelectionStorageAdapter | null;
  /** Optional provider overrides used by automated tests without changing production behavior */
  providers?: {
    mock?: AIProvider;
    real?: AIProvider;
  };
  /** Optional session ID accessor passed to backend AI requests */
  getSessionId?: () => string;
  /** Optional hook invoked immediately when a completed backend response returns updated entitlements */
  onEntitlementSnapshot?: (snapshot: {
    entitlements?: EffectiveEntitlements | null;
    sessionUsage?: TokenUsageMetrics | null;
  }) => void;
  /** Optional hook invoked when backend rejects a request due to session/quota entitlement state */
  onEntitlementError?: (code: AIErrorCode) => void;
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
  refreshProviders: () => Promise<void>;
  selectBackendProvider: (providerId: BackendProviderId, modelId?: string) => Promise<void>;
  selectBackendModel: (modelId: string, providerId?: BackendProviderId) => Promise<void>;
  refreshCloudflareDiagnostics: () => Promise<void>;
  runCloudflareDiagnosticTest: (mode: CloudflareDiagnosticProbeMode) => Promise<void>;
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
  const runtimeStorage =
    options.storage !== undefined ? options.storage : resolveDefaultStorage();
  const initialPersisted = loadAndMigratePersistedAISelection(runtimeStorage);
  let pendingPersistedSync: PersistedRuntimeAISelection | null = initialPersisted.selection;

  const defaultMockProvider = new MockCompanionAIProvider();
  const defaultRealProvider = new BackendProxyAIProvider({
    endpointUrl: options.realProxyEndpointUrl,
    getSessionId: options.getSessionId,
  });

  const mockProvider: AIProvider = options.providers?.mock ?? defaultMockProvider;
  const realProvider: AIProvider = options.providers?.real ?? defaultRealProvider;

  // Default to backend-managed real mode (Cloudflare AI Gateway default on backend).
  // Preserve explicit mock-only unit test overrides without silently falling back in production.
  const initialMode: AIProviderMode =
    options.initialProviderMode ??
    (options.providers?.mock && !options.providers?.real ? 'mock' : 'real');
  const providerMode = ref<AIProviderMode>(initialMode);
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
  const lastUsage = ref<CompanionIntelligenceDiagnostics['lastUsage']>(null);
  const lastRequestDiagnostics = ref<CompanionRequestDiagnostics | null>(null);
  const latestRequestMonitoring = ref<ContextMonitoringSnapshot | null>(null);
  const contextMonitoringByConversation = ref<Record<string, ContextMonitoringSnapshot>>({});
  const monitoringMessageCountByConversation = ref<Record<string, number>>({});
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
    activeModelId: null,
    modelDisplayName: null,
    thinkingLevel: null,
    configured: false,
    configurationStatus: 'unconfigured',
    configurationNote: 'Checking backend health…',
    checkedAt: null,
  });

  const providerCatalog = ref<ProviderCatalogState>({
    activeProvider: null,
    startupProvider: null,
    activeModelId: null,
    activeApiModelId: null,
    activeModelDisplayName: null,
    startupModelId: null,
    providers: [],
    runtimeSwitchingEnabled: false,
    loading: false,
    switchingTo: null,
    switchingModelId: null,
    statusNotice: null,
    error: null,
  });

  const cloudflareDiagnostics = ref<CloudflareDiagnosticsState>({
    snapshot: null,
    loading: false,
    runningMode: null,
    error: null,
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
  const activeRequestByConversation = new Map<string, string>();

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
    const trimmed = normalizeOutgoingMessage(params.userMessage);
    if (!trimmed) {
      return;
    }

    const originConversationId = params.conversationId;

    // Prevent accidental duplicate submissions within the same conversation while generating
    if (
      activeRequestByConversation.has(originConversationId) ||
      (generatingConversationId.value === originConversationId && isGenerating.value)
    ) {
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

    let session = conversations.getConversationById(originConversationId);
    if (session && session.messagesLoaded === false && conversations.ensureConversationLoaded) {
      session = (await conversations.ensureConversationLoaded(originConversationId)) ?? session;
    }
    if (!session) {
      return;
    }

    const reqId = nextRequestId();
    latestRequestSeq += 1;
    const reqSeq = latestRequestSeq;
    latestRequestSeqByConversation.set(originConversationId, reqSeq);
    const startedAtMs = Date.now();
    const requestStartedAt = new Date(startedAtMs).toISOString();
    const startedAt = performance.now();

    currentRequestId.value = reqId;
    lastRequestConversationId.value = originConversationId;
    generatingConversationId.value = originConversationId;
    status.value = 'preparing';
    lastErrorText.value = null;
    lastErrorCode.value = null;
    lastResponseStatus.value = null;
    lastUsage.value = null;
    lastValidationStatus.value = 'idle';
    lastValidationNotes.value = [];

    // 2. Notify Character Engine that user spoke so Gramy enters thinking synchronously with request tracking
    character.beginConversationTurn(trimmed, originConversationId, {
      requestId: reqId,
      requestSeq: reqSeq,
    });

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
    activeRequestByConversation.set(originConversationId, reqId);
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
      const proxyDiag =
        provider.mode === 'real' && realProvider instanceof BackendProxyAIProvider
          ? realProvider.getRequestDiagnostics(reqId)
          : null;
      const upstreamNotes = proxyDiag?.validationNotes ?? [];
      const validated = parseAndValidateAIResponse(rawOutput, upstreamNotes);
      const durationMs = Math.round(performance.now() - startedAt);
      lastDurationMs.value = durationMs;
      lastResponseStatus.value = proxyDiag?.httpStatus ?? 200;
      lastUsage.value = proxyDiag?.usage ?? null;
      if (proxyDiag?.entitlements || proxyDiag?.sessionUsage) {
        options.onEntitlementSnapshot?.({
          entitlements: proxyDiag.entitlements ?? null,
          sessionUsage: proxyDiag.sessionUsage ?? null,
        });
      }
      lastRequestDiagnostics.value =
        proxyDiag?.diagnostics ?? {
          requestId: reqId,
          conversationId: originConversationId,
          provider: provider.id,
          model: provider.model,
          requestStartedAt,
          providerStartedAt: requestStartedAt,
          providerCompletedAt: new Date().toISOString(),
          backendCompletedAt: null,
          totalDurationMs: durationMs,
          httpStatus: 200,
          responseContentType: null,
          errorCode: null,
          cancellationReason: null,
          usage: null,
        };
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

      // Ensure completed assistant responses are accepted by the local repository promptly
      if (savedMessage && conversations.persistConversationNow) {
        try {
          await conversations.persistConversationNow(originConversationId);
        } catch {
          // Persistence errors are tracked inside conversations.lastPersistenceError without dropping in-memory messages
        }
      }

      // Build and store isolated Context Monitoring snapshot for this completed request
      try {
        const snapshotProviderId =
          provider.mode === 'mock'
            ? 'mock'
            : (proxyDiag?.diagnostics.provider ??
                backendHealth.value.activeProvider ??
                provider.id);
        const snapshotModel =
          provider.mode === 'mock'
            ? provider.model
            : (proxyDiag?.diagnostics.model ?? proxyDiag?.usage?.model ?? request.model);

        const resolvedCapabilities = resolveActiveCapabilitiesFor(
          snapshotProviderId,
          snapshotModel,
        );
        const completedSession = conversations.getConversationById(originConversationId);
        const messageCountAfterReply = completedSession?.messages.length ?? 0;

        let snapshot: ContextMonitoringSnapshot;
        if (provider.mode === 'real' && proxyDiag?.contextMonitoring) {
          snapshot = proxyDiag.contextMonitoring;
        } else {
          const lt = request.contextMetrics.layerTokens;
          const fallbackComposition = collectPreparedContextComposition({
            systemPrompt: request.systemPrompt,
            messages: request.conversationContext.messages,
            userMessage: request.userMessage,
            layerBreakdown: lt
              ? {
                  characterIdentityTokens: lt.characterIdentity,
                  emotionalContextTokens: lt.emotionalContext,
                  currentConversationTokens: lt.currentConversation,
                  userContextTokens: lt.userContext,
                }
              : null,
            additionalInstructionsText: provider.mode === 'mock' ? '' : undefined,
          });
          snapshot = buildContextMonitoringSnapshot({
            requestId: reqId,
            conversationId: originConversationId,
            provider: snapshotProviderId,
            providerMode: provider.mode,
            model: snapshotModel,
            modelDisplayName: resolveDisplayNameFor(snapshotProviderId, snapshotModel),
            capabilities: resolvedCapabilities,
            contextComposition: fallbackComposition,
            providerUsage:
              provider.mode === 'mock' || !proxyDiag?.usage
                ? null
                : {
                    inputTokens: proxyDiag.usage.inputTokens,
                    outputTokens: proxyDiag.usage.outputTokens,
                    thinkingTokens: proxyDiag.usage.thinkingTokens,
                    totalTokens: proxyDiag.usage.totalTokens,
                  },
            reservedOutputTokens: request.generationConfig.maxTokens,
            requestDurationMs: durationMs,
          });
        }

        const latestSeqForOriginSnapshot =
          latestRequestSeqByConversation.get(originConversationId) ?? reqSeq;
        if (reqSeq >= latestSeqForOriginSnapshot && savedMessage) {
          contextMonitoringByConversation.value = {
            ...contextMonitoringByConversation.value,
            [originConversationId]: snapshot,
          };
          monitoringMessageCountByConversation.value = {
            ...monitoringMessageCountByConversation.value,
            [originConversationId]: messageCountAfterReply,
          };
        }
        if (reqSeq >= latestRequestSeq) {
          latestRequestMonitoring.value = snapshot;
        }
      } catch {
        // Strictly observational: monitoring failures never disrupt companion replies.
      }

      // 7. Coordinate validated emotional intent & reaction with Character Engine
      const latestSeqForOrigin =
        latestRequestSeqByConversation.get(originConversationId) ?? latestRequestSeq;
      const effectiveLatestSeq = Math.max(latestRequestSeq, latestSeqForOrigin);

      const coordinated = buildCoordinatedPayload({
        validated,
        originConversationId,
        activeConversationId: conversations.activeConversationId.value,
        requestId: reqId,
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
        character.completeBackgroundTurn?.(originConversationId, {
          requestId: reqId,
          requestSeq: reqSeq,
        });
        moodBeforeResponse.value = character.mood.value;
        coordinationDecision.value = 'skipped';
        finalMoodAfterEvaluation.value = character.mood.value;
        finalStateAfterEvaluation.value = character.state.value;
        triggeredCharacterEvent.value = 'SKIPPED (chat deleted)';
        emittedCharacterEvents.value = [];
        coordinationNote.value = 'Originating conversation was deleted during generation';
      } else if (!coordinated.applyToCharacter) {
        character.completeBackgroundTurn?.(originConversationId, {
          requestId: reqId,
          requestSeq: reqSeq,
        });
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

      const proxyDiag =
        provider.mode === 'real' && realProvider instanceof BackendProxyAIProvider
          ? realProvider.getRequestDiagnostics(reqId)
          : null;

      if (normalized.code === 'CANCELLED') {
        lastRequestDiagnostics.value =
          proxyDiag?.diagnostics ?? {
            requestId: reqId,
            conversationId: originConversationId,
            provider: provider.id,
            model: provider.model,
            requestStartedAt,
            providerStartedAt: null,
            providerCompletedAt: null,
            backendCompletedAt: null,
            totalDurationMs: durationMs,
            httpStatus: proxyDiag?.httpStatus ?? null,
            responseContentType: proxyDiag?.responseContentType ?? null,
            errorCode: 'CANCELLED',
            cancellationReason: 'user-cancelled',
            usage: null,
          };
        if (currentRequestId.value === reqId) {
          status.value = 'cancelled';
          generatingConversationId.value = null;
          lastErrorText.value = null;
          lastErrorCode.value = 'CANCELLED';
        }
        character.handleConversationInterrupted('cancelled', originConversationId, {
          requestId: reqId,
          requestSeq: reqSeq,
        });
        return;
      }

      if (normalized.code === 'INVALID_RESPONSE' || normalized.code === 'EMPTY_RESPONSE') {
        lastValidationStatus.value = 'invalid';
        lastValidationNotes.value = [normalized.message];
      }

      lastErrorCode.value = normalized.code;
      lastResponseStatus.value = proxyDiag?.httpStatus ?? null;
      lastRequestDiagnostics.value =
        proxyDiag?.diagnostics ?? {
          requestId: reqId,
          conversationId: originConversationId,
          provider: provider.id,
          model: provider.model,
          requestStartedAt,
          providerStartedAt: null,
          providerCompletedAt: null,
          backendCompletedAt: null,
          totalDurationMs: durationMs,
          httpStatus: proxyDiag?.httpStatus ?? null,
          responseContentType: proxyDiag?.responseContentType ?? null,
          errorCode: normalized.code,
          cancellationReason: normalized.code === 'TIMEOUT' ? 'frontend-timeout' : null,
          usage: null,
        };
      lastErrorText.value = `${normalized.code}: ${normalized.message}`;

      if (
        normalized.code === 'TOKEN_QUOTA_EXCEEDED' ||
        normalized.code === 'SESSION_REQUIRED' ||
        normalized.code === 'ENTITLEMENT_UNAVAILABLE'
      ) {
        options.onEntitlementError?.(normalized.code);
      }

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
      character.handleConversationInterrupted('error', originConversationId, {
        requestId: reqId,
        requestSeq: reqSeq,
      });
    } finally {
      activeControllers.delete(reqId);
      if (activeRequestByConversation.get(originConversationId) === reqId) {
        activeRequestByConversation.delete(originConversationId);
      }
      if (provider.mode === 'real' && backendHealth.value.activeProvider === 'cloudflare') {
        void refreshCloudflareDiagnostics();
      }
    }
  }

  async function sendMessage(
    rawMessage: string,
    opts?: { conversationId?: string; channel?: 'text' | 'voice' },
  ): Promise<void> {
    const trimmed = normalizeOutgoingMessage(rawMessage);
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
    const activeConvId = conversations.activeConversationId.value;
    const reqId =
      (activeConvId ? activeRequestByConversation.get(activeConvId) : undefined) ??
      currentRequestId.value;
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

  async function refreshProviders(): Promise<void> {
    if (!(realProvider instanceof BackendProxyAIProvider)) {
      return;
    }
    providerCatalog.value = {
      ...providerCatalog.value,
      loading: true,
      error: null,
    };
    try {
      const result = await realProvider.fetchProviders();
      providerCatalog.value = {
        activeProvider: result.activeProvider,
        startupProvider: result.startupProvider,
        activeModelId: result.activeModelId,
        activeApiModelId: result.activeApiModelId,
        activeModelDisplayName: result.activeModelDisplayName,
        startupModelId: result.startupModelId,
        providers: result.providers,
        runtimeSwitchingEnabled: result.runtimeSwitchingEnabled,
        loading: false,
        switchingTo: providerCatalog.value.switchingTo,
        switchingModelId: providerCatalog.value.switchingModelId,
        statusNotice: providerCatalog.value.statusNotice,
        error: null,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to load backend AI providers.';
      providerCatalog.value = {
        ...providerCatalog.value,
        loading: false,
        error: message,
      };
    }
  }

  async function refreshCloudflareDiagnostics(): Promise<void> {
    if (!(realProvider instanceof BackendProxyAIProvider)) {
      return;
    }
    cloudflareDiagnostics.value = {
      ...cloudflareDiagnostics.value,
      loading: true,
      error: null,
    };
    try {
      const snapshot = await realProvider.fetchCloudflareDiagnostics();
      cloudflareDiagnostics.value = {
        ...cloudflareDiagnostics.value,
        snapshot,
        loading: false,
        error: null,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to load Cloudflare diagnostics.';
      cloudflareDiagnostics.value = {
        ...cloudflareDiagnostics.value,
        loading: false,
        error: message,
      };
    }
  }

  async function runCloudflareDiagnosticTest(mode: CloudflareDiagnosticProbeMode): Promise<void> {
    if (!(realProvider instanceof BackendProxyAIProvider)) {
      return;
    }
    if (cloudflareDiagnostics.value.runningMode !== null) {
      return;
    }

    cloudflareDiagnostics.value = {
      ...cloudflareDiagnostics.value,
      runningMode: mode,
      error: null,
    };

    try {
      const response = await realProvider.runCloudflareDiagnosticTest(mode);
      cloudflareDiagnostics.value = {
        snapshot: response.diagnostics,
        loading: false,
        runningMode: null,
        error: null,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Cloudflare diagnostic test failed.';
      cloudflareDiagnostics.value = {
        ...cloudflareDiagnostics.value,
        runningMode: null,
        error: message,
      };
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
    await Promise.all([refreshProviders(), refreshCloudflareDiagnostics()]);

    if (pendingPersistedSync && providerCatalog.value.runtimeSwitchingEnabled) {
      const target = pendingPersistedSync;
      pendingPersistedSync = null;
      const targetDescriptor = providerCatalog.value.providers.find(
        (p) => p.id === target.providerId,
      );
      const needsProviderSync =
        targetDescriptor?.ready && target.providerId !== providerCatalog.value.activeProvider;
      const needsModelSync =
        targetDescriptor?.ready &&
        target.modelId !== null &&
        target.modelId !== providerCatalog.value.activeModelId &&
        targetDescriptor.models.some((m) => m.id === target.modelId);

      if (needsProviderSync || needsModelSync) {
        await selectBackendProvider(target.providerId, target.modelId ?? undefined);
      }
    }
  }

  async function selectBackendProvider(
    providerId: BackendProviderId,
    modelId?: string,
  ): Promise<void> {
    if (!(realProvider instanceof BackendProxyAIProvider)) {
      return;
    }
    if (
      providerCatalog.value.switchingTo !== null ||
      providerCatalog.value.switchingModelId !== null
    ) {
      return;
    }

    providerCatalog.value = {
      ...providerCatalog.value,
      switchingTo: providerId,
      statusNotice: null,
      error: null,
    };

    try {
      const updated = await realProvider.setActiveProvider(providerId, { modelId });
      // Route companion requests through the backend so the selected server provider takes effect immediately.
      providerMode.value = 'real';
      pendingPersistedSync = null;
      savePersistedAISelection(
        { providerId: updated.activeProvider, modelId: updated.activeModelId },
        runtimeStorage,
      );
      if (lastErrorText.value?.startsWith('INVALID_CONFIG')) {
        lastErrorText.value = null;
        lastErrorCode.value = null;
      }
      const [snapshot] = await Promise.all([
        realProvider.checkHealth(),
        refreshProviders(),
        refreshCloudflareDiagnostics(),
      ]);
      backendHealth.value = snapshot;
      providerCatalog.value = {
        ...providerCatalog.value,
        statusNotice:
          updated.activeProvider === 'mock'
            ? `Active provider updated to ${updated.name}.`
            : `Active provider updated to ${updated.name} (${updated.modelDisplayName}).`,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to switch active AI provider.';
      providerCatalog.value = {
        ...providerCatalog.value,
        statusNotice: null,
        error: message,
      };
    } finally {
      providerCatalog.value = {
        ...providerCatalog.value,
        switchingTo: null,
      };
    }
  }

  async function selectBackendModel(
    modelId: string,
    providerId?: BackendProviderId,
  ): Promise<void> {
    if (!(realProvider instanceof BackendProxyAIProvider)) {
      return;
    }
    if (
      providerCatalog.value.switchingTo !== null ||
      providerCatalog.value.switchingModelId !== null
    ) {
      return;
    }

    providerCatalog.value = {
      ...providerCatalog.value,
      switchingModelId: modelId,
      statusNotice: null,
      error: null,
    };

    try {
      const updated = await realProvider.setActiveModel(modelId, { provider: providerId });
      providerMode.value = 'real';
      pendingPersistedSync = null;
      savePersistedAISelection(
        { providerId: updated.activeProvider, modelId: updated.activeModelId },
        runtimeStorage,
      );
      if (lastErrorText.value?.startsWith('INVALID_CONFIG')) {
        lastErrorText.value = null;
        lastErrorCode.value = null;
      }
      const [snapshot] = await Promise.all([
        realProvider.checkHealth(),
        refreshProviders(),
        refreshCloudflareDiagnostics(),
      ]);
      backendHealth.value = snapshot;
      providerCatalog.value = {
        ...providerCatalog.value,
        statusNotice: `Active model updated to ${updated.modelDisplayName} (${updated.name}).`,
      };
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Unable to switch active AI model.';
      providerCatalog.value = {
        ...providerCatalog.value,
        statusNotice: null,
        error: message,
      };
    } finally {
      providerCatalog.value = {
        ...providerCatalog.value,
        switchingModelId: null,
      };
    }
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

  function resolveActiveCapabilitiesFor(
    providerId: string,
    modelId: string,
  ): AIModelContextCapabilities {
    const providerEntry = providerCatalog.value.providers.find((p) => p.id === providerId);
    const catalogMatch = providerEntry?.models.find(
      (m) =>
        m.id.toLowerCase() === modelId.toLowerCase() ||
        m.apiModelId.toLowerCase() === modelId.toLowerCase(),
    );
    if (catalogMatch?.contextCapabilities) {
      return catalogMatch.contextCapabilities;
    }
    return resolveModelContextCapabilities(providerId, modelId);
  }

  function resolveDisplayNameFor(providerId: string, modelId: string): string {
    if (providerId === 'mock') {
      return 'Built-in local mock';
    }
    const providerEntry = providerCatalog.value.providers.find((p) => p.id === providerId);
    const catalogMatch = providerEntry?.models.find(
      (m) =>
        m.id.toLowerCase() === modelId.toLowerCase() ||
        m.apiModelId.toLowerCase() === modelId.toLowerCase(),
    );
    if (catalogMatch?.displayName) {
      return catalogMatch.displayName;
    }
    if (providerId === 'cloudflare' || providerId === 'cloudflare-workers-ai') {
      const shared = findCatalogModelByApiId(providerId, modelId);
      if (shared) {
        return shared.displayName;
      }
    }
    return modelId;
  }

  const activeConversationMonitoring = computed<ContextMonitoringSnapshot | null>(() => {
    const activeId = conversations.activeConversationId.value;
    if (!activeId) {
      return null;
    }
    return contextMonitoringByConversation.value[activeId] ?? null;
  });

  const currentContextOverview = computed<ContextMonitoringSnapshot | null>(() => {
    const provider = activeProvider.value;
    const active = conversations.activeConversation.value;
    const health = backendHealth.value;
    const catalog = providerCatalog.value;
    const isReal = provider.mode === 'real';

    const resolvedProviderId = isReal
      ? (catalog.activeProvider ?? health.activeProvider ?? provider.id)
      : 'mock';
    const resolvedModelId = isReal
      ? (catalog.activeApiModelId ?? health.model ?? provider.model)
      : provider.model;
    const resolvedDisplayName = isReal
      ? (catalog.activeModelDisplayName ??
          health.modelDisplayName ??
          resolveDisplayNameFor(resolvedProviderId, resolvedModelId))
      : 'Built-in local mock';

    const capabilities = resolveActiveCapabilitiesFor(resolvedProviderId, resolvedModelId);

    const previewSession = active ?? {
      id: 'preview-active-session',
      title: 'Current Context',
      messages: [],
      createdAt: 0,
      updatedAt: 0,
    };

    const previewRequest = buildCompanionAIRequest({
      requestId: 'ctx-preview',
      conversation: previewSession,
      userMessage: '',
      channel: 'text',
      personality: character.personality.value,
      emotionalSnapshot: character.getEmotionalSnapshot(),
      settings,
      model: resolvedModelId,
      contextWindowSize: contextWindowSize.value,
      excludedMessageIds: active ? getExcludedMessageIdsForBuild(active.id) : undefined,
    });

    const lt = previewRequest.contextMetrics.layerTokens;
    const lastCompletedForChat = active
      ? (contextMonitoringByConversation.value[active.id] ?? null)
      : null;
    const recordedMsgCount = active
      ? monitoringMessageCountByConversation.value[active.id]
      : undefined;

    const matchesLatestCompleted = Boolean(
      lastCompletedForChat &&
        active &&
        lastCompletedForChat.provider === resolvedProviderId &&
        lastCompletedForChat.model === resolvedModelId &&
        recordedMsgCount === active.messages.length &&
        resolvedProviderId !== 'mock',
    );

    const baseReserved =
      resolvedProviderId === 'cloudflare-workers-ai'
        ? Math.max(1024, previewRequest.generationConfig.maxTokens)
        : previewRequest.generationConfig.maxTokens;

    const additionalInstructions = matchesLatestCompleted
      ? lastCompletedForChat!.contextComposition.additionalInstructions
      : unavailableMetric();

    const composition = lt
      ? {
          characterIdentity: estimatedMetric(lt.characterIdentity),
          emotionalContext: estimatedMetric(lt.emotionalContext),
          currentConversation: estimatedMetric(lt.currentConversation),
          userContext: estimatedMetric(lt.userContext),
          additionalInstructions,
          totalEstimatedInputTokens: estimatedMetric(
            lt.characterIdentity +
              lt.emotionalContext +
              lt.currentConversation +
              lt.userContext +
              (additionalInstructions.value ?? 0),
          ),
        }
      : collectPreparedContextComposition({
          systemPrompt: previewRequest.systemPrompt,
          messages: previewRequest.conversationContext.messages,
          userMessage: '',
        });

    return buildContextMonitoringSnapshot({
      requestId: matchesLatestCompleted
        ? lastCompletedForChat!.requestId
        : 'live-context-preview',
      conversationId: previewSession.id,
      provider: resolvedProviderId,
      providerMode: resolvedProviderId === 'mock' ? 'mock' : provider.mode,
      model: resolvedModelId,
      modelDisplayName: resolvedDisplayName,
      capabilities,
      contextComposition: composition,
      providerUsage: matchesLatestCompleted
        ? {
            inputTokens: lastCompletedForChat!.usage.inputTokens.value,
            outputTokens: lastCompletedForChat!.usage.outputTokens.value,
            thinkingTokens: lastCompletedForChat!.usage.thinkingTokens.value,
            totalTokens: lastCompletedForChat!.usage.totalTokens.value,
          }
        : null,
      reservedOutputTokens: matchesLatestCompleted
        ? lastCompletedForChat!.capacity.reservedOutputTokens
        : baseReserved,
      requestDurationMs: matchesLatestCompleted
        ? lastCompletedForChat!.diagnostics.requestDurationMs
        : null,
      timestamp: matchesLatestCompleted
        ? lastCompletedForChat!.diagnostics.timestamp
        : new Date().toISOString(),
    });
  });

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
      providerCatalog: providerCatalog.value,
      cloudflareDiagnostics: cloudflareDiagnostics.value,
      activeProvider:
        isReal && health.activeProvider
          ? `${provider.name} (${health.activeProvider})`
          : provider.name,
      activeModel: effectiveModel,
      thinkingLevel: isReal ? (lastUsage.value?.thinkingLevel ?? health.thinkingLevel) : null,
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
      lastUsage: lastUsage.value,
      lastRequestDiagnostics: lastRequestDiagnostics.value,
      currentContextOverview: currentContextOverview.value,
      activeConversationMonitoring: activeConversationMonitoring.value,
      latestRequestMonitoring: latestRequestMonitoring.value,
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
    activeRequestByConversation.clear();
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
    refreshProviders,
    selectBackendProvider,
    selectBackendModel,
    refreshCloudflareDiagnostics,
    runCloudflareDiagnosticTest,
  };
}
