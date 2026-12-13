import {
  COMPANION_API_ROUTES,
  DEV_CONTROLS_HEADER,
  PROXY_SAFE_ERRORS_HEADER,
  SESSION_ID_HEADER,
  UPSTREAM_STATUS_HEADER,
  type BackendProviderId,
  type CloudflareDiagnosticProbeMode,
  type CloudflareDiagnosticsSnapshot,
  type CloudflareDiagnosticTestResponse,
  type CompanionApiErrorCode,
  type CompanionApiErrorResponse,
  type CompanionApiRequestPayload,
  type CompanionApiSuccessResponse,
  type CompanionHealthResponse,
  type CompanionRequestDiagnostics,
  type ProvidersListResponse,
  type RequestCancellationReason,
  type SetActiveModelResponse,
  type SetActiveProviderResponse,
} from '../../../shared/companionApi';
import type { ContextMonitoringSnapshot } from '../../../shared/contextMonitoring';
import type {
  EffectiveEntitlements,
  RequestTokenAccounting,
  TokenUsageMetrics,
} from '../../../shared/subscription/subscriptionTypes';
import { getOrCreateClientSessionId } from '@/services/sessionApi';
import {
  CompanionAIError,
  type AIErrorCode,
  type AIProvider,
  type AIProviderConnectionStatus,
  type BackendHealthSnapshot,
  type CompanionAIRequest,
  type GenerationOptions,
  type ProviderUsageDiagnostics,
} from '@/types/intelligence';

/**
 * Default minimum frontend timeout (70s), intentionally 5s above the backend's 65s
 * CompanionAIService timeout so the backend can finish cleanup and return a normalized
 * 504 TIMEOUT JSON error rather than racing the client abort timer at the exact same millisecond.
 */
export const DEFAULT_FRONTEND_MIN_TIMEOUT_MS = 70_000;

export interface BackendProxyProviderOptions {
  /** Server-side companion respond endpoint (defaults to /api/companion/respond). */
  endpointUrl?: string;
  /** Server-side health endpoint (defaults to /api/health). */
  healthUrl?: string;
  /** Server-side providers listing endpoint (defaults to /api/providers). */
  providersUrl?: string;
  /** Server-side active provider switch endpoint (defaults to /api/providers/active). */
  activeProviderUrl?: string;
  /** Server-side active model switch endpoint (defaults to /api/providers/model). */
  activeModelUrl?: string;
  /** Server-side developer Cloudflare diagnostics endpoint. */
  cloudflareDiagnosticsUrl?: string;
  /** Server-side developer Cloudflare diagnostic test endpoint. */
  cloudflareDiagnosticTestUrl?: string;
  providerLabel?: string;
  /** Optional minimum client timeout override (used by tests for deterministic timeout checks). */
  minTimeoutMs?: number;
  /** Optional provider for the active session identifier header (defaults to sessionStorage ID). */
  getSessionId?: () => string;
}

export interface PerRequestProxyDiagnostics {
  httpStatus: number | null;
  responseContentType: string | null;
  validationNotes: string[];
  usage: ProviderUsageDiagnostics | null;
  contextMonitoring: ContextMonitoringSnapshot | null;
  diagnostics: CompanionRequestDiagnostics;
  entitlements?: EffectiveEntitlements | null;
  sessionUsage?: TokenUsageMetrics | null;
  requestTokenAccounting?: RequestTokenAccounting | null;
}

export interface HtmlResponseInspection {
  isHtml: boolean;
  title: string | null;
  isStartupPage: boolean;
}

export function isJsonContentType(contentType: string | null | undefined): boolean {
  if (!contentType) {
    return false;
  }
  const normalized = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  return normalized === 'application/json' || normalized.endsWith('+json');
}

