import type { AIModelContextCapabilities, AIModelQuotaInfo } from './aiModelCatalog.ts';
import type {
  ContractValidationStatus,
  NormalizedCompanionResponse,
} from './companionResponseContract.ts';
import type { ContextMonitoringSnapshot } from './contextMonitoring.ts';
import { MAX_CATALOG_MESSAGE_LENGTH } from './subscription/subscriptionPlans.ts';
import {
  SESSION_API_ROUTES,
  SESSION_ID_HEADER,
  type EffectiveEntitlements,
  type RequestTokenAccounting,
  type TokenUsageMetrics,
} from './subscription/subscriptionTypes.ts';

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
  providers: '/api/providers',
  activeProvider: '/api/providers/active',
  activeModel: '/api/providers/model',
  cloudflareDiagnostics: '/api/providers/cloudflare/diagnostics',
  cloudflareDiagnosticTest: '/api/providers/cloudflare/diagnostics/test',
} as const;

export const DEV_CONTROLS_HEADER = 'X-Gramy-Dev-Controls' as const;
export const PROXY_SAFE_ERRORS_HEADER = 'X-Gramy-Proxy-Safe-Errors' as const;
export const UPSTREAM_STATUS_HEADER = 'X-Gramy-Upstream-Status' as const;
export { SESSION_API_ROUTES, SESSION_ID_HEADER };

export const SUPPORTED_BACKEND_PROVIDERS = [
  'cloudflare',
  'cloudflare-workers-ai',
  'mock',
] as const;

export type BackendProviderId = (typeof SUPPORTED_BACKEND_PROVIDERS)[number];

export const DEFAULT_BACKEND_PROVIDER: BackendProviderId = 'cloudflare';

export type BackendConfigurationStatus = 'ready' | 'unconfigured' | 'error';

export type CompanionApiErrorCode =
  | 'INVALID_REQUEST'
  | 'INVALID_CONFIG'
  | 'FORBIDDEN'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_ERROR'
  | 'INVALID_RESPONSE'
  | 'EMPTY_RESPONSE'
  | 'RATE_LIMIT'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'PAYLOAD_TOO_LARGE'
  | 'MESSAGE_LENGTH_EXCEEDED'
  | 'TOKEN_QUOTA_EXCEEDED'
  | 'SESSION_REQUIRED'
  | 'ENTITLEMENT_UNAVAILABLE'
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

export interface CompanionApiContextBreakdown {
  characterIdentityTokens?: number;
  emotionalContextTokens?: number;
  currentConversationTokens?: number;
  userContextTokens?: number;
}

export interface CompanionApiRequestPayload {
  requestId: string;
  conversationId: string;
  systemPrompt: string;
  userMessage: string;
  messages: CompanionApiMessage[];
  characterContext: CompanionApiCharacterContext;
  options?: CompanionApiGenerationOptions;
  contextBreakdown?: CompanionApiContextBreakdown;
}

export type CompanionApiNormalizedResponse = NormalizedCompanionResponse;

export interface CompanionApiUsageDiagnostics {
  provider?: BackendProviderId;
  model: string;
  requestedModel?: string | null;
  reportedModel?: string | null;
  thinkingLevel?: string | null;
  inputTokens?: number | null;
  outputTokens?: number | null;
  thinkingTokens?: number | null;
  totalTokens?: number | null;
  durationMs?: number | null;
  providerStatus?: number | null;
}

export type RequestCancellationReason =
  | 'client-disconnected'
  | 'backend-timeout'
  | 'frontend-timeout'
  | 'user-cancelled'
  | 'aborted';

export interface CompanionRequestDiagnostics {
  requestId: string;
  conversationId: string;
  provider: BackendProviderId | string | null;
  model: string | null;
  requestedModel?: string | null;
  reportedModel?: string | null;
  requestStartedAt: string;
  providerStartedAt: string | null;
  providerCompletedAt: string | null;
  backendCompletedAt: string | null;
  totalDurationMs: number;
  httpStatus: number | null;
  responseContentType: string | null;
  errorCode: string | null;
  cancellationReason: RequestCancellationReason | null;
  usage: CompanionApiUsageDiagnostics | null;
  contextMonitoring?: ContextMonitoringSnapshot | null;
}

export interface CompanionApiSuccessResponse {
  requestId: string;
  conversationId: string;
  provider: BackendProviderId;
  model: string;
  requestedModel?: string;
  reportedModel?: string | null;
  response: CompanionApiNormalizedResponse;
  validationStatus?: ContractValidationStatus;
  validationNotes?: string[];
  usage?: CompanionApiUsageDiagnostics;
  contextMonitoring?: ContextMonitoringSnapshot;
  diagnostics?: CompanionRequestDiagnostics;
  entitlements?: EffectiveEntitlements;
  sessionUsage?: TokenUsageMetrics;
  requestTokenAccounting?: RequestTokenAccounting;
}

export interface CompanionApiErrorResponse {
  error: {
    code: CompanionApiErrorCode;
    message: string;
    retryable: boolean;
  };
  diagnostics?: CompanionRequestDiagnostics;
}

