<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import type {
  BackendProviderId,
  ProviderDescriptor,
  ProviderModelDescriptor,
} from '../../../shared/companionApi';
import type {
  ContextMonitoringSnapshot,
  ContextUtilizationStatus,
  MetricSource,
  MetricValue,
} from '../../../shared/contextMonitoring';
import type { AIProviderMode, ProviderCatalogState } from '@/types/intelligence';
import type {
  AppSettings,
  ResponseLength,
  ResponseStyle,
  SettingsSectionId,
  SubscriptionPlanId,
  ThemeAppearance,
} from '@/types/settings';
import { LANGUAGE_OPTIONS, VOICE_DEMO_OPTIONS } from '@/data/subscriptionPlans';
import SubscriptionPlans from './SubscriptionPlans.vue';

interface Props {
  isOpen: boolean;
  settings: AppSettings;
  initialSection?: SettingsSectionId;
  providerCatalog?: ProviderCatalogState;
  providerMode?: AIProviderMode;
  contextOverview?: ContextMonitoringSnapshot | null;
  latestRequestMonitoring?: ContextMonitoringSnapshot | null;
}

const props = withDefaults(defineProps<Props>(), {
  initialSection: 'general',
  providerMode: 'real',
  contextOverview: null,
  latestRequestMonitoring: null,
});

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'select-plan', planId: SubscriptionPlanId): void;
  (e: 'select-backend-provider', providerId: BackendProviderId): void;
  (e: 'select-backend-model', modelId: string, providerId?: BackendProviderId): void;
  (e: 'refresh-providers'): void;
}>();

interface NavItem {
  id: SettingsSectionId;
  label: string;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'general', label: 'General' },
  { id: 'character', label: 'Character' },
  { id: 'voice', label: 'Voice' },
  { id: 'assistant', label: 'AI Assistant' },
  { id: 'subscription', label: 'Subscription' },
];

const APPEARANCE_OPTIONS: { id: ThemeAppearance; label: string }[] = [
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'system', label: 'System' },
];

const STYLE_OPTIONS: { id: ResponseStyle; label: string; hint: string }[] = [
  { id: 'friendly', label: 'Friendly', hint: 'Warm and approachable' },
  { id: 'concise', label: 'Concise', hint: 'Direct and brief' },
  { id: 'playful', label: 'Playful', hint: 'Lighthearted and curious' },
  { id: 'thoughtful', label: 'Thoughtful', hint: 'Calm and reflective' },
];

const LENGTH_OPTIONS: { id: ResponseLength; label: string }[] = [
  { id: 'short', label: 'Short' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'detailed', label: 'Detailed' },
];

const activeSection = ref<SettingsSectionId>(props.initialSection);

const activeProviderDescriptor = computed<ProviderDescriptor | null>(() => {
  const catalog = props.providerCatalog;
  if (!catalog || !catalog.activeProvider) {
    return null;
  }
  return catalog.providers.find((item) => item.id === catalog.activeProvider) ?? null;
});

const availableModelsForActiveProvider = computed<ProviderModelDescriptor[]>(() => {
  return activeProviderDescriptor.value?.models ?? [];
});

const activeModelDescriptor = computed<ProviderModelDescriptor | null>(() => {
  const provider = activeProviderDescriptor.value;
  if (!provider || !provider.activeModelId) {
    return null;
  }
  return provider.models.find((m) => m.id === provider.activeModelId) ?? null;
});

const isAiConfigBusy = computed<boolean>(
  () =>
    Boolean(props.providerCatalog?.switchingTo) ||
    Boolean(props.providerCatalog?.switchingModelId),
);

function formatReadinessLabel(status: ProviderDescriptor['configurationStatus']): string {
  switch (status) {
    case 'ready':
      return 'Ready';
    case 'unconfigured':
      return 'Unconfigured';
    default:
      return 'Error';
  }
}

function formatTokenCount(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 'Unavailable';
  }
  return `${Math.round(value).toLocaleString()} tokens`;
}

function formatCompactTokenValue(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 'Unavailable';
  }
  return Math.round(value).toLocaleString();
}

function formatMetricSourceLabel(source: MetricSource): string {
  switch (source) {
    case 'actual':
      return 'Actual';
    case 'estimated':
      return 'Estimated';
    default:
      return 'Unavailable';
  }
}

function formatCapabilitySourceLabel(
  source: ContextMonitoringSnapshot['capabilities']['capabilitySource'],
): string {
  switch (source) {
    case 'verified':
      return 'Verified';
    case 'configured':
      return 'Configured';
    default:
      return 'Unknown';
  }
}

function formatUtilizationStatusLabel(status: ContextUtilizationStatus): string {
  switch (status) {
    case 'normal':
      return 'Normal';
    case 'elevated':
      return 'Elevated';
    case 'high':
      return 'High';
    case 'critical':
      return 'Near limit';
    case 'exceeded':
      return 'Exceeded';
    default:
      return 'Unknown';
  }
}

const overviewAuthoritativeInput = computed<MetricValue>(() => {
  const overview = props.contextOverview;
  if (!overview) {
    return { value: null, source: 'unavailable' };
  }
  if (overview.usage.inputTokens.source === 'actual' && overview.usage.inputTokens.value !== null) {
    return overview.usage.inputTokens;
  }
  return overview.contextComposition.totalEstimatedInputTokens;
});

const overviewProgressWidthPercent = computed<number>(() => {
  const overview = props.contextOverview;
  if (!overview) {
    return 0;
  }
  if (overview.capacity.exceeded) {
    return 100;
  }
  const pct = overview.capacity.utilizationPercent;
  if (pct === null || !Number.isFinite(pct)) {
    return 0;
  }
  return Math.min(100, Math.max(0, pct));
});

const compositionRows = computed(() => {
  const comp = props.contextOverview?.contextComposition;
  if (!comp) {
    return [];
  }
  const total = comp.totalEstimatedInputTokens.value;
  const items = [
    { key: 'characterIdentity', label: 'Character Identity', metric: comp.characterIdentity, tone: 'identity' },
    { key: 'emotionalContext', label: 'Emotional Context', metric: comp.emotionalContext, tone: 'emotion' },
    { key: 'currentConversation', label: 'Current Conversation', metric: comp.currentConversation, tone: 'conversation' },
    { key: 'userContext', label: 'User Context', metric: comp.userContext, tone: 'user' },
    { key: 'additionalInstructions', label: 'Additional Instructions', metric: comp.additionalInstructions, tone: 'instructions' },
  ];
  return items.map((item) => {
    const sharePercent =
      item.metric.value !== null && typeof total === 'number' && total > 0
        ? Math.round((item.metric.value / total) * 1000) / 10
        : null;
    return {
      ...item,
      sharePercent,
    };
  });
});

