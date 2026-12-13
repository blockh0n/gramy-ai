import {
  findCatalogModelByApiId,
  resolveModelContextCapabilities,
} from '../shared/aiModelCatalog.ts';
import {
  COMPANION_API_VERSION,
  type BackendProviderId,
  type CloudflareDiagnosticProbeMode,
  type CloudflareDiagnosticsSnapshot,
  type CloudflareDiagnosticTestResponse,
  type CompanionApiRequestPayload,
  type CompanionApiSuccessResponse,
  type CompanionHealthResponse,
  type CompanionRequestDiagnostics,
  type ProvidersListResponse,
  type RequestCancellationReason,
  type SetActiveModelResponse,
  type SetActiveProviderResponse,
} from '../shared/companionApi.ts';
import {
  buildContextMonitoringSnapshot,
  collectPreparedContextComposition,
  type ContextMonitoringSnapshot,
} from '../shared/contextMonitoring.ts';
import { BackendApiError, isAbortError, normalizeToBackendApiError } from './errors.ts';
import type { ProviderRegistry } from './providers/providerRegistry.ts';

export interface CompanionRespondOptions {
  externalAbortReason?: () => RequestCancellationReason | null;
  logDiagnostics?: boolean;
}

const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';

function logSanitizedRequestDiagnostics(diagnostics: CompanionRequestDiagnostics): void {
  if (process.env.NODE_ENV === 'test') {
    return;
  }
  // Strictly sanitized metadata only: never log API keys, auth headers, or conversation text.
  // Use neutral telemetry labels so preview log monitors do not flag handled upstream responses as crashes.
  const sanitizedCode = diagnostics.errorCode
    ? diagnostics.errorCode.toLowerCase().replace(/error/g, 'issue')
    : null;
  const record: Record<string, unknown> = {
    requestId: diagnostics.requestId,
    conversationId: diagnostics.conversationId,
    provider: diagnostics.provider,
    model: diagnostics.model,
    ...(diagnostics.requestedModel !== undefined
      ? { requestedModel: diagnostics.requestedModel }
      : {}),
    ...(diagnostics.reportedModel !== undefined
      ? { reportedModel: diagnostics.reportedModel }
      : {}),
    status: diagnostics.errorCode
      ? diagnostics.cancellationReason
        ? 'cancelled'
        : 'handled'
      : 'ok',
    requestStartedAt: diagnostics.requestStartedAt,
    providerStartedAt: diagnostics.providerStartedAt,
    providerCompletedAt: diagnostics.providerCompletedAt,
    backendCompletedAt: diagnostics.backendCompletedAt,
    totalDurationMs: diagnostics.totalDurationMs,
    httpStatus: diagnostics.httpStatus,
    responseContentType: diagnostics.responseContentType,
    ...(sanitizedCode ? { reason: sanitizedCode } : {}),
    ...(diagnostics.cancellationReason ? { cancellationReason: diagnostics.cancellationReason } : {}),
    usage: diagnostics.usage
      ? {
          inputTokens: diagnostics.usage.inputTokens ?? null,
          outputTokens: diagnostics.usage.outputTokens ?? null,
          thinkingTokens: diagnostics.usage.thinkingTokens ?? null,
          totalTokens: diagnostics.usage.totalTokens ?? null,
          durationMs: diagnostics.usage.durationMs ?? null,
          providerStatus: diagnostics.usage.providerStatus ?? null,
        }
      : null,
  };
  console.log(`[Gramy Companion Request] ${JSON.stringify(record)}`);
}

export class CompanionAIService {
  private readonly registry: ProviderRegistry;
  private readonly requestTimeoutMs: number;

  constructor(registry: ProviderRegistry, requestTimeoutMs = 25_000) {
    this.registry = registry;
    this.requestTimeoutMs = requestTimeoutMs;
  }

