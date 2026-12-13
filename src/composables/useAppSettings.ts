import { computed, getCurrentInstance, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import type {
  AppLocale,
  AppSettings,
  CharacterSize,
  ResponseLength,
  ResponseStyle,
  SubscriptionPlanId,
  ThemeAppearance,
  VoiceOptionId,
} from '@/types/settings';
import { DEFAULT_CHARACTER_SIZE, normalizeCharacterSize } from '@/core/characterScale';
import { SUBSCRIPTION_PLANS } from '@/data/subscriptionPlans';
import { DEFAULT_LOCALE, normalizeAppLocale, setActiveI18nLocale } from '@/i18n';
import { normalizeLegacySubscriptionPlanId } from '../../shared/subscription/subscriptionPlans';

export const APP_SETTINGS_STORAGE_KEY = 'gramy.settings.v1';

export type SettingsStorageAdapter = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface UseAppSettingsOptions {
  persist?: boolean;
  storage?: SettingsStorageAdapter | null;
  syncI18n?: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  general: {
    characterName: 'Gramy',
    language: DEFAULT_LOCALE,
    appearance: 'dark',
    soundEffects: true,
  },
  character: {
    characterSize: DEFAULT_CHARACTER_SIZE,
    idleAnimationsEnabled: true,
    animationIntensity: 1.0,
    interactionSensitivity: 1.0,
    autoMoodEnabled: true,
  },
  voice: {
    voiceResponsesEnabled: true,
    volume: 0.8,
    speed: 1.0,
    selectedVoice: 'soft-cloud',
  },
  assistant: {
    responseStyle: 'friendly',
    responseLength: 'balanced',
    webSearchEnabled: false,
  },
  subscription: {
    currentPlan: 'free',
  },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, value));
}

function pickEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function cloneDefaultSettings(): AppSettings {
  return {
    general: { ...DEFAULT_APP_SETTINGS.general },
    character: { ...DEFAULT_APP_SETTINGS.character },
    voice: { ...DEFAULT_APP_SETTINGS.voice },
    assistant: { ...DEFAULT_APP_SETTINGS.assistant },
    subscription: { ...DEFAULT_APP_SETTINGS.subscription },
  };
}

/**
 * Merges and validates a persisted settings payload onto defaults.
 * Preserves existing valid fields even if `characterSize` is missing or invalid.
 */
export function normalizeAppSettings(raw: unknown): AppSettings {
  const result = cloneDefaultSettings();
  if (!isRecord(raw)) {
    return result;
  }

  if (isRecord(raw.general)) {
    const g = raw.general;
    if (typeof g.characterName === 'string') {
      result.general.characterName = g.characterName.slice(0, 24);
    }
    result.general.language = normalizeAppLocale(g.language);
    result.general.appearance = pickEnum<ThemeAppearance>(
      g.appearance,
      ['dark', 'light', 'system'],
      DEFAULT_APP_SETTINGS.general.appearance,
    );
    if (typeof g.soundEffects === 'boolean') {
      result.general.soundEffects = g.soundEffects;
    }
  }

  if (isRecord(raw.character)) {
    const c = raw.character;
    result.character.characterSize = normalizeCharacterSize(c.characterSize);
    if (typeof c.idleAnimationsEnabled === 'boolean') {
      result.character.idleAnimationsEnabled = c.idleAnimationsEnabled;
    }
    result.character.animationIntensity = clampNumber(
      c.animationIntensity,
      0.4,
      1.8,
      DEFAULT_APP_SETTINGS.character.animationIntensity,
    );
    result.character.interactionSensitivity = clampNumber(
      c.interactionSensitivity,
      0.5,
      1.6,
      DEFAULT_APP_SETTINGS.character.interactionSensitivity,
    );
    if (typeof c.autoMoodEnabled === 'boolean') {
      result.character.autoMoodEnabled = c.autoMoodEnabled;
    }
  }

  if (isRecord(raw.voice)) {
    const v = raw.voice;
    if (typeof v.voiceResponsesEnabled === 'boolean') {
      result.voice.voiceResponsesEnabled = v.voiceResponsesEnabled;
    }
    result.voice.volume = clampNumber(v.volume, 0, 1, DEFAULT_APP_SETTINGS.voice.volume);
    result.voice.speed = clampNumber(v.speed, 0.75, 1.4, DEFAULT_APP_SETTINGS.voice.speed);
    result.voice.selectedVoice = pickEnum<VoiceOptionId>(
      v.selectedVoice,
      ['soft-cloud', 'warm-breeze', 'crisp-mist', 'calm-echo'],
      DEFAULT_APP_SETTINGS.voice.selectedVoice,
    );
  }

  if (isRecord(raw.assistant)) {
    const a = raw.assistant;
    result.assistant.responseStyle = pickEnum<ResponseStyle>(
      a.responseStyle,
      ['friendly', 'concise', 'playful', 'thoughtful'],
      DEFAULT_APP_SETTINGS.assistant.responseStyle,
    );
    result.assistant.responseLength = pickEnum<ResponseLength>(
      a.responseLength,
      ['short', 'balanced', 'detailed'],
      DEFAULT_APP_SETTINGS.assistant.responseLength,
    );
    if (typeof a.webSearchEnabled === 'boolean') {
      result.assistant.webSearchEnabled = a.webSearchEnabled;
    }
  }

  if (isRecord(raw.subscription)) {
    const s = raw.subscription;
    result.subscription.currentPlan = normalizeLegacySubscriptionPlanId(s.currentPlan);
  }

  return result;
}

