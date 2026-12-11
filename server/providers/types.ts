import type {
  BackendConfigurationStatus,
  BackendProviderId,
  CompanionApiNormalizedResponse,
  CompanionApiRequestPayload,
} from '../../shared/companionApi.ts';
import type { ContractValidationStatus } from '../../shared/companionResponseContract.ts';

export interface ServerProviderStatus {
  id: BackendProviderId;
  mode: 'mock' | 'real';
  model: string | null;
  configured: boolean;
  configurationStatus: BackendConfigurationStatus;
  configurationNote: string;
}

export interface ServerProviderGenerationResult {
  model: string;
  response: CompanionApiNormalizedResponse;
  validationStatus?: ContractValidationStatus;
  validationNotes?: string[];
}

export interface ServerAIProvider {
  readonly id: BackendProviderId;
  readonly mode: 'mock' | 'real';
  getStatus(): ServerProviderStatus;
  generateResponse(
    request: CompanionApiRequestPayload,
    signal?: AbortSignal,
  ): Promise<ServerProviderGenerationResult>;
}