const latestRequestUsageRows = computed(() => {
  const usage = props.latestRequestMonitoring?.usage;
  if (!usage) {
    return [];
  }
  return [
    { key: 'input', label: 'Input tokens', metric: usage.inputTokens },
    { key: 'output', label: 'Output tokens', metric: usage.outputTokens },
    { key: 'thinking', label: 'Thinking / reasoning', metric: usage.thinkingTokens },
    { key: 'total', label: 'Total tokens', metric: usage.totalTokens },
  ];
});

function formatSnapshotTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function handleSelectProvider(provider: ProviderDescriptor): void {
  const catalog = props.providerCatalog;
  if (
    !catalog ||
    !provider.ready ||
    !catalog.runtimeSwitchingEnabled ||
    isAiConfigBusy.value ||
    catalog.activeProvider === provider.id
  ) {
    return;
  }
  emit('select-backend-provider', provider.id);
}

function handleModelSelectChange(event: Event): void {
  const catalog = props.providerCatalog;
  const provider = activeProviderDescriptor.value;
  if (!catalog || !provider || !catalog.runtimeSwitchingEnabled || isAiConfigBusy.value) {
    return;
  }
  const nextModelId = (event.target as HTMLSelectElement).value;
  if (!nextModelId || nextModelId === provider.activeModelId) {
    return;
  }
  emit('select-backend-model', nextModelId, provider.id);
}

watch(
  () => props.isOpen,
  (open) => {
    if (open && props.initialSection) {
      activeSection.value = props.initialSection;
    }
    if (open) {
      emit('refresh-providers');
    }
  },
);

watch(activeSection, (section) => {
  if (props.isOpen && section === 'assistant') {
    emit('refresh-providers');
  }
});

function handleKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && props.isOpen) {
    event.preventDefault();
    emit('close');
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleKeyDown);
});

onUnmounted(() => {
  window.removeEventListener('keydown', handleKeyDown);
});
</script>

