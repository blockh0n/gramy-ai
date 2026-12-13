import {
  findCatalogModelByApiId,
  validateModelThinkingLevel,
  type ModelThinkingLevel,
} from '../shared/aiModelCatalog.ts';
import type { BackendProviderId } from '../shared/companionApi.ts';

/**
 * Permitted Gemini models resolved strictly on the server.
 * Client requests cannot pass arbitrary provider or model identifiers.
 */
export const ALLOWED_GEMINI_MODELS = [
  'gemini-3.8-flash',
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemma-4-26b-a4b-it',
  'gemma-4-31b-it',
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
] as const;

export type AllowedGeminiModel = (typeof ALLOWED_GEMINI_MODELS)[number];

export const DEFAULT_GEMINI_MODEL: AllowedGeminiModel = 'gemini-3.8-flash';

export const ALLOWED_GEMINI_THINKING_LEVELS = ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'] as const;

export type GeminiThinkingLevel = (typeof ALLOWED_GEMINI_THINKING_LEVELS)[number];

export const DEFAULT_GEMINI_THINKING_LEVEL: GeminiThinkingLevel = 'LOW';

const MODELS_SUPPORTING_MINIMAL_THINKING = new Set<AllowedGeminiModel>([
  'gemini-3.1-flash-lite',
  'gemini-3.5-flash-lite',
  'gemma-4-26b-a4b-it',
  'gemma-4-31b-it',
]);

const GEMMA_4_MODELS = new Set<AllowedGeminiModel>([
  'gemma-4-26b-a4b-it',
  'gemma-4-31b-it',
]);

export const DEFAULT_CLOUDFLARE_MODEL = 'google/gemini-3.8-flash';
export const DEFAULT_CLOUDFLARE_WORKERS_AI_MODEL = '@cf/zai-org/glm-4.7-flash';

const SAFE_CLOUDFLARE_SEGMENT_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_CLOUDFLARE_MODEL_PATTERN = /^[a-zA-Z0-9@._:/-]{1,160}$/;

const PLACEHOLDER_API_KEYS = new Set([
  '',
  'MY_GEMINI_API_KEY',
  'YOUR_GEMINI_API_KEY',
  'MY_CLOUDFLARE_API_TOKEN',
  'YOUR_CLOUDFLARE_API_TOKEN',
  'YOUR_CLOUDFLARE_ACCOUNT_ID',
  'YOUR_CLOUDFLARE_GATEWAY_ID',
  'REPLACE_ME',
  'CHANGE_ME',
]);

export interface ServerConfig {
  port: number;
  nodeEnv: string;
  appUrl: string | null;
  aiProvider: BackendProviderId;
  geminiApiKey: string | null;
  geminiModel: AllowedGeminiModel;
  geminiThinkingLevel: GeminiThinkingLevel;
  modelConfigError: string | null;
  cloudflareAccountId: string | null;
  cloudflareApiToken: string | null;
  cloudflareGatewayId: string | null;
  cloudflareModel: string;
  cloudflareThinkingLevel: ModelThinkingLevel | null;
  cloudflareConfigError: string | null;
  cloudflareWorkersAiModel: string;
  cloudflareWorkersAiConfigError: string | null;
  allowRuntimeProviderSwitch: boolean;
  requestTimeoutMs: number;
}

function normalizeProvider(raw: string | undefined): BackendProviderId {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === 'mock') {
    return 'mock';
  }
  if (value === 'cloudflare-workers-ai' || value === 'workers-ai') {
    return 'cloudflare-workers-ai';
  }
  if (value === 'cloudflare' || value === 'cloudflare-gateway' || value === 'cloudflare-ai-gateway') {
    return 'cloudflare';
  }
  return 'gemini';
}

function sanitizeSecret(raw: string | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || PLACEHOLDER_API_KEYS.has(trimmed)) {
    return null;
  }
  return trimmed;
}

function isSafeCloudflareModelId(model: string): boolean {
  return (
    SAFE_CLOUDFLARE_MODEL_PATTERN.test(model) &&
    !model.includes('..') &&
    !model.startsWith('/') &&
    !model.endsWith('/')
  );
}

