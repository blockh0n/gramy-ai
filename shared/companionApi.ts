import type {
  ContractValidationStatus,
  NormalizedCompanionResponse,
} from './companionResponseContract.ts';

/**
 * Shared Companion API Contracts (Frontend <-> Node.js Backend)
 *
 * Pure TypeScript types and safe constants shared across the client-server boundary.
 * Contains zero Vue, DOM, or Node-specific imports so the backend remains strictly isolated.
 */

export const COMPANION_API_VERSION = 'v1' as const;

export const COMPANION_API_ROUTES = {
  health: '/api/health',
  respond: '/api/companion/respond',
} as const;

export type BackendProviderId = 'gemini' | 'mock';

export type BackendConfigurationStatus = 'ready' | 'unconfigured' | 'error';

export type CompanionApiErrorCode =
  | 'INVALID_REQUEST'
  | 'INVALID_CONFIG'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_ERROR'
  | 'INVALID_RESPONSE'
  | 'EMPTY_RESPONSE'
  | 'RATE_LIMIT'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'PAYLOAD_TOO_LARGE'
  | 'INTERNAL_ERROR';

export interface CompanionApiMessage {
  role: 'user' | 'assistant';
  content: string;
  createdAt?: number;
}

export interface CompanionApiCharacterContext {
  characterName?: string;
  personality: string;
  mood: string;
  state?: string;
  emotionalContext?: Record<string, unknown>;
}

export interface CompanionApiGenerationOptions {
  temperature?: number;
  maxOutputTokens?: number;
}

export interface CompanionApiRequestPayload {
  requestId: string;
  conversationId: string;
  systemPrompt: string;
  userMessage: string;
  messages: CompanionApiMessage[];
  characterContext: CompanionApiCharacterContext;
  options?: CompanionApiGenerationOptions;
}

export type CompanionApiNormalizedResponse = NormalizedCompanionResponse;

export interface CompanionApiSuccessResponse {
  requestId: string;
  conversationId: string;
  provider: BackendProviderId;
  model: string;
  response: CompanionApiNormalizedResponse;
  validationStatus?: ContractValidationStatus;
  validationNotes?: string[];
}

export interface CompanionApiErrorResponse {
  error: {
    code: CompanionApiErrorCode;
    message: string;
    retryable: boolean;
  };
}

export interface CompanionHealthResponse {
  status: 'ok' | 'degraded';
  apiVersion: typeof COMPANION_API_VERSION;
  activeProvider: BackendProviderId;
  providerMode: 'mock' | 'real';
  model: string | null;
  configured: boolean;
  configurationStatus: BackendConfigurationStatus;
  configurationNote: string;
  timestamp: string;
}

export const REQUEST_LIMITS = {
  maxBodyBytes: 65_536,
  maxIdLength: 80,
  maxSystemPromptLength: 8_000,
  maxMessages: 40,
  maxMessageLength: 2_000,
  maxCharacterContextBytes: 4_096,
  minOutputTokens: 16,
  maxOutputTokens: 2_048,
} as const;