<template>
  <Teleport to="body">
    <Transition name="settings-modal">
      <div
        v-if="isOpen"
        class="settings-overlay"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        @click.self="emit('close')"
      >
        <div class="settings-window">
          <header class="settings-window__header">
            <h2 id="settings-modal-title" class="settings-window__title">Settings</h2>
            <button
              type="button"
              class="settings-window__close"
              aria-label="Close settings"
              @click="emit('close')"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                aria-hidden="true"
              >
                <path d="M18 6 6 18" />
                <path d="m6 6 12 12" />
              </svg>
            </button>
          </header>

          <div class="settings-window__body">
            <nav class="settings-nav" aria-label="Settings sections">
              <button
                v-for="item in NAV_ITEMS"
                :key="item.id"
                type="button"
                class="settings-nav__item"
                :class="{ 'settings-nav__item--active': activeSection === item.id }"
                :aria-current="activeSection === item.id ? 'page' : undefined"
                @click="activeSection = item.id"
              >
                {{ item.label }}
              </button>
            </nav>

            <section class="settings-content">
              <!-- General -->
              <div v-if="activeSection === 'general'" class="settings-section">
                <h3 class="settings-section__heading">General</h3>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__info">
                    <label for="setting-char-name" class="setting-row__label">
                      Character name
                    </label>
                    <p class="setting-row__desc">
                      Personalize how your companion introduces itself.
                    </p>
                  </div>
                  <input
                    id="setting-char-name"
                    v-model="settings.general.characterName"
                    type="text"
                    class="setting-input"
                    maxlength="24"
                    placeholder="Gramy"
                  />
                </div>

                <div class="setting-row">
                  <div class="setting-row__info">
                    <label for="setting-language" class="setting-row__label">
                      Language
                    </label>
                    <p class="setting-row__desc">
                      Preferred interface and companion language.
                    </p>
                  </div>
                  <select
                    id="setting-language"
                    v-model="settings.general.language"
                    class="setting-select"
                  >
                    <option v-for="lang in LANGUAGE_OPTIONS" :key="lang" :value="lang">
                      {{ lang }}
                    </option>
                  </select>
                </div>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Appearance</span>
                    <p class="setting-row__desc">
                      Switch between dark, light, or your system appearance.
                    </p>
                  </div>
                  <div class="segmented-control" role="radiogroup" aria-label="Appearance">
                    <button
                      v-for="opt in APPEARANCE_OPTIONS"
                      :key="opt.id"
                      type="button"
                      class="segmented-control__btn"
                      :class="{
                        'segmented-control__btn--active':
                          settings.general.appearance === opt.id,
                      }"
                      @click="settings.general.appearance = opt.id"
                    >
                      {{ opt.label }}
                    </button>
                  </div>
                </div>

                <div class="setting-row">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Sound effects</span>
                    <p class="setting-row__desc">
                      Soft audio cues when entering or leaving voice mode.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    class="toggle-switch"
                    :class="{ 'toggle-switch--on': settings.general.soundEffects }"
                    :aria-checked="settings.general.soundEffects"
                    aria-label="Toggle sound effects"
                    @click="settings.general.soundEffects = !settings.general.soundEffects"
                  >
                    <span class="toggle-switch__thumb" />
                  </button>
                </div>
              </div>

              <!-- Character -->
              <div v-else-if="activeSection === 'character'" class="settings-section">
                <h3 class="settings-section__heading">Character</h3>

                <div class="setting-row">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Idle animations</span>
                    <p class="setting-row__desc">
                      Subtle floating, spontaneous glances, and quiet thoughts.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    class="toggle-switch"
                    :class="{ 'toggle-switch--on': settings.character.idleAnimationsEnabled }"
                    :aria-checked="settings.character.idleAnimationsEnabled"
                    aria-label="Toggle idle animations"
                    @click="
                      settings.character.idleAnimationsEnabled =
                        !settings.character.idleAnimationsEnabled
                    "
                  >
                    <span class="toggle-switch__thumb" />
                  </button>
                </div>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__top-line">
                    <label for="setting-anim-intensity" class="setting-row__label">
                      Animation intensity
                    </label>
                    <span class="setting-row__value">
                      {{ settings.character.animationIntensity.toFixed(2) }}×
                    </span>
                  </div>
                  <input
                    id="setting-anim-intensity"
                    v-model.number="settings.character.animationIntensity"
                    type="range"
                    min="0.4"
                    max="1.8"
                    step="0.05"
                    class="setting-slider"
                  />
                </div>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__top-line">
                    <label for="setting-sensitivity" class="setting-row__label">
                      Interaction sensitivity
                    </label>
                    <span class="setting-row__value">
                      {{ settings.character.interactionSensitivity.toFixed(2) }}×
                    </span>
                  </div>
                  <p class="setting-row__desc">
                    Adjusts cursor lean and gaze responsiveness.
                  </p>
                  <input
                    id="setting-sensitivity"
                    v-model.number="settings.character.interactionSensitivity"
                    type="range"
                    min="0.5"
                    max="1.6"
                    step="0.05"
                    class="setting-slider"
                  />
                </div>

                <div class="setting-row">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Automatic mood changes</span>
                    <p class="setting-row__desc">
                      Let your companion naturally express moods while interacting.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    class="toggle-switch"
                    :class="{ 'toggle-switch--on': settings.character.autoMoodEnabled }"
                    :aria-checked="settings.character.autoMoodEnabled"
                    aria-label="Toggle automatic mood changes"
                    @click="
                      settings.character.autoMoodEnabled = !settings.character.autoMoodEnabled
                    "
                  >
                    <span class="toggle-switch__thumb" />
                  </button>
                </div>
              </div>

              <!-- Voice -->
              <div v-else-if="activeSection === 'voice'" class="settings-section">
                <h3 class="settings-section__heading">Voice</h3>

                <div class="setting-row">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Voice responses</span>
                    <p class="setting-row__desc">
                      Enable spoken reply animations during voice mode.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    class="toggle-switch"
                    :class="{ 'toggle-switch--on': settings.voice.voiceResponsesEnabled }"
                    :aria-checked="settings.voice.voiceResponsesEnabled"
                    aria-label="Toggle voice responses"
                    @click="
                      settings.voice.voiceResponsesEnabled = !settings.voice.voiceResponsesEnabled
                    "
                  >
                    <span class="toggle-switch__thumb" />
                  </button>
                </div>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__top-line">
                    <label for="setting-voice-volume" class="setting-row__label">
                      Voice volume
                    </label>
                    <span class="setting-row__value">
                      {{ Math.round(settings.voice.volume * 100) }}%
                    </span>
                  </div>
                  <input
                    id="setting-voice-volume"
                    v-model.number="settings.voice.volume"
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    class="setting-slider"
                  />
                </div>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__top-line">
                    <label for="setting-voice-speed" class="setting-row__label">
                      Voice speed
                    </label>
                    <span class="setting-row__value">
                      {{ settings.voice.speed.toFixed(2) }}×
                    </span>
                  </div>
                  <input
                    id="setting-voice-speed"
                    v-model.number="settings.voice.speed"
                    type="range"
                    min="0.75"
                    max="1.4"
                    step="0.05"
                    class="setting-slider"
                  />
                </div>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Voice selection</span>
                    <p class="setting-row__desc">
                      Choose a conceptual voice profile for voice mode.
                    </p>
                  </div>
                  <div class="option-grid">
                    <button
                      v-for="voice in VOICE_DEMO_OPTIONS"
                      :key="voice.id"
                      type="button"
                      class="option-card"
                      :class="{
                        'option-card--active': settings.voice.selectedVoice === voice.id,
                      }"
                      @click="settings.voice.selectedVoice = voice.id"
                    >
                      <span class="option-card__title">{{ voice.name }}</span>
                      <span class="option-card__hint">{{ voice.tone }}</span>
                    </button>
                  </div>
                </div>
              </div>

              <!-- AI Assistant -->
              <div v-else-if="activeSection === 'assistant'" class="settings-section">
                <div class="settings-section__header-row">
                  <h3 class="settings-section__heading">AI Assistant</h3>
                  <button
                    v-if="providerCatalog"
                    type="button"
                    class="settings-link-btn"
                    :disabled="providerCatalog.loading || isAiConfigBusy"
                    @click="emit('refresh-providers')"
                  >
                    {{ providerCatalog.loading ? 'Refreshing…' : 'Refresh status' }}
                  </button>
                </div>

                <!-- AI Provider -->
                <div v-if="providerCatalog" class="setting-row setting-row--stacked">
                  <div class="setting-row__info">
                    <span class="setting-row__label">AI Provider</span>
                    <p class="setting-row__desc">
                      Choose which server-side AI infrastructure handles companion replies.
                    </p>
                  </div>

                  <div
                    v-if="providerCatalog.providers.length > 0"
                    class="provider-list"
                    role="radiogroup"
                    aria-label="AI Provider"
                  >
                    <button
                      v-for="provider in providerCatalog.providers"
                      :key="provider.id"
                      type="button"
                      role="radio"
                      :aria-checked="providerCatalog.activeProvider === provider.id"
                      class="provider-card"
                      :class="{
                        'provider-card--active': providerCatalog.activeProvider === provider.id,
                        'provider-card--unavailable': !provider.ready,
                        'provider-card--busy': providerCatalog.switchingTo === provider.id,
                      }"
                      :disabled="
                        !provider.ready ||
                        !providerCatalog.runtimeSwitchingEnabled ||
                        isAiConfigBusy
                      "
                      :title="provider.configurationNote"
                      @click="handleSelectProvider(provider)"
                    >
                      <div class="provider-card__top">
                        <span class="provider-card__title">{{ provider.name }}</span>
                        <span
                          class="status-badge"
                          :class="`status-badge--${provider.configurationStatus}`"
                        >
                          {{
                            providerCatalog.switchingTo === provider.id
                              ? 'Switching…'
                              : providerCatalog.activeProvider === provider.id
                                ? 'Active · Ready'
                                : formatReadinessLabel(provider.configurationStatus)
                          }}
                        </span>
                      </div>
                      <p class="provider-card__desc">{{ provider.description }}</p>
                      <p v-if="!provider.ready" class="provider-card__note">
                        {{ provider.configurationNote }}
                      </p>
                    </button>
                  </div>

                  <p v-else class="setting-row__desc">
                    {{
                      providerCatalog.loading
                        ? 'Loading server AI providers…'
                        : 'Unable to load AI providers from the backend.'
                    }}
                  </p>
                </div>

                <!-- AI Model -->
                <div
                  v-if="providerCatalog && activeProviderDescriptor"
                  class="setting-row setting-row--stacked"
                >
                  <div class="setting-row__top-line">
                    <div class="setting-row__info">
                      <label for="setting-ai-model" class="setting-row__label">AI Model</label>
                      <p class="setting-row__desc">
                        Models available for {{ activeProviderDescriptor.name }}.
                      </p>
                    </div>
                    <span v-if="providerCatalog.switchingModelId" class="setting-row__value">
                      Updating…
                    </span>
                  </div>

                  <template v-if="availableModelsForActiveProvider.length > 0">
                    <select
                      id="setting-ai-model"
                      class="setting-select setting-select--full"
                      :value="activeProviderDescriptor.activeModelId ?? ''"
                      :disabled="
                        !activeProviderDescriptor.ready ||
                        !providerCatalog.runtimeSwitchingEnabled ||
                        isAiConfigBusy
                      "
                      aria-label="AI Model"
                      @change="handleModelSelectChange"
                    >
                      <option
                        v-for="model in availableModelsForActiveProvider"
                        :key="model.id"
                        :value="model.id"
                        :disabled="!model.available"
                      >
                        {{ model.displayName }} ({{ model.apiModelId }})
                      </option>
                    </select>

                    <div v-if="activeModelDescriptor" class="model-detail-card">
                      <div class="model-detail-card__header">
                        <div class="model-detail-card__title-group">
                          <span class="model-detail-card__name">
                            {{ activeModelDescriptor.displayName }}
                          </span>
                          <code class="model-detail-card__api-id">
                            {{ activeModelDescriptor.apiModelId }}
                          </code>
                        </div>
                        <span
                          class="status-badge"
                          :class="
                            activeModelDescriptor.available
                              ? 'status-badge--ready'
                              : 'status-badge--unconfigured'
                          "
                        >
                          {{ activeModelDescriptor.available ? 'Available' : 'Unavailable' }}
                        </span>
                      </div>

                      <p class="model-detail-card__desc">
                        {{ activeModelDescriptor.description }}
                      </p>

                      <div class="model-detail-card__meta-row">
                        <span>Provider: {{ activeProviderDescriptor.name }}</span>
                        <span v-if="activeProviderDescriptor.thinkingLevel">
                          Thinking: {{ activeProviderDescriptor.thinkingLevel }}
                        </span>
                        <span>{{ activeModelDescriptor.availabilityNote }}</span>
                      </div>

                      <div v-if="activeModelDescriptor.quota" class="model-detail-card__quota">
                        <span class="model-detail-card__quota-label">
                          Informational baseline · not live remaining quota
                        </span>
                        <p>{{ activeModelDescriptor.quota.freeTierNote }}</p>
                        <p v-if="activeModelDescriptor.quota.observedLimitsNote">
                          {{ activeModelDescriptor.quota.observedLimitsNote }}
                        </p>
                      </div>
                    </div>
                  </template>

                  <div v-else class="model-detail-card">
                    <div class="model-detail-card__header">
                      <span class="model-detail-card__name">Built-in local mock</span>
                      <span class="status-badge status-badge--ready">Local</span>
                    </div>
                    <p class="model-detail-card__desc">
                      Mock Provider generates local responses for development and does not require
                      an external AI model.
                    </p>
                  </div>

                  <p class="ai-settings-footnote">
                    Selection applies immediately to new messages and resets to server startup
                    defaults on restart.
                    <template v-if="providerMode === 'mock'">
                      Client mock fault mode is active; choosing a provider or model here switches
                      to live backend routing.
                    </template>
                  </p>

                  <div
                    v-if="providerCatalog.statusNotice"
                    class="ai-settings-feedback ai-settings-feedback--success"
                    role="status"
                    aria-live="polite"
                  >
                    {{ providerCatalog.statusNotice }}
                  </div>

                  <div
                    v-if="providerCatalog.error"
                    class="ai-settings-feedback ai-settings-feedback--error"
                    role="alert"
                  >
                    {{ providerCatalog.error }}
                  </div>
                </div>

                <!-- Context & Usage -->
                <div
                  class="setting-row setting-row--stacked context-usage-section"
                  aria-label="Context and Usage monitoring"
                >
                  <div class="setting-row__info">
                    <span class="setting-row__label">Context &amp; Usage</span>
                    <p class="setting-row__desc">
                      Observational view of model context window capacity, active 4-layer context
                      composition, and latest request token metrics.
                    </p>
                  </div>

                  <template v-if="contextOverview">
                    <!-- A. Context Overview -->
                    <div class="context-card">
                      <div class="context-card__header">
                        <div class="context-card__title-group">
                          <span class="context-card__title">Context Overview</span>
                          <span
                            class="context-pill"
                            :class="`context-pill--${contextOverview.capabilities.capabilitySource}`"
                          >
                            Limits:
                            {{ formatCapabilitySourceLabel(contextOverview.capabilities.capabilitySource) }}
                          </span>
                          <span
                            v-if="contextOverview.providerMode === 'mock'"
                            class="context-pill context-pill--mock"
                          >
                            Mock Mode
                          </span>
                        </div>
                        <span
                          class="context-status-badge"
                          :class="`context-status-badge--${contextOverview.capacity.utilizationStatus}`"
                        >
                          {{
                            formatUtilizationStatusLabel(
                              contextOverview.capacity.utilizationStatus,
                            )
                          }}
                        </span>
                      </div>

                      <div class="context-card__model-line">
                        <span>
                          {{ contextOverview.modelDisplayName ?? contextOverview.model }}
                        </span>
                        <code class="model-detail-card__api-id">{{ contextOverview.model }}</code>
                      </div>

                      <div class="context-progress">
                        <div class="context-progress__top">
                          <span class="context-progress__label">Usable input budget</span>
                          <span
                            class="context-progress__pct"
                            :class="{
                              'context-progress__pct--exceeded': contextOverview.capacity.exceeded,
                            }"
                          >
                            <template v-if="contextOverview.capacity.utilizationStatus === 'unknown'">
                              Utilization unavailable
                            </template>
                            <template
                              v-else-if="
                                contextOverview.capacity.exceeded &&
                                contextOverview.capacity.utilizationPercent !== null
                              "
                            >
                              {{ contextOverview.capacity.utilizationPercent.toFixed(1) }}% · Over
                              budget (+{{
                                formatCompactTokenValue(contextOverview.capacity.overflowTokens)
                              }})
                            </template>
                            <template v-else-if="contextOverview.capacity.exceeded">
                              Over budget (+{{
                                formatCompactTokenValue(contextOverview.capacity.overflowTokens)
                              }})
                            </template>
                            <template v-else>
                              {{ contextOverview.capacity.utilizationPercent?.toFixed(1) }}% used
                            </template>
                          </span>
                        </div>
                        <div
                          class="context-progress__track"
                          role="progressbar"
                          :aria-valuenow="
                            contextOverview.capacity.utilizationPercent ?? undefined
                          "
                          aria-valuemin="0"
                          aria-valuemax="100"
                        >
                          <div
                            class="context-progress__fill"
                            :class="`context-progress__fill--${contextOverview.capacity.utilizationStatus}`"
                            :style="{ width: `${overviewProgressWidthPercent}%` }"
                          />
                        </div>
                      </div>

                      <div class="context-metrics-grid">
                        <div class="context-metric-tile">
                          <span class="context-metric-tile__label">Context window</span>
                          <strong class="context-metric-tile__value">
                            {{ formatTokenCount(contextOverview.capacity.contextWindowTokens) }}
                          </strong>
                        </div>

                        <div class="context-metric-tile">
                          <div class="context-metric-tile__label-row">
                            <span class="context-metric-tile__label">Input usage</span>
                            <span
                              class="context-source-tag"
                              :class="`context-source-tag--${overviewAuthoritativeInput.source}`"
                            >
                              {{ formatMetricSourceLabel(overviewAuthoritativeInput.source) }}
                            </span>
                          </div>
                          <strong class="context-metric-tile__value">
                            {{ formatTokenCount(overviewAuthoritativeInput.value) }}
                          </strong>
                        </div>

                        <div class="context-metric-tile">
                          <span class="context-metric-tile__label">Reserved output</span>
                          <strong class="context-metric-tile__value">
                            {{ formatTokenCount(contextOverview.capacity.reservedOutputTokens) }}
                          </strong>
                        </div>

                        <div class="context-metric-tile">
                          <span class="context-metric-tile__label">Remaining usable</span>
                          <strong
                            class="context-metric-tile__value"
                            :class="{
                              'context-metric-tile__value--danger':
                                contextOverview.capacity.exceeded,
                            }"
                          >
                            <template v-if="contextOverview.capacity.exceeded">
                              0 (exceeded by
                              {{
                                formatCompactTokenValue(contextOverview.capacity.overflowTokens)
                              }})
                            </template>
                            <template v-else>
                              {{ formatTokenCount(contextOverview.capacity.availableInputTokens) }}
                            </template>
                          </strong>
                        </div>
                      </div>

                      <p
                        v-if="contextOverview.diagnostics.notes.length > 0"
                        class="context-card__note"
                      >
                        {{ contextOverview.diagnostics.notes[0] }}
                      </p>
                    </div>

                    <!-- B. Context Composition -->
                    <div class="context-card">
                      <div class="context-card__header">
                        <span class="context-card__title">Context Composition</span>
                        <span
                          class="context-source-tag"
                          :class="`context-source-tag--${contextOverview.contextComposition.totalEstimatedInputTokens.source}`"
                        >
                          {{
                            formatMetricSourceLabel(
                              contextOverview.contextComposition.totalEstimatedInputTokens.source,
                            )
                          }}
                        </span>
                      </div>

                      <div
                        v-if="
                          (contextOverview.contextComposition.totalEstimatedInputTokens.value ?? 0) >
                          0
                        "
                        class="context-comp-bar"
                        aria-hidden="true"
                      >
                        <div
                          v-for="row in compositionRows"
                          :key="`bar-${row.key}`"
                          class="context-comp-bar__segment"
                          :class="`context-comp-bar__segment--${row.tone}`"
                          :style="{ width: `${row.sharePercent ?? 0}%` }"
                        />
                      </div>

                      <div class="context-comp-list">
                        <div
                          v-for="row in compositionRows"
                          :key="row.key"
                          class="context-comp-row"
                        >
                          <div class="context-comp-row__left">
                            <span
                              class="context-comp-row__dot"
                              :class="`context-comp-row__dot--${row.tone}`"
                              aria-hidden="true"
                            />
                            <span class="context-comp-row__label">{{ row.label }}</span>
                          </div>
                          <div class="context-comp-row__right">
                            <span class="context-comp-row__value">
                              {{ formatCompactTokenValue(row.metric.value) }}
                              <template v-if="row.metric.value !== null"> tok</template>
                            </span>
                            <span v-if="row.sharePercent !== null" class="context-comp-row__pct">
                              {{ row.sharePercent.toFixed(1) }}%
                            </span>
                            <span
                              class="context-source-tag"
                              :class="`context-source-tag--${row.metric.source}`"
                            >
                              {{ formatMetricSourceLabel(row.metric.source) }}
                            </span>
                          </div>
                        </div>

                        <div class="context-comp-row context-comp-row--total">
                          <span class="context-comp-row__label">Total estimated input</span>
                          <span class="context-comp-row__value">
                            {{
                              formatTokenCount(
                                contextOverview.contextComposition.totalEstimatedInputTokens.value,
                              )
                            }}
                          </span>
                        </div>
                      </div>
                    </div>

                    <!-- C. Latest Request Usage -->
                    <div class="context-card">
                      <div class="context-card__header">
                        <span class="context-card__title">Latest Request Usage</span>
                        <span
                          v-if="latestRequestMonitoring"
                          class="context-pill"
                          :class="
                            latestRequestMonitoring.providerMode === 'mock'
                              ? 'context-pill--mock'
                              : 'context-pill--verified'
                          "
                        >
                          {{
                            latestRequestMonitoring.providerMode === 'mock'
                              ? 'Mock · Simulated'
                              : latestRequestMonitoring.provider
                          }}
                        </span>
                      </div>

                      <template v-if="latestRequestMonitoring">
                        <div class="context-card__model-line">
                          <span>
                            {{
                              latestRequestMonitoring.modelDisplayName ??
                              latestRequestMonitoring.model
                            }}
                          </span>
                          <span class="context-card__meta-inline">
                            <template
                              v-if="latestRequestMonitoring.diagnostics.requestDurationMs !== null"
                            >
                              {{ latestRequestMonitoring.diagnostics.requestDurationMs }} ms ·
                            </template>
                            {{
                              formatSnapshotTimestamp(
                                latestRequestMonitoring.diagnostics.timestamp,
                              )
                            }}
                          </span>
                        </div>

                        <div class="context-metrics-grid">
                          <div
                            v-for="item in latestRequestUsageRows"
                            :key="item.key"
                            class="context-metric-tile"
                          >
                            <div class="context-metric-tile__label-row">
                              <span class="context-metric-tile__label">{{ item.label }}</span>
                              <span
                                class="context-source-tag"
                                :class="`context-source-tag--${item.metric.source}`"
                              >
                                {{ formatMetricSourceLabel(item.metric.source) }}
                              </span>
                            </div>
                            <strong class="context-metric-tile__value">
                              {{ formatTokenCount(item.metric.value) }}
                            </strong>
                          </div>
                        </div>

                        <p
                          v-if="latestRequestMonitoring.providerMode === 'mock'"
                          class="context-card__note"
                        >
                          Mock Provider runs locally and never fabricates provider token usage; all
                          provider usage metrics remain Unavailable.
                        </p>
                      </template>

                      <p v-else class="context-card__note">
                        No completed AI request in this session yet. Send a message to inspect
                        provider-reported token usage.
                      </p>
                    </div>
                  </template>

                  <p v-else class="setting-row__desc">
                    Context monitoring snapshot will initialize once a conversation and active
                    model are ready.
                  </p>
                </div>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Response style</span>
                    <p class="setting-row__desc">
                      Shapes the tone of companion replies.
                    </p>
                  </div>
                  <div class="option-grid">
                    <button
                      v-for="style in STYLE_OPTIONS"
                      :key="style.id"
                      type="button"
                      class="option-card"
                      :class="{
                        'option-card--active': settings.assistant.responseStyle === style.id,
                      }"
                      @click="settings.assistant.responseStyle = style.id"
                    >
                      <span class="option-card__title">{{ style.label }}</span>
                      <span class="option-card__hint">{{ style.hint }}</span>
                    </button>
                  </div>
                </div>

                <div class="setting-row setting-row--stacked">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Response length</span>
                    <p class="setting-row__desc">
                      Controls how brief or expanded demo replies feel.
                    </p>
                  </div>
                  <div class="segmented-control" role="radiogroup" aria-label="Response length">
                    <button
                      v-for="len in LENGTH_OPTIONS"
                      :key="len.id"
                      type="button"
                      class="segmented-control__btn"
                      :class="{
                        'segmented-control__btn--active':
                          settings.assistant.responseLength === len.id,
                      }"
                      @click="settings.assistant.responseLength = len.id"
                    >
                      {{ len.label }}
                    </button>
                  </div>
                </div>

                <div class="setting-row">
                  <div class="setting-row__info">
                    <span class="setting-row__label">Web search</span>
                    <p class="setting-row__desc">
                      Demo toggle indicating future live web search capability.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    class="toggle-switch"
                    :class="{ 'toggle-switch--on': settings.assistant.webSearchEnabled }"
                    :aria-checked="settings.assistant.webSearchEnabled"
                    aria-label="Toggle web search demo"
                    @click="
                      settings.assistant.webSearchEnabled = !settings.assistant.webSearchEnabled
                    "
                  >
                    <span class="toggle-switch__thumb" />
                  </button>
                </div>
              </div>

              <!-- Subscription -->
              <div v-else-if="activeSection === 'subscription'" class="settings-section">
                <h3 class="settings-section__heading">Subscription</h3>
                <SubscriptionPlans
                  :current-plan="settings.subscription.currentPlan"
                  @select-plan="emit('select-plan', $event)"
                />
              </div>
            </section>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped lang="scss">
