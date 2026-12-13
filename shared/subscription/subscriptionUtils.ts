import { getSubscriptionPlanById } from './subscriptionPlans.ts';
import type {
  EffectiveEntitlements,
  MessageLengthValidationResult,
  SubscriptionPlanId,
  TokenUsageMetrics,
} from './subscriptionTypes.ts';

export const SESSION_ID_MIN_LENGTH = 8;
export const SESSION_ID_MAX_LENGTH = 80;
export const DISPLAY_NAME_MIN_LENGTH = 1;
export const DISPLAY_NAME_MAX_LENGTH = 48;
export const DEFAULT_GUEST_DISPLAY_NAME = 'Guest';

const SAFE_SESSION_ID_PATTERN = /^[a-zA-Z0-9._:-]+$/;

/**
 * Clamps a numeric value to a safe integer within [min, max].
 */
export function clampSafeInteger(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return min;
  }
  const truncated = Math.trunc(value);
  if (truncated < min) {
    return min;
  }
  if (truncated > max) {
    return max;
  }
  return truncated;
}

/**
 * Safely converts an arbitrary value to a non-negative bounded integer.
 */
export function toNonNegativeSafeInteger(value: unknown, fallback = 0): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  if (value <= 0) {
    return 0;
  }
  return Math.min(Number.MAX_SAFE_INTEGER, Math.round(value));
}

/**
 * Safely adds two non-negative integers without overflowing Number.MAX_SAFE_INTEGER.
 */
export function safeAddNonNegativeIntegers(a: number, b: number): number {
  const safeA = toNonNegativeSafeInteger(a);
  const safeB = toNonNegativeSafeInteger(b);
  if (Number.MAX_SAFE_INTEGER - safeA <= safeB) {
    return Number.MAX_SAFE_INTEGER;
  }
  return safeA + safeB;
}

/**
 * Calculates non-negative remaining token quota using integer arithmetic.
 */
export function calculateRemainingTokens(tokenQuota: number, consumedTokens: number): number {
  const quota = toNonNegativeSafeInteger(tokenQuota);
  const consumed = toNonNegativeSafeInteger(consumedTokens);
  return consumed >= quota ? 0 : quota - consumed;
}

/**
 * Calculates integer usage percentage clamped strictly to [0, 100].
 */
export function calculateUsagePercentage(consumedTokens: number, tokenQuota: number): number {
  const quota = toNonNegativeSafeInteger(tokenQuota);
  const consumed = toNonNegativeSafeInteger(consumedTokens);
  if (quota <= 0) {
    return 100;
  }
  if (consumed <= 0) {
    return 0;
  }
  if (consumed >= quota) {
    return 100;
  }
  return clampSafeInteger(Math.round((consumed * 100) / quota), 0, 100);
}

/**
 * Calculates integer remaining percentage clamped strictly to [0, 100].
 * Guaranteed consistent with calculateUsagePercentage:
 * - 0 consumed => 100% remaining
 * - consumed >= quota => 0% remaining
 * - otherwise => 100 - usagePercentage (matches Math.round((remaining * 100) / quota))
 */
export function calculateRemainingPercentage(consumedTokens: number, tokenQuota: number): number {
  const quota = toNonNegativeSafeInteger(tokenQuota);
  const consumed = toNonNegativeSafeInteger(consumedTokens);
  if (quota <= 0 || consumed >= quota) {
    return 0;
  }
  if (consumed <= 0) {
    return 100;
  }
  const remaining = quota - consumed;
  return clampSafeInteger(Math.round((remaining * 100) / quota), 0, 100);
}

/**
 * Computes effective entitlements for a subscription plan given consumed and reserved tokens.
 * Uses strictly integer arithmetic and never yields negative remaining values.
 */
export function computeEffectiveEntitlements(
  planId: SubscriptionPlanId,
  usage: Pick<TokenUsageMetrics, 'totalTokens'>,
  reservedTokens = 0,
): EffectiveEntitlements {
  const plan = getSubscriptionPlanById(planId);
  const tokenQuota = toNonNegativeSafeInteger(plan.tokenQuota);
  const consumedTokens = toNonNegativeSafeInteger(usage.totalTokens);
  const safeReserved = toNonNegativeSafeInteger(reservedTokens);
  const remainingTokens = calculateRemainingTokens(tokenQuota, consumedTokens);
  const effectiveRemainingTokens = calculateRemainingTokens(
    tokenQuota,
    safeAddNonNegativeIntegers(consumedTokens, safeReserved),
  );
  const usagePercentage = calculateUsagePercentage(consumedTokens, tokenQuota);
  const remainingPercentage = calculateRemainingPercentage(consumedTokens, tokenQuota);
  const isQuotaExceeded = remainingTokens <= 0;
  const canSendMessage = !isQuotaExceeded && effectiveRemainingTokens > 0;

  return {
    planId: plan.id,
    planName: plan.name,
    multiplier: plan.multiplier,
    tokenQuota,
    consumedTokens,
    reservedTokens: safeReserved,
    remainingTokens,
    effectiveRemainingTokens,
    usagePercentage,
    remainingPercentage,
    maxMessageLength: plan.maxMessageLength,
    canSendMessage,
    isQuotaExceeded,
    isDevelopmentPlan: true,
    plan,
  };
}

/**
 * Creates a fresh zeroed TokenUsageMetrics snapshot.
 */
export function createEmptyTokenUsageMetrics(nowIso = new Date().toISOString()): TokenUsageMetrics {
  return {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    providerReportedTokens: 0,
    estimatedTokens: 0,
    providerRequestsCount: 0,
    estimatedRequestsCount: 0,
    completedRequestsCount: 0,
    usageSource: 'none',
    lastRequestSource: null,
    updatedAt: nowIso,
  };
}

/**
 * Validates a session identifier string format.
 */
export function isValidSessionId(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length < SESSION_ID_MIN_LENGTH || trimmed.length > SESSION_ID_MAX_LENGTH) {
    return false;
  }
  return SAFE_SESSION_ID_PATTERN.test(trimmed);
}

/**
 * Sanitizes and validates a user profile display name.
 * Strips control characters, collapses repeated whitespace, and enforces length bounds.
 */
export function sanitizeProfileDisplayName(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  // Remove ASCII control characters without touching Unicode letters/scripts (e.g. Cyrillic)
  const cleaned = value
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length < DISPLAY_NAME_MIN_LENGTH || cleaned.length > DISPLAY_NAME_MAX_LENGTH) {
    return null;
  }
  return cleaned;
}

/**
 * Validates message character length against a plan's maxMessageLength.
 */
export function validateMessageLengthForLimit(
  message: string,
  maxMessageLength: number,
): MessageLengthValidationResult {
  const length = message.length;
  const maxLength = toNonNegativeSafeInteger(maxMessageLength);
  const overflow = Math.max(0, length - maxLength);
  return {
    valid: length <= maxLength,
    length,
    maxLength,
    overflow,
  };
}
