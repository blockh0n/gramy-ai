import {
  findCatalogModelByApiId,
  findCatalogModelInOtherProvider,
  getCatalogModelsForProvider,
  getDefaultCatalogModelForProvider,
  resolveCatalogModelForProvider,
  type AIModelCatalogEntry,
} from '../../shared/aiModelCatalog.ts';
import {
  SUPPORTED_BACKEND_PROVIDERS,
  type BackendProviderId,
  type ProviderDescriptor,
  type ProviderModelDescriptor,
  type SetActiveModelResponse,
  type SetActiveProviderResponse,
} from '../../shared/companionApi.ts';
import { loadServerConfig, type AllowedGeminiModel, type ServerConfig } from '../config.ts';
import { BackendApiError } from '../errors.ts';
import { CloudflareAIProvider } from './cloudflareProvider.ts';
import { CloudflareWorkersAIProvider } from './cloudflareWorkersAiProvider.ts';
import { GeminiServerProvider } from './geminiProvider.ts';
import { ServerMockProvider } from './serverMockProvider.ts';
import type { ServerAIProvider, ServerProviderStatus } from './types.ts';

interface ProviderStaticMetadata {
  name: string;
  description: string;
  apiLabel: string;
  displayModelOverride?: string;
}

const PROVIDER_METADATA: Record<BackendProviderId, ProviderStaticMetadata> = {
  gemini: {
    name: 'Google AI Studio',
    description: 'Direct access to Gemini and Gemma models through Google AI Studio.',
    apiLabel: 'Google Gemini API',
  },
  cloudflare: {
    name: 'Cloudflare AI Gateway',
    description: 'Models routed through Cloudflare AI Gateway.',
    apiLabel: 'Cloudflare AI Gateway REST API',
  },
  'cloudflare-workers-ai': {
    name: 'Cloudflare Workers AI',
    description:
      'Direct Workers AI model execution using Cloudflare account credentials (no AI Gateway required).',
    apiLabel: 'Cloudflare Workers AI REST API',
  },
  mock: {
    name: 'Mock Provider',
    description: 'Built-in local responses for offline development and testing.',
    apiLabel: 'Local mock implementation',
    displayModelOverride: 'Mock',
  },
};

function isSupportedProviderId(value: unknown): value is BackendProviderId {
  return (
    typeof value === 'string' &&
    (SUPPORTED_BACKEND_PROVIDERS as readonly string[]).includes(value)
  );
}

/**
 * Lightweight server-side provider and model registry.
 *
 * - Initializes all provider instances once from server environment configuration.
 * - Starts with AI_PROVIDER / GEMINI_MODEL / CLOUDFLARE_MODEL / CLOUDFLARE_WORKERS_AI_MODEL defaults.
 * - Supports safe in-memory runtime switching between ready providers and their
 *   catalog-validated models without disrupting in-flight requests.
 * - Runtime selection is process-local and resets to startup defaults on server restart.
 */
export class ProviderRegistry {
  private readonly providers = new Map<BackendProviderId, ServerAIProvider>();
  private readonly config: ServerConfig;
  private readonly startupProviderId: BackendProviderId;
  private readonly startupModelId: string | null;
  private activeProviderId: BackendProviderId;

  constructor(config: ServerConfig = loadServerConfig()) {
    this.config = config;
    this.startupProviderId = config.aiProvider;
    this.activeProviderId = config.aiProvider;
    this.providers.set('gemini', new GeminiServerProvider(config));
    this.providers.set('cloudflare', new CloudflareAIProvider(config));
    this.providers.set('cloudflare-workers-ai', new CloudflareWorkersAIProvider(config));
    this.providers.set('mock', new ServerMockProvider());

    const initialDescriptor = this.buildProviderDescriptor(this.startupProviderId);
    this.startupModelId = initialDescriptor.activeModelId;
  }

  getStartupProviderId(): BackendProviderId {
    return this.startupProviderId;
  }

  getStartupModelId(): string | null {
    return this.startupModelId;
  }

  getActiveProviderId(): BackendProviderId {
    return this.activeProviderId;
  }

  getActiveProvider(): ServerAIProvider {
    return this.providers.get(this.activeProviderId) ?? this.providers.get('gemini')!;
  }

  getActiveProviderStatus(): ServerProviderStatus {
    return this.getActiveProvider().getStatus();
  }

  getActiveProviderDescriptor(): ProviderDescriptor {
    return this.buildProviderDescriptor(this.activeProviderId);
  }

