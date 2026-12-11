import {
  COMPANION_API_VERSION,
  type CompanionApiRequestPayload,
  type CompanionApiSuccessResponse,
  type CompanionHealthResponse,
} from '../shared/companionApi.ts';
import { BackendApiError, isAbortError } from './errors.ts';
import type { ProviderRegistry } from './providers/providerRegistry.ts';

export class CompanionAIService {
  private readonly registry: ProviderRegistry;
  private readonly requestTimeoutMs: number;

  constructor(registry: ProviderRegistry, requestTimeoutMs = 25_000) {
    this.registry = registry;
    this.requestTimeoutMs = requestTimeoutMs;
  }

  getHealth(): CompanionHealthResponse {
    const providerStatus = this.registry.getActiveProviderStatus();
    return {
      status: providerStatus.configurationStatus === 'error' ? 'degraded' : 'ok',
      apiVersion: COMPANION_API_VERSION,
      activeProvider: providerStatus.id,
      providerMode: providerStatus.mode,
      model: providerStatus.model,
      configured: providerStatus.configured,
      configurationStatus: providerStatus.configurationStatus,
      configurationNote: providerStatus.configurationNote,
      timestamp: new Date().toISOString(),
    };
  }

  async respond(
    payload: CompanionApiRequestPayload,
    externalSignal?: AbortSignal,
  ): Promise<CompanionApiSuccessResponse> {
    if (externalSignal?.aborted) {
      throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
    }

    const provider = this.registry.getActiveProvider();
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
      const { model, response, validationStatus, validationNotes } =
        await provider.generateResponse(payload, controller.signal);

      if (externalSignal?.aborted) {
        throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
      }

      return {
        requestId: payload.requestId,
        conversationId: payload.conversationId,
        provider: provider.id,
        model,
        response,
        ...(validationStatus ? { validationStatus } : {}),
        ...(validationNotes && validationNotes.length > 0 ? { validationNotes } : {}),
      };
    } catch (err) {
      if (timedOut) {
        throw new BackendApiError(
          'TIMEOUT',
          'AI provider took too long to respond. Please retry.',
          504,
          true,
        );
      }
      if (externalSignal?.aborted || isAbortError(err)) {
        throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
      }
      throw err;
    } finally {
      clearTimeout(timeoutId);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    }
  }
}
