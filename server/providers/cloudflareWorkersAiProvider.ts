import { findCatalogModelByApiId } from '../../shared/aiModelCatalog.ts';
import type {
  CompanionApiRequestPayload,
  CompanionApiUsageDiagnostics,
} from '../../shared/companionApi.ts';
import { validateAndNormalizeCompanionResponse } from '../../shared/companionResponseContract.ts';
import { DEFAULT_CLOUDFLARE_WORKERS_AI_MODEL, type ServerConfig } from '../config.ts';
import { BackendApiError, isAbortError } from '../errors.ts';
import {
  parseCloudflareErrorBody,
  sanitizeDiagnosticText,
  type FetchLike,
} from './cloudflareProvider.ts';
import type {
  ServerAIProvider,
  ServerProviderGenerationResult,
  ServerProviderStatus,
} from './types.ts';

const CLOUDFLARE_API_ORIGIN = 'https://api.cloudflare.com';

const WORKERS_AI_JSON_SYSTEM_REMINDER =
  'Output format requirement: Respond with ONLY a single valid JSON object matching the required contract ("message" string, optional "emotionalIntent", optional "conversationalIntent"). Do not wrap the JSON in markdown code fences or include reasoning or text outside the JSON object.';

interface OpenAIChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface WorkersAiUsagePayload {
  prompt_tokens?: unknown;
  completion_tokens?: unknown;
  total_tokens?: unknown;
  completion_tokens_details?: {
    reasoning_tokens?: unknown;
  };
}

interface WorkersAiChatCompletionResponse {
  model?: unknown;
  choices?: Array<{
    message?: {
      content?: unknown;
    };
  }>;
  usage?: WorkersAiUsagePayload;
  result?: {
    response?: unknown;
    usage?: WorkersAiUsagePayload;
  };
}

export type CloudflareWorkersAiConfig = Pick<
  ServerConfig,
  | 'cloudflareAccountId'
  | 'cloudflareApiToken'
  | 'cloudflareWorkersAiModel'
  | 'cloudflareWorkersAiConfigError'
>;

function toSafeTokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : null;
}

function buildWorkersAiSystemPrompt(systemPrompt: string): string {
  const trimmed = systemPrompt.trim();
  if (!trimmed) {
    return WORKERS_AI_JSON_SYSTEM_REMINDER;
  }
  return `${trimmed}\n\n${WORKERS_AI_JSON_SYSTEM_REMINDER}`;
}

function buildWorkersAiMessages(request: CompanionApiRequestPayload): OpenAIChatMessage[] {
  const messages: OpenAIChatMessage[] = [
    {
      role: 'system',
      content: buildWorkersAiSystemPrompt(request.systemPrompt),
    },
  ];

  for (const msg of request.messages) {
    messages.push({
      role: msg.role === 'assistant' ? 'assistant' : 'user',
      content: msg.content,
    });
  }

  const trimmedUserMsg = request.userMessage.trim();
  const last = messages[messages.length - 1];
  if (!last || last.role !== 'user' || last.content.trim() !== trimmedUserMsg) {
    messages.push({
      role: 'user',
      content: trimmedUserMsg,
    });
  }

  return messages;
}

function stripReasoningTags(text: string): string {
  return text.replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '').trim();
}

function extractWorkersAiContent(payload: WorkersAiChatCompletionResponse): string | null {
  const firstChoice = Array.isArray(payload.choices) ? payload.choices[0] : undefined;
  const rawContent = firstChoice?.message?.content;

  if (typeof rawContent === 'string') {
    return stripReasoningTags(rawContent);
  }

  if (Array.isArray(rawContent)) {
    const textParts: string[] = [];
    for (const part of rawContent) {
      if (
        typeof part === 'object' &&
        part !== null &&
        typeof (part as { text?: unknown }).text === 'string'
      ) {
        textParts.push((part as { text: string }).text);
      }
    }
    if (textParts.length > 0) {
      return stripReasoningTags(textParts.join('\n'));
    }
  }

  if (typeof payload.result?.response === 'string') {
    return stripReasoningTags(payload.result.response);
  }

  return null;
}

function buildUsageDiagnostics(
  model: string,
  usagePayload: WorkersAiUsagePayload | undefined,
  durationMs: number,
  providerStatus: number,
): CompanionApiUsageDiagnostics {
  const inputTokens = toSafeTokenCount(usagePayload?.prompt_tokens);
  const outputTokens = toSafeTokenCount(usagePayload?.completion_tokens);
  const thinkingTokens = toSafeTokenCount(
    usagePayload?.completion_tokens_details?.reasoning_tokens,
  );
  const totalTokens = toSafeTokenCount(usagePayload?.total_tokens);

  return {
    provider: 'cloudflare-workers-ai',
    model,
    thinkingLevel: null,
    inputTokens,
    outputTokens,
    thinkingTokens,
    totalTokens,
    durationMs: Math.max(0, Math.round(durationMs)),
    providerStatus,
  };
}