.settings-overlay {
  position: fixed;
  inset: 0;
  z-index: 60;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background-color: var(--modal-scrim);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);

  @include mobile-only {
    padding: 12px;
    align-items: flex-end;
  }
}

.settings-window {
  width: min(860px, 100%);
  height: min(620px, calc(100dvh - 40px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  @include liquid-glass-elevated($radius-lg);

  @include mobile-only {
    height: min(86dvh, 660px);
    border-radius: 22px;
  }

  &__header {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 18px 22px;
    border-bottom: 1px solid $color-border-subtle;

    @include mobile-only {
      padding: 15px 18px;
    }
  }

  &__title {
    font-size: $font-size-md;
    font-weight: 600;
    letter-spacing: -0.01em;
    color: $color-text-primary;
  }

  &__close {
    width: 38px;
    height: 38px;
    border-radius: 50%;
    border: 1px solid transparent;
    background-color: var(--control-subtle-bg);
    color: $color-text-secondary;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      color $duration-fast $ease-out-expo,
      border-color $duration-fast $ease-out-expo;

    &:hover {
      background-color: var(--control-subtle-hover);
      border-color: $color-border-subtle;
      color: $color-text-primary;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__body {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 188px minmax(0, 1fr);

    @media (max-width: 680px) {
      grid-template-columns: 1fr;
      grid-template-rows: auto minmax(0, 1fr);
    }
  }
}

.settings-nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px 12px;
  border-right: 1px solid $color-border-subtle;

  @media (max-width: 680px) {
    flex-direction: row;
    overflow-x: auto;
    border-right: none;
    border-bottom: 1px solid $color-border-subtle;
    padding: 10px 14px;
    gap: 6px;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  }

  &__item {
    min-height: 40px;
    padding: 0 12px;
    border-radius: $radius-sm;
    border: 1px solid transparent;
    background: transparent;
    color: $color-text-secondary;
    font-size: $font-size-sm;
    font-weight: 500;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      color $duration-fast $ease-out-expo,
      border-color $duration-fast $ease-out-expo;

    &:hover {
      background-color: var(--control-subtle-bg);
      color: $color-text-primary;
    }

    &:focus-visible {
      @include focus-ring;
    }

    &--active {
      background-color: var(--control-subtle-hover);
      border-color: $color-border-subtle;
      color: $color-text-primary;
      font-weight: 600;
    }
  }
}

.settings-content {
  overflow-y: auto;
  padding: 22px 26px 28px;

  @include mobile-only {
    padding: 18px 16px 24px;
  }
}

.settings-section {
  display: flex;
  flex-direction: column;
  gap: 20px;

  &__header-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  &__heading {
    font-size: $font-size-md;
    font-weight: 600;
    color: $color-text-primary;
    letter-spacing: -0.01em;
  }
}

.settings-link-btn {
  border: none;
  background: transparent;
  padding: 2px 0;
  font-size: $font-size-xs;
  font-weight: 500;
  color: $color-accent-text;
  cursor: pointer;

  &:hover:not(:disabled) {
    text-decoration: underline;
  }

  &:disabled {
    opacity: 0.5;
    cursor: default;
  }

  &:focus-visible {
    @include focus-ring;
  }
}

.provider-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.provider-card {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 11px 13px;
  border-radius: $radius-sm;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  text-align: left;
  cursor: pointer;
  transition:
    border-color $duration-fast $ease-out-expo,
    background-color $duration-fast $ease-out-expo,
    opacity $duration-fast $ease-out-expo;

  &:hover:not(:disabled) {
    border-color: $color-border-hover;
    background-color: var(--control-subtle-hover);
  }

  &:focus-visible {
    @include focus-ring;
  }

  &:disabled {
    cursor: not-allowed;
  }

  &--active {
    border-color: $color-border-focus;
    background: linear-gradient(
      180deg,
      rgba($color-lavender-300, 0.14) 0%,
      var(--control-subtle-hover) 100%
    );
  }

  &--unavailable {
    opacity: 0.58;
  }

  &--busy {
    opacity: 0.85;
  }

  &__top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  &__title {
    font-size: $font-size-sm;
    font-weight: 600;
    color: $color-text-primary;
  }

  &__desc {
    margin: 0;
    font-size: $font-size-xs;
    line-height: 1.4;
    color: $color-text-secondary;
  }

  &__note {
    margin: 2px 0 0;
    font-size: 0.7rem;
    line-height: 1.38;
    color: $color-text-muted;
  }
}

.status-badge {
  flex-shrink: 0;
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 0.68rem;
  font-weight: 600;
  letter-spacing: 0.01em;

  &--ready {
    background-color: rgba(16, 185, 129, 0.16);
    color: #34d399;
  }

  &--unconfigured {
    background-color: rgba(245, 158, 11, 0.14);
    color: #fbbf24;
  }

  &--error {
    background-color: rgba(239, 68, 68, 0.16);
    color: #f87171;
  }
}

.model-detail-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 13px;
  border-radius: $radius-sm;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);

  &__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    flex-wrap: wrap;
  }

  &__title-group {
    display: flex;
    align-items: baseline;
    gap: 8px;
    flex-wrap: wrap;
    min-width: 0;
  }

  &__name {
    font-size: $font-size-sm;
    font-weight: 600;
    color: $color-text-primary;
  }

  &__api-id {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 0.7rem;
    padding: 1px 6px;
    border-radius: 5px;
    background-color: var(--control-subtle-hover);
    color: $color-accent-text;
  }

  &__desc {
    margin: 0;
    font-size: $font-size-xs;
    line-height: 1.45;
    color: $color-text-secondary;
  }

  &__meta-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 12px;
    font-size: 0.72rem;
    color: $color-text-muted;
  }

  &__quota {
    margin-top: 2px;
    padding-top: 7px;
    border-top: 1px dashed $color-border-subtle;
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 0.7rem;
    line-height: 1.4;
    color: $color-text-secondary;

    &-label {
      font-size: 0.65rem;
      font-weight: 600;
      letter-spacing: 0.02em;
      text-transform: uppercase;
      color: $color-text-muted;
    }

    p {
      margin: 0;
    }
  }
}

