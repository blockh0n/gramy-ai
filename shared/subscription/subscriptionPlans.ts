import {
  DEFAULT_SUBSCRIPTION_PLAN_ID,
  SUBSCRIPTION_PLAN_IDS,
  type SubscriptionPlanDefinition,
  type SubscriptionPlanId,
} from './subscriptionTypes.ts';

/**
 * Centralized Subscription Plan Catalog
 *
 * All plan token quotas, multipliers, and message length limits are defined
 * strictly in this catalog rather than hardcoded in Vue components, Character
 * Engine, or individual AI providers.
 *
 * Base unit (Free = 1x):
 * - Token quota: 25,000 tokens
 * - Max message length: 1,024 characters
 */

const BASE_TOKEN_QUOTA = 25_000;
const BASE_MAX_MESSAGE_LENGTH = 1_024;

export const SUBSCRIPTION_PLAN_CATALOG: readonly SubscriptionPlanDefinition[] = [
  {
    id: 'free',
    name: 'Free',
    multiplier: 1,
    tokenQuota: BASE_TOKEN_QUOTA * 1, // 25,000
    maxMessageLength: BASE_MAX_MESSAGE_LENGTH * 1, // 1,024
    description: 'Starter session allowance for exploring Gramy AI.',
    features: [
      '25,000 session token quota (1x)',
      'Up to 1,024 characters per message',
      'Core companion interactions and moods',
      'Session-scoped usage tracking',
    ],
  },
  {
    id: 'lite',
    name: 'Lite',
    multiplier: 15,
    tokenQuota: BASE_TOKEN_QUOTA * 15, // 375,000
    maxMessageLength: BASE_MAX_MESSAGE_LENGTH * 15, // 15,360
    description: 'Expanded session limits for regular daily conversations.',
    features: [
      '375,000 session token quota (15x)',
      'Up to 15,360 characters per message',
      'Extended multi-turn conversations',
      'Instant development plan switching',
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    multiplier: 25,
    tokenQuota: BASE_TOKEN_QUOTA * 25, // 625,000
    maxMessageLength: BASE_MAX_MESSAGE_LENGTH * 25, // 25,600
    description: 'Generous session allowance for deep discussions and long prompts.',
    highlight: true,
    features: [
      '625,000 session token quota (25x)',
      'Up to 25,600 characters per message',
      'High capacity for detailed prompts',
      'Instant development plan switching',
    ],
  },
  {
    id: 'max',
    name: 'Max',
    multiplier: 50,
    tokenQuota: BASE_TOKEN_QUOTA * 50, // 1,250,000
    maxMessageLength: BASE_MAX_MESSAGE_LENGTH * 50, // 51,200
    description: 'Maximum session capacity for power workflows and large inputs.',
    features: [
      '1,250,000 session token quota (50x)',
      'Up to 51,200 characters per message',
      'Highest available session token allowance',
      'Instant development plan switching',
    ],
  },
] as const;

export const SUBSCRIPTION_PLANS_BY_ID: Readonly<
  Record<SubscriptionPlanId, SubscriptionPlanDefinition>
> = {
  free: SUBSCRIPTION_PLAN_CATALOG[0],
  lite: SUBSCRIPTION_PLAN_CATALOG[1],
  pro: SUBSCRIPTION_PLAN_CATALOG[2],
  max: SUBSCRIPTION_PLAN_CATALOG[3],
};

/**
 * Highest message length allowed across all plans in the catalog.
 * Used as the transport validation ceiling while each session's active plan
 * enforces its own stricter maxMessageLength.
 */
export const MAX_CATALOG_MESSAGE_LENGTH = Math.max(
  ...SUBSCRIPTION_PLAN_CATALOG.map((plan) => plan.maxMessageLength),
);

export function isValidSubscriptionPlanId(value: unknown): value is SubscriptionPlanId {
  return (
    typeof value === 'string' &&
    (SUBSCRIPTION_PLAN_IDS as readonly string[]).includes(value)
  );
}

export function normalizeLegacySubscriptionPlanId(value: unknown): SubscriptionPlanId {
  if (typeof value !== 'string') {
    return DEFAULT_SUBSCRIPTION_PLAN_ID;
  }
  const normalized = value.trim().toLowerCase();
  if (isValidSubscriptionPlanId(normalized)) {
    return normalized;
  }
  // Deterministically migrate legacy demo plan ID "ultra" to "max"
  if (normalized === 'ultra') {
    return 'max';
  }
  return DEFAULT_SUBSCRIPTION_PLAN_ID;
}

export function getSubscriptionPlanById(planId: SubscriptionPlanId): SubscriptionPlanDefinition {
  return SUBSCRIPTION_PLANS_BY_ID[planId];
}

export function getAllSubscriptionPlans(): readonly SubscriptionPlanDefinition[] {
  return SUBSCRIPTION_PLAN_CATALOG;
}
