import {
  findCatalogModelByApiId,
  resolveEffectiveModelThinkingLevel,
  validateModelThinkingLevel,
  type AIModelCapabilities,
  type ModelThinkingLevel,
  type ModelThinkingLevelValidationResult,
} from '../../shared/aiModelCatalog.ts';
import type {
  CloudflareDiagnosticProbeMode,
  CloudflareDiagnosticSource,
  CloudflareDiagnosticsSnapshot,
  CloudflareDiagnosticTestResponse,
  CloudflareErrorCategory,
  CloudflareParameterCompatibilityResult,
  CloudflareParameterProbeKey,
  CloudflareRequestDiagnostic,
  CompanionApiRequestPayload,
  CompanionApiUsageDiagnostics,
} from '../../shared/companionApi.ts';
import { validateAndNormalizeCompanionResponse } from '../../shared/companionResponseContract.ts';
import { DEFAULT_CLOUDFLARE_MODEL, type ServerConfig } from '../config.ts';
import { BackendApiError, isAbortError } from '../errors.ts';
import type {
  ServerAIProvider,
  ServerProviderGenerationResult,
  ServerProviderStatus,
} from './types.ts';

const CLOUDFLARE_API_ORIGIN = 'https://api.cloudflare.com';
const MAX_DIAGNOSTIC_MESSAGE_LENGTH = 260;

/**
 * Safe fallback capabilities for uncatalogued custom Cloudflare models.
 * Avoids guessing JSON mode or thinking parameters from provider prefixes alone.
 */
const UNVERIFIED_CLOUDFLARE_MODEL_CAPABILITIES: AIModelCapabilities = {
  supportsSystemInstruction: true,
  supportsStructuredJsonSchema: false,
  supportsJsonObjectMode: false,
  thinkingStrategy: 'none',
  defaultThinkingLevel: null,
};

const CLOUDFLARE_JSON_SYSTEM_REMINDER =
  'Output format requirement: Respond with ONLY a single valid JSON object matching the required contract ("message" string, optional "emotionalIntent", optional "conversationalIntent"). Do not wrap the JSON in markdown code fences or add surrounding text.';

interface OpenAIChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface OpenAIUsagePayload {
  prompt_tokens?: unknown;
  completion_tokens?: unknown;
  total_tokens?: unknown;
  completion_tokens_details?: {
    reasoning_tokens?: unknown;
  };
}

interface OpenAIChatCompletionResponse {
  model?: unknown;
  choices?: Array<{
    message?: {
      content?: unknown;
    };
  }>;
  usage?: OpenAIUsagePayload;
}

export interface ParsedCloudflareError {
  code: string | null;
  type: string | null;
  param: string | null;
  message: string | null;
  format: 'openai' | 'cloudflare' | 'text' | 'empty';
}

export interface ClassifiedCloudflareError {
  category: CloudflareErrorCategory;
  errorCode: string | null;
  sanitizedMessage: string;
  apiError: BackendApiError;
}

export type CloudflareProviderConfig = Pick<
  ServerConfig,
  | 'cloudflareAccountId'
  | 'cloudflareApiToken'
  | 'cloudflareGatewayId'
  | 'cloudflareModel'
  | 'cloudflareConfigError'
> &
  Partial<Pick<ServerConfig, 'cloudflareThinkingLevel'>>;

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

function toSafeTokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : null;
}

/**
 * Resolves model capabilities for Cloudflare AI Gateway directly from the centralized
 * AI model catalog (`shared/aiModelCatalog.ts`). Unlisted custom models default to
 * conservative capabilities without assuming JSON mode or thinking parameters.
 */
export function getCloudflareModelCapabilities(model: string): AIModelCapabilities {
  const catalogEntry = findCatalogModelByApiId('cloudflare', model);
  return catalogEntry?.capabilities ?? UNVERIFIED_CLOUDFLARE_MODEL_CAPABILITIES;
}

export function resolveEffectiveCloudflareThinkingLevel(
  model: string,
  configuredThinkingLevel: ModelThinkingLevel | null = null,
): ModelThinkingLevel | null {
  return resolveEffectiveModelThinkingLevel(
    getCloudflareModelCapabilities(model),
    configuredThinkingLevel,
  );
}

export function validateCloudflareThinkingLevel(
  model: string,
  requestedThinkingLevel: string | null | undefined,
): ModelThinkingLevelValidationResult {
  return validateModelThinkingLevel(
    getCloudflareModelCapabilities(model),
    requestedThinkingLevel,
    model,
  );
}

function buildCloudflareSystemPrompt(systemPrompt: string): string {
  const trimmed = systemPrompt.trim();
  if (!trimmed) {
    return CLOUDFLARE_JSON_SYSTEM_REMINDER;
  }
  return `${trimmed}\n\n${CLOUDFLARE_JSON_SYSTEM_REMINDER}`;
}