.ai-settings-footnote {
  margin: 0;
  font-size: 0.7rem;
  line-height: 1.42;
  color: $color-text-muted;
}

.ai-settings-feedback {
  padding: 8px 11px;
  border-radius: $radius-sm;
  font-size: $font-size-xs;
  line-height: 1.4;

  &--success {
    border: 1px solid rgba(16, 185, 129, 0.3);
    background-color: rgba(16, 185, 129, 0.1);
    color: #6ee7b7;
  }

  &--error {
    border: 1px solid rgba(239, 68, 68, 0.32);
    background-color: rgba(239, 68, 68, 0.1);
    color: #fca5a5;
  }
}

.context-usage-section {
  gap: 12px;
}

.context-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 13px 14px;
  border-radius: $radius-sm;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);

  &__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  &__title-group {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
  }

  &__title {
    font-size: $font-size-sm;
    font-weight: 600;
    color: $color-text-primary;
  }

  &__model-line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    font-size: $font-size-xs;
    color: $color-text-secondary;
  }

  &__meta-inline {
    font-variant-numeric: tabular-nums;
    font-size: 0.7rem;
    color: $color-text-muted;
  }

  &__note {
    margin: 0;
    font-size: 0.71rem;
    line-height: 1.42;
    color: $color-text-muted;
  }
}

