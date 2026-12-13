<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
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
import type { AppLocale, AppSettings, ResponseLength, ResponseStyle } from '@/types/settings';
import {
  formatLocalizedNumber,
  formatLocalizedPercent,
  formatLocalizedTimeWithSeconds,
} from '@/i18n';

interface Props {
  settings: AppSettings;
  providerCatalog?: ProviderCatalogState;
  providerMode?: AIProviderMode;
  contextOverview?: ContextMonitoringSnapshot | null;
  latestRequestMonitoring?: ContextMonitoringSnapshot | null;
}

const props = withDefaults(defineProps<Props>(), {
  providerMode: 'real',
  contextOverview: null,
  latestRequestMonitoring: null,
});

const emit = defineEmits<{
  (e: 'select-backend-provider', providerId: BackendProviderId): void;
  (e: 'select-backend-model', modelId: string, providerId?: BackendProviderId): void;
  (e: 'refresh-providers'): void;
}>();

const { t, locale } = useI18n();

const currentLocale = computed<AppLocale>(() => (locale.value === 'ru' ? 'ru' : 'en'));

const STYLE_IDS: ResponseStyle[] = ['friendly', 'concise', 'playful', 'thoughtful'];
const LENGTH_IDS: ResponseLength[] = ['short', 'balanced', 'detailed'];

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
      return t('settings.assistant.ready');
    case 'unconfigured':
      return t('settings.assistant.unconfigured');
    default:
      return t('settings.assistant.error');
  }
}

function formatTokenCount(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return t('common.unavailable');
  }
  return t('settings.assistant.tokenCount', {
    count: formatLocalizedNumber(Math.round(value), currentLocale.value),
  });
}

function formatCompactTokenValue(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return t('common.unavailable');
  }
  return formatLocalizedNumber(Math.round(value), currentLocale.value);
}

function formatShortTokenCount(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return t('common.unavailable');
  }
  return t('settings.assistant.tokenCountShort', {
    count: formatLocalizedNumber(Math.round(value), currentLocale.value),
  });
}

function formatPct(value: number): string {
  return formatLocalizedPercent(value, currentLocale.value, {
    isPercentValue: true,
    fractionDigits: 1,
  });
}

function formatMetricSourceLabel(source: MetricSource): string {
  return t(`settings.assistant.metricSource.${source}`);
}

function formatCapabilitySourceLabel(
  source: ContextMonitoringSnapshot['capabilities']['capabilitySource'],
): string {
  return t(`settings.assistant.capabilitySource.${source}`);
}

function formatUtilizationStatusLabel(status: ContextUtilizationStatus): string {
  return t(`settings.assistant.utilizationStatus.${status}`);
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
    {
      key: 'characterIdentity',
      label: t('settings.assistant.layers.characterIdentity'),
      metric: comp.characterIdentity,
      tone: 'identity',
    },
    {
      key: 'emotionalContext',
      label: t('settings.assistant.layers.emotionalContext'),
      metric: comp.emotionalContext,
      tone: 'emotion',
    },
    {
      key: 'currentConversation',
      label: t('settings.assistant.layers.currentConversation'),
      metric: comp.currentConversation,
      tone: 'conversation',
    },
    {
      key: 'userContext',
      label: t('settings.assistant.layers.userContext'),
      metric: comp.userContext,
      tone: 'user',
    },
    {
      key: 'additionalInstructions',
      label: t('settings.assistant.layers.additionalInstructions'),
      metric: comp.additionalInstructions,
      tone: 'instructions',
    },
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
    { key: 'input', label: t('settings.assistant.inputTokens'), metric: usage.inputTokens },
    { key: 'output', label: t('settings.assistant.outputTokens'), metric: usage.outputTokens },
    {
      key: 'thinking',
      label: t('settings.assistant.thinkingTokens'),
      metric: usage.thinkingTokens,
    },
    { key: 'total', label: t('settings.assistant.totalTokens'), metric: usage.totalTokens },
  ];
});