function buildOpenAIMessages(request: CompanionApiRequestPayload): OpenAIChatMessage[] {
  const messages: OpenAIChatMessage[] = [
    {
      role: 'system',
      content: buildCloudflareSystemPrompt(request.systemPrompt),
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

function extractMessageContent(payload: OpenAIChatCompletionResponse): string | null {
  const firstChoice = Array.isArray(payload.choices) ? payload.choices[0] : undefined;
  const rawContent = firstChoice?.message?.content;

  if (typeof rawContent === 'string') {
    return rawContent;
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
      return textParts.join('\n');
    }
  }

  return null;
}

function buildUsageDiagnostics(
  model: string,
  requestedModel: string,
  reportedModel: string | null,
  thinkingLevel: ModelThinkingLevel | null,
  usagePayload: OpenAIUsagePayload | undefined,
  durationMs: number,
  providerStatus: number,
): CompanionApiUsageDiagnostics {
  const inputTokens = toSafeTokenCount(usagePayload?.prompt_tokens);
  const outputTokens = toSafeTokenCount(usagePayload?.completion_tokens);
  const thinkingTokens = toSafeTokenCount(usagePayload?.completion_tokens_details?.reasoning_tokens);
  const totalTokens = toSafeTokenCount(usagePayload?.total_tokens);

  return {
    provider: 'cloudflare',
    model,
    requestedModel,
    reportedModel,
    thinkingLevel,
    inputTokens,
    outputTokens,
    thinkingTokens,
    totalTokens,
    durationMs: Math.max(0, Math.round(durationMs)),
    providerStatus,
  };
}

function normalizeErrorCode(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed && trimmed.length <= 64) {
      return trimmed;
    }
  }
  return null;
}

function normalizeShortString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parses both OpenAI-compatible error payloads and Cloudflare REST API error envelopes
 * (as well as nested arrays or plain-text/HTML responses) without assuming a single shape.
 */
export function parseCloudflareErrorBody(rawBodyText: string): ParsedCloudflareError {
  const trimmed = rawBodyText.trim();
  if (!trimmed) {
    return { code: null, type: null, param: null, message: null, format: 'empty' };
  }

  let parsed: unknown = null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      parsed = null;
    }
  }

  // Handle array-wrapped upstream errors (e.g. [{ error: { code, message } }])
  if (Array.isArray(parsed) && parsed.length > 0 && isPlainRecord(parsed[0])) {
    parsed = parsed[0];
  }

  if (isPlainRecord(parsed)) {
    // 1. Cloudflare REST API envelope: { success: false, errors: [{ code, message }], messages: [...] }
    if (Array.isArray(parsed.errors) && parsed.errors.length > 0) {
      const firstErr = parsed.errors[0];
      if (isPlainRecord(firstErr)) {
        const nestedMessage =
          normalizeShortString(firstErr.message) ??
          normalizeShortString(firstErr.error) ??
          (Array.isArray(parsed.messages) && isPlainRecord(parsed.messages[0])
            ? normalizeShortString(parsed.messages[0].message)
            : Array.isArray(parsed.messages)
              ? normalizeShortString(parsed.messages[0])
              : null);

        // Sometimes Cloudflare wraps an OpenAI JSON string inside errors[0].message
        if (nestedMessage && (nestedMessage.startsWith('{') || nestedMessage.startsWith('['))) {
          const inner = parseCloudflareErrorBody(nestedMessage);
          if (inner.message) {
            return {
              code: normalizeErrorCode(firstErr.code) ?? inner.code,
              type: inner.type,
              param: inner.param,
              message: inner.message,
              format: 'cloudflare',
            };
          }
        }

        return {
          code: normalizeErrorCode(firstErr.code),
          type: normalizeShortString(firstErr.type),
          param: normalizeShortString(firstErr.param),
          message: nestedMessage,
          format: 'cloudflare',
        };
      }

      if (typeof firstErr === 'string') {
        return {
          code: null,
          type: null,
          param: null,
          message: normalizeShortString(firstErr),
          format: 'cloudflare',
        };
      }
    }

    // 2. OpenAI-compatible error object: { error: { message, type, param, code } }
    if (isPlainRecord(parsed.error)) {
      const errObj = parsed.error;
      const errMsg =
        normalizeShortString(errObj.message) ??
        normalizeShortString(errObj.status) ??
        normalizeShortString(errObj.type);
      return {
        code: normalizeErrorCode(errObj.code) ?? normalizeErrorCode(errObj.status),
        type: normalizeShortString(errObj.type),
        param: normalizeShortString(errObj.param),
        message: errMsg,
        format: 'openai',
      };
    }

    // 3. Flat error string or message field: { error: "...", code: ... } or { message: "...", code: ... }
    if (typeof parsed.error === 'string' || typeof parsed.message === 'string') {
      return {
        code: normalizeErrorCode(parsed.code),
        type: normalizeShortString(parsed.type),
        param: normalizeShortString(parsed.param),
        message: normalizeShortString(parsed.message) ?? normalizeShortString(parsed.error),
        format: 'cloudflare' in parsed || 'success' in parsed ? 'cloudflare' : 'openai',
      };
    }
  }

  // 4. Plain text or HTML fallback (strip tags, collapse whitespace)
  const stripped = trimmed
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    code: null,
    type: null,
    param: null,
    message: stripped || null,
    format: 'text',
  };
}

/**
 * Redacts credentials, auth headers, secret prefixes, account identifiers, and user
 * conversation content before surfacing or storing any upstream error diagnostic.
 */