.context-pill,
.context-status-badge,
.context-source-tag {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 6px;
  font-size: 0.64rem;
  font-weight: 600;
  letter-spacing: 0.01em;
  white-space: nowrap;
}

.context-pill {
  &--verified {
    background-color: rgba(16, 185, 129, 0.15);
    color: #34d399;
  }

  &--configured {
    background-color: rgba($color-lavender-500, 0.18);
    color: $color-accent-text;
  }

  &--unknown,
  &--mock {
    background-color: rgba(245, 158, 11, 0.15);
    color: #fbbf24;
  }
}

.context-status-badge {
  &--normal {
    background-color: rgba(16, 185, 129, 0.16);
    color: #34d399;
  }

  &--elevated {
    background-color: rgba(245, 158, 11, 0.16);
    color: #fbbf24;
  }

  &--high {
    background-color: rgba(249, 115, 22, 0.18);
    color: #fb923c;
  }

  &--critical,
  &--exceeded {
    background-color: rgba(239, 68, 68, 0.18);
    color: #f87171;
  }

  &--unknown {
    background-color: var(--control-subtle-hover);
    color: $color-text-muted;
  }
}

.context-source-tag {
  padding: 1px 6px;
  font-size: 0.62rem;

  &--actual {
    background-color: rgba(16, 185, 129, 0.16);
    color: #34d399;
  }

  &--estimated {
    background-color: rgba($color-lavender-500, 0.16);
    color: $color-accent-text;
  }

  &--unavailable {
    background-color: var(--control-subtle-hover);
    color: $color-text-muted;
  }
}

