import { computed, getCurrentInstance, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import type { AppSettings, SubscriptionPlanId, ThemeAppearance } from '@/types/settings';
import { SUBSCRIPTION_PLANS } from '@/data/subscriptionPlans';

const DEFAULT_SETTINGS: AppSettings = {
  general: {
    characterName: 'Gramy',
    language: 'English',
    appearance: 'dark',
    soundEffects: true,
  },
  character: {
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

/**
 * Session-scoped application settings and subscription demo controller.
 * Syncs interface appearance (dark / light / system) onto the root element.
 */
export function useAppSettings() {
  const settings = reactive<AppSettings>({
    general: { ...DEFAULT_SETTINGS.general },
    character: { ...DEFAULT_SETTINGS.character },
    voice: { ...DEFAULT_SETTINGS.voice },
    assistant: { ...DEFAULT_SETTINGS.assistant },
    subscription: { ...DEFAULT_SETTINGS.subscription },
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

  function setAppearance(appearance: ThemeAppearance): void {
    settings.general.appearance = appearance;
  }

  function selectSubscriptionPlan(planId: SubscriptionPlanId): void {
    settings.subscription.currentPlan = planId;
  }

  function handleSystemSchemeChange(event: MediaQueryListEvent): void {
    systemPrefersDark.value = event.matches;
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
    setAppearance,
    selectSubscriptionPlan,
  };
}