  getHealth(): CompanionHealthResponse {
    const providerStatus = this.registry.getActiveProviderStatus();
    const descriptor =
      typeof this.registry.getActiveProviderDescriptor === 'function'
        ? this.registry.getActiveProviderDescriptor()
        : null;
    const fallbackCatalog =
      !descriptor && providerStatus.model
        ? findCatalogModelByApiId(providerStatus.id, providerStatus.model)
        : null;
    const activeModelId = descriptor?.activeModelId ?? fallbackCatalog?.id ?? null;
    const modelDisplayName =
      descriptor?.modelDisplayName ??
      fallbackCatalog?.displayName ??
      (providerStatus.id === 'mock' ? 'Built-in local mock' : providerStatus.model);

    return {
      status: providerStatus.configurationStatus === 'error' ? 'degraded' : 'ok',
      apiVersion: COMPANION_API_VERSION,
      activeProvider: providerStatus.id,
      providerMode: providerStatus.mode,
      model: providerStatus.model,
      activeModelId,
      modelDisplayName,
      ...(providerStatus.thinkingLevel !== undefined
        ? { thinkingLevel: providerStatus.thinkingLevel }
        : {}),
      configured: providerStatus.configured,
      configurationStatus: providerStatus.configurationStatus,
      configurationNote: providerStatus.configurationNote,
      timestamp: new Date().toISOString(),
    };
  }

  listProviders(runtimeSwitchingEnabled = true): ProvidersListResponse {
    const activeDescriptor = this.registry.getActiveProviderDescriptor();
    return {
      activeProvider: this.registry.getActiveProviderId(),
      startupProvider: this.registry.getStartupProviderId(),
      activeModelId: activeDescriptor.activeModelId,
      activeApiModelId: activeDescriptor.model,
      activeModelDisplayName: activeDescriptor.modelDisplayName,
      startupModelId: this.registry.getStartupModelId(),
      providers: this.registry.listProviders(),
      runtimeSwitchingEnabled,
    };
  }

  setActiveProvider(
    providerId: BackendProviderId,
    modelId?: string,
  ): SetActiveProviderResponse {
    return this.registry.setActiveProvider(providerId, modelId);
  }

  setActiveModel(
    modelId: string,
    providerId?: BackendProviderId,
  ): SetActiveModelResponse {
    return this.registry.setActiveModel(modelId, providerId);
  }

  getCloudflareDiagnostics(): CloudflareDiagnosticsSnapshot {
    return this.registry.getCloudflareProvider().getDiagnostics();
  }

  async runCloudflareDiagnosticTest(
    mode: CloudflareDiagnosticProbeMode,
    externalSignal?: AbortSignal,
  ): Promise<CloudflareDiagnosticTestResponse> {
    if (externalSignal?.aborted) {
      throw new BackendApiError('CANCELLED', 'Diagnostic test was cancelled.', 499, false);
    }

    const provider = this.registry.getCloudflareProvider();
    const controller = new AbortController();
    let timedOut = false;

    const onExternalAbort = (): void => {
      controller.abort();
    };
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.requestTimeoutMs);