.context-progress {
  display: flex;
  flex-direction: column;
  gap: 5px;

  &__top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    font-size: 0.72rem;
  }

  &__label {
    color: $color-text-secondary;
  }

  &__pct {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: $color-text-primary;

    &--exceeded {
      color: #f87171;
    }
  }

  &__track {
    height: 7px;
    border-radius: 999px;
    background-color: var(--control-subtle-hover);
    overflow: hidden;
  }

  &__fill {
    height: 100%;
    border-radius: 999px;
    transition: width $duration-fast $ease-out-expo;

    &--normal {
      background: linear-gradient(90deg, $color-lavender-500, #34d399);
    }

    &--elevated {
      background-color: #fbbf24;
    }

    &--high {
      background-color: #fb923c;
    }

    &--critical,
    &--exceeded {
      background-color: #ef4444;
    }

    &--unknown {
      background-color: transparent;
    }
  }
}

.context-metrics-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;

  @include mobile-only {
    grid-template-columns: 1fr;
  }
}

.context-metric-tile {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid $color-border-subtle;
  background-color: rgba(255, 255, 255, 0.02);

  &__label-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  &__label {
    font-size: 0.68rem;
    color: $color-text-muted;
  }

  &__value {
    font-size: $font-size-xs;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: $color-text-primary;

    &--danger {
      color: #f87171;
    }
  }
}

