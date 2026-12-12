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
  /** Always informational; never treated as a guaranteed remaining project quota. */
  readonly isInformationalOnly: true;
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
}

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
      thinkingStrategy: 'gemini-configured',
      supportedThinkingLevels: ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'],
      defaultThinkingLevel: 'LOW',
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
      thinkingStrategy: 'gemini-configured',
      supportedThinkingLevels: ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'],
      defaultThinkingLevel: 'LOW',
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
      thinkingStrategy: 'gemma-minimal',
      supportedThinkingLevels: ['MINIMAL', 'HIGH'],
      defaultThinkingLevel: 'MINIMAL',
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
      thinkingStrategy: 'gemma-minimal',
      supportedThinkingLevels: ['MINIMAL', 'HIGH'],
      defaultThinkingLevel: 'MINIMAL',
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
  return (
    AI_MODEL_CATALOG.find(
      (entry) =>
        entry.providerId === providerId && entry.apiModelId.toLowerCase() === normalized,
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
  return (
    AI_MODEL_CATALOG.find(
      (entry) =>
        entry.providerId === providerId &&
        (entry.id.toLowerCase() === normalized || entry.apiModelId.toLowerCase() === normalized),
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
