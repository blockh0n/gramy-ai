import type {
  CompanionApiRequestPayload,
} from '../../shared/companionApi.ts';
import { BackendApiError } from '../errors.ts';
import type {
  ServerAIProvider,
  ServerProviderGenerationResult,
  ServerProviderStatus,
} from './types.ts';

/**
 * Lightweight server-side mock provider used ONLY when AI_PROVIDER=mock is explicitly set
 * in the server environment. Always reports providerMode: 'mock' transparently.
 */
export class ServerMockProvider implements ServerAIProvider {
  readonly id = 'mock' as const;
  readonly mode = 'mock' as const;
  private readonly model = 'gramy-server-mock-v1';

  getStatus(): ServerProviderStatus {
    return {
      id: this.id,
      mode: this.mode,
      model: this.model,
      configured: true,
      configurationStatus: 'ready',
      configurationNote: 'Backend is explicitly configured with AI_PROVIDER=mock.',
    };
  }

  async generateResponse(
    request: CompanionApiRequestPayload,
    signal?: AbortSignal,
  ): Promise<ServerProviderGenerationResult> {
    if (signal?.aborted) {
      throw new BackendApiError('CANCELLED', 'Generation was cancelled.', 499, false);
    }

    const name = request.characterContext.characterName || 'Gramy';
    const message = `${name} received your message via the backend mock provider: "${request.userMessage.slice(0, 120)}".`;

    return {
      model: this.model,
      response: {
        message,
        conversationalIntent: { type: 'answering', reason: 'Server mock echo response' },
      },
      monitoringMeta: {
        additionalInstructionsText: '',
        reservedOutputTokens:
          typeof request.options?.maxOutputTokens === 'number' &&
          Number.isFinite(request.options.maxOutputTokens)
            ? Math.round(request.options.maxOutputTokens)
            : null,
      },
    };
  }
}
