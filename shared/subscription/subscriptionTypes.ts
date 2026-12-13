/**
 * Shared Subscription, Profile & Entitlement Domain Types
 *
 * Pure TypeScript contracts shared across Frontend and Node.js Backend.
 * Contains zero Vue, DOM, or Node-specific imports so backend and future
 * database/D1 persistence adapters remain cleanly decoupled.
 *
 * IMPORTANT DEVELOPMENT LIMITATION:
 * Session-scoped entitlements in this stage use a client-supplied session ID
 * (stored in browser sessionStorage) paired with an in-memory server store.
 * A client-generated session ID is NOT a secure identity and must never be
 * treated as authentication or production billing enforcement.
 */

export const SUBSCRIPTION_PLAN_IDS = ['free', 'lite', 'pro', 'max'] as const;

export type SubscriptionPlanId = (typeof SUBSCRIPTION_PLAN_IDS)[number];

export const DEFAULT_SUBSCRIPTION_PLAN_ID: SubscriptionPlanId = 'free';

export const SESSION_ID_HEADER = 'X-Gramy-Session-Id' as const;

export const SESSION_API_ROUTES = {
  profile: '/api/session/profile',
  entitlements: '/api/session/entitlements',
  usage: '/api/session/usage',
  subscription: '/api/session/subscription',
} as const;

export interface SubscriptionPlanDefinition {
  readonly id: SubscriptionPlanId;
  readonly name: string;
  readonly multiplier: number;
  readonly tokenQuota: number;
  readonly maxMessageLength: number;
  readonly description: string;
  readonly features: readonly string[];
  readonly highlight?: boolean;
}

/**
 * Distinguishes provider-reported token counts from local estimation fallbacks.
 * Estimated values must never be silently presented as exact provider usage.
 */
export type RequestTokenSource = 'provider' | 'estimated';

export type AggregateTokenUsageSource = 'none' | 'provider' | 'estimated' | 'mixed';

export interface RequestTokenAccounting {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  source: RequestTokenSource;
  estimatedFallbackReason?: string | null;
}

export interface TokenUsageMetrics {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  providerReportedTokens: number;
  estimatedTokens: number;
  providerRequestsCount: number;
  estimatedRequestsCount: number;
  completedRequestsCount: number;
  usageSource: AggregateTokenUsageSource;
  lastRequestSource: RequestTokenSource | null;
  updatedAt: string;
}

export type SessionAccountStatus = 'guest-session';

/**
 * User profile foundation model.
 * Nullable fields represent future authenticated user attributes that do not
 * exist yet in the temporary local session model. Strictly isolated from
 * Character Identity and Character Personality.
 */
export interface SessionProfile {
  id: string;
  displayName: string;
  username: string | null;
  avatarUrl: string | null;
  createdAt: string;
  subscriptionPlan: SubscriptionPlanId;
  sessionId: string;
  accountStatus: SessionAccountStatus;
}

export interface EffectiveEntitlements {
  planId: SubscriptionPlanId;
  planName: string;
  multiplier: number;
  tokenQuota: number;
  consumedTokens: number;
  reservedTokens: number;
  remainingTokens: number;
  effectiveRemainingTokens: number;
  usagePercentage: number;
  remainingPercentage: number;
  maxMessageLength: number;
  canSendMessage: boolean;
  isQuotaExceeded: boolean;
  isDevelopmentPlan: true;
  plan: SubscriptionPlanDefinition;
}

export interface SessionProfileResponse {
  profile: SessionProfile;
  entitlements: EffectiveEntitlements;
  usage: TokenUsageMetrics;
}

export interface SessionEntitlementsResponse {
  entitlements: EffectiveEntitlements;
  availablePlans: readonly SubscriptionPlanDefinition[];
}

export interface SessionUsageResponse {
  usage: TokenUsageMetrics;
  entitlements: EffectiveEntitlements;
}

export interface UpdateSessionProfileRequest {
  displayName: string;
}

export interface SwitchSubscriptionPlanRequest {
  planId: SubscriptionPlanId;
}

export interface MessageLengthValidationResult {
  valid: boolean;
  length: number;
  maxLength: number;
  overflow: number;
}
