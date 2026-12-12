import { GoogleGenAI, ThinkingLevel, Type, type Content } from '@google/genai';
import { findCatalogModelByApiId } from '../../shared/aiModelCatalog.ts';
import type {
  CompanionApiRequestPayload,
  CompanionApiUsageDiagnostics,
} from '../../shared/companionApi.ts';
import {
  CONVERSATIONAL_INTENT_CATEGORIES,
  SUPPORTED_COMPANION_EMOTIONS,
  validateAndNormalizeCompanionResponse,
} from '../../shared/companionResponseContract.ts';
import {
  DEFAULT_GEMINI_THINKING_LEVEL,
  type AllowedGeminiModel,
  type GeminiThinkingLevel,
  type ServerConfig,
} from '../config.ts';
import { BackendApiError, isAbortError } from '../errors.ts';
import type {
  ServerAIProvider,
  ServerProviderGenerationResult,
  ServerProviderStatus,
} from './types.ts';

const GEMMA_JSON_SYSTEM_REMINDER =
  'Output format requirement: Respond with ONLY a single valid JSON object matching the required contract ("message" string, optional "emotionalIntent", optional "conversationalIntent"). Do not wrap the JSON in markdown code fences or include any text outside the JSON object.';

export interface GeminiUsageMetadata {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  thoughtsTokenCount?: number;
  totalTokenCount?: number;
}

/**
 * Minimal structural interface for the @google/genai client so unit tests can inject
 * deterministic mock clients without depending on a live Gemini API key.
 */
export interface GeminiModelsClient {
  models: {
    generateContent(params: {
      model: string;
      contents: Content[];
      config?: Record<string, unknown>;
    }): Promise<{ text?: string; usageMetadata?: GeminiUsageMetadata }>;
  };
}

export const COMPANION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    message: {
      type: Type.STRING,
      description:
        'User-facing conversational reply text only. Never include JSON, markdown code fences, or internal metadata.',
    },
    emotionalIntent: {
      type: Type.OBJECT,
      description:
        'Optional emotional proposal evaluated by the Character Engine. Omit entirely on neutral factual replies.',
      properties: {
        emotion: {
          type: Type.STRING,
          enum: [...SUPPORTED_COMPANION_EMOTIONS],
          description:
            'Proposed Character Engine emotion identifier. Must be one of the supported companion moods.',
        },
        intensity: {
          type: Type.NUMBER,
          description: 'Proposed emotional intensity bounded between 0.0 and 1.0.',
        },
        reason: {
          type: Type.STRING,
          description: 'Brief one-line explanation of why this emotion fits the conversational moment.',
        },
      },
      required: ['emotion'],
    },
    conversationalIntent: {
      type: Type.OBJECT,
      description: 'Optional structured classification describing the conversational purpose of the reply.',
      properties: {
        type: {
          type: Type.STRING,
          enum: [...CONVERSATIONAL_INTENT_CATEGORIES],
          description: 'Conversational intent category.',
        },
        reason: {
          type: Type.STRING,
          description: 'Short explanation of the conversational purpose.',
        },
      },
      required: ['type'],
    },
  },
  required: ['message'],
};

function toSdkThinkingLevel(level: GeminiThinkingLevel): ThinkingLevel {
  switch (level) {
    case 'MINIMAL':
      return ThinkingLevel.MINIMAL;
    case 'MEDIUM':
      return ThinkingLevel.MEDIUM;
    case 'HIGH':
      return ThinkingLevel.HIGH;
    case 'LOW':
    default:
      return ThinkingLevel.LOW;
  }
}

/**
 * Resolves the effective thinking level for a given Google AI Studio model.
 * Isolated here so Gemma 4 uses empirically verified `MINIMAL` thinking (since Gemma 4
 * rejects `LOW` and `thinkingBudget: 0`, and defaults to heavy thinking when omitted)
 * while Gemini 3.8 Flash preserves its configured `LOW` thinking level.
 */
