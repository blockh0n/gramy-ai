import type { BackendProviderId } from './companionApi.ts';

/**
 * Centralized AI Model Catalog (Shared across Backend & Frontend)
 *
 * Pure TypeScript definitions with zero Vue, DOM, or Node-specific imports.
 * Separates:
 * - Stable internal model ID (`id`)
 * - Provider identifier (`providerId`)
 * - User-facing display name (`displayName`)
 * - Upstream API model identifier (`apiModelId`)
 * - Model-specific capability & informational quota metadata
 */

export type ModelThinkingLevel = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';

export type ModelThinkingStrategy = 'gemini-configured' | 'gemma-minimal' | 'none';

export interface AIModelQuotaInfo {
  readonly freeTierNote: string;
  readonly observedLimitsNote?: string;
  readonly isInformationalOnly: true;
}

export type ContextTokenEstimationMode =
  | 'provider'
  | 'tokenizer'
  | 'approximate'
  | 'unavailable';

export type ContextCapabilitySource = 'verified' | 'configured' | 'unknown';

export interface AIModelContextCapabilities {
  readonly contextWindowTokens: number | null;
  readonly maxOutputTokens: number | null;
  readonly supportsUsageReporting: boolean;
  readonly tokenEstimationMode: ContextTokenEstimationMode;
  readonly capabilitySource: ContextCapabilitySource;
  readonly capabilityNote?: string;
  readonly charsPerToken?: number;
}

export interface AIModelCapabilities {
  readonly supportsSystemInstruction: boolean;
  readonly supportsStructuredJsonSchema: boolean;
  readonly supportsJsonObjectMode: boolean;
  readonly thinkingStrategy: ModelThinkingStrategy;
  readonly supportedThinkingLevels?: readonly ModelThinkingLevel[];
  readonly defaultThinkingLevel?: ModelThinkingLevel | null;
}

export interface AIModelCatalogEntry {
  readonly id: string;
  readonly providerId: BackendProviderId;
  readonly displayName: string;
  readonly apiModelId: string;
  readonly description: string;
  readonly quota?: AIModelQuotaInfo;
  readonly capabilities: AIModelCapabilities;
  readonly contextCapabilities: AIModelContextCapabilities;
}

const GEMINI_FLASH_CONTEXT_SPEC = {
  contextWindowTokens: 1_048_576,
  maxOutputTokens: 65_536,
  supportsUsageReporting: true,
  tokenEstimationMode: 'provider',
} as const;

const GEMMA_4_CONTEXT_SPEC = {
  contextWindowTokens: 262_144,
  maxOutputTokens: 32_768,
  supportsUsageReporting: true,
  tokenEstimationMode: 'provider',
} as const;

const GEMINI_FLASH_LITE_THINKING_SPEC = {
  thinkingStrategy: 'gemini-configured',
  supportedThinkingLevels: ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'],
  defaultThinkingLevel: 'LOW',
} as const satisfies Pick<
  AIModelCapabilities,
  'thinkingStrategy' | 'supportedThinkingLevels' | 'defaultThinkingLevel'
>;

const GEMMA_4_THINKING_SPEC = {
  thinkingStrategy: 'gemma-minimal',
  supportedThinkingLevels: ['MINIMAL', 'HIGH'],
  defaultThinkingLevel: 'MINIMAL',
} as const satisfies Pick<
  AIModelCapabilities,
  'thinkingStrategy' | 'supportedThinkingLevels' | 'defaultThinkingLevel'
>;