export interface CompanionHealthResponse {
  status: 'ok' | 'degraded';
  apiVersion: typeof COMPANION_API_VERSION;
  activeProvider: BackendProviderId;
  providerMode: 'mock' | 'real';
  model: string | null;
  activeModelId?: string | null;
  modelDisplayName?: string | null;
  thinkingLevel?: string | null;
  configured: boolean;
  configurationStatus: BackendConfigurationStatus;
  configurationNote: string;
  timestamp: string;
}

export interface ProviderModelDescriptor {
  /** Stable internal model ID from the centralized catalog */
  id: string;
  providerId: BackendProviderId;
  displayName: string;
  apiModelId: string;
  description: string;
  quota?: AIModelQuotaInfo;
  contextCapabilities?: AIModelContextCapabilities;
  available: boolean;
  availabilityNote: string;
}

export interface ProviderDescriptor {
  id: BackendProviderId;
  name: string;
  description: string;
  apiLabel: string;
  /** Currently selected API model ID for this provider (or "Mock" for mock provider) */
  model: string;
  /** Currently selected internal catalog model ID for this provider (null for mock/custom) */
  activeModelId: string | null;
  /** Currently selected model display name */
  modelDisplayName: string;
  thinkingLevel?: string | null;
  configured: boolean;
  ready: boolean;
  configurationStatus: BackendConfigurationStatus;
  configurationNote: string;
  readinessScope: 'local-config';
  models: ProviderModelDescriptor[];
}

export interface ProvidersListResponse {
  activeProvider: BackendProviderId;
  startupProvider: BackendProviderId;
  activeModelId: string | null;
  activeApiModelId: string;
  activeModelDisplayName: string;
  startupModelId: string | null;
  providers: ProviderDescriptor[];
  runtimeSwitchingEnabled: boolean;
}

export interface SetActiveProviderRequest {
  provider: BackendProviderId;
  modelId?: string;
}

export interface SetActiveProviderResponse {
  success: true;
  activeProvider: BackendProviderId;
  name: string;
  apiLabel: string;
  model: string;
  activeModelId: string | null;
  modelDisplayName: string;
  configurationStatus: BackendConfigurationStatus;
  ready: boolean;
}

export interface SetActiveModelRequest {
  provider?: BackendProviderId;
  modelId: string;
}

export type SetActiveModelResponse = SetActiveProviderResponse;

export type CloudflareErrorCategory =
  | 'invalid_model'
  | 'unsupported_parameter'
  | 'missing_provider_credentials'
  | 'insufficient_billing'
  | 'invalid_api_token'
  | 'gateway_auth_or_config'
  | 'rate_limit'
  | 'upstream_provider_error'
  | 'timeout'
  | 'network_error'
  | 'unknown_http_error';

export const CLOUDFLARE_DIAGNOSTIC_PROBE_MODES = [
  'minimal',
  'temperature',
  'max_tokens',
  'response_format',
  'parameters',
] as const;

export type CloudflareDiagnosticProbeMode = (typeof CLOUDFLARE_DIAGNOSTIC_PROBE_MODES)[number];

export type CloudflareParameterProbeKey = 'temperature' | 'max_tokens' | 'response_format';

export type CloudflareDiagnosticSource =
  | 'live'
  | 'probe-minimal'
  | 'probe-temperature'
  | 'probe-max_tokens'
  | 'probe-response_format';

export interface CloudflareRequestDiagnostic {
  timestamp: string;
  source: CloudflareDiagnosticSource;
  ok: boolean;
  model: string;
  requestedModel?: string;
  reportedModel?: string | null;
  httpStatus: number | null;
  cloudflareErrorCode: string | null;
  category: CloudflareErrorCategory | null;
  sanitizedMessage: string;
  responseContentType: string | null;
  durationMs: number;
}

export interface CloudflareParameterCompatibilityResult {
  parameter: CloudflareParameterProbeKey;
  tested: boolean;
  supported: boolean | null;
  httpStatus: number | null;
  cloudflareErrorCode: string | null;
  category: CloudflareErrorCategory | null;
  sanitizedMessage: string | null;
  durationMs: number | null;
  testedAt: string | null;
}

export interface CloudflareDiagnosticsSnapshot {
  configuredModel: string;
  configuredModelId?: string | null;
  configuredThinkingLevel?: string | null;
  gatewayReadiness: {
    configured: boolean;
    status: BackendConfigurationStatus;
    note: string;
    readinessScope: 'local-config';
  };
  lastRequest: CloudflareRequestDiagnostic | null;
  minimalProbe: CloudflareRequestDiagnostic | null;
  parameterCompatibility: Record<
    CloudflareParameterProbeKey,
    CloudflareParameterCompatibilityResult
  >;
}

export interface CloudflareDiagnosticTestRequest {
  mode: CloudflareDiagnosticProbeMode;
}

export interface CloudflareDiagnosticTestResponse {
  mode: CloudflareDiagnosticProbeMode;
  ok: boolean;
  result: CloudflareRequestDiagnostic | null;
  parameterResults?: CloudflareParameterCompatibilityResult[];
  diagnostics: CloudflareDiagnosticsSnapshot;
}

export const REQUEST_LIMITS = {
  maxBodyBytes: 512_000,
  maxIdLength: 80,
  maxSystemPromptLength: 8_000,
  maxMessages: 40,
  maxMessageLength: MAX_CATALOG_MESSAGE_LENGTH,
  maxCharacterContextBytes: 4_096,
  minOutputTokens: 16,
  maxOutputTokens: 2_048,
} as const;
