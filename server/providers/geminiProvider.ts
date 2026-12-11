import { GoogleGenAI, ThinkingLevel, Type, type Content } from '@google/genai';
import type { CompanionApiRequestPayload } from '../../shared/companionApi.ts';
import {
  CONVERSATIONAL_INTENT_CATEGORIES,
  SUPPORTED_COMPANION_EMOTIONS,
  validateAndNormalizeCompanionResponse,
} from '../../shared/companionResponseContract.ts';
import type { AllowedGeminiModel, ServerConfig } from '../config.ts';
import { BackendApiError, isAbortError } from '../errors.ts';
import type {
  ServerAIProvider,
  ServerProviderGenerationResult,
  ServerProviderStatus,
} from './types.ts';

const GEMINI_4_MODELS = new Set<string>([
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
]);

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
    }): Promise<{ text?: string }>;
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

function mapGeminiError(err: unknown, signal?: AbortSignal): BackendApiError {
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

  if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    return new BackendApiError(
      'RATE_LIMIT',
      'Gemini API quota is temporarily exhausted. Please retry shortly or check your API key quota in Settings > Secrets.',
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
      'Gemini API key was rejected. Please verify your GEMINI_API_KEY in Settings > Secrets.',
      503,
      false,
    );
  }

  if (status === 404 || rawMessage.includes('NOT_FOUND')) {
    return new BackendApiError(
      'INVALID_CONFIG',
      'Configured Gemini model is unavailable. Check GEMINI_MODEL server configuration.',
      502,
      false,
    );
  }

  if (status === 503 || rawMessage.includes('UNAVAILABLE')) {
    return new BackendApiError(
      'PROVIDER_UNAVAILABLE',
      'AI provider is temporarily unavailable due to high demand. Please retry shortly.',
      503,
      true,
    );
  }

  if (status === 408 || rawMessage.toLowerCase().includes('timeout')) {
    return new BackendApiError(
      'TIMEOUT',
      'Gemini request timed out. You can retry safely.',
      504,
      true,
    );
  }

  return new BackendApiError(
    'PROVIDER_ERROR',
    'Gemini could not complete the response right now. Please retry.',
    502,
    true,
  );
}

/**
 * Isolated server-side Gemini provider powered by @google/genai.
 * Uses server-side structured output schema and shared runtime validation.
 * Never exposes raw provider internals, reasoning, or credentials to clients.
 */
export class GeminiServerProvider implements ServerAIProvider {
  readonly id = 'gemini' as const;
  readonly mode = 'real' as const;

  private readonly apiKey: string | null;
  private readonly model: AllowedGeminiModel;
  private readonly modelConfigError: string | null;
  private client: GeminiModelsClient | null;

  constructor(
    config: Pick<ServerConfig, 'geminiApiKey' | 'geminiModel' | 'modelConfigError'>,
    injectedClient?: GeminiModelsClient,
  ) {
    this.apiKey = config.geminiApiKey;
    this.model = config.geminiModel;
    this.modelConfigError = config.modelConfigError;
    this.client = injectedClient ?? null;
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
    if (this.modelConfigError) {
      return {
        id: this.id,
        mode: this.mode,
        model: this.model,
        configured: false,
        configurationStatus: 'error',
        configurationNote: this.modelConfigError,
      };
    }

    if (!this.apiKey && !this.client) {
      return {
        id: this.id,
        mode: this.mode,
        model: this.model,
        configured: false,
        configurationStatus: 'unconfigured',
        configurationNote:
          'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to enable Gemini responses.',
      };
    }

    return {
      id: this.id,
      mode: this.mode,
      model: this.model,
      configured: true,
      configurationStatus: 'ready',
      configurationNote: `Server-side Gemini provider ready (${this.model}).`,
    };
  }

  async generateResponse(
    request: CompanionApiRequestPayload,
    signal?: AbortSignal,
  ): Promise<ServerProviderGenerationResult> {
    if (signal?.aborted) {
      throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
    }

    const ai = this.getOrCreateClient();
    const contents = buildContents(request);
    const isGemini4 = GEMINI_4_MODELS.has(this.model);

    try {
      const response = await ai.models.generateContent({
        model: this.model,
        contents,
        config: {
          systemInstruction: request.systemPrompt,
          responseMimeType: 'application/json',
          responseSchema: COMPANION_RESPONSE_SCHEMA,
          ...(isGemini4
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          ...(signal ? { abortSignal: signal } : {}),
        },
      });

      if (signal?.aborted) {
        throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
      }

      const validated = validateAndNormalizeCompanionResponse(response.text);
      if (!validated.ok) {
        throw new BackendApiError(validated.errorCode, validated.message, 502, true);
      }

      return {
        model: this.model,
        response: validated.response,
        validationStatus: validated.validationStatus,
        validationNotes: validated.validationNotes,
      };
    } catch (err) {
      throw mapGeminiError(err, signal);
    }
  }
}
