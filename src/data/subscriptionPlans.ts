import type { SubscriptionPlan, VoiceOption } from '@/types/settings';
import { LOCALE_OPTIONS, type LocaleOption } from '@/i18n';
import { SUBSCRIPTION_PLAN_CATALOG } from '../../shared/subscription/subscriptionPlans';

/**
 * Frontend reference to the centralized subscription plan catalog.
 * All limits (tokenQuota, maxMessageLength, multiplier) originate from
 * `shared/subscription/subscriptionPlans.ts` rather than being hardcoded in UI code.
 */
export const SUBSCRIPTION_PLANS: readonly SubscriptionPlan[] = SUBSCRIPTION_PLAN_CATALOG;

export const VOICE_DEMO_OPTIONS: VoiceOption[] = [
  { id: 'soft-cloud', name: 'Soft Cloud', tone: 'Gentle & airy' },
  { id: 'warm-breeze', name: 'Warm Breeze', tone: 'Friendly & calm' },
  { id: 'crisp-mist', name: 'Crisp Mist', tone: 'Clear & bright' },
  { id: 'calm-echo', name: 'Calm Echo', tone: 'Quiet & steady' },
];

export const LANGUAGE_OPTIONS: readonly LocaleOption[] = LOCALE_OPTIONS;