function formatSnapshotTimestamp(iso: string): string {
  return formatLocalizedTimeWithSeconds(iso, currentLocale.value);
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
</script>

<template>
  <div class="settings-section">
    <div v-if="providerCatalog" class="settings-section__header-row">
      <span class="settings-section__sublabel">
        {{ t('settings.assistant.runtimeConfiguration') }}
      </span>
      <button
        type="button"
        class="settings-link-btn"
        :disabled="providerCatalog.loading || isAiConfigBusy"
        @click="emit('refresh-providers')"
      >
        {{
          providerCatalog.loading
            ? t('settings.assistant.refreshing')
            : t('settings.assistant.refreshStatus')
        }}
      </button>
    </div>

    <!-- AI Provider -->
    <div v-if="providerCatalog" class="setting-row setting-row--stacked">
      <div class="setting-row__info">
        <span class="setting-row__label">{{ t('settings.assistant.aiProvider') }}</span>
        <p class="setting-row__desc">
          {{ t('settings.assistant.aiProviderDesc') }}
        </p>
      </div>

      <div
        v-if="providerCatalog.providers.length > 0"
        class="provider-list"
        role="radiogroup"
        :aria-label="t('settings.assistant.aiProvider')"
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
                  ? t('settings.assistant.switching')
                  : providerCatalog.activeProvider === provider.id
                    ? t('settings.assistant.activeReady')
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
            ? t('settings.assistant.loadingProviders')
            : t('settings.assistant.unableToLoadProviders')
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
          <label for="setting-ai-model" class="setting-row__label">
            {{ t('settings.assistant.aiModel') }}
          </label>
          <p class="setting-row__desc">
            {{
              t('settings.assistant.modelsAvailableFor', {
                provider: activeProviderDescriptor.name,
              })
            }}
          </p>
        </div>
        <span v-if="providerCatalog.switchingModelId" class="setting-row__value">
          {{ t('settings.assistant.updating') }}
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
          :aria-label="t('settings.assistant.aiModel')"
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
              {{
                activeModelDescriptor.available
                  ? t('settings.assistant.available')
                  : t('settings.assistant.unavailable')
              }}
            </span>
          </div>

          <p class="model-detail-card__desc">
            {{ activeModelDescriptor.description }}
          </p>

          <div class="model-detail-card__meta-row">
            <span>
              {{ t('settings.assistant.providerLine', { provider: activeProviderDescriptor.name }) }}
            </span>
            <span v-if="activeProviderDescriptor.thinkingLevel">
              {{
                t('settings.assistant.thinkingLine', {
                  level: activeProviderDescriptor.thinkingLevel,
                })
              }}
            </span>
            <span>{{ activeModelDescriptor.availabilityNote }}</span>
          </div>

          <div v-if="activeModelDescriptor.quota" class="model-detail-card__quota">
            <span class="model-detail-card__quota-label">
              {{ t('settings.assistant.informationalBaseline') }}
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
          <span class="model-detail-card__name">{{ t('settings.assistant.localMockTitle') }}</span>
          <span class="status-badge status-badge--ready">
            {{ t('settings.assistant.localMockBadge') }}
          </span>
        </div>
        <p class="model-detail-card__desc">
          {{ t('settings.assistant.localMockDesc') }}
        </p>
      </div>

      <p class="ai-settings-footnote">
        {{ t('settings.assistant.runtimeFootnote') }}
        <template v-if="providerMode === 'mock'">
          {{ t('settings.assistant.runtimeFootnoteMock') }}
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
      :aria-label="t('settings.assistant.contextUsageAria')"
    >
      <div class="setting-row__info">
        <span class="setting-row__label">{{ t('settings.assistant.contextUsageTitle') }}</span>
        <p class="setting-row__desc">
          {{ t('settings.assistant.contextUsageDesc') }}
        </p>
      </div>

      <template v-if="contextOverview">
        <div class="context-card">
          <div class="context-card__header">
            <div class="context-card__title-group">
              <span class="context-card__title">{{ t('settings.assistant.contextOverview') }}</span>
              <span
                class="context-pill"
                :class="`context-pill--${contextOverview.capabilities.capabilitySource}`"
              >
                {{
                  t('settings.assistant.limitsPrefix', {
                    source: formatCapabilitySourceLabel(
                      contextOverview.capabilities.capabilitySource,
                    ),
                  })
                }}
              </span>
              <span
                v-if="contextOverview.providerMode === 'mock'"
                class="context-pill context-pill--mock"
              >
                {{ t('settings.assistant.mockMode') }}
              </span>
            </div>
            <span
              class="context-status-badge"
              :class="`context-status-badge--${contextOverview.capacity.utilizationStatus}`"
            >
              {{ formatUtilizationStatusLabel(contextOverview.capacity.utilizationStatus) }}
            </span>
          </div>

          <div class="context-card__model-line">
            <span>{{ contextOverview.modelDisplayName ?? contextOverview.model }}</span>
            <code class="model-detail-card__api-id">{{ contextOverview.model }}</code>
          </div>

          <div class="context-progress">
            <div class="context-progress__top">
              <span class="context-progress__label">
                {{ t('settings.assistant.usableInputBudget') }}
              </span>
              <span
                class="context-progress__pct"
                :class="{
                  'context-progress__pct--exceeded': contextOverview.capacity.exceeded,
                }"
              >
                <template v-if="contextOverview.capacity.utilizationStatus === 'unknown'">
                  {{ t('settings.assistant.utilizationUnavailable') }}
                </template>
                <template
                  v-else-if="
                    contextOverview.capacity.exceeded &&
                    contextOverview.capacity.utilizationPercent !== null
                  "
                >
                  {{
                    t('settings.assistant.overBudgetWithPct', {
                      percent: formatPct(contextOverview.capacity.utilizationPercent),
                      overflow: formatCompactTokenValue(contextOverview.capacity.overflowTokens),
                    })
                  }}
                </template>
                <template v-else-if="contextOverview.capacity.exceeded">
                  {{
                    t('settings.assistant.overBudget', {
                      overflow: formatCompactTokenValue(contextOverview.capacity.overflowTokens),
                    })
                  }}
                </template>
                <template v-else-if="contextOverview.capacity.utilizationPercent !== null">
                  {{
                    t('settings.assistant.percentUsed', {
                      percent: formatPct(contextOverview.capacity.utilizationPercent),
                    })
                  }}
                </template>
              </span>
            </div>
            <div
              class="context-progress__track"
              role="progressbar"
              :aria-valuenow="contextOverview.capacity.utilizationPercent ?? undefined"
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
              <span class="context-metric-tile__label">
                {{ t('settings.assistant.contextWindow') }}
              </span>
              <strong class="context-metric-tile__value">
                {{ formatTokenCount(contextOverview.capacity.contextWindowTokens) }}
              </strong>
            </div>

            <div class="context-metric-tile">
              <div class="context-metric-tile__label-row">
                <span class="context-metric-tile__label">
                  {{ t('settings.assistant.inputUsage') }}
                </span>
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
              <span class="context-metric-tile__label">
                {{ t('settings.assistant.reservedOutput') }}
              </span>
              <strong class="context-metric-tile__value">
                {{ formatTokenCount(contextOverview.capacity.reservedOutputTokens) }}
              </strong>
            </div>

            <div class="context-metric-tile">
              <span class="context-metric-tile__label">
                {{ t('settings.assistant.remainingUsable') }}
              </span>
              <strong
                class="context-metric-tile__value"
                :class="{
                  'context-metric-tile__value--danger': contextOverview.capacity.exceeded,
                }"
              >
                <template v-if="contextOverview.capacity.exceeded">
                  {{
                    t('settings.assistant.exceededBy', {
                      overflow: formatCompactTokenValue(contextOverview.capacity.overflowTokens),
                    })
                  }}
                </template>
                <template v-else>
                  {{ formatTokenCount(contextOverview.capacity.availableInputTokens) }}
                </template>
              </strong>
            </div>
          </div>

          <p v-if="contextOverview.diagnostics.notes.length > 0" class="context-card__note">
            {{ contextOverview.diagnostics.notes[0] }}
          </p>
        </div>

        <div class="context-card">
          <div class="context-card__header">
            <span class="context-card__title">
              {{ t('settings.assistant.contextComposition') }}
            </span>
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
            v-if="(contextOverview.contextComposition.totalEstimatedInputTokens.value ?? 0) > 0"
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
            <div v-for="row in compositionRows" :key="row.key" class="context-comp-row">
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
                  {{ formatShortTokenCount(row.metric.value) }}
                </span>
                <span v-if="row.sharePercent !== null" class="context-comp-row__pct">
                  {{ formatPct(row.sharePercent) }}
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
              <span class="context-comp-row__label">
                {{ t('settings.assistant.totalEstimatedInput') }}
              </span>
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

        <div class="context-card">
          <div class="context-card__header">
            <span class="context-card__title">
              {{ t('settings.assistant.latestRequestUsage') }}
            </span>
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
                  ? t('settings.assistant.mockSimulated')
                  : latestRequestMonitoring.provider
              }}
            </span>
          </div>

          <template v-if="latestRequestMonitoring">
            <div class="context-card__model-line">
              <span>
                {{ latestRequestMonitoring.modelDisplayName ?? latestRequestMonitoring.model }}
              </span>
              <span class="context-card__meta-inline">
                <template v-if="latestRequestMonitoring.diagnostics.requestDurationMs !== null">
                  {{
                    t('common.time.millisecondsShort', {
                      count: formatLocalizedNumber(
                        latestRequestMonitoring.diagnostics.requestDurationMs,
                        currentLocale,
                      ),
                    })
                  }}
                  ·
                </template>
                {{ formatSnapshotTimestamp(latestRequestMonitoring.diagnostics.timestamp) }}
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

            <p v-if="latestRequestMonitoring.providerMode === 'mock'" class="context-card__note">
              {{ t('settings.assistant.mockUsageNote') }}
            </p>
          </template>

          <p v-else class="context-card__note">
            {{ t('settings.assistant.emptyUsageNote') }}
          </p>
        </div>
      </template>

      <p v-else class="setting-row__desc">
        {{ t('settings.assistant.snapshotInitializing') }}
      </p>
    </div>

    <div class="setting-row setting-row--stacked">
      <div class="setting-row__info">
        <span class="setting-row__label">{{ t('settings.assistant.responseStyle') }}</span>
        <p class="setting-row__desc">
          {{ t('settings.assistant.responseStyleDesc') }}
        </p>
      </div>
      <div class="option-grid">
        <button
          v-for="styleId in STYLE_IDS"
          :key="styleId"
          type="button"
          class="option-card"
          :class="{
            'option-card--active': settings.assistant.responseStyle === styleId,
          }"
          @click="settings.assistant.responseStyle = styleId"
        >
          <span class="option-card__title">
            {{ t(`settings.assistant.styles.${styleId}.label`) }}
          </span>
          <span class="option-card__hint">
            {{ t(`settings.assistant.styles.${styleId}.hint`) }}
          </span>
        </button>
      </div>
    </div>

    <div class="setting-row setting-row--stacked">
      <div class="setting-row__info">
        <span class="setting-row__label">{{ t('settings.assistant.responseLength') }}</span>
        <p class="setting-row__desc">
          {{ t('settings.assistant.responseLengthDesc') }}
        </p>
      </div>
      <div
        class="segmented-control"
        role="radiogroup"
        :aria-label="t('settings.assistant.responseLength')"
      >
        <button
          v-for="lenId in LENGTH_IDS"
          :key="lenId"
          type="button"
          role="radio"
          :aria-checked="settings.assistant.responseLength === lenId"
          class="segmented-control__btn"
          :class="{
            'segmented-control__btn--active': settings.assistant.responseLength === lenId,
          }"
          @click="settings.assistant.responseLength = lenId"
        >
          {{ t(`settings.assistant.lengths.${lenId}`) }}
        </button>
      </div>
    </div>

    <div class="setting-row">
      <div class="setting-row__info">
        <span class="setting-row__label">{{ t('settings.assistant.webSearch') }}</span>
        <p class="setting-row__desc">
          {{ t('settings.assistant.webSearchDesc') }}
        </p>
      </div>
      <button
        type="button"
        role="switch"
        class="toggle-switch"
        :class="{ 'toggle-switch--on': settings.assistant.webSearchEnabled }"
        :aria-checked="settings.assistant.webSearchEnabled"
        :aria-label="t('settings.assistant.toggleWebSearchAria')"
        @click="settings.assistant.webSearchEnabled = !settings.assistant.webSearchEnabled"
      >
        <span class="toggle-switch__thumb" />
      </button>
    </div>
  </div>
</template>

<style scoped lang="scss">
.settings-section {
  display: flex;
  flex-direction: column;
  gap: 18px;

  &__header-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  &__sublabel {
    font-size: $font-size-xs;
    font-weight: 600;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    color: $color-text-muted;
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
  padding: 12px 13px;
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
  gap: 14px;
  padding-bottom: 16px;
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

.setting-select {
  height: 40px;
  padding: 0 12px;
  border-radius: $radius-sm;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  color: $color-text-primary;
  font-size: $font-size-sm;
  outline: none;
  cursor: pointer;

  &--full {
    width: 100%;
  }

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

  option {
    background-color: $color-bg-elevated;
    color: $color-text-primary;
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
    padding: 4px 6px;
    border-radius: 8px;
    border: 1px solid transparent;
    background: transparent;
    color: $color-text-secondary;
    font-size: $font-size-xs;
    font-weight: 500;
    cursor: pointer;
    overflow-wrap: anywhere;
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
  padding: 11px 12px;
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
</style>