export const AI_MODEL_CATALOG: readonly AIModelCatalogEntry[] = [
  // --- Google AI Studio ---
  {
    id: 'google-gemini-3-8-flash',
    providerId: 'gemini',
    displayName: 'Gemini 3.8 Flash',
    apiModelId: 'gemini-3.8-flash',
    description: 'General-purpose fast Gemini model.',
    quota: {
      freeTierNote:
        'Informational only: Free-tier availability and quotas depend on your Google AI Studio project billing tier.',
      isInformationalOnly: true,
    },
    capabilities: {
      supportsSystemInstruction: true,
      supportsStructuredJsonSchema: true,
      supportsJsonObjectMode: true,
      thinkingStrategy: 'gemini-configured',
      supportedThinkingLevels: ['LOW', 'MEDIUM', 'HIGH'],
      defaultThinkingLevel: 'LOW',
    },
    contextCapabilities: {
      ...GEMINI_FLASH_CONTEXT_SPEC,
      capabilitySource: 'verified',
      capabilityNote:
        'Google AI Studio documents a 1,048,576-token context window and 65,536-token maximum output limit.',
    },
  },
  {
    id: 'google-gemini-3-1-flash-lite',
    providerId: 'gemini',
    displayName: 'Gemini 3.1 Flash-Lite',
    apiModelId: 'gemini-3.1-flash-lite',
    description: 'Cost-efficient Gemini Lite model verified for structured conversational replies.',
    quota: {
      freeTierNote:
        'Informational only: Low-cost / free-tier limits are enforced per Google AI Studio project.',
      observedLimitsNote:
        'Verified capabilities (informational): Supports MINIMAL, LOW, MEDIUM, and HIGH thinking levels plus JSON schema output.',
      isInformationalOnly: true,
    },
    capabilities: {
      supportsSystemInstruction: true,
      supportsStructuredJsonSchema: true,
      supportsJsonObjectMode: true,
      ...GEMINI_FLASH_LITE_THINKING_SPEC,
    },
    contextCapabilities: {
      ...GEMINI_FLASH_CONTEXT_SPEC,
      capabilitySource: 'verified',
      capabilityNote:
        'Google AI Studio documents a 1,048,576-token context window and 65,536-token maximum output limit.',
    },
  },
  {
    id: 'google-gemini-3-5-flash-lite',
    providerId: 'gemini',
    displayName: 'Gemini 3.5 Flash-Lite',
    apiModelId: 'gemini-3.5-flash-lite',
    description: 'High-speed lightweight Gemini model with low-latency JSON responses.',
    quota: {
      freeTierNote:
        'Informational only: Low-cost / free-tier limits are enforced per Google AI Studio project.',
      observedLimitsNote:
        'Verified capabilities (informational): Supports MINIMAL, LOW, MEDIUM, and HIGH thinking levels plus JSON schema output.',
      isInformationalOnly: true,
    },
    capabilities: {
      supportsSystemInstruction: true,
      supportsStructuredJsonSchema: true,
      supportsJsonObjectMode: true,
      ...GEMINI_FLASH_LITE_THINKING_SPEC,
    },
    contextCapabilities: {
      ...GEMINI_FLASH_CONTEXT_SPEC,
      capabilitySource: 'verified',
      capabilityNote:
        'Google AI Studio documents a 1,048,576-token context window and 65,536-token maximum output limit.',
    },
  },
  {
    id: 'google-gemma-4-26b-a4b-it',
    providerId: 'gemini',
    displayName: 'Gemma 4 26B A4B Instruct',
    apiModelId: 'gemma-4-26b-a4b-it',
    description: 'Open-weight instruction model suitable for conversational AI testing.',
    quota: {
      freeTierNote: 'Informational only: Available through Google AI Studio free tier.',
      observedLimitsNote:
        'Observed limits (informational, not guaranteed): 14,400 requests/day · 30 requests/minute · 16,000 input tokens/minute. Supports MINIMAL and HIGH thinking only.',
      isInformationalOnly: true,
    },
    capabilities: {
      supportsSystemInstruction: true,
      supportsStructuredJsonSchema: true,
      supportsJsonObjectMode: true,
      ...GEMMA_4_THINKING_SPEC,
    },
    contextCapabilities: {
      ...GEMMA_4_CONTEXT_SPEC,
      capabilitySource: 'verified',
      capabilityNote:
        'Google AI Studio documents a 256K (262,144-token) context window and 32,768 standard API max output tokens.',
    },
  },
  {
    id: 'google-gemma-4-31b-it',
    providerId: 'gemini',
    displayName: 'Gemma 4 31B IT',
    apiModelId: 'gemma-4-31b-it',
    description: 'Larger open-weight Gemma 4 instruction model hosted via Google AI Studio.',
    quota: {
      freeTierNote: 'Informational only: Available through Google AI Studio; subject to model capacity.',
      observedLimitsNote:
        'Observed limits (informational, not guaranteed): Supports MINIMAL and HIGH thinking only (LOW/MEDIUM rejected); may have higher latency or transient 503 capacity spikes.',
      isInformationalOnly: true,
    },
    capabilities: {
      supportsSystemInstruction: true,
      supportsStructuredJsonSchema: true,
      supportsJsonObjectMode: true,
      ...GEMMA_4_THINKING_SPEC,
    },
    contextCapabilities: {
      ...GEMMA_4_CONTEXT_SPEC,
      capabilitySource: 'verified',
      capabilityNote:
        'Google AI Studio documents a 256K (262,144-token) context window and 32,768 standard API max output tokens.',
    },
  },
  // --- Cloudflare AI Gateway ---
  {
    id: 'cloudflare-gemini-3-8-flash',
    providerId: 'cloudflare',
    displayName: 'Gemini 3.8 Flash',
    apiModelId: 'google/gemini-3.8-flash',
    description: 'Gemini model routed through Cloudflare AI Gateway.',
    quota: {
      freeTierNote:
        'Informational only: Requires Cloudflare AI Gateway routing and stored provider keys or Gateway Unified Billing credits.',
      isInformationalOnly: true,
    },
    capabilities: {
      supportsSystemInstruction: true,
      supportsStructuredJsonSchema: false,
      supportsJsonObjectMode: true,
      thinkingStrategy: 'none',
      defaultThinkingLevel: null,
    },
    contextCapabilities: {
      ...GEMINI_FLASH_CONTEXT_SPEC,
      capabilitySource: 'configured',
      capabilityNote:
        'Configured from upstream Gemini 3.8 Flash specs routed via Cloudflare AI Gateway; provider usage depends on gateway passthrough.',
    },
  },
  {
    id: 'cloudflare-gemini-3-1-flash-lite',
    providerId: 'cloudflare',
    displayName: 'Gemini 3.1 Flash-Lite',
    apiModelId: 'google/gemini-3.1-flash-lite',
    description:
      'Cost-efficient Gemini Lite model routed through Cloudflare AI Gateway using Google AI Studio BYOK.',
    quota: {
      freeTierNote:
        'Informational only: Routes through Cloudflare AI Gateway using your stored Google AI Studio Provider Key (BYOK); quotas follow your Google AI Studio project.',
      observedLimitsNote:
        'Verified capabilities (informational): Supports MINIMAL, LOW, MEDIUM, and HIGH thinking levels (default LOW) plus JSON object mode.',
      isInformationalOnly: true,
    },
    capabilities: {
      supportsSystemInstruction: true,
      supportsStructuredJsonSchema: false,
      supportsJsonObjectMode: true,
      ...GEMINI_FLASH_LITE_THINKING_SPEC,
    },
    contextCapabilities: {
      ...GEMINI_FLASH_CONTEXT_SPEC,
      capabilitySource: 'configured',
      capabilityNote:
        'Configured from upstream Gemini 3.1 Flash-Lite specs routed via Cloudflare AI Gateway; provider usage depends on gateway passthrough.',
    },
  },
  {
    id: 'cloudflare-gemini-3-5-flash-lite',
    providerId: 'cloudflare',
    displayName: 'Gemini 3.5 Flash-Lite',
    apiModelId: 'google/gemini-3.5-flash-lite',
    description:
      'High-speed lightweight Gemini model routed through Cloudflare AI Gateway using Google AI Studio BYOK.',
    quota: {
      freeTierNote:
        'Informational only: Routes through Cloudflare AI Gateway using your stored Google AI Studio Provider Key (BYOK); quotas follow your Google AI Studio project.',
      observedLimitsNote:
        'Verified capabilities (informational): Supports MINIMAL, LOW, MEDIUM, and HIGH thinking levels (default LOW) plus JSON object mode.',
      isInformationalOnly: true,
    },
    capabilities: {
      supportsSystemInstruction: true,
      supportsStructuredJsonSchema: false,
      supportsJsonObjectMode: true,
      ...GEMINI_FLASH_LITE_THINKING_SPEC,
    },
    contextCapabilities: {
      ...GEMINI_FLASH_CONTEXT_SPEC,
      capabilitySource: 'configured',
      capabilityNote:
        'Configured from upstream Gemini 3.5 Flash-Lite specs routed via Cloudflare AI Gateway; provider usage depends on gateway passthrough.',
    },
  },
  {
    id: 'cloudflare-gemma-4-26b-a4b-it',
    providerId: 'cloudflare',
    displayName: 'Gemma 4 26B A4B Instruct',
    apiModelId: 'google/gemma-4-26b-a4b-it',
    description:
      'Open-weight Gemma 4 26B instruction model routed through Cloudflare AI Gateway using Google AI Studio BYOK.',
    quota: {
      freeTierNote:
        'Informational only: Routes through Cloudflare AI Gateway using your stored Google AI Studio Provider Key (BYOK); quotas follow your Google AI Studio project.',
      observedLimitsNote:
        'Observed limits (informational, not guaranteed): Supports MINIMAL and HIGH thinking only (default MINIMAL; LOW/MEDIUM rejected).',
      isInformationalOnly: true,
    },
    capabilities: {
      supportsSystemInstruction: true,
      supportsStructuredJsonSchema: false,
      supportsJsonObjectMode: true,
      ...GEMMA_4_THINKING_SPEC,
    },
    contextCapabilities: {
      ...GEMMA_4_CONTEXT_SPEC,
      capabilitySource: 'configured',
      capabilityNote:
        'Configured from upstream Gemma 4 26B A4B Instruct specs routed via Cloudflare AI Gateway; provider usage depends on gateway passthrough.',
    },
  },
  {
    id: 'cloudflare-gemma-4-31b-it',
    providerId: 'cloudflare',
    displayName: 'Gemma 4 31B IT',
    apiModelId: 'google/gemma-4-31b-it',
    description:
      'Larger open-weight Gemma 4 31B instruction model routed through Cloudflare AI Gateway using Google AI Studio BYOK.',
    quota: {
      freeTierNote:
        'Informational only: Routes through Cloudflare AI Gateway using your stored Google AI Studio Provider Key (BYOK); subject to upstream model capacity.',
      observedLimitsNote:
        'Observed limits (informational, not guaranteed): Supports MINIMAL and HIGH thinking only (default MINIMAL; LOW/MEDIUM rejected); may experience transient 503 capacity spikes.',
      isInformationalOnly: true,
    },
    capabilities: {
      supportsSystemInstruction: true,
      supportsStructuredJsonSchema: false,
      supportsJsonObjectMode: true,
      ...GEMMA_4_THINKING_SPEC,
    },
    contextCapabilities: {
      ...GEMMA_4_CONTEXT_SPEC,
      capabilitySource: 'configured',
      capabilityNote:
        'Configured from upstream Gemma 4 31B IT specs routed via Cloudflare AI Gateway; provider usage depends on gateway passthrough.',
    },
  },
  // --- Cloudflare Workers AI ---
  {
    id: 'workers-ai-glm-4-7-flash',
    providerId: 'cloudflare-workers-ai',
    displayName: 'GLM-4.7-Flash',
    apiModelId: '@cf/zai-org/glm-4.7-flash',
    description: 'Fast open-weight conversational model executed directly on Cloudflare Workers AI.',
    quota: {
      freeTierNote:
        'Informational baseline: Cloudflare Workers AI free tier includes 10,000 Neurons/day; actual remaining quota is enforced upstream by Cloudflare.',
      observedLimitsNote:
        'Informational only (not guaranteed): Uses direct Workers AI execution with account credentials (no AI Gateway Unified Billing).',
      isInformationalOnly: true,
    },
    capabilities: {
      supportsSystemInstruction: true,
      supportsStructuredJsonSchema: false,
      supportsJsonObjectMode: true,
      thinkingStrategy: 'none',
      defaultThinkingLevel: null,
    },
    contextCapabilities: {
      contextWindowTokens: 131_072,
      maxOutputTokens: 131_072,
      supportsUsageReporting: true,
      tokenEstimationMode: 'provider',
      capabilitySource: 'verified',
      capabilityNote:
        'Cloudflare Workers AI model reference documents a 131,072-token context window.',
    },
  },
  {
    id: 'workers-ai-gemma-4-26b-a4b-it',
    providerId: 'cloudflare-workers-ai',
    displayName: 'Gemma 4 26B A4B Instruct',
    apiModelId: '@cf/google/gemma-4-26b-a4b-it',
    description: 'Open-weight Gemma 4 26B A4B Instruct executed directly on Cloudflare Workers AI.',
    quota: {
      freeTierNote:
        'Informational baseline: Cloudflare Workers AI free tier includes 10,000 Neurons/day; actual remaining quota is enforced upstream by Cloudflare.',
      observedLimitsNote:
        'Informational only (not guaranteed): Uses direct Workers AI execution with account credentials (no AI Gateway Unified Billing).',
      isInformationalOnly: true,
    },
    capabilities: {
      supportsSystemInstruction: true,
      supportsStructuredJsonSchema: false,
      supportsJsonObjectMode: true,
      thinkingStrategy: 'none',
      defaultThinkingLevel: null,
    },
    contextCapabilities: {
      contextWindowTokens: 256_000,
      maxOutputTokens: null,
      supportsUsageReporting: true,
      tokenEstimationMode: 'provider',
      capabilitySource: 'verified',
      capabilityNote:
        'Cloudflare Workers AI documents a 256,000-token context window; maximum output limit is not fixed in Workers AI model metadata.',
    },
  },
] as const;