export function inspectHtmlResponse(
  contentType: string | null | undefined,
  bodyText: string,
): HtmlResponseInspection {
  const normalizedCt = (contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const trimmed = bodyText.trim();
  const hasHtmlHeader = normalizedCt === 'text/html' || normalizedCt === 'application/xhtml+xml';
  const hasHtmlSignature =
    /^<!doctype\s+html\b|^<html\b/i.test(trimmed) ||
    (/<head\b[\s\S]*<\/head>/i.test(trimmed) && /<body\b/i.test(trimmed)) ||
    (/<title\b[^>]*>[\s\S]*<\/title>/i.test(trimmed) &&
      /<(?:html|head|body|div|script|h1)\b/i.test(trimmed));

  if (!hasHtmlHeader && !hasHtmlSignature) {
    return { isHtml: false, title: null, isStartupPage: false };
  }

  const titleMatch = trimmed.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const rawTitle = titleMatch?.[1]?.replace(/\s+/g, ' ').trim() ?? null;
  const safeTitle = rawTitle ? rawTitle.slice(0, 80) : null;
  const isStartupPage = Boolean(
    (safeTitle && /starting server|warming up|loading/i.test(safeTitle)) ||
      /please wait while your application starts/i.test(trimmed),
  );

  return {
    isHtml: true,
    title: safeTitle,
    isStartupPage,
  };
}

function buildHtmlInfrastructureError(
  status: number,
  htmlInfo: HtmlResponseInspection,
): CompanionAIError {
  if (htmlInfo.isStartupPage) {
    const titleLabel = htmlInfo.title ? ` ("${htmlInfo.title}")` : '';
    return new CompanionAIError(
      'PROVIDER_ERROR',
      `Received a server startup HTML page${titleLabel} instead of a JSON API response (HTTP ${status}). The backend may be starting up or the hosting proxy intercepted an upstream 502/503/504 error. Please retry shortly.`,
      true,
    );
  }
  const titleLabel = htmlInfo.title ? ` ("${htmlInfo.title}")` : '';
  return new CompanionAIError(
    'PROVIDER_ERROR',
    `Received an HTML document${titleLabel} instead of a JSON API response (HTTP ${status}). The backend or proxy may be temporarily unavailable. Please retry shortly.`,
    true,
  );
}

interface ParsedStrictApiBody {
  ok: true;
  json: unknown;
  contentType: string;
}

interface InvalidStrictApiBody {
  ok: false;
  error: CompanionAIError;
  contentType: string;
}

async function readAndValidateJsonBody(
  response: Response,
  endpointLabel: string,
): Promise<ParsedStrictApiBody | InvalidStrictApiBody> {
  const contentType = response.headers.get('content-type') ?? '';
  const rawText = await response.text().catch(() => '');

  // Always detect HTML documents BEFORE attempting JSON.parse so startup/proxy pages never
  // leak raw HTML or trigger confusing JSON syntax errors.
  const htmlInfo = inspectHtmlResponse(contentType, rawText);
  if (htmlInfo.isHtml) {
    return {
      ok: false,
      contentType,
      error: buildHtmlInfrastructureError(response.status, htmlInfo),
    };
  }

  if (!isJsonContentType(contentType)) {
    if (!rawText.trim()) {
      return {
        ok: false,
        contentType,
        error: new CompanionAIError(
          'EMPTY_RESPONSE',
          `${endpointLabel} returned an empty non-JSON response (HTTP ${response.status}).`,
          true,
        ),
      };
    }
    return {
      ok: false,
      contentType,
      error: new CompanionAIError(
        'INVALID_RESPONSE',
        `${endpointLabel} returned unexpected content type "${contentType || 'unknown'}" instead of application/json (HTTP ${response.status}).`,
        response.status >= 500 || response.status === 200,
      ),
    };
  }

  if (!rawText.trim()) {
    return {
      ok: false,
      contentType,
      error: new CompanionAIError(
        'EMPTY_RESPONSE',
        `${endpointLabel} returned an empty JSON body (HTTP ${response.status}).`,
        true,
      ),
    };
  }

  try {
    return {
      ok: true,
      contentType,
      json: JSON.parse(rawText) as unknown,
    };
  } catch {
    return {
      ok: false,
      contentType,
      error: new CompanionAIError(
        'INVALID_RESPONSE',
        `${endpointLabel} returned malformed JSON (HTTP ${response.status}).`,
        true,
      ),
    };
  }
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
    case 'MESSAGE_LENGTH_EXCEEDED':
      return 'MESSAGE_LENGTH_EXCEEDED';
    case 'TOKEN_QUOTA_EXCEEDED':
      return 'TOKEN_QUOTA_EXCEEDED';
    case 'SESSION_REQUIRED':
      return 'SESSION_REQUIRED';
    case 'ENTITLEMENT_UNAVAILABLE':
      return 'ENTITLEMENT_UNAVAILABLE';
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

const MAX_TRACKED_REQUEST_DIAGNOSTICS = 25;

/**
 * Backend-backed AIProvider adapter communicating with Gramy AI's Node.js server.
 *
 * Security & reliability boundaries:
 * - Never embeds LLM API keys in browser code, Vite env variables, or storage.
 * - Requires JSON Content-Type and explicitly rejects HTML interstitial/startup documents
 *   before JSON parsing so raw HTML is never treated as a conversational reply.
 * - Tracks per-request diagnostics keyed by requestId so concurrent conversations never clobber
 *   each other's metadata, status, or usage metrics.
 */
export class BackendProxyAIProvider implements AIProvider {
  readonly id = 'backend-api';
  readonly mode = 'real' as const;
  readonly supportsStreaming = false;

  private readonly endpointUrl: string;
  private readonly healthUrl: string;
  private readonly providersUrl: string;
  private readonly activeProviderUrl: string;
  private readonly activeModelUrl: string;
  private readonly cloudflareDiagnosticsUrl: string;
  private readonly cloudflareDiagnosticTestUrl: string;
  private readonly baseLabel: string;
  private readonly minTimeoutMs: number;
  private readonly getSessionId: () => string;

  private _model = 'server-managed';
  private _connectionStatus: AIProviderConnectionStatus = 'unconfigured';
  private _configurationNote = 'Checking backend status…';
  private _lastHttpStatus: number | null = null;
  private _lastValidationNotes: string[] = [];
  private _lastUsage: ProviderUsageDiagnostics | null = null;
  private _lastContextMonitoring: ContextMonitoringSnapshot | null = null;
  private _lastRequestDiagnostics: CompanionRequestDiagnostics | null = null;
  private readonly requestDiagnosticsById = new Map<string, PerRequestProxyDiagnostics>();

  constructor(options: BackendProxyProviderOptions = {}) {
    this.endpointUrl = options.endpointUrl?.trim() || COMPANION_API_ROUTES.respond;
    this.healthUrl = options.healthUrl?.trim() || COMPANION_API_ROUTES.health;
    this.providersUrl = options.providersUrl?.trim() || COMPANION_API_ROUTES.providers;
    this.activeProviderUrl =
      options.activeProviderUrl?.trim() || COMPANION_API_ROUTES.activeProvider;
    this.activeModelUrl = options.activeModelUrl?.trim() || COMPANION_API_ROUTES.activeModel;
    this.cloudflareDiagnosticsUrl =
      options.cloudflareDiagnosticsUrl?.trim() || COMPANION_API_ROUTES.cloudflareDiagnostics;
    this.cloudflareDiagnosticTestUrl =
      options.cloudflareDiagnosticTestUrl?.trim() || COMPANION_API_ROUTES.cloudflareDiagnosticTest;
    this.baseLabel = options.providerLabel?.trim() || 'Backend AI API';
    this.minTimeoutMs =
      typeof options.minTimeoutMs === 'number' && options.minTimeoutMs > 0
        ? options.minTimeoutMs
        : DEFAULT_FRONTEND_MIN_TIMEOUT_MS;
    this.getSessionId = options.getSessionId ?? (() => getOrCreateClientSessionId());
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

  get lastUsage(): ProviderUsageDiagnostics | null {
    return this._lastUsage;
  }

  get lastContextMonitoring(): ContextMonitoringSnapshot | null {
    return this._lastContextMonitoring;
  }

  get lastRequestDiagnostics(): CompanionRequestDiagnostics | null {
    return this._lastRequestDiagnostics;
  }

  getRequestDiagnostics(requestId: string): PerRequestProxyDiagnostics | null {
    return this.requestDiagnosticsById.get(requestId) ?? null;
  }

  private recordRequestDiagnostics(
    requestId: string,
    entry: PerRequestProxyDiagnostics,
  ): void {
    this.requestDiagnosticsById.set(requestId, entry);
    if (this.requestDiagnosticsById.size > MAX_TRACKED_REQUEST_DIAGNOSTICS) {
      const oldestKey = this.requestDiagnosticsById.keys().next().value;
      if (oldestKey) {
        this.requestDiagnosticsById.delete(oldestKey);
      }
    }
    this._lastHttpStatus = entry.httpStatus;
    this._lastValidationNotes = [...entry.validationNotes];
    this._lastUsage = entry.usage;
    this._lastContextMonitoring = entry.contextMonitoring;
    this._lastRequestDiagnostics = entry.diagnostics;
  }

  async checkHealth(signal?: AbortSignal): Promise<BackendHealthSnapshot> {
    try {
      const response = await fetch(this.healthUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal,
      });

      const parsed = await readAndValidateJsonBody(response, 'Backend health check');
      if (!parsed.ok) {
        this._connectionStatus = 'error';
        this._configurationNote = parsed.error.message;
        return {
          reachable: false,
          checking: false,
          apiVersion: null,
          healthStatus: 'unreachable',
          activeProvider: null,
          providerMode: null,
          model: null,
          activeModelId: null,
          modelDisplayName: null,
          thinkingLevel: null,
          configured: false,
          configurationStatus: 'error',
          configurationNote: this._configurationNote,
          checkedAt: Date.now(),
        };
      }

      if (!response.ok) {
        this._connectionStatus = 'error';
        this._configurationNote = isErrorEnvelope(parsed.json)
          ? parsed.json.error.message
          : `Backend health check returned HTTP ${response.status}.`;
        return {
          reachable: false,
          checking: false,
          apiVersion: null,
          healthStatus: 'unreachable',
          activeProvider: null,
          providerMode: null,
          model: null,
          activeModelId: null,
          modelDisplayName: null,
          thinkingLevel: null,
          configured: false,
          configurationStatus: 'error',
          configurationNote: this._configurationNote,
          checkedAt: Date.now(),
        };
      }

      const data = parsed.json as CompanionHealthResponse;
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
        activeModelId: data.activeModelId ?? null,
        modelDisplayName: data.modelDisplayName ?? null,
        thinkingLevel: data.thinkingLevel ?? null,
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
        activeModelId: null,
        modelDisplayName: null,
        thinkingLevel: null,
        configured: false,
        configurationStatus: 'error',
        configurationNote: this._configurationNote,
        checkedAt: Date.now(),
      };
    }
  }

  async fetchProviders(signal?: AbortSignal): Promise<ProvidersListResponse> {
    let response: Response;
    try {
      response = await fetch(this.providersUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal,
      });
    } catch (error) {
      throw new CompanionAIError(
        'NETWORK_ERROR',
        'Could not reach backend provider registry.',
        true,
        error,
      );
    }

    const parsed = await readAndValidateJsonBody(response, 'Backend provider listing');
    if (!parsed.ok) {
      throw parsed.error;
    }

    if (!response.ok) {
      if (isErrorEnvelope(parsed.json)) {
        throw new CompanionAIError(
          mapServerErrorCode(parsed.json.error.code),
          parsed.json.error.message,
          Boolean(parsed.json.error.retryable),
        );
      }
      throw new CompanionAIError(
        'PROVIDER_ERROR',
        `Backend provider listing returned HTTP ${response.status}.`,
        response.status >= 500,
      );
    }

    return parsed.json as ProvidersListResponse;
  }

  async setActiveProvider(
    provider: BackendProviderId,
    options?: { modelId?: string; signal?: AbortSignal },
  ): Promise<SetActiveProviderResponse> {
    let response: Response;
    const payload: { provider: BackendProviderId; modelId?: string } = { provider };
    if (options?.modelId) {
      payload.modelId = options.modelId;
    }

    try {
      response = await fetch(this.activeProviderUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          [DEV_CONTROLS_HEADER]: '1',
        },
        cache: 'no-store',
        signal: options?.signal,
        body: JSON.stringify(payload),
      });
    } catch (error) {
      throw new CompanionAIError(
        'NETWORK_ERROR',
        'Could not reach backend to switch AI provider.',
        true,
        error,
      );
    }

    const parsed = await readAndValidateJsonBody(response, 'Provider switch');
    if (!parsed.ok) {
      throw parsed.error;
    }

    if (!response.ok) {
      if (isErrorEnvelope(parsed.json)) {
        throw new CompanionAIError(
          mapServerErrorCode(parsed.json.error.code),
          parsed.json.error.message,
          Boolean(parsed.json.error.retryable),
        );
      }
      throw new CompanionAIError(
        'PROVIDER_ERROR',
        `Failed to switch AI provider (HTTP ${response.status}).`,
        response.status >= 500,
      );
    }

    const data = parsed.json as SetActiveProviderResponse;
    this._model = data.model || this._model;
    this._connectionStatus = data.configurationStatus;
    return data;
  }

  async setActiveModel(
    modelId: string,
    options?: { provider?: BackendProviderId; signal?: AbortSignal },
  ): Promise<SetActiveModelResponse> {
    let response: Response;
    const payload: { modelId: string; provider?: BackendProviderId } = { modelId };
    if (options?.provider) {
      payload.provider = options.provider;
    }

    try {
      response = await fetch(this.activeModelUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          [DEV_CONTROLS_HEADER]: '1',
        },
        cache: 'no-store',
        signal: options?.signal,
        body: JSON.stringify(payload),
      });
    } catch (error) {
      throw new CompanionAIError(
        'NETWORK_ERROR',
        'Could not reach backend to switch AI model.',
        true,
        error,
      );
    }

    const parsed = await readAndValidateJsonBody(response, 'Model switch');
    if (!parsed.ok) {
      throw parsed.error;
    }

    if (!response.ok) {
      if (isErrorEnvelope(parsed.json)) {
        throw new CompanionAIError(
          mapServerErrorCode(parsed.json.error.code),
          parsed.json.error.message,
          Boolean(parsed.json.error.retryable),
        );
      }
      throw new CompanionAIError(
        'PROVIDER_ERROR',
        `Failed to switch AI model (HTTP ${response.status}).`,
        response.status >= 500,
      );
    }

    const data = parsed.json as SetActiveModelResponse;
    this._model = data.model || this._model;
    this._connectionStatus = data.configurationStatus;
    return data;
  }

  async fetchCloudflareDiagnostics(signal?: AbortSignal): Promise<CloudflareDiagnosticsSnapshot> {
    let response: Response;
    try {
      response = await fetch(this.cloudflareDiagnosticsUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal,
      });
    } catch (error) {
      throw new CompanionAIError(
        'NETWORK_ERROR',
        'Could not reach backend Cloudflare diagnostics.',
        true,
        error,
      );
    }

    const parsed = await readAndValidateJsonBody(response, 'Cloudflare diagnostics');
    if (!parsed.ok) {
      throw parsed.error;
    }

    if (!response.ok) {
      if (isErrorEnvelope(parsed.json)) {
        throw new CompanionAIError(
          mapServerErrorCode(parsed.json.error.code),
          parsed.json.error.message,
          Boolean(parsed.json.error.retryable),
        );
      }
      throw new CompanionAIError(
        'PROVIDER_ERROR',
        `Cloudflare diagnostics returned HTTP ${response.status}.`,
        response.status >= 500,
      );
    }

    return parsed.json as CloudflareDiagnosticsSnapshot;
  }

  async runCloudflareDiagnosticTest(
    mode: CloudflareDiagnosticProbeMode,
    signal?: AbortSignal,
  ): Promise<CloudflareDiagnosticTestResponse> {
    let response: Response;
    try {
      response = await fetch(this.cloudflareDiagnosticTestUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          [DEV_CONTROLS_HEADER]: '1',
        },
        cache: 'no-store',
        signal,
        body: JSON.stringify({ mode }),
      });
    } catch (error) {
      throw new CompanionAIError(
        'NETWORK_ERROR',
        'Could not reach backend to run Cloudflare diagnostic test.',
        true,
        error,
      );
    }

    const parsed = await readAndValidateJsonBody(response, 'Cloudflare diagnostic test');
    if (!parsed.ok) {
      throw parsed.error;
    }

    if (!response.ok) {
      if (isErrorEnvelope(parsed.json)) {
        throw new CompanionAIError(
          mapServerErrorCode(parsed.json.error.code),
          parsed.json.error.message,
          Boolean(parsed.json.error.retryable),
        );
      }
      throw new CompanionAIError(
        'PROVIDER_ERROR',
        `Cloudflare diagnostic test returned HTTP ${response.status}.`,
        response.status >= 500,
      );
    }

    return parsed.json as CloudflareDiagnosticTestResponse;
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
      ...(request.contextMetrics.layerTokens
        ? {
            contextBreakdown: {
              characterIdentityTokens: request.contextMetrics.layerTokens.characterIdentity,
              emotionalContextTokens: request.contextMetrics.layerTokens.emotionalContext,
              currentConversationTokens: request.contextMetrics.layerTokens.currentConversation,
              userContextTokens: request.contextMetrics.layerTokens.userContext,
            },
          }
        : {}),
    };
  }

  async generateResponse(
    request: CompanionAIRequest,
    options: GenerationOptions = {},
  ): Promise<unknown> {
    const requestStartedMs = Date.now();
    const requestStartedAt = new Date(requestStartedMs).toISOString();

    const buildFallbackDiagnostics = (fields: {
      provider?: string | null;
      model?: string | null;
      httpStatus: number | null;
      responseContentType: string | null;
      errorCode: string | null;
      cancellationReason: RequestCancellationReason | null;
      usage?: CompanionRequestDiagnostics['usage'];
      backendDiagnostics?: CompanionRequestDiagnostics;
    }): CompanionRequestDiagnostics => {
      const totalDurationMs = Math.max(0, Date.now() - requestStartedMs);
      const base = fields.backendDiagnostics;
      return {
        requestId: base?.requestId ?? request.requestId,
        conversationId: base?.conversationId ?? request.conversationId,
        provider: base?.provider ?? fields.provider ?? null,
        model: base?.model ?? fields.model ?? this._model,
        requestStartedAt: base?.requestStartedAt ?? requestStartedAt,
        providerStartedAt: base?.providerStartedAt ?? null,
        providerCompletedAt: base?.providerCompletedAt ?? null,
        backendCompletedAt: base?.backendCompletedAt ?? null,
        totalDurationMs,
        httpStatus: fields.httpStatus ?? base?.httpStatus ?? null,
        responseContentType: fields.responseContentType ?? base?.responseContentType ?? null,
        errorCode: fields.errorCode ?? base?.errorCode ?? null,
        cancellationReason: fields.cancellationReason ?? base?.cancellationReason ?? null,
        usage: fields.usage ?? base?.usage ?? null,
      };
    };

    if (options.signal?.aborted) {
      const diagnostics = buildFallbackDiagnostics({
        httpStatus: null,
        responseContentType: null,
        errorCode: 'CANCELLED',
        cancellationReason: 'user-cancelled',
      });
      this.recordRequestDiagnostics(request.requestId, {
        httpStatus: null,
        responseContentType: null,
        validationNotes: [],
        usage: null,
        contextMonitoring: null,
        diagnostics,
      });
      throw new CompanionAIError('CANCELLED', 'Generation was cancelled.', false);
    }

    const requestedTimeout = options.timeoutMs ?? request.generationConfig.timeoutMs;
    const timeoutMs = Math.max(requestedTimeout, this.minTimeoutMs);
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
      const sessionId = this.getSessionId();
      const response = await fetch(this.endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          [PROXY_SAFE_ERRORS_HEADER]: '1',
          [SESSION_ID_HEADER]: sessionId,
        },
        cache: 'no-store',
        signal: controller.signal,
        body: JSON.stringify(this.buildPayload(request)),
      });

      const upstreamStatusHeader = response.headers.get(UPSTREAM_STATUS_HEADER);
      const parsedUpstreamStatus = upstreamStatusHeader ? Number(upstreamStatusHeader) : NaN;
      const effectiveHttpStatus =
        Number.isInteger(parsedUpstreamStatus) && parsedUpstreamStatus >= 100
          ? parsedUpstreamStatus
          : response.status;

      const parsed = await readAndValidateJsonBody(response, 'Backend AI API');
      if (!parsed.ok) {
        const diagnostics = buildFallbackDiagnostics({
          httpStatus: effectiveHttpStatus,
          responseContentType: parsed.contentType || null,
          errorCode: parsed.error.code,
          cancellationReason: null,
        });
        this.recordRequestDiagnostics(request.requestId, {
          httpStatus: effectiveHttpStatus,
          responseContentType: parsed.contentType || null,
          validationNotes: [],
          usage: null,
          contextMonitoring: null,
          diagnostics,
        });
        throw parsed.error;
      }

      const parsedBody = parsed.json;

      if (!response.ok) {
        if (isErrorEnvelope(parsedBody)) {
          const mappedCode = mapServerErrorCode(parsedBody.error.code);
          if (mappedCode === 'INVALID_CONFIG') {
            this._connectionStatus = 'unconfigured';
            this._configurationNote = parsedBody.error.message;
          }
          const resolvedStatus = parsedBody.diagnostics?.httpStatus ?? effectiveHttpStatus;
          const diagnostics = buildFallbackDiagnostics({
            httpStatus: resolvedStatus,
            responseContentType: parsed.contentType || null,
            errorCode: mappedCode,
            cancellationReason: parsedBody.diagnostics?.cancellationReason ?? null,
            backendDiagnostics: parsedBody.diagnostics,
          });
          this.recordRequestDiagnostics(request.requestId, {
            httpStatus: resolvedStatus,
            responseContentType: parsed.contentType || null,
            validationNotes: [],
            usage: null,
            contextMonitoring: null,
            diagnostics,
          });
          throw new CompanionAIError(
            mappedCode,
            parsedBody.error.message,
            Boolean(parsedBody.error.retryable),
          );
        }

        if (effectiveHttpStatus === 429) {
          const diagnostics = buildFallbackDiagnostics({
            httpStatus: 429,
            responseContentType: parsed.contentType || null,
            errorCode: 'RATE_LIMIT',
            cancellationReason: null,
          });
          this.recordRequestDiagnostics(request.requestId, {
            httpStatus: 429,
            responseContentType: parsed.contentType || null,
            validationNotes: [],
            usage: null,
            contextMonitoring: null,
            diagnostics,
          });
          throw new CompanionAIError(
            'RATE_LIMIT',
            'AI service is busy right now. Please retry in a moment.',
            true,
          );
        }

        const diagnostics = buildFallbackDiagnostics({
          httpStatus: effectiveHttpStatus,
          responseContentType: parsed.contentType || null,
          errorCode: 'PROVIDER_ERROR',
          cancellationReason: null,
        });
        this.recordRequestDiagnostics(request.requestId, {
          httpStatus: effectiveHttpStatus,
          responseContentType: parsed.contentType || null,
          validationNotes: [],
          usage: null,
          contextMonitoring: null,
          diagnostics,
        });
        throw new CompanionAIError(
          'PROVIDER_ERROR',
          `Backend AI API returned HTTP ${effectiveHttpStatus}.`,
          effectiveHttpStatus >= 500 || effectiveHttpStatus === 424,
        );
      }

      if (!isSuccessEnvelope(parsedBody)) {
        const diagnostics = buildFallbackDiagnostics({
          httpStatus: response.status,
          responseContentType: parsed.contentType || null,
          errorCode: 'INVALID_RESPONSE',
          cancellationReason: null,
        });
        this.recordRequestDiagnostics(request.requestId, {
          httpStatus: response.status,
          responseContentType: parsed.contentType || null,
          validationNotes: [],
          usage: null,
          contextMonitoring: null,
          diagnostics,
        });
        throw new CompanionAIError(
          'INVALID_RESPONSE',
          'Backend AI API JSON response did not match the expected Companion API envelope.',
          true,
        );
      }

      if (
        parsedBody.requestId !== request.requestId ||
        parsedBody.conversationId !== request.conversationId
      ) {
        const diagnostics = buildFallbackDiagnostics({
          provider: parsedBody.provider ?? null,
          model: parsedBody.model ?? null,
          httpStatus: response.status,
          responseContentType: parsed.contentType || null,
          errorCode: 'INVALID_RESPONSE',
          cancellationReason: null,
          backendDiagnostics: parsedBody.diagnostics,
        });
        this.recordRequestDiagnostics(request.requestId, {
          httpStatus: response.status,
          responseContentType: parsed.contentType || null,
          validationNotes: [],
          usage: null,
          contextMonitoring: null,
          diagnostics,
        });
        throw new CompanionAIError(
          'INVALID_RESPONSE',
          'Backend response metadata did not match the active request.',
          true,
        );
      }

      if (parsedBody.model) {
        this._model = parsedBody.model;
      }

      const validationNotes = Array.isArray(parsedBody.validationNotes)
        ? parsedBody.validationNotes.filter((n): n is string => typeof n === 'string')
        : [];
      const usage: ProviderUsageDiagnostics | null = parsedBody.usage
        ? {
            provider: parsedBody.usage.provider ?? parsedBody.provider ?? null,
            model: parsedBody.usage.model || parsedBody.model || this._model,
            thinkingLevel: parsedBody.usage.thinkingLevel ?? null,
            inputTokens: parsedBody.usage.inputTokens ?? null,
            outputTokens: parsedBody.usage.outputTokens ?? null,
            thinkingTokens: parsedBody.usage.thinkingTokens ?? null,
            totalTokens: parsedBody.usage.totalTokens ?? null,
            durationMs: parsedBody.usage.durationMs ?? null,
            providerStatus: parsedBody.usage.providerStatus ?? response.status,
          }
        : null;

      const diagnostics = buildFallbackDiagnostics({
        provider: parsedBody.provider,
        model: parsedBody.model,
        httpStatus: response.status,
        responseContentType: parsed.contentType || null,
        errorCode: null,
        cancellationReason: null,
        usage: parsedBody.usage ?? null,
        backendDiagnostics: parsedBody.diagnostics,
      });

      const contextMonitoring =
        parsedBody.contextMonitoring ?? parsedBody.diagnostics?.contextMonitoring ?? null;

      this.recordRequestDiagnostics(request.requestId, {
        httpStatus: response.status,
        responseContentType: parsed.contentType || null,
        validationNotes,
        usage,
        contextMonitoring,
        diagnostics,
        entitlements: parsedBody.entitlements ?? null,
        sessionUsage: parsedBody.sessionUsage ?? null,
        requestTokenAccounting: parsedBody.requestTokenAccounting ?? null,
      });

      this._connectionStatus = 'ready';
      return parsedBody.response;
    } catch (error) {
      if (error instanceof CompanionAIError) {
        throw error;
      }
      if (timedOut) {
        const diagnostics = buildFallbackDiagnostics({
          httpStatus: 504,
          responseContentType: null,
          errorCode: 'TIMEOUT',
          cancellationReason: 'frontend-timeout',
        });
        this.recordRequestDiagnostics(request.requestId, {
          httpStatus: 504,
          responseContentType: null,
          validationNotes: [],
          usage: null,
          contextMonitoring: null,
          diagnostics,
        });
        throw new CompanionAIError(
          'TIMEOUT',
          'The response took too long and timed out. You can retry safely.',
          true,
          error,
        );
      }
      if (options.signal?.aborted) {
        const diagnostics = buildFallbackDiagnostics({
          httpStatus: null,
          responseContentType: null,
          errorCode: 'CANCELLED',
          cancellationReason: 'user-cancelled',
        });
        this.recordRequestDiagnostics(request.requestId, {
          httpStatus: null,
          responseContentType: null,
          validationNotes: [],
          usage: null,
          contextMonitoring: null,
          diagnostics,
        });
        throw new CompanionAIError('CANCELLED', 'Generation was cancelled.', false, error);
      }
      const diagnostics = buildFallbackDiagnostics({
        httpStatus: null,
        responseContentType: null,
        errorCode: 'NETWORK_ERROR',
        cancellationReason: null,
      });
      this.recordRequestDiagnostics(request.requestId, {
        httpStatus: null,
        responseContentType: null,
        validationNotes: [],
        usage: null,
        contextMonitoring: null,
        diagnostics,
      });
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