export function resolveEffectiveGoogleModelThinkingLevel(
  model: AllowedGeminiModel,
  configuredThinkingLevel: GeminiThinkingLevel,
): GeminiThinkingLevel {
  const catalogEntry = findCatalogModelByApiId('gemini', model);
  if (catalogEntry?.capabilities.thinkingStrategy === 'gemma-minimal') {
    return 'MINIMAL';
  }
  const supported = catalogEntry?.capabilities.supportedThinkingLevels;
  if (supported && !supported.includes(configuredThinkingLevel)) {
    return (
      (catalogEntry.capabilities.defaultThinkingLevel as GeminiThinkingLevel | null) ??
      DEFAULT_GEMINI_THINKING_LEVEL
    );
  }
  return configuredThinkingLevel;
}

/**
 * Builds model-specific generation config for Google AI Studio models.
 * Keeps Gemma 4 compatibility adjustments isolated inside the provider layer without
 * weakening the shared Companion Response Contract or touching Gemini 3.8 Flash behavior.
 */
export function buildGoogleModelRequestConfig(params: {
  model: AllowedGeminiModel;
  systemPrompt: string;
  thinkingLevel: GeminiThinkingLevel;
  signal?: AbortSignal;
}): Record<string, unknown> {
  const { model, systemPrompt, thinkingLevel, signal } = params;
  const catalogEntry = findCatalogModelByApiId('gemini', model);
  const isGemmaModel = catalogEntry?.capabilities.thinkingStrategy === 'gemma-minimal';

  const trimmedSystem = systemPrompt.trim();
  const effectiveSystemInstruction = isGemmaModel
    ? trimmedSystem
      ? `${trimmedSystem}\n\n${GEMMA_JSON_SYSTEM_REMINDER}`
      : GEMMA_JSON_SYSTEM_REMINDER
    : systemPrompt;

  return {
    systemInstruction: effectiveSystemInstruction,
    responseMimeType: 'application/json',
    responseSchema: COMPANION_RESPONSE_SCHEMA,
    thinkingConfig: {
      thinkingLevel: toSdkThinkingLevel(thinkingLevel),
    },
    ...(signal ? { abortSignal: signal } : {}),
  };
}

function toSafeTokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value)
    : null;
}

function buildUsageDiagnostics(
  model: AllowedGeminiModel,
  thinkingLevel: GeminiThinkingLevel,
  usageMetadata: GeminiUsageMetadata | undefined,
  durationMs: number,
  providerStatus: number,
): CompanionApiUsageDiagnostics {
  const inputTokens = toSafeTokenCount(usageMetadata?.promptTokenCount);
  const outputTokens = toSafeTokenCount(usageMetadata?.candidatesTokenCount);
  const thinkingTokens = toSafeTokenCount(usageMetadata?.thoughtsTokenCount);
  const totalTokens = toSafeTokenCount(usageMetadata?.totalTokenCount);

  return {
    provider: 'gemini',
    model,
    thinkingLevel,
    inputTokens,
    outputTokens,
    thinkingTokens,
    totalTokens,
    durationMs: Math.max(0, Math.round(durationMs)),
    providerStatus,
  };
}

function buildContents(request: CompanionApiRequestPayload): Content[] {
  const contents: Content[] = request.messages.map((msg) => ({
    role: msg.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: msg.content }],
  }));

  const trimmedUserMsg = request.userMessage.trim();
  const last = contents[contents.length - 1];
  const lastText = last?.parts?.[0]?.text?.trim();
  if (!last || last.role !== 'user' || lastText !== trimmedUserMsg) {
    contents.push({
      role: 'user',
      parts: [{ text: trimmedUserMsg }],
    });
  }

  return contents;
}