function getSafeLocalStorage(): SettingsStorageAdapter | null {
  try {
    if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      return window.localStorage;
    }
  } catch {
    // Ignore restricted storage environments
  }
  return null;
}

function readPersistedSettings(storage: SettingsStorageAdapter | null): AppSettings {
  if (!storage) {
    return cloneDefaultSettings();
  }
  try {
    const raw = storage.getItem(APP_SETTINGS_STORAGE_KEY);
    if (!raw) {
      return cloneDefaultSettings();
    }
    const parsed: unknown = JSON.parse(raw);
    return normalizeAppSettings(parsed);
  } catch {
    return cloneDefaultSettings();
  }
}

function writePersistedSettings(
  storage: SettingsStorageAdapter | null,
  settings: AppSettings,
): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

/**
 * Persistent application settings and subscription controller.
 * Restores saved preferences from localStorage safely and syncs interface appearance onto root.
 */
export function useAppSettings(options: UseAppSettingsOptions = {}) {
  const shouldPersist = options.persist ?? true;
  const storage = shouldPersist
    ? options.storage !== undefined
      ? options.storage
      : getSafeLocalStorage()
    : null;

  const hydrated = shouldPersist ? readPersistedSettings(storage) : cloneDefaultSettings();

  const settings = reactive<AppSettings>({
    general: { ...hydrated.general },
    character: { ...hydrated.character },
    voice: { ...hydrated.voice },
    assistant: { ...hydrated.assistant },
    subscription: { ...hydrated.subscription },
  });

  const systemPrefersDark = ref(true);
  let colorSchemeQuery: MediaQueryList | null = null;

  const resolvedTheme = computed<'dark' | 'light'>(() => {
    if (settings.general.appearance === 'system') {
      return systemPrefersDark.value ? 'dark' : 'light';
    }
    return settings.general.appearance;
  });

  const displayName = computed(() => {
    const trimmed = settings.general.characterName.trim();
    return trimmed.length > 0 ? trimmed : 'Gramy';
  });

  const currentPlanMeta = computed(
    () =>
      SUBSCRIPTION_PLANS.find((p) => p.id === settings.subscription.currentPlan) ??
      SUBSCRIPTION_PLANS[0],
  );

  function applyThemeToDocument(theme: 'dark' | 'light'): void {
    if (typeof document === 'undefined') {
      return;
    }
    document.documentElement.setAttribute('data-theme', theme);
  }

  function setLanguage(language: AppLocale | string): void {
    settings.general.language = normalizeAppLocale(language);
  }

  function setAppearance(appearance: ThemeAppearance): void {
    settings.general.appearance = appearance;
  }

  function setCharacterSize(size: CharacterSize): void {
    settings.character.characterSize = normalizeCharacterSize(size);
  }

  function selectSubscriptionPlan(planId: SubscriptionPlanId): void {
    settings.subscription.currentPlan = planId;
  }

  function handleSystemSchemeChange(event: MediaQueryListEvent): void {
    systemPrefersDark.value = event.matches;
  }

  const shouldSyncI18n = options.syncI18n ?? true;

  watch(
    () => settings.general.language,
    (language) => {
      const normalized = normalizeAppLocale(language);
      if (settings.general.language !== normalized) {
        settings.general.language = normalized;
        return;
      }
      if (shouldSyncI18n) {
        setActiveI18nLocale(normalized);
      }
    },
    { immediate: true, flush: 'sync' },
  );

  if (storage) {
    watch(
      settings,
      () => {
        writePersistedSettings(storage, settings);
      },
      { deep: true, flush: 'sync' },
    );
  }

  watch(
    resolvedTheme,
    (theme) => {
      applyThemeToDocument(theme);
    },
    { immediate: true },
  );

  if (getCurrentInstance()) {
    onMounted(() => {
      if (typeof window === 'undefined') {
        return;
      }
      colorSchemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
      systemPrefersDark.value = colorSchemeQuery.matches;
      colorSchemeQuery.addEventListener('change', handleSystemSchemeChange);
      applyThemeToDocument(resolvedTheme.value);
    });

    onUnmounted(() => {
      colorSchemeQuery?.removeEventListener('change', handleSystemSchemeChange);
    });
  }

  return {
    settings,
    resolvedTheme,
    displayName,
    currentPlanMeta,
    setLanguage,
    setAppearance,
    setCharacterSize,
    selectSubscriptionPlan,
  };
}