export function sanitizeDiagnosticText(
  rawText: string | null,
  redactions: readonly (string | null | undefined)[] = [],
): string {
  if (!rawText) {
    return '';
  }

  let safe = rawText;

  // Redact explicit server secrets and conversation snippets first
  for (const item of redactions) {
    const trimmed = item?.trim();
    if (!trimmed || trimmed.length < 4) {
      continue;
    }
    safe = safe.split(trimmed).join('[REDACTED]');
  }

  // Redact auth headers and common credential patterns
  safe = safe
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{6,}/gi, 'Bearer [REDACTED]')
    .replace(/(authorization|cf-aig-authorization|x-api-key)\s*[:=]\s*[^\s,;}"']+/gi, '$1: [REDACTED]')
    .replace(/\b(AIza[0-9A-Za-z_-]{16,}|sk-[0-9A-Za-z_-]{12,}|cf-[0-9A-Za-z_-]{12,})\b/g, '[REDACTED]')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (safe.length > MAX_DIAGNOSTIC_MESSAGE_LENGTH) {
    return `${safe.slice(0, MAX_DIAGNOSTIC_MESSAGE_LENGTH - 1)}…`;
  }
  return safe;
}

function formatDiagnosticSuffix(
  status: number,
  errorCode: string | null,
  sanitizedUpstream: string,
): string {
  const parts: string[] = [`HTTP ${status}`];
  if (errorCode) {
    parts.push(`code ${errorCode}`);
  }
  const detail = sanitizedUpstream ? ` — ${sanitizedUpstream}` : '';
  return `(${parts.join(', ')})${detail}`;
}

/**
 * Classifies Cloudflare AI Gateway non-2xx responses accurately without collapsing all
 * HTTP 400 errors into "invalid model" and without exposing raw upstream data or secrets.
 */
