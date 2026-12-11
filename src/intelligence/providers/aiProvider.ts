import {
  COMPANION_API_ROUTES,
  type CompanionApiErrorCode,
  type CompanionApiErrorResponse,
  type CompanionApiRequestPayload,
  type CompanionApiSuccessResponse,
  type CompanionHealthResponse,
} from '../../../shared/companionApi';
import {
  CompanionAIError,
  type AIErrorCode,
  type AIProvider,
  type AIProviderConnectionStatus,
  type BackendHealthSnapshot,
  type CompanionAIRequest,
  type GenerationOptions,
} from '@/types/intelligence';

export interface BackendProxyProviderOptions {
  /** Server-side companion respond endpoint (defaults to /api/companion/respond). */
  endpointUrl?: string;
  /** Server-side health endpoint (defaults to /api/health). */
  healthUrl?: string;
  providerLabel?: string;
}

function mapServerErrorCode(code: CompanionApiErrorCode | string | undefined): AIErrorCode {
  switch (code) {
    case 'INVALID_CONFIG':
      return 'INVALID_CONFIG';
    case 'PROVIDER_UNAVAILABLE':
      return 'PROVIDER_ERROR';
    case 'INVALID_REQUEST':
    case 'PAYLOAD_TOO_LARGE':
      return 'INVALID_REQUEST';
    case 'INVALID_RESPONSE':
      return 'INVALID_RESPONSE';
    case 'EMPTY_RESPONSE':
      return 'EMPTY_RESPONSE';
    case 'RATE_LIMIT':
      return 'RATE_LIMIT';
    case 'TIMEOUT':
      return 'TIMEOUT';
    case 'CANCELLED':
      return 'CANCELLED';
    default:
      return 'PROVIDER_ERROR';
  }
}

function isErrorEnvelope(value: unknown): value is CompanionApiErrorResponse {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const err = (value as { error?: unknown }).error;
  return (
    typeof err === 'object' &&
    err !== null &&
    typeof (err as { code?: unknown }).code === 'string' &&
    typeof (err as { message?: unknown }).message === 'string'
  );
}

function isSuccessEnvelope(value: unknown): value is CompanionApiSuccessResponse {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.requestId === 'string' &&
    typeof record.conversationId === 'string' &&
    typeof record.response === 'object' &&
    record.response !== null
  );
}

/**
 * Backend-backed AIProvider adapter communicating with Gramy AI's Node.js server.
 *
 * Security boundary:
 * - Never embeds LLM API keys in browser code, Vite env variables, or storage.
 * - Sends prepared 4-layer context from the frontend Context Builder without overriding
 *   server-controlled provider or model configuration.
 * - Preserves requestId, conversationId, AbortSignal cancellation, and strict client validation.
 */
export class BackendProxyAIProvider implements AIProvider {
  readonly id = 'backend-api';
  readonly mode = 'real' as const;
  readonly supportsStreaming = false;

  private readonly endpointUrl: string;
  private readonly healthUrl: string;
  private readonly baseLabel: string;

  private _model = 'server-managed';
  private _connectionStatus: AIProviderConnectionStatus = 'unconfigured';
  private _configurationNote = 'Checking backend status…';
  private _lastHttpStatus: number | null = null;
  private _lastValidationNotes: string[] = [];

  constructor(options: BackendProxyProviderOptions = {}) {
    this.endpointUrl = options.endpointUrl?.trim() || COMPANION_API_ROUTES.respond;
    this.healthUrl = options.healthUrl?.trim() || COMPANION_API_ROUTES.health;
    this.baseLabel = options.providerLabel?.trim() || 'Backend AI API';
  }

  get name(): string {
    return this.baseLabel;
  }

  get model(): string {
    return this._model;
  }

  get connectionStatus(): AIProviderConnectionStatus {
    return this._connectionStatus;
  }

  get configurationNote(): string {
    return this._configurationNote;
  }

  get lastHttpStatus(): number | null {
    return this._lastHttpStatus;
  }

  get lastValidationNotes(): readonly string[] {
    return this._lastValidationNotes;
  }