function resolveCloudflareConfig(env: NodeJS.ProcessEnv): {
  accountId: string | null;
  apiToken: string | null;
  gatewayId: string | null;
  model: string;
  thinkingLevel: ModelThinkingLevel | null;
  error: string | null;
  workersAiModel: string;
  workersAiError: string | null;
} {
  const accountId = sanitizeSecret(env.CLOUDFLARE_ACCOUNT_ID);
  const apiToken = sanitizeSecret(env.CLOUDFLARE_API_TOKEN);
  const gatewayId = sanitizeSecret(env.CLOUDFLARE_GATEWAY_ID);

  const rawModel = (env.CLOUDFLARE_MODEL ?? '').trim();
  const model = rawModel || DEFAULT_CLOUDFLARE_MODEL;
  const rawThinkingLevel = (env.CLOUDFLARE_THINKING_LEVEL ?? '').trim();

  const rawWorkersAiModel = (env.CLOUDFLARE_WORKERS_AI_MODEL ?? '').trim();
  const workersAiModel = rawWorkersAiModel || DEFAULT_CLOUDFLARE_WORKERS_AI_MODEL;

  const gatewayErrors: string[] = [];
  const workersAiErrors: string[] = [];

  if (accountId && !SAFE_CLOUDFLARE_SEGMENT_PATTERN.test(accountId)) {
    const accountErr = 'CLOUDFLARE_ACCOUNT_ID contains unsupported characters.';
    gatewayErrors.push(accountErr);
    workersAiErrors.push(accountErr);
  }
  if (gatewayId && !SAFE_CLOUDFLARE_SEGMENT_PATTERN.test(gatewayId)) {
    gatewayErrors.push('CLOUDFLARE_GATEWAY_ID contains unsupported characters.');
  }
  if (!isSafeCloudflareModelId(model)) {
    gatewayErrors.push(`Configured CLOUDFLARE_MODEL "${rawModel}" contains unsupported characters.`);
  }

  let thinkingLevel: ModelThinkingLevel | null = null;
  if (rawThinkingLevel) {
    const catalogEntry = findCatalogModelByApiId('cloudflare', model);
    if (catalogEntry) {
      const validation = validateModelThinkingLevel(
        catalogEntry.capabilities,
        rawThinkingLevel,
        catalogEntry.apiModelId,
      );
      if (!validation.ok) {
        gatewayErrors.push(`Configured CLOUDFLARE_THINKING_LEVEL: ${validation.error}`);
      } else {
        thinkingLevel = validation.thinkingLevel;
      }
    } else {
      gatewayErrors.push(
        `Configured CLOUDFLARE_THINKING_LEVEL "${rawThinkingLevel}" is not supported for uncatalogued Cloudflare model "${model}".`,
      );
    }
  }

  if (!isSafeCloudflareModelId(workersAiModel)) {
    workersAiErrors.push(
      `Configured CLOUDFLARE_WORKERS_AI_MODEL "${rawWorkersAiModel}" contains unsupported characters.`,
    );
  }

  return {
    accountId,
    apiToken,
    gatewayId,
    model,
    thinkingLevel,
    error: gatewayErrors.length > 0 ? gatewayErrors.join(' ') : null,
    workersAiModel,
    workersAiError: workersAiErrors.length > 0 ? workersAiErrors.join(' ') : null,
  };
}

const GEMINI_MODEL_ALIASES: Record<string, AllowedGeminiModel> = {
  gemini: 'gemini-3.8-flash',
  default: 'gemini-3.8-flash',
  auto: 'gemini-3.8-flash',
  'gemini flash': 'gemini-3.8-flash',
  'gemini-flash': 'gemini-3.8-flash',
  'gemini 3.8 flash': 'gemini-3.8-flash',
  'gemini-3.8-flash': 'gemini-3.8-flash',
  'google-gemini-3-8-flash': 'gemini-3.8-flash',
  'gemini 3.1 flash-lite': 'gemini-3.1-flash-lite',
  'gemini 3.1 flash lite': 'gemini-3.1-flash-lite',
  'gemini-3.1-flash-lite': 'gemini-3.1-flash-lite',
  'google-gemini-3-1-flash-lite': 'gemini-3.1-flash-lite',
  'gemini 3.5 flash-lite': 'gemini-3.5-flash-lite',
  'gemini 3.5 flash lite': 'gemini-3.5-flash-lite',
  'gemini-3.5-flash-lite': 'gemini-3.5-flash-lite',
  'google-gemini-3-5-flash-lite': 'gemini-3.5-flash-lite',
  gemma: 'gemma-4-26b-a4b-it',
  'gemma 4': 'gemma-4-26b-a4b-it',
  'gemma-4': 'gemma-4-26b-a4b-it',
  'gemma 4 26b': 'gemma-4-26b-a4b-it',
  'gemma-4-26b-a4b-it': 'gemma-4-26b-a4b-it',
  'google-gemma-4-26b-a4b-it': 'gemma-4-26b-a4b-it',
  'gemma 4 31b': 'gemma-4-31b-it',
  'gemma 4 31b it': 'gemma-4-31b-it',
  'gemma-4-31b-it': 'gemma-4-31b-it',
  'google-gemma-4-31b-it': 'gemma-4-31b-it',
  'gemini lite': 'gemini-3.5-flash-lite',
  'gemini-lite': 'gemini-3.5-flash-lite',
  'flash lite': 'gemini-3.5-flash-lite',
  'flash-lite': 'gemini-3.5-flash-lite',
  'gemini 4 flash': 'gemini-4-hydrogen',
  'gemini-4-flash': 'gemini-4-hydrogen',
  'gemini hydrogen': 'gemini-4-hydrogen',
  'gemini-hydrogen': 'gemini-4-hydrogen',
  'gemini 4 hydrogen': 'gemini-4-hydrogen',
  'gemini 4': 'gemini-4-neon',
  'gemini-4': 'gemini-4-neon',
  'gemini neon': 'gemini-4-neon',
  'gemini-neon': 'gemini-4-neon',
  'gemini 4 neon': 'gemini-4-neon',
  'gemini carbon': 'gemini-4-carbon',
  'gemini-carbon': 'gemini-4-carbon',
  'gemini 4 carbon': 'gemini-4-carbon',
  'gemini argon': 'gemini-4-argon',
  'gemini-argon': 'gemini-4-argon',
  'gemini 4 argon': 'gemini-4-argon',
};