function mapGeminiError(
  err: unknown,
  signal?: AbortSignal,
  activeModel?: string,
): BackendApiError {
  if (err instanceof BackendApiError) {
    return err;
  }
  if (signal?.aborted || isAbortError(err)) {
    return new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
  }

  const record = (typeof err === 'object' && err !== null ? err : {}) as {
    status?: number;
    code?: number | string;
    message?: string;
  };
  const status = typeof record.status === 'number' ? record.status : undefined;
  const rawMessage = typeof record.message === 'string' ? record.message : '';
  const modelLabel = activeModel ? ` (${activeModel})` : '';

  if (
    status === 429 ||
    rawMessage.includes('RESOURCE_EXHAUSTED') ||
    /tokens per minute|requests per minute|rate limit/i.test(rawMessage)
  ) {
    const isInputTokenRateLimit = /input token|tokens per minute/i.test(rawMessage);
    return new BackendApiError(
      'RATE_LIMIT',
      isInputTokenRateLimit
        ? `Google AI Studio input token rate limit reached for${modelLabel}. Wait a moment or reduce conversation history length and retry.`
        : `Google AI Studio quota or rate limit is temporarily exhausted${modelLabel}. Please retry shortly or check your API key quota in Settings > Secrets.`,
      429,
      true,
    );
  }

  if (
    status === 401 ||
    status === 403 ||
    rawMessage.includes('API_KEY_INVALID') ||
    rawMessage.includes('PERMISSION_DENIED')
  ) {
    return new BackendApiError(
      'INVALID_CONFIG',
      'Google AI Studio API key was rejected. Please verify your GEMINI_API_KEY in Settings > Secrets.',
      503,
      false,
    );
  }

  if (status === 404 || rawMessage.includes('NOT_FOUND')) {
    return new BackendApiError(
      'INVALID_CONFIG',
      `Configured Google AI Studio model${modelLabel} is unavailable or unsupported. Check the selected model or GEMINI_MODEL server configuration.`,
      502,
      false,
    );
  }

  if (status === 400 || rawMessage.includes('INVALID_ARGUMENT')) {
    const looksLikeContextLimit =
      /token count exceeds|exceeds the maximum number of tokens|context length|input token limit/i.test(
        rawMessage,
      );
    if (looksLikeContextLimit) {
      return new BackendApiError(
        'INVALID_REQUEST',
        `Request exceeded the input token limit for${modelLabel}. Shorten the message or start a fresh conversation.`,
        400,
        false,
      );
    }

    const looksLikeConfig =
      /thinking|response_schema|response_mime_type|model|unsupported|parameter/i.test(rawMessage);
    if (looksLikeConfig) {
      return new BackendApiError(
        'INVALID_CONFIG',
        `Google AI Studio rejected the model or request parameter configuration${modelLabel}. Check model compatibility and GEMINI_THINKING_LEVEL.`,
        400,
        false,
      );
    }
    return new BackendApiError(
      'INVALID_REQUEST',
      `Google AI Studio rejected the request payload as invalid${modelLabel}.`,
      400,
      false,
    );
  }

  if (status === 503 || rawMessage.includes('UNAVAILABLE')) {
    return new BackendApiError(
      'PROVIDER_UNAVAILABLE',
      `AI provider${modelLabel} is temporarily unavailable due to high demand. Please retry shortly.`,
      503,
      true,
    );
  }

  if (status === 408 || rawMessage.toLowerCase().includes('timeout')) {
    return new BackendApiError(
      'TIMEOUT',
      `Google AI Studio request timed out${modelLabel}. You can retry safely.`,
      504,
      true,
    );
  }

  return new BackendApiError(
    'PROVIDER_ERROR',
    `Google AI Studio could not complete the response right now${modelLabel}. Please retry.`,
    502,
    true,
  );
}

/**
 * Isolated server-side Google AI Studio provider powered by @google/genai.
 * Supports validated Gemini and Gemma models (e.g. gemini-3.8-flash, gemma-4-26b-a4b-it),
 * isolating model-specific request parameters while enforcing the shared Companion Response Contract.
 * Never exposes raw provider internals, reasoning, or credentials to clients.
 */
export class GeminiServerProvider implements ServerAIProvider {
  readonly id = 'gemini' as const;
  readonly mode = 'real' as const;

  private readonly apiKey: string | null;
  private model: AllowedGeminiModel;
  private readonly thinkingLevel: GeminiThinkingLevel;
  private readonly modelConfigError: string | null;
  private client: GeminiModelsClient | null;

  constructor(
    config: Pick<ServerConfig, 'geminiApiKey' | 'geminiModel' | 'modelConfigError'> &
      Partial<Pick<ServerConfig, 'geminiThinkingLevel'>>,
    injectedClient?: GeminiModelsClient,
  ) {
    this.apiKey = config.geminiApiKey;
    this.model = config.geminiModel;
    this.thinkingLevel = config.geminiThinkingLevel ?? DEFAULT_GEMINI_THINKING_LEVEL;
    this.modelConfigError = config.modelConfigError;
    this.client = injectedClient ?? null;
  }