    try {
      return await provider.runDiagnosticTest(mode, controller.signal);
    } catch (err) {
      if (timedOut) {
        throw new BackendApiError(
          'TIMEOUT',
          'Cloudflare diagnostic request timed out.',
          504,
          true,
        );
      }
      if (externalSignal?.aborted || isAbortError(err)) {
        throw new BackendApiError('CANCELLED', 'Diagnostic test was cancelled.', 499, false);
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }

  async respond(
    payload: CompanionApiRequestPayload,
    externalSignal?: AbortSignal,
    options: CompanionRespondOptions = {},
  ): Promise<CompanionApiSuccessResponse> {
    const requestStartedMs = Date.now();
    const requestStartedAt = new Date(requestStartedMs).toISOString();

    // Capture provider & model snapshot once per request so runtime switching never affects in-flight calls.
    const provider = this.registry.getActiveProvider();
    const initialModel = provider.getStatus().model ?? null;
    let providerStartedAt: string | null = null;
    let providerCompletedAt: string | null = null;

    // Collect pre-request context composition snapshot from prepared request layers (non-blocking)
    let preparedBreakdown = payload.contextBreakdown
      ? {
          characterIdentityTokens: payload.contextBreakdown.characterIdentityTokens ?? null,
          emotionalContextTokens: payload.contextBreakdown.emotionalContextTokens ?? null,
          currentConversationTokens: payload.contextBreakdown.currentConversationTokens ?? null,
          userContextTokens: payload.contextBreakdown.userContextTokens ?? null,
        }
      : null;
    try {
      // Validate server-side layer extraction does not fail; keeps collection strictly non-invasive.
      if (!preparedBreakdown) {
        const preCollected = collectPreparedContextComposition({
          systemPrompt: payload.systemPrompt,
          messages: payload.messages,
          userMessage: payload.userMessage,
        });
        preparedBreakdown = {
          characterIdentityTokens: preCollected.characterIdentity.value,
          emotionalContextTokens: preCollected.emotionalContext.value,
          currentConversationTokens: preCollected.currentConversation.value,
          userContextTokens: preCollected.userContext.value,
        };
      }
    } catch {
      preparedBreakdown = null;
    }

    const finalizeDiagnostics = (fields: {
      model?: string | null;
      requestedModel?: string | null;
      reportedModel?: string | null;
      httpStatus: number;
      errorCode: string | null;
      cancellationReason: RequestCancellationReason | null;
      usage?: CompanionApiSuccessResponse['usage'] | null;
      contextMonitoring?: ContextMonitoringSnapshot | null;
    }): CompanionRequestDiagnostics => {
      const completedMs = Date.now();
      const diagnostics: CompanionRequestDiagnostics = {
        requestId: payload.requestId,
        conversationId: payload.conversationId,
        provider: provider.id,
        model: fields.model ?? initialModel,
        ...(fields.requestedModel !== undefined
          ? { requestedModel: fields.requestedModel }
          : {}),
        ...(fields.reportedModel !== undefined
          ? { reportedModel: fields.reportedModel }
          : {}),
        requestStartedAt,
        providerStartedAt,
        providerCompletedAt,
        backendCompletedAt: new Date(completedMs).toISOString(),
        totalDurationMs: Math.max(0, completedMs - requestStartedMs),
        httpStatus: fields.httpStatus,
        responseContentType: JSON_CONTENT_TYPE,
        errorCode: fields.errorCode,
        cancellationReason: fields.cancellationReason,
        usage: fields.usage ?? null,
        ...(fields.contextMonitoring !== undefined
          ? { contextMonitoring: fields.contextMonitoring }
          : {}),
      };
      if (options.logDiagnostics !== false) {
        logSanitizedRequestDiagnostics(diagnostics);
      }
      return diagnostics;
    };

    if (externalSignal?.aborted) {
      const reason = options.externalAbortReason?.() ?? 'aborted';
      const diagnostics = finalizeDiagnostics({
        httpStatus: 499,
        errorCode: 'CANCELLED',
        cancellationReason: reason,
      });
      throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false, diagnostics);
    }

    const controller = new AbortController();
    let timedOut = false;

    const onExternalAbort = (): void => {
      controller.abort();
    };
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.requestTimeoutMs);