.context-comp-bar {
  display: flex;
  height: 7px;
  border-radius: 999px;
  overflow: hidden;
  background-color: var(--control-subtle-hover);
  gap: 1px;

  &__segment {
    height: 100%;
    min-width: 2px;

    &--identity {
      background-color: $color-lavender-500;
    }

    &--emotion {
      background-color: #f472b6;
    }

    &--conversation {
      background-color: #34d399;
    }

    &--user {
      background-color: #60a5fa;
    }

    &--instructions {
      background-color: #fbbf24;
    }
  }
}

.context-comp-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.context-comp-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 0.73rem;

  &__left {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }

  &__dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    flex-shrink: 0;

    &--identity {
      background-color: $color-lavender-500;
    }

    &--emotion {
      background-color: #f472b6;
    }

    &--conversation {
      background-color: #34d399;
    }

    &--user {
      background-color: #60a5fa;
    }

    &--instructions {
      background-color: #fbbf24;
    }
  }

  &__label {
    color: $color-text-secondary;
  }

  &__right {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    flex-shrink: 0;
  }

  &__value {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: $color-text-primary;
  }

  &__pct {
    font-size: 0.67rem;
    font-variant-numeric: tabular-nums;
    color: $color-text-muted;
    min-width: 38px;
    text-align: right;
  }

  &--total {
    padding-top: 6px;
    border-top: 1px dashed $color-border-subtle;

    .context-comp-row__label {
      font-weight: 600;
      color: $color-text-primary;
    }
  }
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-bottom: 18px;
  border-bottom: 1px solid $color-border-subtle;

  &:last-child {
    border-bottom: none;
    padding-bottom: 0;
  }

  &--stacked {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }

  &__info {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }

  &__top-line {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  &__label {
    font-size: $font-size-sm;
    font-weight: 500;
    color: $color-text-primary;
  }

  &__desc {
    font-size: $font-size-xs;
    line-height: 1.45;
    color: $color-text-secondary;
  }

  &__value {
    font-size: $font-size-xs;
    font-weight: 600;
    color: $color-accent-text;
    font-variant-numeric: tabular-nums;
  }
}

.setting-input,
.setting-select {
  height: 42px;
  padding: 0 13px;
  border-radius: $radius-sm;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  color: $color-text-primary;
  font-size: $font-size-sm;
  outline: none;
  transition:
    border-color $duration-fast $ease-out-expo,
    background-color $duration-fast $ease-out-expo;

  &:hover:not(:disabled) {
    border-color: $color-border-hover;
  }

  &:focus {
    border-color: $color-border-focus;
    background-color: var(--control-subtle-hover);
  }

  &:disabled {
    opacity: 0.55;
    cursor: not-allowed;
  }
}

.setting-select {
  min-width: 148px;
  cursor: pointer;

  &--full {
    width: 100%;
  }

  option {
    background-color: $color-bg-elevated;
    color: $color-text-primary;
  }
}

.setting-slider {
  width: 100%;
  height: 4px;
  accent-color: $color-lavender-500;
  cursor: pointer;

  &:focus-visible {
    @include focus-ring;
  }
}

.segmented-control {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
  padding: 4px;
  border-radius: 12px;
  background-color: var(--control-subtle-bg);
  border: 1px solid $color-border-subtle;

  &__btn {
    min-height: 36px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid transparent;
    background: transparent;
    color: $color-text-secondary;
    font-size: $font-size-xs;
    font-weight: 500;
    cursor: pointer;
    transition:
      background-color $duration-fast $ease-out-expo,
      color $duration-fast $ease-out-expo;

    &:hover {
      color: $color-text-primary;
    }

    &:focus-visible {
      @include focus-ring;
    }

    &--active {
      background-color: $color-accent-surface;
      color: $color-accent-ink;
      font-weight: 600;
    }
  }
}

.option-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;

  @include mobile-only {
    grid-template-columns: 1fr;
  }
}

.option-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 11px 13px;
  border-radius: $radius-sm;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  text-align: left;
  cursor: pointer;
  transition:
    border-color $duration-fast $ease-out-expo,
    background-color $duration-fast $ease-out-expo;

  &:hover {
    border-color: $color-border-hover;
    background-color: var(--control-subtle-hover);
  }

  &:focus-visible {
    @include focus-ring;
  }

  &--active {
    border-color: $color-border-focus;
    background: linear-gradient(
      180deg,
      rgba($color-lavender-300, 0.14) 0%,
      var(--control-subtle-hover) 100%
    );
  }

  &__title {
    font-size: $font-size-sm;
    font-weight: 600;
    color: $color-text-primary;
  }

  &__hint {
    font-size: $font-size-xs;
    color: $color-text-secondary;
  }
}

.toggle-switch {
  flex-shrink: 0;
  width: 46px;
  height: 26px;
  padding: 3px;
  border-radius: $radius-pill;
  border: 1px solid $color-border-hover;
  background-color: var(--control-subtle-bg);
  display: inline-flex;
  align-items: center;
  cursor: pointer;
  transition:
    background-color $duration-fast $ease-out-expo,
    border-color $duration-fast $ease-out-expo;

  &:focus-visible {
    @include focus-ring;
  }

  &__thumb {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background-color: $color-text-secondary;
    transform: translateX(0);
    transition:
      transform $duration-fast $ease-out-expo,
      background-color $duration-fast $ease-out-expo;
  }

  &--on {
    background-color: $color-accent-surface;
    border-color: transparent;

    .toggle-switch__thumb {
      transform: translateX(20px);
      background-color: $color-accent-ink;
    }
  }
}

.settings-modal-enter-active,
.settings-modal-leave-active {
  transition: opacity 220ms $ease-out-expo;

  .settings-window {
    transition:
      transform 260ms $ease-out-expo,
      opacity 220ms $ease-out-expo;
  }
}

.settings-modal-enter-from,
.settings-modal-leave-to {
  opacity: 0;

  .settings-window {
    opacity: 0;
    transform: translate3d(0, 14px, 0) scale(0.97);
  }
}

@include reduced-motion {
  .settings-modal-enter-active,
  .settings-modal-leave-active,
  .settings-modal-enter-active .settings-window,
  .settings-modal-leave-active .settings-window {
    transition: opacity 140ms linear;
  }

  .settings-modal-enter-from .settings-window,
  .settings-modal-leave-to .settings-window {
    transform: none;
  }
}
</style>