export function resolveGeminiModel(raw: string | undefined): {
  model: AllowedGeminiModel;
  error: string | null;
} {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return { model: DEFAULT_GEMINI_MODEL, error: null };
  }
  const normalized = trimmed.toLowerCase();
  if ((ALLOWED_GEMINI_MODELS as readonly string[]).includes(normalized)) {
    return { model: normalized as AllowedGeminiModel, error: null };
  }
  if (normalized in GEMINI_MODEL_ALIASES) {
    return { model: GEMINI_MODEL_ALIASES[normalized], error: null };
  }
  return {
    model: DEFAULT_GEMINI_MODEL,
    error: `Configured GEMINI_MODEL "${trimmed}" is not in the server's permitted model list.`,
  };
}

export function resolveGeminiThinkingLevel(
  raw: string | undefined,
  model: AllowedGeminiModel,
): {
  thinkingLevel: GeminiThinkingLevel;
  error: string | null;
} {
  const isGemma4 = GEMMA_4_MODELS.has(model);
  const defaultForModel: GeminiThinkingLevel = isGemma4 ? 'MINIMAL' : DEFAULT_GEMINI_THINKING_LEVEL;
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return { thinkingLevel: defaultForModel, error: null };
  }
  const normalized = trimmed.toUpperCase();
  if (!(ALLOWED_GEMINI_THINKING_LEVELS as readonly string[]).includes(normalized)) {
    return {
      thinkingLevel: defaultForModel,
      error: `Configured GEMINI_THINKING_LEVEL "${trimmed}" is invalid. Permitted values: LOW, MEDIUM, HIGH${
        MODELS_SUPPORTING_MINIMAL_THINKING.has(model) ? ', MINIMAL' : ''
      }.`,
    };
  }
  const level = normalized as GeminiThinkingLevel;
  if (isGemma4 && level !== 'MINIMAL' && level !== 'HIGH') {
    return {
      thinkingLevel: 'MINIMAL',
      error: `GEMINI_THINKING_LEVEL "${level}" is not supported by ${model}. Use MINIMAL or HIGH.`,
    };
  }
  if (level === 'MINIMAL' && !MODELS_SUPPORTING_MINIMAL_THINKING.has(model)) {
    return {
      thinkingLevel: DEFAULT_GEMINI_THINKING_LEVEL,
      error: `GEMINI_THINKING_LEVEL "MINIMAL" is not supported by ${model}. Use LOW, MEDIUM, or HIGH.`,
    };
  }
  return { thinkingLevel: level, error: null };
}

/**
 * Reads server-side runtime configuration strictly from process.env.
 * Never logs or exports private credentials to client bundles or HTTP responses.
 */
export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsedPort = Number(env.PORT ?? 3000);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
  const { model, error: modelError } = resolveGeminiModel(env.GEMINI_MODEL);
  const { thinkingLevel, error: thinkingError } = resolveGeminiThinkingLevel(
    env.GEMINI_THINKING_LEVEL,
    model,
  );
  const cloudflare = resolveCloudflareConfig(env);

  const nodeEnv = (env.NODE_ENV ?? 'development').trim();
  const allowRuntimeProviderSwitch =
    nodeEnv !== 'production' || env.ALLOW_RUNTIME_PROVIDER_SWITCH === 'true';

  return {
    port,
    nodeEnv,
    appUrl: env.APP_URL?.trim() || null,
    aiProvider: normalizeProvider(env.AI_PROVIDER),
    geminiApiKey: sanitizeSecret(env.GEMINI_API_KEY),
    geminiModel: model,
    geminiThinkingLevel: thinkingLevel,
    modelConfigError: modelError ?? thinkingError,
    cloudflareAccountId: cloudflare.accountId,
    cloudflareApiToken: cloudflare.apiToken,
    cloudflareGatewayId: cloudflare.gatewayId,
    cloudflareModel: cloudflare.model,
    cloudflareThinkingLevel: cloudflare.thinkingLevel,
    cloudflareConfigError: cloudflare.error,
    cloudflareWorkersAiModel: cloudflare.workersAiModel,
    cloudflareWorkersAiConfigError: cloudflare.workersAiError,
    allowRuntimeProviderSwitch,
    requestTimeoutMs: 65_000,
  };
}