  getGeminiProvider(): GeminiServerProvider {
    return this.providers.get('gemini') as GeminiServerProvider;
  }

  getCloudflareProvider(): CloudflareAIProvider {
    return this.providers.get('cloudflare') as CloudflareAIProvider;
  }

  getCloudflareWorkersAiProvider(): CloudflareWorkersAIProvider {
    return this.providers.get('cloudflare-workers-ai') as CloudflareWorkersAIProvider;
  }

  /**
   * Lists all supported backend providers along with their local configuration
   * readiness and provider-scoped model catalog. Does not invoke any external AI API.
   */
  listProviders(): ProviderDescriptor[] {
    return SUPPORTED_BACKEND_PROVIDERS.map((id) => this.buildProviderDescriptor(id));
  }

  /**
   * Resolves and validates a requested model identifier strictly against a provider's
   * catalog entries, rejecting unknown models, cross-provider models, and mock model overrides.
   */
  private resolveValidatedModelForProvider(
    providerId: BackendProviderId,
    rawModelId: unknown,
  ): AIModelCatalogEntry {
    if (providerId === 'mock') {
      throw new BackendApiError(
        'INVALID_REQUEST',
        'Mock Provider does not support selecting an external AI model.',
        400,
        false,
      );
    }

    if (typeof rawModelId !== 'string' || !rawModelId.trim()) {
      throw new BackendApiError(
        'INVALID_REQUEST',
        'Model identifier must be a non-empty string.',
        400,
        false,
      );
    }

    const matched = resolveCatalogModelForProvider(providerId, rawModelId);
    if (matched) {
      return matched;
    }

    const otherProviderMatch = findCatalogModelInOtherProvider(providerId, rawModelId);
    if (otherProviderMatch) {
      const targetMeta = PROVIDER_METADATA[providerId];
      const ownerMeta = PROVIDER_METADATA[otherProviderMatch.providerId];
      throw new BackendApiError(
        'INVALID_REQUEST',
        `Model "${otherProviderMatch.displayName}" belongs to ${ownerMeta.name} and cannot be used with ${targetMeta.name}.`,
        400,
        false,
      );
    }

    const allowed = getCatalogModelsForProvider(providerId).map((m) => m.id);
    throw new BackendApiError(
      'INVALID_REQUEST',
      `Unsupported model "${rawModelId.trim()}" for ${PROVIDER_METADATA[providerId].name}. Allowed models: ${allowed.join(', ')}.`,
      400,
      false,
    );
  }

  private applyProviderModel(providerId: BackendProviderId, entry: AIModelCatalogEntry): void {
    if (providerId === 'gemini') {
      this.getGeminiProvider().setModel(entry.apiModelId as AllowedGeminiModel);
      return;
    }
    if (providerId === 'cloudflare') {
      this.getCloudflareProvider().setModel(entry.apiModelId);
      return;
    }
    if (providerId === 'cloudflare-workers-ai') {
      this.getCloudflareWorkersAiProvider().setModel(entry.apiModelId);
    }
  }

  /**
   * Switches the active runtime provider in memory (and optionally sets its active model)
   * after validating provider ID, local configuration readiness, and model compatibility.
   * Preserves the previous active provider and model on failure.
   */
  setActiveProvider(
    rawProviderId: unknown,
    rawModelId?: unknown,
  ): SetActiveProviderResponse {
    if (!isSupportedProviderId(rawProviderId)) {
      throw new BackendApiError(
        'INVALID_REQUEST',
        `Unsupported AI provider. Allowed values: ${SUPPORTED_BACKEND_PROVIDERS.join(', ')}.`,
        400,
        false,
      );
    }

    const currentDescriptor = this.buildProviderDescriptor(rawProviderId);
    if (!currentDescriptor.ready) {
      throw new BackendApiError(
        'INVALID_CONFIG',
        `${currentDescriptor.name} cannot be activated because it is currently ${currentDescriptor.configurationStatus}. ${currentDescriptor.configurationNote}`,
        409,
        false,
      );
    }

    let validatedModel: AIModelCatalogEntry | null = null;
    if (rawModelId !== undefined) {
      validatedModel = this.resolveValidatedModelForProvider(rawProviderId, rawModelId);
    } else if (rawProviderId !== 'mock' && !currentDescriptor.activeModelId) {
      // Ensure the target provider has a valid catalog model selected when switching to it.
      validatedModel = getDefaultCatalogModelForProvider(rawProviderId);
    }

    // Commit changes only after all validations succeed.
    if (validatedModel) {
      this.applyProviderModel(rawProviderId, validatedModel);
    }
    this.activeProviderId = rawProviderId;

    const updatedDescriptor = this.buildProviderDescriptor(rawProviderId);
    return {
      success: true,
      activeProvider: updatedDescriptor.id,
      name: updatedDescriptor.name,
      apiLabel: updatedDescriptor.apiLabel,
      model: updatedDescriptor.model,
      activeModelId: updatedDescriptor.activeModelId,
      modelDisplayName: updatedDescriptor.modelDisplayName,
      configurationStatus: updatedDescriptor.configurationStatus,
      ready: updatedDescriptor.ready,
    };
  }

