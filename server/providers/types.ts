import type {
  BackendConfigurationStatus,
  BackendProviderId,
  CompanionApiNormalizedResponse,
  CompanionApiRequestPayload,
  CompanionApiUsageDiagnostics,
} from '../../shared/companionApi.ts';
import type { ContractValidationStatus } from '../../shared/companionResponseContract.ts';

export interface ServerProviderStatus {
  id: BackendProviderId;
  mode: 'mock' | 'real';
  model: string | null;
  thinkingLevel?: string | null;
  configured: boolean;
  configurationStatus: BackendConfigurationStatus;
  configurationNote: string;
}

export interface ServerProviderGenerationResult {
  model: string;
  requestedModel?: string;
  reportedModel?: string | null;
  response: CompanionApiNormalizedResponse;
  validationStatus?: ContractValidationStatus;
  validationNotes?: string[];
  usage?: CompanionApiUsageDiagnostics;
  monitoringMeta?: {
    additionalInstructionsText?: string | null;
    reservedOutputTokens?: number | null;
  };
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
