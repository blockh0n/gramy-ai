import type { BackendProviderId } from '../shared/companionApi.ts';

/**
 * Permitted Gemini models resolved strictly on the server.
 * Client requests cannot pass arbitrary provider or model identifiers.
 */
export const ALLOWED_GEMINI_MODELS = [
  'gemini-3.8-flash',
  'gemma-4-26b-a4b-it',
  'gemini-3.5-flash-lite',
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
  'gemini-3.5-flash-lite',
  'gemma-4-26b-a4b-it',
]);

export const DEFAULT_CLOUDFLARE_MODEL = 'google/gemini-3.8-flash';

const SAFE_CLOUDFLARE_SEGMENT_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_CLOUDFLARE_MODEL_PATTERN = /^[a-zA-Z0-9._:/-]{1,160}$/;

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
  cloudflareConfigError: string | null;
  allowRuntimeProviderSwitch: boolean;
  requestTimeoutMs: number;
}

function normalizeProvider(raw: string | undefined): BackendProviderId {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === 'mock') {
    return 'mock';
  }
  if (value === 'cloudflare') {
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

function resolveCloudflareConfig(env: NodeJS.ProcessEnv): {
  accountId: string | null;
  apiToken: string | null;
  gatewayId: string | null;
  model: string;
  error: string | null;
} {
  const accountId = sanitizeSecret(env.CLOUDFLARE_ACCOUNT_ID);
  const apiToken = sanitizeSecret(env.CLOUDFLARE_API_TOKEN);
  const gatewayId = sanitizeSecret(env.CLOUDFLARE_GATEWAY_ID);

  const rawModel = (env.CLOUDFLARE_MODEL ?? '').trim();
  const model = rawModel || DEFAULT_CLOUDFLARE_MODEL;

  const errors: string[] = [];

  if (accountId && !SAFE_CLOUDFLARE_SEGMENT_PATTERN.test(accountId)) {
    errors.push('CLOUDFLARE_ACCOUNT_ID contains unsupported characters.');
  }
  if (gatewayId && !SAFE_CLOUDFLARE_SEGMENT_PATTERN.test(gatewayId)) {
    errors.push('CLOUDFLARE_GATEWAY_ID contains unsupported characters.');
  }
  if (!SAFE_CLOUDFLARE_MODEL_PATTERN.test(model)) {
    errors.push(`Configured CLOUDFLARE_MODEL "${rawModel}" contains unsupported characters.`);
  }

  return {
    accountId,
    apiToken,
    gatewayId,
    model,
    error: errors.length > 0 ? errors.join(' ') : null,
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
  gemma: 'gemma-4-26b-a4b-it',
  'gemma 4': 'gemma-4-26b-a4b-it',
  'gemma-4': 'gemma-4-26b-a4b-it',
  'gemma-4-26b-a4b-it': 'gemma-4-26b-a4b-it',
  'google-gemma-4-26b-a4b-it': 'gemma-4-26b-a4b-it',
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
  const defaultForModel: GeminiThinkingLevel =
    model === 'gemma-4-26b-a4b-it' ? 'MINIMAL' : DEFAULT_GEMINI_THINKING_LEVEL;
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
  if (model === 'gemma-4-26b-a4b-it' && level !== 'MINIMAL' && level !== 'HIGH') {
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
    cloudflareConfigError: cloudflare.error,
    allowRuntimeProviderSwitch,
    requestTimeoutMs: 65_000,
  };
}