export function getCatalogModelsForProvider(
  providerId: BackendProviderId,
): readonly AIModelCatalogEntry[] {
  return AI_MODEL_CATALOG.filter((entry) => entry.providerId === providerId);
}

export function findCatalogModelById(internalId: string): AIModelCatalogEntry | null {
  const normalized = internalId.trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  return AI_MODEL_CATALOG.find((entry) => entry.id.toLowerCase() === normalized) ?? null;
}

export function findCatalogModelByApiId(
  providerId: BackendProviderId,
  apiModelId: string,
): AIModelCatalogEntry | null {
  const normalized = apiModelId.trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  const normalizedNoPrefix =
    providerId === 'gemini' && normalized.startsWith('models/')
      ? normalized.slice('models/'.length)
      : normalized;
  return (
    AI_MODEL_CATALOG.find(
      (entry) =>
        entry.providerId === providerId &&
        (entry.apiModelId.toLowerCase() === normalized ||
          entry.apiModelId.toLowerCase() === normalizedNoPrefix),
    ) ?? null
  );
}

/**
 * Resolves a model identifier (internal ID or API model ID) strictly within the given provider.
 * Returns null if unknown or belonging to another provider.
 */
export function resolveCatalogModelForProvider(
  providerId: BackendProviderId,
  identifier: string,
): AIModelCatalogEntry | null {
  const normalized = identifier.trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  const normalizedNoPrefix =
    providerId === 'gemini' && normalized.startsWith('models/')
      ? normalized.slice('models/'.length)
      : normalized;
  return (
    AI_MODEL_CATALOG.find(
      (entry) =>
        entry.providerId === providerId &&
        (entry.id.toLowerCase() === normalized ||
          entry.apiModelId.toLowerCase() === normalized ||
          entry.apiModelId.toLowerCase() === normalizedNoPrefix),
    ) ?? null
  );
}

