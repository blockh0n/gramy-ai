import type { BackendProviderId } from '../shared/companionApi.ts';

/**
 * Permitted Gemini models resolved strictly on the server.
 * Client requests cannot pass arbitrary provider or model identifiers.
 */
export const ALLOWED_GEMINI_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
] as const;

export type AllowedGeminiModel = (typeof ALLOWED_GEMINI_MODELS)[number];

export const DEFAULT_GEMINI_MODEL: AllowedGeminiModel = 'gemini-4-hydrogen';

const PLACEHOLDER_API_KEYS = new Set([
  '',
  'MY_GEMINI_API_KEY',
  'YOUR_GEMINI_API_KEY',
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
  modelConfigError: string | null;
  requestTimeoutMs: number;
}

function normalizeProvider(raw: string | undefined): BackendProviderId {
  const value = (raw ?? '').trim().toLowerCase();
  if (value === 'mock') {
    return 'mock';
  }
  return 'gemini';
}

function sanitizeApiKey(raw: string | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || PLACEHOLDER_API_KEYS.has(trimmed)) {
    return null;
  }
  return trimmed;
}

const GEMINI_MODEL_ALIASES: Record<string, AllowedGeminiModel> = {
  gemini: 'gemini-4-hydrogen',
  default: 'gemini-4-hydrogen',
  auto: 'gemini-4-hydrogen',
  'gemini flash': 'gemini-4-hydrogen',
  'gemini-flash': 'gemini-4-hydrogen',
  'gemini 4 flash': 'gemini-4-hydrogen',
  'gemini-4-flash': 'gemini-4-hydrogen',
  'gemini hydrogen': 'gemini-4-hydrogen',
  'gemini-hydrogen': 'gemini-4-hydrogen',
  'gemini 4 hydrogen': 'gemini-4-hydrogen',
  'gemini lite': 'gemini-3.5-flash-lite',
  'gemini-lite': 'gemini-3.5-flash-lite',
  'flash lite': 'gemini-3.5-flash-lite',
  'flash-lite': 'gemini-3.5-flash-lite',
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

function resolveGeminiModel(raw: string | undefined): {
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

/**
 * Reads server-side runtime configuration strictly from process.env.
 * Never logs or exports private credentials to client bundles or HTTP responses.
 */
export function loadServerConfig(): ServerConfig {
  const parsedPort = Number(process.env.PORT ?? 3000);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
  const { model, error } = resolveGeminiModel(process.env.GEMINI_MODEL);

  return {
    port,
    nodeEnv: (process.env.NODE_ENV ?? 'development').trim(),
    appUrl: process.env.APP_URL?.trim() || null,
    aiProvider: normalizeProvider(process.env.AI_PROVIDER),
    geminiApiKey: sanitizeApiKey(process.env.GEMINI_API_KEY),
    geminiModel: model,
    modelConfigError: error,
    requestTimeoutMs: 25_000,
  };
}