function formatErrorSuffix(
  status: number,
  errorCode: string | null,
  sanitizedDetail: string,
): string {
  const parts: string[] = [`HTTP ${status}`];
  if (errorCode) {
    parts.push(`code ${errorCode}`);
  }
  const detail = sanitizedDetail ? ` — ${sanitizedDetail}` : '';
  return `(${parts.join(', ')})${detail}`;
}

/**
 * Normalizes non-2xx Cloudflare Workers AI responses cleanly without silent fallback
 * or exposure of credentials, headers, or user messages.
 */
export function classifyWorkersAiHttpError(params: {
  status: number;
  rawBodyText: string;
  model: string;
  redactions?: readonly (string | null | undefined)[];
}): BackendApiError {
  const { status, rawBodyText, model, redactions = [] } = params;
  const parsed = parseCloudflareErrorBody(rawBodyText);
  const errorCode = parsed.code;
  const errorParam = parsed.param?.toLowerCase() ?? null;
  const errorType = parsed.type?.toLowerCase() ?? null;
  const sanitizedDetail = sanitizeDiagnosticText(parsed.message, redactions);
  const haystack = `${errorCode ?? ''} ${errorType ?? ''} ${errorParam ?? ''} ${sanitizedDetail}`.toLowerCase();

  if (status === 408) {
    return new BackendApiError(
      'TIMEOUT',
      `Cloudflare Workers AI request timed out for ${model} ${formatErrorSuffix(status, errorCode, sanitizedDetail)}.`,
      504,
      true,
    );
  }

  // Quota / Neurons / Rate limit checks
  const isQuotaOrRateLimit =
    status === 429 ||
    /\b(neurons|daily[_ ]?limit|free[_ ]?tier|quota|rate[_ ]?limit|too many requests|requests per minute|throttl)\b/i.test(
      haystack,
    );
  if (isQuotaOrRateLimit) {
    return new BackendApiError(
      'RATE_LIMIT',
      `Cloudflare Workers AI quota or rate limit reached for ${model} ${formatErrorSuffix(status, errorCode, sanitizedDetail)}. Wait for quota reset or retry shortly.`,
      429,
      true,
    );
  }

  // Plan / billing limits (distinct from AI Gateway Unified Billing)
  const isBillingError =
    status === 402 ||
    /\b(billing|payment required|insufficient[_ ]?credits?|insufficient[_ ]?balance|paid[_ ]?(plan|tier)|upgrade required|spending limit|budget exceeded)\b/i.test(
      haystack,
    );
  if (isBillingError) {
    return new BackendApiError(
      'INVALID_CONFIG',
      `Cloudflare Workers AI rejected the request due to account billing or plan limits ${formatErrorSuffix(status, errorCode, sanitizedDetail)}.`,
      status === 402 ? 402 : 503,
      false,
    );
  }

  // Auth / API token / permissions
  if (
    status === 401 ||
    status === 403 ||
    errorCode === '10000' ||
    errorCode === '6003' ||
    errorCode === '9109' ||
    /\b(invalid (api )?token|authentication error|unauthorized|permission|forbidden|unable to authenticate)\b/i.test(
      haystack,
    )
  ) {
    return new BackendApiError(
      'INVALID_CONFIG',
      `Cloudflare Workers AI rejected CLOUDFLARE_API_TOKEN or account permissions ${formatErrorSuffix(status, errorCode, sanitizedDetail)}. Verify CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (Workers AI Read/Run permission).`,
      503,
      false,
    );
  }

  // Unsupported request parameters
  const isUnsupportedParam =
    (errorParam !== null && ['response_format', 'temperature', 'max_tokens'].includes(errorParam)) ||
    /\b(response_format|json_object|max_tokens|temperature|unsupported parameter|unknown parameter|not supported for this model)\b/i.test(
      haystack,
    );
  if (status === 400 && isUnsupportedParam) {
    return new BackendApiError(
      'INVALID_CONFIG',
      `Cloudflare Workers AI rejected an unsupported parameter for ${model} ${formatErrorSuffix(status, errorCode, sanitizedDetail)}.`,
      400,
      false,
    );
  }

  // Invalid or unavailable model
  const isInvalidModel =
    errorParam === 'model' ||
    /\b(invalid model|unknown model|no such model|unsupported model|model_not_found|invalid_model|model ['"`]?[^'"`\s]+['"`]? (not found|does not exist|unavailable))\b/i.test(
      haystack,
    ) ||
    (status === 404 && /\bmodel\b/i.test(haystack));
  if (isInvalidModel) {
    return new BackendApiError(
      'INVALID_CONFIG',
      `Cloudflare Workers AI rejected model "${model}" ${formatErrorSuffix(status, errorCode, sanitizedDetail)}.`,
      status === 404 ? 502 : 400,
      false,
    );
  }

  if (status === 404) {
    return new BackendApiError(
      'INVALID_CONFIG',
      `Cloudflare Workers AI endpoint or account route was not found ${formatErrorSuffix(status, errorCode, sanitizedDetail)}.`,
      502,
      false,
    );
  }

  if (status >= 500) {
    const safeDetail = parsed.format === 'text' ? '' : sanitizedDetail;
    const isUnavailable = status === 502 || status === 503 || status === 504;
    return new BackendApiError(
      isUnavailable ? 'PROVIDER_UNAVAILABLE' : 'PROVIDER_ERROR',
      isUnavailable
        ? `Cloudflare Workers AI (${model}) is temporarily unavailable ${formatErrorSuffix(status, errorCode, safeDetail)}. Please retry shortly.`
        : `Cloudflare Workers AI (${model}) encountered a server error ${formatErrorSuffix(status, errorCode, safeDetail)}. Please retry.`,
      isUnavailable ? 503 : 502,
      true,
    );
  }

  if (status === 400) {
    return new BackendApiError(
      'INVALID_REQUEST',
      `Cloudflare Workers AI rejected the request for ${model} ${formatErrorSuffix(status, errorCode, sanitizedDetail)}.`,
      400,
      false,
    );
  }

  return new BackendApiError(
    'PROVIDER_ERROR',
    `Cloudflare Workers AI (${model}) returned an error ${formatErrorSuffix(status, errorCode, sanitizedDetail)}.`,
    502,
    false,
  );
}

/**
 * Isolated server-side Cloudflare Workers AI provider.
 *
 * - Authenticates directly with CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN.
 * - Does NOT require CLOUDFLARE_GATEWAY_ID and does NOT send cf-aig-gateway-id or use AI Gateway Unified Billing.
 * - Enforces the shared Companion Response Contract with zero silent fallback.
 */
export class CloudflareWorkersAIProvider implements ServerAIProvider {
  readonly id = 'cloudflare-workers-ai' as const;
  readonly mode = 'real' as const;

  private readonly accountId: string | null;
  private readonly apiToken: string | null;
  private model: string;
  private readonly configError: string | null;
  private readonly fetchImpl: FetchLike;

  constructor(config: CloudflareWorkersAiConfig, fetchImpl: FetchLike = fetch) {
    this.accountId = config.cloudflareAccountId;
    this.apiToken = config.cloudflareApiToken;
    this.model = config.cloudflareWorkersAiModel || DEFAULT_CLOUDFLARE_WORKERS_AI_MODEL;
    this.configError = config.cloudflareWorkersAiConfigError;
    this.fetchImpl = fetchImpl;
  }

  getModel(): string {
    return this.model;
  }

  setModel(model: string): void {
    this.model = model;
  }

  private getMissingConfigFields(): string[] {
    const missing: string[] = [];
    if (!this.accountId) {
      missing.push('CLOUDFLARE_ACCOUNT_ID');
    }
    if (!this.apiToken) {
      missing.push('CLOUDFLARE_API_TOKEN');
    }
    return missing;
  }

  getEndpointUrl(): string {
    if (!this.accountId) {
      throw new BackendApiError(
        'INVALID_CONFIG',
        'CLOUDFLARE_ACCOUNT_ID is not configured on the server.',
        503,
        false,
      );
    }
    return `${CLOUDFLARE_API_ORIGIN}/client/v4/accounts/${encodeURIComponent(
      this.accountId,
    )}/ai/v1/chat/completions`;
  }

  getStatus(): ServerProviderStatus {
    if (this.configError) {
      return {
        id: this.id,
        mode: this.mode,
        model: this.model,
        thinkingLevel: null,
        configured: false,
        configurationStatus: 'error',
        configurationNote: this.configError,
      };
    }

    const missing = this.getMissingConfigFields();
    if (missing.length > 0) {
      return {
        id: this.id,
        mode: this.mode,
        model: this.model,
        thinkingLevel: null,
        configured: false,
        configurationStatus: 'unconfigured',
        configurationNote: `Missing server configuration: ${missing.join(', ')}. Add them in Settings > Secrets to enable direct Cloudflare Workers AI (AI Gateway ID not required).`,
      };
    }

    return {
      id: this.id,
      mode: this.mode,
      model: this.model,
      thinkingLevel: null,
      configured: true,
      configurationStatus: 'ready',
      configurationNote: `Server-side Cloudflare Workers AI ready (${this.model}; direct Workers AI execution without AI Gateway).`,
    };
  }

  async generateResponse(
    request: CompanionApiRequestPayload,
    signal?: AbortSignal,
  ): Promise<ServerProviderGenerationResult> {
    if (signal?.aborted) {
      throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
    }

    // Snapshot active model once per request so runtime switching cannot affect in-flight calls.
    const activeModel = this.model;
    const status = this.getStatus();
    if (!status.configured) {
      throw new BackendApiError('INVALID_CONFIG', status.configurationNote, 503, false);
    }

    const endpointUrl = this.getEndpointUrl();
    const catalogEntry = findCatalogModelByApiId('cloudflare-workers-ai', activeModel);
    const supportsJsonMode = Boolean(catalogEntry?.capabilities.supportsJsonObjectMode);

    const requestedMaxTokens = request.options?.maxOutputTokens;
    const effectiveMaxTokens =
      typeof requestedMaxTokens === 'number'
        ? Math.max(1024, requestedMaxTokens)
        : 1024;

    const requestBody: Record<string, unknown> = {
      model: activeModel,
      messages: buildWorkersAiMessages(request),
      ...(typeof request.options?.temperature === 'number'
        ? { temperature: request.options.temperature }
        : {}),
      max_tokens: effectiveMaxTokens,
      ...(supportsJsonMode ? { response_format: { type: 'json_object' } } : {}),
    };

    const redactions: (string | null | undefined)[] = [
      this.apiToken,
      this.accountId,
      request.userMessage,
      ...request.messages.map((m) => m.content),
    ];

    const startedAt = Date.now();
    let upstreamResponse: Response;
    try {
      upstreamResponse = await this.fetchImpl(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiToken}`,
        },
        signal,
        body: JSON.stringify(requestBody),
      });
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) {
        throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
      }
      throw new BackendApiError(
        'PROVIDER_UNAVAILABLE',
        `Unable to reach Cloudflare Workers AI for ${activeModel}. Check network connectivity and retry.`,
        503,
        true,
      );
    }

    if (signal?.aborted) {
      throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
    }

    const durationMs = Date.now() - startedAt;
    const rawBodyText = await upstreamResponse.text().catch(() => '');

    if (!upstreamResponse.ok) {
      throw classifyWorkersAiHttpError({
        status: upstreamResponse.status,
        rawBodyText,
        model: activeModel,
        redactions,
      });
    }

    let parsedBody: WorkersAiChatCompletionResponse;
    try {
      parsedBody = JSON.parse(rawBodyText) as WorkersAiChatCompletionResponse;
    } catch {
      throw new BackendApiError(
        'INVALID_RESPONSE',
        `Cloudflare Workers AI (${activeModel}) returned a non-JSON response.`,
        502,
        true,
      );
    }

    const content = extractWorkersAiContent(parsedBody);
    const validated = validateAndNormalizeCompanionResponse(content);
    if (!validated.ok) {
      const firstMsg = Array.isArray(parsedBody.choices)
        ? (parsedBody.choices[0]?.message as Record<string, unknown> | undefined)
        : undefined;
      const hasReasoningOnly =
        validated.errorCode === 'EMPTY_RESPONSE' &&
        Boolean(firstMsg && (firstMsg.reasoning || firstMsg.reasoning_content));
      throw new BackendApiError(
        validated.errorCode,
        hasReasoningOnly
          ? `Cloudflare Workers AI (${activeModel}) exhausted its output budget in internal reasoning before producing a final response.`
          : validated.message,
        502,
        true,
      );
    }

    const usagePayload = parsedBody.usage ?? parsedBody.result?.usage;
    const usage = buildUsageDiagnostics(
      activeModel,
      usagePayload,
      durationMs,
      upstreamResponse.status,
    );

    return {
      model: activeModel,
      response: validated.response,
      validationStatus: validated.validationStatus,
      validationNotes: validated.validationNotes,
      usage,
      monitoringMeta: {
        additionalInstructionsText: WORKERS_AI_JSON_SYSTEM_REMINDER,
        reservedOutputTokens: effectiveMaxTokens,
      },
    };
  }
}