  async checkHealth(signal?: AbortSignal): Promise<BackendHealthSnapshot> {
    try {
      const response = await fetch(this.healthUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal,
      });

      if (!response.ok) {
        this._connectionStatus = 'error';
        this._configurationNote = `Backend health check returned HTTP ${response.status}.`;
        return {
          reachable: false,
          checking: false,
          apiVersion: null,
          healthStatus: 'unreachable',
          activeProvider: null,
          providerMode: null,
          model: null,
          configured: false,
          configurationStatus: 'error',
          configurationNote: this._configurationNote,
          checkedAt: Date.now(),
        };
      }

      const data = (await response.json()) as CompanionHealthResponse;
      this._model = data.model || 'server-managed';
      this._connectionStatus = data.configurationStatus;
      this._configurationNote = data.configurationNote;

      return {
        reachable: true,
        checking: false,
        apiVersion: data.apiVersion,
        healthStatus: data.status,
        activeProvider: data.activeProvider,
        providerMode: data.providerMode,
        model: data.model,
        configured: data.configured,
        configurationStatus: data.configurationStatus,
        configurationNote: data.configurationNote,
        checkedAt: Date.now(),
      };
    } catch {
      this._connectionStatus = 'error';
      this._configurationNote = 'Backend API is unreachable.';
      return {
        reachable: false,
        checking: false,
        apiVersion: null,
        healthStatus: 'unreachable',
        activeProvider: null,
        providerMode: null,
        model: null,
        configured: false,
        configurationStatus: 'error',
        configurationNote: this._configurationNote,
        checkedAt: Date.now(),
      };
    }
  }

  private buildPayload(request: CompanionAIRequest): CompanionApiRequestPayload {
    return {
      requestId: request.requestId,
      conversationId: request.conversationId,
      systemPrompt: request.systemPrompt,
      userMessage: request.userMessage,
      messages: request.conversationContext.messages.map((m) => ({
        role: m.role,
        content: m.content,
        createdAt: m.createdAt,
      })),
      characterContext: {
        characterName: request.identity.characterName,
        personality: request.identity.personality.name,
        mood: request.emotionalSnapshot.currentMood,
        state: request.emotionalSnapshot.currentState,
        emotionalContext: {
          comfort: request.emotionalSnapshot.comfort,
          positiveExperience: request.emotionalSnapshot.positiveExperience,
          negativeExperience: request.emotionalSnapshot.negativeExperience,
          recoveryStatus: request.emotionalSnapshot.recoveryStatus,
          dominantTrait: request.identity.dominantTrait,
          ...(request.emotionalSnapshot.interactionBoundaries
            ? {
                interactionBoundaries: {
                  tolerancePercent:
                    request.emotionalSnapshot.interactionBoundaries.tolerancePercent,
                  accumulatedStress:
                    request.emotionalSnapshot.interactionBoundaries.accumulatedStress,
                  stage: request.emotionalSnapshot.interactionBoundaries.stage,
                  pettingRefused: request.emotionalSnapshot.interactionBoundaries.pettingRefused,
                  recoveryStatus: request.emotionalSnapshot.interactionBoundaries.recoveryStatus,
                },
              }
            : {}),
        },
      },
      options: {
        temperature: request.generationConfig.temperature,
        maxOutputTokens: request.generationConfig.maxTokens,
      },
    };
  }

  async generateResponse(
    request: CompanionAIRequest,
    options: GenerationOptions = {},
  ): Promise<unknown> {
    this._lastValidationNotes = [];
    if (options.signal?.aborted) {
      throw new CompanionAIError('CANCELLED', 'Generation was cancelled.', false);
    }

    const timeoutMs = Math.max(options.timeoutMs ?? request.generationConfig.timeoutMs, 25_000);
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
          Accept: 'application/json',
        },
        signal: controller.signal,
        body: JSON.stringify(this.buildPayload(request)),
      });

      this._lastHttpStatus = response.status;

      const contentType = response.headers.get('content-type') ?? '';
      const parsedBody: unknown = contentType.includes('application/json')
        ? await response.json().catch(() => null)
        : await response.text().catch(() => '');

      if (!response.ok) {
        if (isErrorEnvelope(parsedBody)) {
          const mappedCode = mapServerErrorCode(parsedBody.error.code);
          if (mappedCode === 'INVALID_CONFIG') {
            this._connectionStatus = 'unconfigured';
            this._configurationNote = parsedBody.error.message;
          }
          throw new CompanionAIError(
            mappedCode,
            parsedBody.error.message,
            Boolean(parsedBody.error.retryable),
          );
        }

        if (response.status === 429) {
          throw new CompanionAIError(
            'RATE_LIMIT',
            'AI service is busy right now. Please retry in a moment.',
            true,
          );
        }

        throw new CompanionAIError(
          'PROVIDER_ERROR',
          `Backend AI API returned HTTP ${response.status}.`,
          response.status >= 500,
        );
      }

      if (isSuccessEnvelope(parsedBody)) {
        if (
          parsedBody.requestId !== request.requestId ||
          parsedBody.conversationId !== request.conversationId
        ) {
          throw new CompanionAIError(
            'INVALID_RESPONSE',
            'Backend response metadata did not match the active request.',
            true,
          );
        }
        if (parsedBody.model) {
          this._model = parsedBody.model;
        }
        this._lastValidationNotes = Array.isArray(parsedBody.validationNotes)
          ? parsedBody.validationNotes.filter((n): n is string => typeof n === 'string')
          : [];
        this._connectionStatus = 'ready';
        return parsedBody.response;
      }

      if (typeof parsedBody === 'string' && !parsedBody.trim()) {
        throw new CompanionAIError('EMPTY_RESPONSE', 'Backend API returned an empty body.', true);
      }

      return parsedBody;
    } catch (error) {
      if (error instanceof CompanionAIError) {
        throw error;
      }
      if (timedOut) {
        this._lastHttpStatus = 504;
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
      this._lastHttpStatus = null;
      throw new CompanionAIError(
        'NETWORK_ERROR',
        'Could not reach the backend AI API. Check server availability and retry.',
        true,
        error,
      );
    } finally {
      clearTimeout(timeoutId);
      options.signal?.removeEventListener('abort', onExternalAbort);
    }
  }
}

export const BackendAIProvider = BackendProxyAIProvider;