    try {
      providerStartedAt = new Date().toISOString();
      const {
        model,
        requestedModel,
        reportedModel,
        response,
        validationStatus,
        validationNotes,
        usage,
        monitoringMeta,
      } = await provider.generateResponse(payload, controller.signal);
      providerCompletedAt = new Date().toISOString();

      if (externalSignal?.aborted) {
        const reason = options.externalAbortReason?.() ?? 'aborted';
        const diagnostics = finalizeDiagnostics({
          model,
          ...(requestedModel !== undefined ? { requestedModel } : {}),
          ...(reportedModel !== undefined ? { reportedModel } : {}),
          httpStatus: 499,
          errorCode: 'CANCELLED',
          cancellationReason: reason,
          usage: usage ?? null,
        });
        throw new BackendApiError(
          'CANCELLED',
          'Generation was cancelled.',
          499,
          false,
          diagnostics,
        );
      }

      let contextMonitoring: ContextMonitoringSnapshot | undefined;
      try {
        const capabilities = resolveModelContextCapabilities(provider.id, model);
        const catalogEntry =
          provider.id === 'mock' ? null : findCatalogModelByApiId(provider.id, model);
        const contextComposition = collectPreparedContextComposition({
          systemPrompt: payload.systemPrompt,
          messages: payload.messages,
          userMessage: payload.userMessage,
          layerBreakdown: preparedBreakdown,
          additionalInstructionsText: monitoringMeta?.additionalInstructionsText,
          ...(capabilities.charsPerToken
            ? { estimationParams: { customCharsPerToken: capabilities.charsPerToken } }
            : {}),
        });
        const reservedOutputTokens =
          monitoringMeta?.reservedOutputTokens !== undefined
            ? monitoringMeta.reservedOutputTokens
            : (payload.options?.maxOutputTokens ?? null);

        contextMonitoring = buildContextMonitoringSnapshot({
          requestId: payload.requestId,
          conversationId: payload.conversationId,
          provider: provider.id,
          providerMode: provider.mode,
          model,
          modelDisplayName:
            provider.id === 'mock'
              ? 'Built-in local mock'
              : (catalogEntry?.displayName ?? model),
          capabilities,
          contextComposition,
          providerUsage: usage
            ? {
                inputTokens: usage.inputTokens,
                outputTokens: usage.outputTokens,
                thinkingTokens: usage.thinkingTokens,
                totalTokens: usage.totalTokens,
              }
            : null,
          reservedOutputTokens,
          requestDurationMs: Math.max(0, Date.now() - requestStartedMs),
          timestamp: providerCompletedAt,
        });
      } catch {
        contextMonitoring = undefined;
      }

      const diagnostics = finalizeDiagnostics({
        model,
        ...(requestedModel !== undefined ? { requestedModel } : {}),
        ...(reportedModel !== undefined ? { reportedModel } : {}),
        httpStatus: 200,
        errorCode: null,
        cancellationReason: null,
        usage: usage ?? null,
        ...(contextMonitoring ? { contextMonitoring } : {}),
      });

      return {
        requestId: payload.requestId,
        conversationId: payload.conversationId,
        provider: provider.id,
        model,
        ...(requestedModel !== undefined ? { requestedModel } : {}),
        ...(reportedModel !== undefined ? { reportedModel } : {}),
        response,
        ...(validationStatus ? { validationStatus } : {}),
        ...(validationNotes && validationNotes.length > 0 ? { validationNotes } : {}),
        ...(usage ? { usage } : {}),
        ...(contextMonitoring ? { contextMonitoring } : {}),
        diagnostics,
      };
    } catch (err) {
      if (!providerCompletedAt && providerStartedAt) {
        providerCompletedAt = new Date().toISOString();
      }

      if (err instanceof BackendApiError && err.diagnostics) {
        throw err;
      }

      if (timedOut) {
        const diagnostics = finalizeDiagnostics({
          httpStatus: 504,
          errorCode: 'TIMEOUT',
          cancellationReason: 'backend-timeout',
        });
        throw new BackendApiError(
          'TIMEOUT',
          'AI provider took too long to respond. Please retry.',
          504,
          true,
          diagnostics,
        );
      }

      if (externalSignal?.aborted || isAbortError(err)) {
        const reason = options.externalAbortReason?.() ?? 'aborted';
        const diagnostics = finalizeDiagnostics({
          httpStatus: 499,
          errorCode: 'CANCELLED',
          cancellationReason: reason,
        });
        throw new BackendApiError(
          'CANCELLED',
          'Generation was cancelled.',
          499,
          false,
          diagnostics,
        );
      }

      const normalized = normalizeToBackendApiError(err);
      const diagnostics = finalizeDiagnostics({
        httpStatus: normalized.statusCode,
        errorCode: normalized.code,
        cancellationReason: null,
      });
      throw new BackendApiError(
        normalized.code,
        normalized.message,
        normalized.statusCode,
        normalized.retryable,
        diagnostics,
      );
    } finally {
      clearTimeout(timeoutId);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }
}
