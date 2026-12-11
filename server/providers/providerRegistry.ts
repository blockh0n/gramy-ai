import type { BackendProviderId } from '../../shared/companionApi.ts';
import { loadServerConfig, type ServerConfig } from '../config.ts';
import { GeminiServerProvider } from './geminiProvider.ts';
import { ServerMockProvider } from './serverMockProvider.ts';
import type { ServerAIProvider, ServerProviderStatus } from './types.ts';

/**
 * Lightweight server-side provider registry.
 * Resolves the active provider strictly from server environment configuration
 * and reuses initialized provider instances without redundant client creation.
 */
export class ProviderRegistry {
  private readonly providers = new Map<BackendProviderId, ServerAIProvider>();
  private readonly config: ServerConfig;

  constructor(config: ServerConfig = loadServerConfig()) {
    this.config = config;
    this.providers.set('gemini', new GeminiServerProvider(config));
    this.providers.set('mock', new ServerMockProvider());
  }

  getActiveProviderId(): BackendProviderId {
    return this.config.aiProvider;
  }

  getActiveProvider(): ServerAIProvider {
    return this.providers.get(this.config.aiProvider) ?? this.providers.get('gemini')!;
  }

  getActiveProviderStatus(): ServerProviderStatus {
    return this.getActiveProvider().getStatus();
  }
}