  /**
   * Switches the active runtime model for the active provider (or an explicitly specified provider)
   * after validating provider readiness and catalog compatibility.
   * Preserves the previous active provider and model on failure.
   */
  setActiveModel(
    rawModelId: unknown,
    rawProviderId?: unknown,
  ): SetActiveModelResponse {
    const targetProviderId: BackendProviderId =
      rawProviderId === undefined
        ? this.activeProviderId
        : isSupportedProviderId(rawProviderId)
          ? rawProviderId
          : (() => {
              throw new BackendApiError(
                'INVALID_REQUEST',
                `Unsupported AI provider. Allowed values: ${SUPPORTED_BACKEND_PROVIDERS.join(', ')}.`,
                400,
                false,
              );
            })();

    const validatedModel = this.resolveValidatedModelForProvider(targetProviderId, rawModelId);

    const currentDescriptor = this.buildProviderDescriptor(targetProviderId);
    if (!currentDescriptor.ready) {
      throw new BackendApiError(
        'INVALID_CONFIG',
        `${currentDescriptor.name} cannot select model "${validatedModel.displayName}" because the provider is currently ${currentDescriptor.configurationStatus}. ${currentDescriptor.configurationNote}`,
        409,
        false,
      );
    }

    // Commit changes only after all validations succeed.
    this.applyProviderModel(targetProviderId, validatedModel);
    this.activeProviderId = targetProviderId;

    const updatedDescriptor = this.buildProviderDescriptor(targetProviderId);
    return {
      success: true,
      activeProvider: updatedDescriptor.id,
      name: updatedDescriptor.name,
      apiLabel: updatedDescriptor.apiLabel,
      model: updatedDescriptor.model,
      activeModelId: updatedDescriptor.activeModelId,
      modelDisplayName: updatedDescriptor.modelDisplayName,
      configurationStatus: updatedDescriptor.configurationStatus,
      ready: updatedDescriptor.ready,
    };
  }

  private buildProviderDescriptor(id: BackendProviderId): ProviderDescriptor {
    const provider = this.providers.get(id)!;
    const status = provider.getStatus();
    const meta = PROVIDER_METADATA[id];
    const ready = status.configured && status.configurationStatus === 'ready';

    const model =
      meta.displayModelOverride ??
      status.model ??
      (id === 'gemini'
        ? this.config.geminiModel
        : id === 'cloudflare-workers-ai'
          ? this.config.cloudflareWorkersAiModel
          : this.config.cloudflareModel);

    const matchedCatalogModel = id === 'mock' ? null : findCatalogModelByApiId(id, model);
    const activeModelId = matchedCatalogModel?.id ?? null;
    const modelDisplayName =
      id === 'mock'
        ? 'Built-in local mock'
        : (matchedCatalogModel?.displayName ?? model);

    const configurationNote =
      id === 'mock'
        ? 'Local mock provider is always ready for offline testing.'
        : status.configurationNote;

    const catalogEntries = getCatalogModelsForProvider(id);
    const models: ProviderModelDescriptor[] = catalogEntries.map((entry) => ({
      id: entry.id,
      providerId: entry.providerId,
      displayName: entry.displayName,
      apiModelId: entry.apiModelId,
      description: entry.description,
      ...(entry.quota ? { quota: entry.quota } : {}),
      contextCapabilities: entry.contextCapabilities,
      available: ready,
      availabilityNote: ready
        ? `Available via ${meta.name}.`
        : `${meta.name} is currently ${status.configurationStatus}.`,
    }));

    return {
      id,
      name: meta.name,
      description: meta.description,
      apiLabel: meta.apiLabel,
      model,
      activeModelId,
      modelDisplayName,
      ...(status.thinkingLevel !== undefined ? { thinkingLevel: status.thinkingLevel } : {}),
      configured: status.configured,
      ready,
      configurationStatus: status.configurationStatus,
      configurationNote,
      readinessScope: 'local-config',
      models,
    };
  }
}