  getModel(): AllowedGeminiModel {
    return this.model;
  }

  setModel(model: AllowedGeminiModel): void {
    this.model = model;
  }

  getEffectiveThinkingLevel(model: AllowedGeminiModel = this.model): GeminiThinkingLevel {
    return resolveEffectiveGoogleModelThinkingLevel(model, this.thinkingLevel);
  }

  private getOrCreateClient(): GeminiModelsClient {
    if (this.modelConfigError) {
      throw new BackendApiError('INVALID_CONFIG', this.modelConfigError, 503, false);
    }
    if (this.client) {
      return this.client;
    }
    if (!this.apiKey) {
      throw new BackendApiError(
        'INVALID_CONFIG',
        'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets to use Real Provider mode.',
        503,
        false,
      );
    }
    this.client = new GoogleGenAI({
      apiKey: this.apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    }) as unknown as GeminiModelsClient;
    return this.client;
  }

  getStatus(): ServerProviderStatus {
    const activeModel = this.model;
    const effectiveThinking = this.getEffectiveThinkingLevel(activeModel);

    if (this.modelConfigError) {
      return {
        id: this.id,
        mode: this.mode,
        model: activeModel,
        thinkingLevel: effectiveThinking,
        configured: false,
        configurationStatus: 'error',
        configurationNote: this.modelConfigError,
      };
    }

    if (!this.apiKey && !this.client) {
      return {
        id: this.id,
        mode: this.mode,
        model: activeModel,
        thinkingLevel: effectiveThinking,
        configured: false,
        configurationStatus: 'unconfigured',
        configurationNote:
          'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable Google AI Studio responses.',
      };
    }

    return {
      id: this.id,
      mode: this.mode,
      model: activeModel,
      thinkingLevel: effectiveThinking,
      configured: true,
      configurationStatus: 'ready',
      configurationNote: `Server-side Google AI Studio provider ready (${activeModel}, thinking=${effectiveThinking}).`,
    };
  }

  async generateResponse(
    request: CompanionApiRequestPayload,
    signal?: AbortSignal,
  ): Promise<ServerProviderGenerationResult> {
    if (signal?.aborted) {
      throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
    }

    // Capture the active model and effective thinking level once per request so runtime
    // model switching never alters an in-flight request.
    const activeModel = this.model;
    const activeThinkingLevel = this.getEffectiveThinkingLevel(activeModel);

    const ai = this.getOrCreateClient();
    const contents = buildContents(request);
    const requestConfig = buildGoogleModelRequestConfig({
      model: activeModel,
      systemPrompt: request.systemPrompt,
      thinkingLevel: activeThinkingLevel,
      signal,
    });
    const startedAt = Date.now();

    try {
      const response = await ai.models.generateContent({
        model: activeModel,
        contents,
        config: requestConfig,
      });

      if (signal?.aborted) {
        throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
      }

      const durationMs = Date.now() - startedAt;
      const validated = validateAndNormalizeCompanionResponse(response.text);
      if (!validated.ok) {
        throw new BackendApiError(validated.errorCode, validated.message, 502, true);
      }

      const usage = buildUsageDiagnostics(
        activeModel,
        activeThinkingLevel,
        response.usageMetadata,
        durationMs,
        200,
      );

      const catalogEntry = findCatalogModelByApiId('gemini', activeModel);
      const isGemmaModel = catalogEntry?.capabilities.thinkingStrategy === 'gemma-minimal';

      return {
        model: activeModel,
        response: validated.response,
        validationStatus: validated.validationStatus,
        validationNotes: validated.validationNotes,
        usage,
        monitoringMeta: {
          additionalInstructionsText: isGemmaModel ? GEMMA_JSON_SYSTEM_REMINDER : '',
          reservedOutputTokens:
            typeof request.options?.maxOutputTokens === 'number' &&
            Number.isFinite(request.options.maxOutputTokens)
              ? Math.round(request.options.maxOutputTokens)
              : null,
        },
      };
    } catch (err) {
      throw mapGeminiError(err, signal, activeModel);
    }
  }
}
