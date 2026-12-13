import type { SubscriptionPlan, VoiceOption } from '@/types/settings';
import { LOCALE_OPTIONS, type LocaleOption } from '@/i18n';

/**
 * Conceptual demo subscription plans for Gramy AI.
 * Stored independently from UI components so live billing data can replace it later.
 */
export const SUBSCRIPTION_PLANS: SubscriptionPlan[] = [
  {
    id: 'free',
    name: 'Free',
    tagline: 'For users who want to explore Gramy AI.',
    priceMonthly: '$0',
    billingPeriod: 'per month',
    features: [
      'Basic character interactions',
      'Basic character moods and animations',
      'Text conversations',
      'Limited AI messages',
      'Basic voice interaction demo',
      'Standard response speed',
    ],
  },
  {
    id: 'pro',
    name: 'Pro',
    tagline: 'For users who want a more capable AI companion.',
    priceMonthly: '$12',
    billingPeriod: 'per month',
    highlight: true,
    features: [
      'Everything included in Free',
      'Increased AI message limits',
      'Voice conversations',
      'More character moods and reactions',
      'Web search',
      'Conversation history',
      'Personalization and character preferences',
      'Faster response priority',
    ],
  },
  {
    id: 'ultra',
    name: 'Ultra',
    tagline: 'For advanced users who want to use Gramy AI as a more powerful assistant.',
    priceMonthly: '$29',
    billingPeriod: 'per month',
    features: [
      'Everything included in Pro',
      'Highest AI usage limits',
      'Advanced voice interaction',
      'Extended character personalization',
      'Priority access to AI models',
      'File uploads and file analysis',
      'File editing',
      'Code editing and code assistance',
      'Advanced AI tools and future agent capabilities',
    ],
  },
];

export const VOICE_DEMO_OPTIONS: VoiceOption[] = [
  { id: 'soft-cloud', name: 'Soft Cloud', tone: 'Gentle & airy' },
  { id: 'warm-breeze', name: 'Warm Breeze', tone: 'Friendly & calm' },
  { id: 'crisp-mist', name: 'Crisp Mist', tone: 'Clear & bright' },
  { id: 'calm-echo', name: 'Calm Echo', tone: 'Quiet & steady' },
];

export const LANGUAGE_OPTIONS: readonly LocaleOption[] = LOCALE_OPTIONS;