/**
 * Checks whether an identifier matches a known model belonging to a DIFFERENT provider,
 * so backend validation can return a clear cross-provider incompatibility error.
 */
export function findCatalogModelInOtherProvider(
  providerId: BackendProviderId,
  identifier: string,
): AIModelCatalogEntry | null {
  const normalized = identifier.trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  return (
    AI_MODEL_CATALOG.find(
      (entry) =>
        entry.providerId !== providerId &&
        (entry.id.toLowerCase() === normalized || entry.apiModelId.toLowerCase() === normalized),
    ) ?? null
  );
}

export function getDefaultCatalogModelForProvider(
  providerId: BackendProviderId,
): AIModelCatalogEntry | null {
  return getCatalogModelsForProvider(providerId)[0] ?? null;
}

export type ContextCapabilityOverridesMap = Readonly<
  Record<string, Partial<AIModelContextCapabilities>>
>;

/**
 * Resolves context window & token capability metadata for a provider + model pair.
 *
 * - Never copies limits from sibling models when a model is unknown.
 * - Handles provider-scoped IDs (Google AI Studio, Cloudflare AI Gateway, Workers AI).
 * - Exposes unverified/custom models safely with `capabilitySource: 'unknown'` and `null` limits
 *   while allowing explicit configurable overrides.
 */
