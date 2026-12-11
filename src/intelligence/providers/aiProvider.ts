import {
  CompanionAIError,
  type AIProvider,
  type AIProviderConnectionStatus,
  type CompanionAIRequest,
  type GenerationOptions,
} from '@/types/intelligence';

export interface BackendProxyProviderOptions {
  /**
   * Secure server-side proxy URL (e.g. "/api/companion/chat") that holds private LLM credentials.
   * Intentionally left undefined in this frontend-only build so no API keys are ever exposed
   * in the browser and no non-existent endpoint is fabricated.
   */
  endpointUrl?: string;
  model?: string;
  providerLabel?: string;
}

/**
 * Vendor-independent real AI provider adapter designed to connect through a secure backend proxy.
 *
 * Security boundary:
 * - Never embeds LLM API keys in browser code, Vite env variables, localStorage, or sessionStorage.
 * - Expects the backend proxy to attach credentials server-side and return JSON matching
 *   `CompanionAIResponse` (validated client-side by `parseAndValidateAIResponse`).
 * - Ready for future SSE/chunked streaming via `GenerationOptions.onChunk`.
 */
export class BackendProxyAIProvider implements AIProvider {
  readonly id = 'backend-proxy';
  readonly name: string;
  readonly mode = 'real' as const;
  readonly model: string;
  readonly supportsStreaming = false;
  private readonly endpointUrl: string | undefined;

  constructor(options: BackendProxyProviderOptions = {}) {
    this.endpointUrl = options.endpointUrl?.trim() || undefined;
    this.model = options.model?.trim() || 'backend-proxy-unconfigured';
    this.name = options.providerLabel?.trim() || 'Secure Backend Proxy';
  }

  get connectionStatus(): AIProviderConnectionStatus {
    return this.endpointUrl ? 'ready' : 'unconfigured';
  }

  get configurationNote(): string {
    return this.endpointUrl
      ? `Connected via secure proxy (${this.endpointUrl})`
      : 'No backend AI proxy endpoint configured yet. Switch to Mock provider for local testing or connect a server-side proxy.';
  }

  async generateResponse(
    request: CompanionAIRequest,
    options: GenerationOptions = {},
  ): Promise<unknown> {
    if (!this.endpointUrl) {
      throw new CompanionAIError(
        'INVALID_CONFIG',
        'Real AI provider is not connected yet because no secure backend proxy endpoint is configured.',
        false,
      );
    }

    if (options.signal?.aborted) {
      throw new CompanionAIError('CANCELLED', 'Generation was cancelled.', false);
    }

    const timeoutMs = options.timeoutMs ?? request.generationConfig.timeoutMs;
    const controller = new AbortController();
    let timedOut = false;

    const onExternalAbort = (): void => {
      controller.abort();
    };
    options.signal?.addEventListener('abort', onExternalAbort, { once: true });

    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetch(this.endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        signal: controller.signal,
        body: JSON.stringify({
          requestId: request.requestId,
          conversationId: request.conversationId,
          model: request.model,
          systemPrompt: request.systemPrompt,
          messages: request.conversationContext.messages,
          userMessage: request.userMessage,
          generationConfig: request.generationConfig,
        }),
      });

      if (response.status === 429) {
        throw new CompanionAIError(
          'RATE_LIMIT',
          'AI service is busy right now. Please retry in a moment.',
          true,
        );
      }

      if (!response.ok) {
        throw new CompanionAIError(
          'PROVIDER_ERROR',
          `AI proxy returned status ${response.status}.`,
          response.status >= 500,
        );
      }

      const contentType = response.headers.get('content-type') ?? '';
      if (contentType.includes('application/json')) {
        return (await response.json()) as unknown;
      }

      const rawText = await response.text();
      if (!rawText.trim()) {
        throw new CompanionAIError('EMPTY_RESPONSE', 'AI proxy returned an empty body.', true);
      }
      return rawText;
    } catch (error) {
      if (error instanceof CompanionAIError) {
        throw error;
      }
      if (timedOut) {
        throw new CompanionAIError(
          'TIMEOUT',
          'The response took too long and timed out. You can retry safely.',
          true,
          error,
        );
      }
      if (options.signal?.aborted) {
        throw new CompanionAIError('CANCELLED', 'Generation was cancelled.', false, error);
      }
      throw new CompanionAIError(
        'NETWORK_ERROR',
        'Could not reach the AI service. Check your connection and retry.',
        true,
        error,
      );
    } finally {
      clearTimeout(timeoutId);
      options.signal?.removeEventListener('abort', onExternalAbort);
    }
  }
}
