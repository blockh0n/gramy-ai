export type AppLocale = 'en' | 'ru';

export type ThemeAppearance = 'dark' | 'light' | 'system';

export type CharacterSize = 'sm' | 'md' | 'lg';

export type ResponseStyle = 'friendly' | 'concise' | 'playful' | 'thoughtful';

export type ResponseLength = 'short' | 'balanced' | 'detailed';

export type VoiceOptionId = 'soft-cloud' | 'warm-breeze' | 'crisp-mist' | 'calm-echo';

export type SubscriptionPlanId = 'free' | 'pro' | 'ultra';

export interface VoiceOption {
  id: VoiceOptionId;
  name: string;
  tone: string;
}

export interface SubscriptionPlan {
  id: SubscriptionPlanId;
  name: string;
  tagline: string;
  priceMonthly: string;
  billingPeriod: string;
  highlight?: boolean;
  features: string[];
}

export interface AppSettings {
  general: {
    characterName: string;
    language: AppLocale;
    appearance: ThemeAppearance;
    soundEffects: boolean;
  };
  character: {
    characterSize: CharacterSize;
    idleAnimationsEnabled: boolean;
    animationIntensity: number;
    interactionSensitivity: number;
    autoMoodEnabled: boolean;
  };
  voice: {
    voiceResponsesEnabled: boolean;
    volume: number;
    speed: number;
    selectedVoice: VoiceOptionId;
  };
  assistant: {
    responseStyle: ResponseStyle;
    responseLength: ResponseLength;
    webSearchEnabled: boolean;
  };
  subscription: {
    currentPlan: SubscriptionPlanId;
  };
}

export interface ConversationMessage {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  channel: 'text' | 'voice';
  timestamp: string;
}