export function resolveModelContextCapabilities(
  providerId: BackendProviderId | string | null | undefined,
  modelIdentifier: string | null | undefined,
  customOverrides?: ContextCapabilityOverridesMap,
): AIModelContextCapabilities {
  const normalizedProvider = (providerId ?? '').trim().toLowerCase() as BackendProviderId;
  const rawModel = (modelIdentifier ?? '').trim();

  const applyOverride = (base: AIModelContextCapabilities): AIModelContextCapabilities => {
    if (!customOverrides || !rawModel) {
      return base;
    }
    const scopedKey = `${normalizedProvider}:${rawModel}`.toLowerCase();
    const directKey = rawModel.toLowerCase();
    const match = Object.entries(customOverrides).find(([key]) => {
      const k = key.trim().toLowerCase();
      return k === scopedKey || k === directKey;
    });
    if (!match) {
      return base;
    }
    const override = match[1];
    return {
      ...base,
      ...override,
      capabilitySource: override.capabilitySource ?? 'configured',
    };
  };

  if (normalizedProvider === 'mock') {
    return applyOverride({
      contextWindowTokens: null,
      maxOutputTokens: null,
      supportsUsageReporting: false,
      tokenEstimationMode: 'approximate',
      capabilitySource: 'unknown',
      capabilityNote:
        'Local Mock Provider simulates replies locally and does not enforce a real model context window.',
    });
  }

  if (
    rawModel &&
    (normalizedProvider === 'gemini' ||
      normalizedProvider === 'cloudflare' ||
      normalizedProvider === 'cloudflare-workers-ai')
  ) {
    const matched = resolveCatalogModelForProvider(normalizedProvider, rawModel);
    if (matched) {
      return applyOverride(matched.contextCapabilities);
    }
  }

  const providerStr = (providerId ?? '').trim().toLowerCase();
  return applyOverride({
    contextWindowTokens: null,
    maxOutputTokens: null,
    supportsUsageReporting: providerStr !== '' && providerStr !== 'mock',
    tokenEstimationMode: 'approximate',
    capabilitySource: 'unknown',
    capabilityNote: rawModel
      ? `Context window and output token limits for "${rawModel}" are not verified in the catalog.`
      : 'Active model is not selected or its context capabilities are unknown.',
  });
}