export function classifyCloudflareHttpError(params: {
  status: number;
  rawBodyText: string;
  redactions?: readonly (string | null | undefined)[];
}): ClassifiedCloudflareError {
  const { status, rawBodyText, redactions = [] } = params;
  const parsed = parseCloudflareErrorBody(rawBodyText);
  const errorCode = parsed.code;
  const errorParam = parsed.param?.toLowerCase() ?? null;
  const errorType = parsed.type?.toLowerCase() ?? null;
  const sanitizedUpstream = sanitizeDiagnosticText(parsed.message, redactions);
  const haystack = `${errorCode ?? ''} ${errorType ?? ''} ${errorParam ?? ''} ${sanitizedUpstream}`.toLowerCase();

  // 1. Timeout
  if (status === 408) {
    const msg = `Cloudflare AI Gateway request timed out ${formatDiagnosticSuffix(status, errorCode, sanitizedUpstream)}.`;
    return {
      category: 'timeout',
      errorCode,
      sanitizedMessage: sanitizedUpstream || 'Request timed out.',
      apiError: new BackendApiError('TIMEOUT', msg, 504, true),
    };
  }

  // 2. Insufficient billing or credits (check before generic 429/400/403)
  const isBillingError =
    status === 402 ||
    /\b(billing|insufficient[_ ]?credits?|insufficient[_ ]?balance|insufficient[_ ]?quota|payment required|unified billing|spending limit|credit balance|out of credits|budget exceeded)\b/i.test(
      haystack,
    );
  if (isBillingError) {
    const msg = `Cloudflare AI Gateway rejected the request due to billing or credit limits ${formatDiagnosticSuffix(status, errorCode, sanitizedUpstream)}.`;
    return {
      category: 'insufficient_billing',
      errorCode,
      sanitizedMessage: sanitizedUpstream || 'Insufficient billing or credits.',
      apiError: new BackendApiError('INVALID_CONFIG', msg, status === 402 ? 402 : 503, false),
    };
  }

  // 3. Rate limit
  if (
    status === 429 ||
    /\b(rate[_ ]?limit|too many requests|requests per minute|throttl)/i.test(haystack)
  ) {
    const msg = `Cloudflare AI Gateway rate limit was reached ${formatDiagnosticSuffix(status, errorCode, sanitizedUpstream)}. Please retry shortly.`;
    return {
      category: 'rate_limit',
      errorCode,
      sanitizedMessage: sanitizedUpstream || 'Rate limit exceeded.',
      apiError: new BackendApiError('RATE_LIMIT', msg, 429, true),
    };
  }

  // 4. Missing upstream provider credentials (e.g. BYOK / stored provider key not configured in Gateway)
  const isMissingProviderCreds =
    /\b(missing (upstream |provider )?(api[_ ]?key|credentials)|provider (api[_ ]?key|credentials|secret) (is )?(missing|not (set|found|configured))|byok|stored key|no api key configured|upstream authentication|api key not valid|google[_ ]?api[_ ]?key)\b/i.test(
      haystack,
    );
  if (isMissingProviderCreds) {
    const httpOut = status === 400 ? 400 : 503;
    const msg = `Cloudflare AI Gateway is missing upstream provider credentials ${formatDiagnosticSuffix(status, errorCode, sanitizedUpstream)}.`;
    return {
      category: 'missing_provider_credentials',
      errorCode,
      sanitizedMessage: sanitizedUpstream || 'Missing upstream provider credentials.',
      apiError: new BackendApiError('INVALID_CONFIG', msg, httpOut, false),
    };
  }

  // 5. Gateway authentication or gateway configuration failure
  const isGatewayConfigOrAuth =
    (status === 404 && /\b(gateway|endpoint|route|account)\b/i.test(haystack)) ||
    /\b(gateway (not found|disabled|authentication|auth|id|does not exist|unauthorized|forbidden)|cf-aig-gateway-id|authenticated gateway|aig_)\b/i.test(
      haystack,
    ) ||
    errorCode === '2001' ||
    errorCode === '2003' ||
    errorCode === '2005';
  if (isGatewayConfigOrAuth) {
    const httpOut = status === 404 ? 502 : status === 400 ? 400 : 503;
    const msg = `Cloudflare AI Gateway configuration or gateway authentication failed ${formatDiagnosticSuffix(status, errorCode, sanitizedUpstream)}.`;
    return {
      category: 'gateway_auth_or_config',
      errorCode,
      sanitizedMessage: sanitizedUpstream || 'Gateway authentication or configuration failure.',
      apiError: new BackendApiError('INVALID_CONFIG', msg, httpOut, false),
    };
  }

  // 6. Invalid API token or permissions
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
    const msg = `Cloudflare API token or permissions were rejected ${formatDiagnosticSuffix(status, errorCode, sanitizedUpstream)}. Verify CLOUDFLARE_API_TOKEN and AI Gateway Run permissions.`;
    return {
      category: 'invalid_api_token',
      errorCode,
      sanitizedMessage: sanitizedUpstream || 'Invalid API token or insufficient permissions.',
      apiError: new BackendApiError('INVALID_CONFIG', msg, 503, false),
    };
  }

  // 7. Unsupported request parameters (response_format, temperature, max_tokens, reasoning_effort, etc.)
  const isUnsupportedParam =
    (errorParam !== null &&
      [
        'response_format',
        'temperature',
        'max_tokens',
        'max_completion_tokens',
        'reasoning_effort',
      ].includes(errorParam)) ||
    /\b(response_format|json_object|max_tokens|max_completion_tokens|temperature|reasoning_effort|thinking_level|unsupported parameter|unknown parameter|unrecognized request argument|not supported for this model|additional properties are not allowed|invalid parameter)\b/i.test(
      haystack,
    );
  if (status === 400 && isUnsupportedParam) {
    const msg = `Cloudflare AI Gateway rejected an unsupported request parameter ${formatDiagnosticSuffix(status, errorCode, sanitizedUpstream)}.`;
    return {
      category: 'unsupported_parameter',
      errorCode,
      sanitizedMessage: sanitizedUpstream || 'Unsupported request parameter.',
      apiError: new BackendApiError('INVALID_CONFIG', msg, 400, false),
    };
  }

  // 8. Invalid model identifier
  const isInvalidModel =
    errorParam === 'model' ||
    /\b(invalid model|unknown model|model ['"`]?[^'"`\s]+['"`]? (not found|does not exist|is not supported|not supported|unavailable)|no such model|unsupported model|model_not_found|invalid_model)\b/i.test(
      haystack,
    ) ||
    (status === 404 && /\bmodel\b/i.test(haystack));
  if (isInvalidModel) {
    const httpOut = status === 404 ? 502 : 400;
    const msg = `Cloudflare AI Gateway rejected the configured model identifier ${formatDiagnosticSuffix(status, errorCode, sanitizedUpstream)}. Check CLOUDFLARE_MODEL.`;
    return {
      category: 'invalid_model',
      errorCode,
      sanitizedMessage: sanitizedUpstream || 'Invalid or unavailable model identifier.',
      apiError: new BackendApiError('INVALID_CONFIG', msg, httpOut, false),
    };
  }

  // 9. 404 not otherwise matched
  if (status === 404) {
    const msg = `Cloudflare AI Gateway endpoint or resource was not found ${formatDiagnosticSuffix(status, errorCode, sanitizedUpstream)}.`;
    return {
      category: 'gateway_auth_or_config',
      errorCode,
      sanitizedMessage: sanitizedUpstream || 'Endpoint or resource not found.',
      apiError: new BackendApiError('INVALID_CONFIG', msg, 502, false),
    };
  }

  // 10. Upstream provider / server failures (5xx)
  // For plain-text 5xx bodies, avoid reflecting arbitrary unstructured server traces in API messages.
  if (status >= 500) {
    const safeStructuredDetail = parsed.format === 'text' ? '' : sanitizedUpstream;
    const diagnosticText =
      safeStructuredDetail || `Upstream provider or gateway returned HTTP ${status}.`;
    const isUnavailable = status === 502 || status === 503 || status === 504;
    const msg = isUnavailable
      ? `Cloudflare AI Gateway or upstream model is temporarily unavailable ${formatDiagnosticSuffix(status, errorCode, safeStructuredDetail)}. Please retry shortly.`
      : `Cloudflare AI Gateway encountered an upstream server error ${formatDiagnosticSuffix(status, errorCode, safeStructuredDetail)}. Please retry.`;

    return {
      category: 'upstream_provider_error',
      errorCode,
      sanitizedMessage: diagnosticText,
      apiError: new BackendApiError(
        isUnavailable ? 'PROVIDER_UNAVAILABLE' : 'PROVIDER_ERROR',
        msg,
        isUnavailable ? 503 : 502,
        true,
      ),
    };
  }

  // 11. Unclassified HTTP 400 or other 4xx: preserve HTTP status & sanitized upstream message without guessing!
  if (status === 400) {
    const msg = `Cloudflare AI Gateway rejected the request ${formatDiagnosticSuffix(status, errorCode, sanitizedUpstream)}.`;
    return {
      category: 'unknown_http_error',
      errorCode,
      sanitizedMessage: sanitizedUpstream || `Request rejected with HTTP ${status}.`,
      apiError: new BackendApiError('INVALID_REQUEST', msg, 400, false),
    };
  }

  const msg = `Cloudflare AI Gateway returned an error ${formatDiagnosticSuffix(status, errorCode, sanitizedUpstream)}.`;
  return {
    category: 'unknown_http_error',
    errorCode,
    sanitizedMessage: sanitizedUpstream || `Upstream error (HTTP ${status}).`,
    apiError: new BackendApiError('PROVIDER_ERROR', msg, 502, status >= 500),
  };
}

function createInitialParameterResults(): Record<
  CloudflareParameterProbeKey,
  CloudflareParameterCompatibilityResult
> {
  const empty = (
    parameter: CloudflareParameterProbeKey,
  ): CloudflareParameterCompatibilityResult => ({
    parameter,
    tested: false,
    supported: null,
    httpStatus: null,
    cloudflareErrorCode: null,
    category: null,
    sanitizedMessage: null,
    durationMs: null,
    testedAt: null,
  });

  return {
    temperature: empty('temperature'),
    max_tokens: empty('max_tokens'),
    response_format: empty('response_format'),
  };
}

/**
 * Isolated server-side Cloudflare AI provider using Cloudflare's unified REST API
 * (`/client/v4/accounts/{ACCOUNT_ID}/ai/v1/chat/completions`) with AI Gateway routing
 * via the `cf-aig-gateway-id` header.
 *
 * - Strictly server-side: never exposes Cloudflare credentials, auth headers, or raw bodies.
 * - Uses the shared Companion Response Contract as the single source of truth.
 * - Captures safe, redacted diagnostics for live requests and isolated developer probes.
 */
export class CloudflareAIProvider implements ServerAIProvider {
  readonly id = 'cloudflare' as const;
  readonly mode = 'real' as const;

  private readonly accountId: string | null;
  private readonly apiToken: string | null;
  private readonly gatewayId: string | null;
  private model: string;
  private readonly configuredThinkingLevel: ModelThinkingLevel | null;
  private readonly configError: string | null;
  private readonly fetchImpl: FetchLike;

  private lastRequestDiagnostic: CloudflareRequestDiagnostic | null = null;
  private minimalProbeDiagnostic: CloudflareRequestDiagnostic | null = null;
  private parameterCompatibility: Record<
    CloudflareParameterProbeKey,
    CloudflareParameterCompatibilityResult
  > = createInitialParameterResults();

  constructor(config: CloudflareProviderConfig, fetchImpl: FetchLike = fetch) {
    this.accountId = config.cloudflareAccountId;
    this.apiToken = config.cloudflareApiToken;
    this.gatewayId = config.cloudflareGatewayId;
    this.model = config.cloudflareModel || DEFAULT_CLOUDFLARE_MODEL;
    this.configuredThinkingLevel = config.cloudflareThinkingLevel ?? null;
    this.configError = config.cloudflareConfigError;
    this.fetchImpl = fetchImpl;
  }

  getModel(): string {
    return this.model;
  }

  setModel(model: string): void {
    if (model !== this.model) {
      this.model = model;
      // Reset model-specific probe diagnostics so switching models never leaves stale results.
      this.minimalProbeDiagnostic = null;
      this.parameterCompatibility = createInitialParameterResults();
    }
  }

  getEffectiveThinkingLevel(model: string = this.model): ModelThinkingLevel | null {
    return resolveEffectiveCloudflareThinkingLevel(model, this.configuredThinkingLevel);
  }

  private getSecretRedactions(extra: readonly (string | null | undefined)[] = []): string[] {
    return [this.apiToken, this.accountId, ...extra].filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0,
    );
  }

  private getMissingEnvVars(): string[] {
    const missing: string[] = [];
    if (!this.accountId) {
      missing.push('CLOUDFLARE_ACCOUNT_ID');
    }
    if (!this.gatewayId) {
      missing.push('CLOUDFLARE_GATEWAY_ID');
    }
    if (!this.apiToken) {
      missing.push('CLOUDFLARE_API_TOKEN');
    }
    return missing;
  }

  getEndpointUrl(): string | null {
    if (!this.accountId) {
      return null;
    }
    return `${CLOUDFLARE_API_ORIGIN}/client/v4/accounts/${encodeURIComponent(this.accountId)}/ai/v1/chat/completions`;
  }

  getStatus(): ServerProviderStatus {
    const effectiveThinking = this.getEffectiveThinkingLevel(this.model);

    if (this.configError) {
      return {
        id: this.id,
        mode: this.mode,
        model: this.model,
        thinkingLevel: effectiveThinking,
        configured: false,
        configurationStatus: 'error',
        configurationNote: this.configError,
      };
    }

    const missing = this.getMissingEnvVars();
    if (missing.length > 0) {
      return {
        id: this.id,
        mode: this.mode,
        model: this.model,
        thinkingLevel: effectiveThinking,
        configured: false,
        configurationStatus: 'unconfigured',
        configurationNote: `Missing required Cloudflare configuration: ${missing.join(', ')}.`,
      };
    }

    const thinkingSuffix = effectiveThinking ? `, thinking=${effectiveThinking}` : '';
    return {
      id: this.id,
      mode: this.mode,
      model: this.model,
      thinkingLevel: effectiveThinking,
      configured: true,
      configurationStatus: 'ready',
      configurationNote: `Server-side Cloudflare AI Gateway provider ready (${this.model}${thinkingSuffix}).`,
    };
  }

  getDiagnostics(): CloudflareDiagnosticsSnapshot {
    const status = this.getStatus();
    const catalogEntry = findCatalogModelByApiId('cloudflare', this.model);
    return {
      configuredModel: this.model,
      configuredModelId: catalogEntry?.id ?? null,
      configuredThinkingLevel: status.thinkingLevel ?? null,
      gatewayReadiness: {
        configured: status.configured,
        status: status.configurationStatus,
        note: status.configurationNote,
        readinessScope: 'local-config',
      },
      lastRequest: this.lastRequestDiagnostic ? { ...this.lastRequestDiagnostic } : null,
      minimalProbe: this.minimalProbeDiagnostic ? { ...this.minimalProbeDiagnostic } : null,
      parameterCompatibility: {
        temperature: { ...this.parameterCompatibility.temperature },
        max_tokens: { ...this.parameterCompatibility.max_tokens },
        response_format: { ...this.parameterCompatibility.response_format },
      },
    };
  }

  private assertReady(): { endpointUrl: string; apiToken: string; gatewayId: string } {
    if (this.configError) {
      throw new BackendApiError('INVALID_CONFIG', this.configError, 503, false);
    }

    const missing = this.getMissingEnvVars();
    if (missing.length > 0) {
      throw new BackendApiError(
        'INVALID_CONFIG',
        `Cloudflare AI Gateway is not configured on the server. Set ${missing.join(', ')} to use Cloudflare provider.`,
        503,
        false,
      );
    }

    const endpointUrl = this.getEndpointUrl();
    if (!endpointUrl || !this.apiToken || !this.gatewayId) {
      throw new BackendApiError(
        'INVALID_CONFIG',
        'Cloudflare AI Gateway endpoint configuration is incomplete.',
        503,
        false,
      );
    }

    return { endpointUrl, apiToken: this.apiToken, gatewayId: this.gatewayId };
  }

  private recordLiveDiagnostic(entry: CloudflareRequestDiagnostic): void {
    this.lastRequestDiagnostic = entry;
  }

  async generateResponse(
    request: CompanionApiRequestPayload,
    signal?: AbortSignal,
  ): Promise<ServerProviderGenerationResult> {
    if (signal?.aborted) {
      throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
    }

    const { endpointUrl, apiToken, gatewayId } = this.assertReady();
    // Capture model and thinking level once per request so runtime switching never mutates in-flight calls.
    const activeModel = this.model;
    const activeThinkingLevel = this.getEffectiveThinkingLevel(activeModel);
    const startedAt = Date.now();
    const redactions = this.getSecretRedactions([
      request.userMessage,
      ...request.messages.map((m) => m.content),
    ]);

    const requestBody: Record<string, unknown> = {
      model: activeModel,
      messages: buildOpenAIMessages(request),
    };

    if (
      typeof request.options?.temperature === 'number' &&
      Number.isFinite(request.options.temperature)
    ) {
      requestBody.temperature = request.options.temperature;
    }

    if (
      typeof request.options?.maxOutputTokens === 'number' &&
      Number.isFinite(request.options.maxOutputTokens)
    ) {
      requestBody.max_tokens = Math.round(request.options.maxOutputTokens);
    }

    const capabilities = getCloudflareModelCapabilities(activeModel);
    if (capabilities.supportsJsonObjectMode) {
      requestBody.response_format = { type: 'json_object' };
    }
    if (activeThinkingLevel !== null) {
      requestBody.reasoning_effort = activeThinkingLevel.toLowerCase();
    }

    let response: Response;
    try {
      response = await this.fetchImpl(endpointUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'cf-aig-gateway-id': gatewayId,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(requestBody),
        signal,
      });
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) {
        throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
      }
      const durationMs = Math.max(0, Date.now() - startedAt);
      this.recordLiveDiagnostic({
        timestamp: new Date().toISOString(),
        source: 'live',
        ok: false,
        model: activeModel,
        requestedModel: activeModel,
        reportedModel: null,
        httpStatus: null,
        cloudflareErrorCode: null,
        category: 'network_error',
        sanitizedMessage: 'Could not reach Cloudflare AI Gateway due to a network error.',
        responseContentType: null,
        durationMs,
      });
      throw new BackendApiError(
        'PROVIDER_UNAVAILABLE',
        'Could not reach Cloudflare AI Gateway. Check network connectivity and retry.',
        503,
        true,
      );
    }

    if (signal?.aborted) {
      throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
    }

    const contentType = response.headers.get('content-type');

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      const durationMs = Math.max(0, Date.now() - startedAt);
      const classified = classifyCloudflareHttpError({
        status: response.status,
        rawBodyText: errorText,
        redactions,
      });

      this.recordLiveDiagnostic({
        timestamp: new Date().toISOString(),
        source: 'live',
        ok: false,
        model: activeModel,
        requestedModel: activeModel,
        reportedModel: null,
        httpStatus: response.status,
        cloudflareErrorCode: classified.errorCode,
        category: classified.category,
        sanitizedMessage: classified.sanitizedMessage,
        responseContentType: contentType,
        durationMs,
      });

      throw classified.apiError;
    }

    let parsedPayload: OpenAIChatCompletionResponse;
    try {
      const rawJson: unknown = await response.json();
      if (typeof rawJson !== 'object' || rawJson === null || Array.isArray(rawJson)) {
        throw new BackendApiError(
          'INVALID_RESPONSE',
          'Cloudflare AI Gateway returned an unexpected response payload.',
          502,
          true,
        );
      }
      parsedPayload = rawJson as OpenAIChatCompletionResponse;
    } catch (err) {
      if (err instanceof BackendApiError) {
        throw err;
      }
      if (signal?.aborted || isAbortError(err)) {
        throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
      }
      throw new BackendApiError(
        'INVALID_RESPONSE',
        'Cloudflare AI Gateway returned malformed JSON.',
        502,
        true,
      );
    }

    if (signal?.aborted) {
      throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
    }

    const durationMs = Math.max(0, Date.now() - startedAt);
    const reportedModel =
      typeof parsedPayload.model === 'string' && parsedPayload.model.trim().length > 0
        ? parsedPayload.model.trim()
        : null;
    const resolvedModel = reportedModel ?? activeModel;

    const rawContent = extractMessageContent(parsedPayload);
    if (rawContent === null || !rawContent.trim()) {
      this.recordLiveDiagnostic({
        timestamp: new Date().toISOString(),
        source: 'live',
        ok: false,
        model: resolvedModel,
        requestedModel: activeModel,
        reportedModel,
        httpStatus: response.status,
        cloudflareErrorCode: null,
        category: 'upstream_provider_error',
        sanitizedMessage: 'Cloudflare AI Gateway returned an empty assistant response.',
        responseContentType: contentType,
        durationMs,
      });
      throw new BackendApiError(
        'EMPTY_RESPONSE',
        'Cloudflare AI Gateway returned an empty assistant response.',
        502,
        true,
      );
    }

    const validated = validateAndNormalizeCompanionResponse(rawContent);
    if (!validated.ok) {
      this.recordLiveDiagnostic({
        timestamp: new Date().toISOString(),
        source: 'live',
        ok: false,
        model: resolvedModel,
        requestedModel: activeModel,
        reportedModel,
        httpStatus: response.status,
        cloudflareErrorCode: null,
        category: 'upstream_provider_error',
        sanitizedMessage: validated.message,
        responseContentType: contentType,
        durationMs,
      });
      throw new BackendApiError(validated.errorCode, validated.message, 502, true);
    }

    this.recordLiveDiagnostic({
      timestamp: new Date().toISOString(),
      source: 'live',
      ok: true,
      model: resolvedModel,
      requestedModel: activeModel,
      reportedModel,
      httpStatus: response.status,
      cloudflareErrorCode: null,
      category: null,
      sanitizedMessage: 'Upstream Cloudflare inference succeeded.',
      responseContentType: contentType,
      durationMs,
    });

    const usage = buildUsageDiagnostics(
      resolvedModel,
      activeModel,
      reportedModel,
      activeThinkingLevel,
      parsedPayload.usage,
      durationMs,
      response.status,
    );

    return {
      model: resolvedModel,
      requestedModel: activeModel,
      reportedModel,
      response: validated.response,
      validationStatus: validated.validationStatus,
      validationNotes: validated.validationNotes,
      usage,
      monitoringMeta: {
        additionalInstructionsText: CLOUDFLARE_JSON_SYSTEM_REMINDER,
        reservedOutputTokens:
          typeof requestBody.max_tokens === 'number' ? requestBody.max_tokens : null,
      },
    };
  }

  /**
   * Executes a single isolated developer diagnostic probe against the configured Cloudflare
   * model without touching conversation history, storage, or Character Engine state.
   */
  private async executeSingleProbe(
    probe: 'minimal' | CloudflareParameterProbeKey,
    signal?: AbortSignal,
  ): Promise<CloudflareRequestDiagnostic> {
    if (signal?.aborted) {
      throw new BackendApiError('CANCELLED', 'Diagnostic test was cancelled.', 499, false);
    }

    const { endpointUrl, apiToken, gatewayId } = this.assertReady();
    const activeModel = this.model;
    const startedAt = Date.now();
    const source: CloudflareDiagnosticSource =
      probe === 'minimal' ? 'probe-minimal' : `probe-${probe}`;

    const requestBody: Record<string, unknown> = {
      model: activeModel,
      messages: [
        {
          role: 'user',
          content:
            probe === 'response_format'
              ? 'Reply with a valid JSON object: {"ok": true}.'
              : 'Reply with OK.',
        },
      ],
    };

    if (probe === 'temperature') {
      requestBody.temperature = 0.7;
    } else if (probe === 'max_tokens') {
      requestBody.max_tokens = 32;
    } else if (probe === 'response_format') {
      requestBody.response_format = { type: 'json_object' };
    }

    let response: Response;
    try {
      response = await this.fetchImpl(endpointUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'cf-aig-gateway-id': gatewayId,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(requestBody),
        signal,
      });
    } catch (err) {
      if (signal?.aborted || isAbortError(err)) {
        throw new BackendApiError('CANCELLED', 'Diagnostic test was cancelled.', 499, false);
      }
      const durationMs = Math.max(0, Date.now() - startedAt);
      return {
        timestamp: new Date().toISOString(),
        source,
        ok: false,
        model: activeModel,
        requestedModel: activeModel,
        reportedModel: null,
        httpStatus: null,
        cloudflareErrorCode: null,
        category: 'network_error',
        sanitizedMessage: 'Could not reach Cloudflare AI Gateway due to a network error.',
        responseContentType: null,
        durationMs,
      };
    }

    const durationMs = Math.max(0, Date.now() - startedAt);
    const contentType = response.headers.get('content-type');

    if (!response.ok) {
      const errorText = await response.text().catch(() => '');
      const classified = classifyCloudflareHttpError({
        status: response.status,
        rawBodyText: errorText,
        redactions: this.getSecretRedactions(),
      });

      return {
        timestamp: new Date().toISOString(),
        source,
        ok: false,
        model: activeModel,
        requestedModel: activeModel,
        reportedModel: null,
        httpStatus: response.status,
        cloudflareErrorCode: classified.errorCode,
        category: classified.category,
        sanitizedMessage: classified.sanitizedMessage,
        responseContentType: contentType,
        durationMs,
      };
    }

    let parsedPayload: OpenAIChatCompletionResponse | null = null;
    try {
      const rawJson: unknown = await response.json();
      if (isPlainRecord(rawJson)) {
        parsedPayload = rawJson as OpenAIChatCompletionResponse;
      }
    } catch {
      parsedPayload = null;
    }

    const reportedModel =
      typeof parsedPayload?.model === 'string' && parsedPayload.model.trim().length > 0
        ? parsedPayload.model.trim()
        : null;
    const resolvedModel = reportedModel ?? activeModel;

    const content = parsedPayload ? extractMessageContent(parsedPayload) : null;
    if (!content || !content.trim()) {
      return {
        timestamp: new Date().toISOString(),
        source,
        ok: false,
        model: resolvedModel,
        requestedModel: activeModel,
        reportedModel,
        httpStatus: response.status,
        cloudflareErrorCode: null,
        category: 'upstream_provider_error',
        sanitizedMessage: 'Endpoint returned HTTP 200 but assistant message content was empty.',
        responseContentType: contentType,
        durationMs,
      };
    }

    return {
      timestamp: new Date().toISOString(),
      source,
      ok: true,
      model: resolvedModel,
      requestedModel: activeModel,
      reportedModel,
      httpStatus: response.status,
      cloudflareErrorCode: null,
      category: null,
      sanitizedMessage:
        probe === 'minimal'
          ? 'Minimal inference request succeeded.'
          : `Parameter "${probe}" accepted by upstream model.`,
      responseContentType: contentType,
      durationMs,
    };
  }

  private recordParameterProbeResult(
    parameter: CloudflareParameterProbeKey,
    diag: CloudflareRequestDiagnostic,
  ): CloudflareParameterCompatibilityResult {
    const result: CloudflareParameterCompatibilityResult = {
      parameter,
      tested: true,
      supported: diag.ok,
      httpStatus: diag.httpStatus,
      cloudflareErrorCode: diag.cloudflareErrorCode,
      category: diag.category,
      sanitizedMessage: diag.sanitizedMessage,
      durationMs: diag.durationMs,
      testedAt: diag.timestamp,
    };
    this.parameterCompatibility[parameter] = result;
    this.lastRequestDiagnostic = diag;
    return result;
  }

  /**
   * Runs a developer-only minimal inference probe or independent parameter compatibility tests.
   */
  async runDiagnosticTest(
    mode: CloudflareDiagnosticProbeMode,
    signal?: AbortSignal,
  ): Promise<CloudflareDiagnosticTestResponse> {
    if (mode === 'minimal') {
      const diag = await this.executeSingleProbe('minimal', signal);
      this.minimalProbeDiagnostic = diag;
      this.lastRequestDiagnostic = diag;
      return {
        mode,
        ok: diag.ok,
        result: diag,
        diagnostics: this.getDiagnostics(),
      };
    }

    if (mode === 'parameters') {
      const paramsToTest: CloudflareParameterProbeKey[] = [
        'temperature',
        'max_tokens',
        'response_format',
      ];
      const results: CloudflareParameterCompatibilityResult[] = [];
      let lastDiag: CloudflareRequestDiagnostic | null = null;

      for (const paramKey of paramsToTest) {
        const diag = await this.executeSingleProbe(paramKey, signal);
        lastDiag = diag;
        results.push(this.recordParameterProbeResult(paramKey, diag));
      }

      return {
        mode,
        ok: results.every((r) => r.supported === true),
        result: lastDiag,
        parameterResults: results,
        diagnostics: this.getDiagnostics(),
      };
    }

    const diag = await this.executeSingleProbe(mode, signal);
    const paramResult = this.recordParameterProbeResult(mode, diag);
    return {
      mode,
      ok: diag.ok,
      result: diag,
      parameterResults: [paramResult],
      diagnostics: this.getDiagnostics(),
    };
  }
}