export interface ModelThinkingLevelValidationResult {
  readonly ok: boolean;
  readonly thinkingLevel: ModelThinkingLevel | null;
  readonly error: string | null;
}

/**
 * Validates an optional thinking-level configuration strictly against a model's catalog capabilities.
 * Never silently accepts an unsupported thinking level.
 */
export function validateModelThinkingLevel(
  capabilities: AIModelCapabilities,
  requestedLevel: string | null | undefined,
  modelLabel?: string,
): ModelThinkingLevelValidationResult {
  const trimmed = (requestedLevel ?? '').trim();
  const supported = capabilities.supportedThinkingLevels;
  const suffix = modelLabel ? ` for ${modelLabel}` : '';

  if (capabilities.thinkingStrategy === 'none' || !supported || supported.length === 0) {
    if (!trimmed) {
      return { ok: true, thinkingLevel: null, error: null };
    }
    return {
      ok: false,
      thinkingLevel: null,
      error: `Thinking level "${trimmed}" is not supported${suffix}.`,
    };
  }

  const defaultLevel = capabilities.defaultThinkingLevel ?? supported[0] ?? null;
  if (!trimmed) {
    return { ok: true, thinkingLevel: defaultLevel, error: null };
  }

  const normalized = trimmed.toUpperCase();
  if ((supported as readonly string[]).includes(normalized)) {
    return {
      ok: true,
      thinkingLevel: normalized as ModelThinkingLevel,
      error: null,
    };
  }

  return {
    ok: false,
    thinkingLevel: defaultLevel,
    error: `Thinking level "${trimmed}" is not supported${suffix}. Supported levels: ${supported.join(', ')}.`,
  };
}

/**
 * Resolves the effective thinking level for a model from its catalog capabilities and an optional
 * configured preference, ensuring the result is always either null (when thinking is disabled)
 * or one of the model's supported thinking levels.
 */
export function resolveEffectiveModelThinkingLevel(
  capabilities: AIModelCapabilities,
  configuredLevel?: ModelThinkingLevel | null,
): ModelThinkingLevel | null {
  const supported = capabilities.supportedThinkingLevels;
  if (capabilities.thinkingStrategy === 'none' || !supported || supported.length === 0) {
    return null;
  }
  if (configuredLevel && supported.includes(configuredLevel)) {
    return configuredLevel;
  }
  return capabilities.defaultThinkingLevel ?? supported[0] ?? null;
}

