<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type {
  CloudflareDiagnosticProbeMode,
  CloudflareErrorCategory,
  CloudflareParameterProbeKey,
  ProviderDescriptor,
} from '../../../shared/companionApi';
import type { MetricSource, MetricValue } from '../../../shared/contextMonitoring';
import {
  ALL_CHARACTER_MOODS,
  ALL_CHARACTER_STATES,
  type CharacterMood,
  type CharacterState,
} from '@/types/character';
import type {
  AutonomousActionId,
  CharacterDiagnostics,
  CharacterEvent,
  EmotionalRecoveryState,
  InteractionOutcome,
} from '@/types/companion';
import type { ConversationWorkspaceDiagnostics } from '@/types/conversation';
import type {
  AIProviderMode,
  CompanionIntelligenceDiagnostics,
  MockFaultMode,
} from '@/types/intelligence';
import type { AppLocale } from '@/types/settings';
import { AUTONOMOUS_ACTION_LIST } from '@/core/autonomousBehavior';
import { PERSONALITY_PROFILES } from '@/core/personalityEngine';
import {
  formatLocalizedNumber,
  formatLocalizedPercent,
  getLocalizedErrorMessage,
} from '@/i18n';

interface Props {
  activeState: CharacterState;
  pinnedState: CharacterState | null;
  activeMood: CharacterMood;
  pinnedMood: CharacterMood | null;
  animationIntensity: number;
  isDragging: boolean;
  diagnostics: CharacterDiagnostics;
  conversationDiagnostics: ConversationWorkspaceDiagnostics;
  personalityId: string;
  intelligenceDiagnostics: CompanionIntelligenceDiagnostics;
  mockFaultMode: MockFaultMode;
}

const props = defineProps<Props>();

const emit = defineEmits<{
  (e: 'select-state', state: CharacterState | null): void;
  (e: 'select-mood', mood: CharacterMood | null): void;
  (e: 'update-intensity', value: number): void;
  (e: 'dispatch-event', event: CharacterEvent): void;
  (e: 'trigger-autonomous', actionId: AutonomousActionId): void;
  (e: 'trigger-thought'): void;
  (e: 'simulate-inactivity', level: 'short' | 'sleep'): void;
  (e: 'simulate-return'): void;
  (e: 'simulate-shaking', severity: 'prolonged' | 'aggressive'): void;
  (e: 'simulate-petting', severity: 'prolonged' | 'excessive'): void;
  (e: 'reset-tolerance'): void;
  (e: 'simulate-positive'): void;
  (e: 'simulate-negative'): void;
  (e: 'adjust-comfort', delta: number): void;
  (e: 'trigger-recovery'): void;
  (e: 'reset-continuity'): void;
  (e: 'select-personality', profileId: string): void;
  (e: 'select-provider-mode', mode: AIProviderMode): void;
  (e: 'open-ai-settings'): void;
  (e: 'refresh-providers'): void;
  (e: 'refresh-cloudflare-diagnostics'): void;
  (e: 'run-cloudflare-diagnostic-test', mode: CloudflareDiagnosticProbeMode): void;
  (e: 'select-context-window', size: number): void;
  (e: 'select-mock-fault', mode: MockFaultMode): void;
  (e: 'refresh-backend-health'): void;
  (e: 'send-test-message', text: string): void;
  (e: 'reset-default'): void;
}>();

const { t, n, locale } = useI18n();

const currentLocale = computed<AppLocale>(() => (locale.value === 'ru' ? 'ru' : 'en'));

const testMessages = computed<{ key: string; label: string; text: string }[]>(() => [
  {
    key: 'positive',
    label: t('playground.testConversation.presets.positive.label'),
    text: t('playground.testConversation.presets.positive.text'),
  },
  {
    key: 'negative',
    label: t('playground.testConversation.presets.negative.label'),
    text: t('playground.testConversation.presets.negative.text'),
  },
  {
    key: 'checkin',
    label: t('playground.testConversation.presets.checkin.label'),
    text: t('playground.testConversation.presets.checkin.text'),
  },
  {
    key: 'neutral',
    label: t('playground.testConversation.presets.neutral.label'),
    text: t('playground.testConversation.presets.neutral.text'),
  },
]);

const CONTEXT_WINDOW_OPTIONS = [4, 8, 10, 16];

const MOCK_FAULT_VALUES: MockFaultMode[] = [
  'none',
  'network',
  'provider',
  'invalid-json',
  'empty',
  'timeout',
  'rate-limit',
];

const showRecentRecords = ref(false);
const showChatEvents = ref(false);
const showResponseJson = ref(false);
const selectedAutonomousId = ref<AutonomousActionId>('look-left');
const customTestMessage = ref('');
const isSimulatingHold = ref(false);
let holdReleaseTimer: ReturnType<typeof setTimeout> | null = null;

const activeProviderDescriptor = computed<ProviderDescriptor | null>(() => {
  const catalog = props.intelligenceDiagnostics.providerCatalog;
  if (!catalog.activeProvider) {
    return null;
  }
  return catalog.providers.find((item) => item.id === catalog.activeProvider) ?? null;
});

const activeModelDescriptor = computed(() => {
  const provider = activeProviderDescriptor.value;
  if (!provider || !provider.activeModelId) {
    return null;
  }
  return provider.models.find((m) => m.id === provider.activeModelId) ?? null;
});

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

const CLOUDFLARE_PARAM_KEYS: CloudflareParameterProbeKey[] = [
  'temperature',
  'max_tokens',
  'response_format',
];

const cloudflareDiagSnapshot = computed(
  () => props.intelligenceDiagnostics.cloudflareDiagnostics.snapshot,
);

const isCloudflareBusy = computed(
  () => props.intelligenceDiagnostics.cloudflareDiagnostics.runningMode !== null,
);

const canTestCloudflareParams = computed(
  () =>
    Boolean(cloudflareDiagSnapshot.value?.gatewayReadiness.configured) &&
    cloudflareDiagSnapshot.value?.minimalProbe?.ok === true &&
    !isCloudflareBusy.value,
);

function formatCloudflareCategory(category: CloudflareErrorCategory | null): string {
  if (!category) {
    return t('common.notAvailable');
  }
  return t(`playground.cloudflare.categories.${category}`);
}

const contextOverviewSnapshot = computed(
  () => props.intelligenceDiagnostics.currentContextOverview,
);

const latestContextSnapshot = computed(
  () => props.intelligenceDiagnostics.latestRequestMonitoring,
);

const showMonitoringCapabilities = ref(false);

const localizedLastErrorExplanation = computed<string | null>(() => {
  const code = props.intelligenceDiagnostics.lastErrorCode;
  if (!code) {
    return null;
  }
  return getLocalizedErrorMessage(code, t);
});

function formatContextNumber(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return t('common.unavailable');
  }
  return formatLocalizedNumber(Math.round(value), currentLocale.value);
}

function formatShortMetric(metric: MetricValue): string {
  const src = t(`playground.contextMonitoring.srcShort.${metric.source}`);
  if (metric.value === null) {
    return `${t('common.unavailable')} [${src}]`;
  }
  return `${formatLocalizedNumber(Math.round(metric.value), currentLocale.value)} [${src}]`;
}

function formatSourceShort(source: MetricSource): string {
  return t(`playground.contextMonitoring.srcFull.${source}`);
}

function formatPercentValue(value: number, fractionDigits = 0): string {
  return formatLocalizedPercent(value, currentLocale.value, {
    isPercentValue: true,
    fractionDigits,
  });
}

function formatBoundaryStage(stage: CharacterDiagnostics['boundaries']['stage']): string {
  return t(`playground.boundaryStages.${stage}`);
}

function formatRecoveryState(status: EmotionalRecoveryState): string {
  return t(`playground.recoveryStates.${status}`);
}

function formatOutcomeSymbol(outcome: InteractionOutcome): string {
  if (outcome === 'positive') {
    return '+';
  }
  if (outcome === 'negative') {
    return '−';
  }
  return '·';
}

function formatRecordAge(timestamp: number): string {
  const deltaSec = Math.max(0, Math.round((Date.now() - timestamp) / 1000));
  if (deltaSec < 4) {
    return t('common.time.now');
  }
  if (deltaSec < 60) {
    return t('common.time.secondsShort', { count: deltaSec });
  }
  return t('common.time.minutesShort', { count: Math.floor(deltaSec / 60) });
}

function handleStateClick(state: CharacterState): void {
  if (props.isDragging) {
    return;
  }
  if (props.pinnedState === state) {
    emit('select-state', null);
  } else {
    emit('select-state', state);
  }
}

function handleMoodClick(mood: CharacterMood): void {
  if (props.pinnedMood === mood) {
    emit('select-mood', null);
  } else {
    emit('select-mood', mood);
  }
}

function handleSimulateHold(): void {
  if (holdReleaseTimer !== null) {
    clearTimeout(holdReleaseTimer);
    holdReleaseTimer = null;
  }
  isSimulatingHold.value = true;
  emit('dispatch-event', { type: 'USER_HOLD', active: true });
  holdReleaseTimer = setTimeout(() => {
    holdReleaseTimer = null;
    isSimulatingHold.value = false;
    emit('dispatch-event', { type: 'USER_HOLD', active: false });
  }, 1100);
}

function handleSendCustomMessage(): void {
  const trimmed = customTestMessage.value.trim();
  if (!trimmed) {
    return;
  }
  emit('send-test-message', trimmed);
  customTestMessage.value = '';
}

function handleIntensityInput(event: Event): void {
  const value = Number((event.target as HTMLInputElement).value);
  emit('update-intensity', value);
}

function handleMockFaultChange(event: Event): void {
  const mode = (event.target as HTMLSelectElement).value as MockFaultMode;
  emit('select-mock-fault', mode);
}

onUnmounted(() => {
  if (holdReleaseTimer !== null) {
    clearTimeout(holdReleaseTimer);
    holdReleaseTimer = null;
  }
});
</script>

<template>
  <aside class="playground-root" :aria-label="t('playground.ariaRoot')">
    <div
      class="playground-panel"
      role="region"
      :aria-label="t('playground.ariaControls')"
    >
      <div class="playground-panel__header">
        <span class="playground-panel__title">{{ t('playground.panelTitle') }}</span>
        <div class="playground-panel__header-actions">
          <button
            type="button"
            class="playground-mode-btn"
            :title="t('playground.resetTitle')"
            @click="emit('reset-default')"
          >
            {{ t('common.reset') }}
          </button>
        </div>
      </div>

      <!-- Live Companion Core Diagnostics -->
      <dl class="playground-diagnostics">
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.stateMood') }}</dt>
          <dd>
            {{ t(`character.states.${diagnostics.state}`) }} ·
            {{ t(`character.moods.${diagnostics.mood}`) }}
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.lastEvent') }}</dt>
          <dd class="playground-diag-row__mono" :title="diagnostics.lastEventDetail">
            {{ diagnostics.lastEventType }}
            <span v-if="diagnostics.lastEventDetail" class="playground-diag-row__sub">
              ({{ diagnostics.lastEventDetail }})
            </span>
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.autonomous') }}</dt>
          <dd>{{ diagnostics.currentAutonomousAction ?? t('character.states.idle') }}</dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.interaction') }}</dt>
          <dd class="playground-diag-row__cap">{{ diagnostics.activeInteraction }}</dd>
        </div>
        <div class="playground-diag-divider" aria-hidden="true" />
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.boundary') }}</dt>
          <dd class="playground-diag-row__cap">
            {{ diagnostics.boundaries.interactionType }} ·
            {{ formatBoundaryStage(diagnostics.boundaries.stage) }}
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.durationIntensity') }}</dt>
          <dd class="playground-diag-row__mono playground-diag-row__cap">
            {{ n(diagnostics.boundaries.durationMs / 1000, 'decimal1') }}s ·
            {{ diagnostics.boundaries.intensity }}
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.stressTolerance') }}</dt>
          <dd class="playground-diag-row__mono">
            {{ formatContextNumber(diagnostics.boundaries.accumulatedStress) }} / 100
            <span class="playground-diag-row__sub">
              ({{ formatPercentValue(diagnostics.boundaries.tolerancePercent) }})
            </span>
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.warningRecovery') }}</dt>
          <dd class="playground-diag-row__cap">
            {{
              diagnostics.boundaries.warningShown
                ? t('playground.diag.shown')
                : t('common.none')
            }}
            · {{ diagnostics.boundaries.recoveryStatus }}
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.lastReaction') }}</dt>
          <dd
            class="playground-diag-row__mono"
            :title="diagnostics.boundaries.lastReactionId ?? t('common.none')"
          >
            {{ diagnostics.boundaries.lastReactionId ?? t('common.none') }}
          </dd>
        </div>
        <div class="playground-diag-divider" aria-hidden="true" />
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.comfort') }}</dt>
          <dd class="playground-diag-row__mono">
            {{ formatPercentValue(diagnostics.continuity.comfort) }}
            <span class="playground-diag-row__sub">
              · {{ formatRecoveryState(diagnostics.continuity.recoveryStatus) }}
            </span>
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.posNegExp') }}</dt>
          <dd class="playground-diag-row__mono">
            +{{ formatContextNumber(diagnostics.continuity.positiveExperience) }} / −{{
              formatContextNumber(diagnostics.continuity.negativeExperience)
            }}
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.lastInteract') }}</dt>
          <dd :title="diagnostics.continuity.lastInteractionLabel ?? t('common.none')">
            {{ diagnostics.continuity.lastInteractionLabel ?? t('common.none') }}
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.lastEmotion') }}</dt>
          <dd :title="diagnostics.continuity.lastEmotionalEventLabel ?? t('common.none')">
            {{ diagnostics.continuity.lastEmotionalEventLabel ?? t('common.none') }}
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.transition') }}</dt>
          <dd
            class="playground-diag-row__mono"
            :title="diagnostics.continuity.activeTransition ?? t('playground.diag.steady')"
          >
            {{ diagnostics.continuity.activeTransition ?? t('playground.diag.steady') }}
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.memory') }}</dt>
          <dd class="playground-diag-row__inline">
            <span class="playground-diag-row__mono">
              {{
                t(
                  'playground.diag.recordCount',
                  { count: diagnostics.continuity.recentRecordCount },
                  diagnostics.continuity.recentRecordCount,
                )
              }}
            </span>
            <button
              type="button"
              class="playground-section__reset"
              :aria-expanded="showRecentRecords"
              @click="showRecentRecords = !showRecentRecords"
            >
              {{ showRecentRecords ? t('common.hide') : t('common.view') }}
            </button>
          </dd>
        </div>
        <ul
          v-if="showRecentRecords"
          class="playground-records"
          :aria-label="t('playground.diag.recentRecordsAria')"
        >
          <li
            v-if="diagnostics.continuity.recentInteractions.length === 0"
            class="playground-records__empty"
          >
            {{ t('playground.diag.noRecentRecords') }}
          </li>
          <li
            v-for="record in diagnostics.continuity.recentInteractions"
            :key="record.id"
            class="playground-records__item"
          >
            <span
              class="playground-records__mark"
              :class="`playground-records__mark--${record.outcome}`"
              aria-hidden="true"
            >
              {{ formatOutcomeSymbol(record.outcome) }}
            </span>
            <span class="playground-records__label" :title="record.label">
              {{ record.label }}
            </span>
            <span class="playground-records__meta">
              {{ formatPercentValue(Math.round(record.intensity * 100)) }} ·
              {{ formatRecordAge(record.timestamp) }}
            </span>
          </li>
        </ul>
        <div class="playground-diag-divider" aria-hidden="true" />
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.chatsMsgs') }}</dt>
          <dd class="playground-diag-row__mono">
            {{
              t(
                'playground.diag.chatsCount',
                { count: conversationDiagnostics.totalConversations },
                conversationDiagnostics.totalConversations,
              )
            }}
            <span class="playground-diag-row__sub">
              ·
              {{
                t(
                  'playground.diag.msgsCount',
                  { count: conversationDiagnostics.activeMessageCount },
                  conversationDiagnostics.activeMessageCount,
                )
              }}
            </span>
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.activeChat') }}</dt>
          <dd :title="conversationDiagnostics.activeConversationTitle">
            {{ conversationDiagnostics.activeConversationTitle }}
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.activeId') }}</dt>
          <dd
            class="playground-diag-row__mono"
            :title="conversationDiagnostics.activeConversationId ?? 'none'"
          >
            {{ conversationDiagnostics.activeConversationId ?? 'none' }}
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.chatEvent') }}</dt>
          <dd class="playground-diag-row__inline">
            <span
              class="playground-diag-row__mono"
              :title="conversationDiagnostics.lastEvent?.detail ?? 'none'"
            >
              {{ conversationDiagnostics.lastEvent?.kind ?? 'none' }}
            </span>
            <button
              type="button"
              class="playground-section__reset"
              :aria-expanded="showChatEvents"
              @click="showChatEvents = !showChatEvents"
            >
              {{ showChatEvents ? t('common.hide') : t('common.log') }}
            </button>
          </dd>
        </div>
        <ul
          v-if="showChatEvents"
          class="playground-records"
          :aria-label="t('playground.diag.recentChatEventsAria')"
        >
          <li
            v-if="conversationDiagnostics.recentEvents.length === 0"
            class="playground-records__empty"
          >
            {{ t('playground.diag.noChatEvents') }}
          </li>
          <li
            v-for="evt in conversationDiagnostics.recentEvents"
            :key="evt.id"
            class="playground-records__item"
          >
            <span class="playground-records__label" :title="evt.detail">
              {{ evt.kind }} · {{ evt.detail }}
            </span>
            <span class="playground-records__meta">
              {{ formatRecordAge(evt.timestamp) }}
            </span>
          </li>
        </ul>
        <div class="playground-diag-divider" aria-hidden="true" />
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.backend') }}</dt>
          <dd class="playground-diag-row__inline">
            <span
              class="playground-diag-row__mono"
              :title="intelligenceDiagnostics.backend.configurationNote"
            >
              {{
                intelligenceDiagnostics.backend.checking
                  ? t('common.checking')
                  : intelligenceDiagnostics.backend.reachable
                    ? t('playground.diag.onlineVersion', {
                        version: intelligenceDiagnostics.backend.apiVersion ?? 'v1',
                        health: intelligenceDiagnostics.backend.healthStatus,
                      })
                    : t('playground.diag.unreachable')
              }}
            </span>
            <button
              type="button"
              class="playground-section__reset"
              :disabled="intelligenceDiagnostics.backend.checking"
              @click="emit('refresh-backend-health')"
            >
              {{ t('common.check') }}
            </button>
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.serverProvider') }}</dt>
          <dd
            class="playground-diag-row__mono"
            :title="intelligenceDiagnostics.backend.configurationNote"
          >
            {{ intelligenceDiagnostics.backend.activeProvider ?? '—' }}
            <span class="playground-diag-row__sub">
              · {{ intelligenceDiagnostics.backend.configurationStatus }}
            </span>
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.aiProvider') }}</dt>
          <dd :title="intelligenceDiagnostics.activeProvider">
            {{ intelligenceDiagnostics.activeProvider }}
            <span class="playground-diag-row__sub">
              ({{ intelligenceDiagnostics.providerMode }})
            </span>
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.modelConn') }}</dt>
          <dd
            class="playground-diag-row__mono"
            :title="intelligenceDiagnostics.configurationNote ?? intelligenceDiagnostics.activeModel"
          >
            <template v-if="activeProviderDescriptor?.modelDisplayName">
              {{ activeProviderDescriptor.modelDisplayName }} ·
            </template>
            {{ intelligenceDiagnostics.activeModel }}
            <span v-if="intelligenceDiagnostics.thinkingLevel" class="playground-diag-row__sub">
              · {{ intelligenceDiagnostics.thinkingLevel }}
            </span>
            <span class="playground-diag-row__sub">
              · {{ intelligenceDiagnostics.connectionStatus }}
            </span>
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.personality') }}</dt>
          <dd>{{ intelligenceDiagnostics.personalityProfile }}</dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.context') }}</dt>
          <dd class="playground-diag-row__mono">
            {{ formatContextNumber(intelligenceDiagnostics.contextMessageCount) }} /
            {{ formatContextNumber(intelligenceDiagnostics.totalConversationMessages) }}
            <span class="playground-diag-row__sub">
              ({{
                t('playground.diag.contextWin', {
                  size: intelligenceDiagnostics.contextWindowSize,
                })
              }})
            </span>
          </dd>
        </div>
        <div v-if="intelligenceDiagnostics.contextMetrics" class="playground-diag-row">
          <dt>{{ t('playground.diag.ctxLayers') }}</dt>
          <dd
            class="playground-diag-row__mono"
            :title="`Identity ${intelligenceDiagnostics.contextMetrics.identityChars}c · Emotion ${intelligenceDiagnostics.contextMetrics.emotionalContextChars}c · Chat ${intelligenceDiagnostics.contextMetrics.conversationChars}c · User ${intelligenceDiagnostics.contextMetrics.userContextChars}c (Total ${intelligenceDiagnostics.contextMetrics.totalPromptChars}c)`"
          >
            {{ intelligenceDiagnostics.contextMetrics.identityChars }}/{{
              intelligenceDiagnostics.contextMetrics.emotionalContextChars
            }}/{{ intelligenceDiagnostics.contextMetrics.conversationChars }}/{{
              intelligenceDiagnostics.contextMetrics.userContextChars
            }}c
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.reqStatus') }}</dt>
          <dd
            class="playground-diag-row__mono"
            :title="`${intelligenceDiagnostics.currentRequestId ?? 'none'} (chat ${
              intelligenceDiagnostics.lastRequestConversationId ?? 'none'
            })`"
          >
            {{ intelligenceDiagnostics.currentRequestId ?? 'none' }}
            <span class="playground-diag-row__sub">
              · {{ intelligenceDiagnostics.status
              }}<template v-if="intelligenceDiagnostics.lastResponseStatus !== null">
                [{{ intelligenceDiagnostics.lastResponseStatus }}]</template
              ><template v-if="intelligenceDiagnostics.lastDurationMs !== null">
                ({{ intelligenceDiagnostics.lastDurationMs }}ms)</template
              >
            </span>
          </dd>
        </div>
        <div v-if="intelligenceDiagnostics.lastUsage" class="playground-diag-row">
          <dt>{{ t('playground.diag.usage') }}</dt>
          <dd
            class="playground-diag-row__mono"
            :title="`Provider ${intelligenceDiagnostics.lastUsage.provider ?? intelligenceDiagnostics.backend.activeProvider ?? 'unknown'} · Model ${intelligenceDiagnostics.lastUsage.model} · Thinking ${intelligenceDiagnostics.lastUsage.thinkingLevel ?? 'n/a'} · In ${intelligenceDiagnostics.lastUsage.inputTokens ?? '—'} · Out ${intelligenceDiagnostics.lastUsage.outputTokens ?? '—'} · Think ${intelligenceDiagnostics.lastUsage.thinkingTokens ?? '—'} · Total ${intelligenceDiagnostics.lastUsage.totalTokens ?? '—'} · HTTP ${intelligenceDiagnostics.lastUsage.providerStatus ?? '—'} · ${intelligenceDiagnostics.lastUsage.durationMs ?? '—'}ms`"
          >
            in {{ intelligenceDiagnostics.lastUsage.inputTokens ?? '—' }} · out
            {{ intelligenceDiagnostics.lastUsage.outputTokens ?? '—'
            }}<template v-if="intelligenceDiagnostics.lastUsage.thinkingTokens !== null">
              · thk {{ intelligenceDiagnostics.lastUsage.thinkingTokens }}</template
            >
            <span class="playground-diag-row__sub">
              (tot {{ intelligenceDiagnostics.lastUsage.totalTokens ?? '—' }})
            </span>
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.reqChatId') }}</dt>
          <dd
            class="playground-diag-row__mono"
            :title="intelligenceDiagnostics.lastRequestConversationId ?? 'none'"
          >
            {{ intelligenceDiagnostics.lastRequestConversationId ?? 'none' }}
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.validation') }}</dt>
          <dd
            class="playground-diag-row__cap"
            :title="
              intelligenceDiagnostics.validationNotes.length > 0
                ? intelligenceDiagnostics.validationNotes.join('; ')
                : intelligenceDiagnostics.validationStatus
            "
          >
            {{ intelligenceDiagnostics.validationStatus }}
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.convIntent') }}</dt>
          <dd
            class="playground-diag-row__mono"
            :title="
              intelligenceDiagnostics.lastConversationalIntentReason ??
              intelligenceDiagnostics.lastConversationalIntent ??
              'none'
            "
          >
            {{ intelligenceDiagnostics.lastConversationalIntent ?? '—' }}
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.parsedMsg') }}</dt>
          <dd :title="intelligenceDiagnostics.lastParsedMessage ?? 'none'">
            {{ intelligenceDiagnostics.lastParsedMessage ?? '—' }}
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.responseJson') }}</dt>
          <dd class="playground-diag-row__inline">
            <span class="playground-diag-row__sub">
              {{
                intelligenceDiagnostics.lastNormalizedResponse
                  ? t('playground.diag.normalized')
                  : t('common.none')
              }}
            </span>
            <button
              v-if="intelligenceDiagnostics.lastNormalizedResponse"
              type="button"
              class="playground-section__reset"
              :aria-expanded="showResponseJson"
              @click="showResponseJson = !showResponseJson"
            >
              {{ showResponseJson ? t('common.hide') : t('common.view') }}
            </button>
          </dd>
        </div>
        <pre
          v-if="showResponseJson && intelligenceDiagnostics.lastNormalizedResponse"
          class="playground-json"
          :aria-label="t('playground.diag.responseJsonAria')"
        >{{ JSON.stringify(intelligenceDiagnostics.lastNormalizedResponse, null, 2) }}</pre>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.moodCoord') }}</dt>
          <dd
            class="playground-diag-row__mono"
            :title="`${intelligenceDiagnostics.moodBeforeResponse ?? '—'} → ${
              intelligenceDiagnostics.proposedEmotionalIntent ?? '—'
            } → ${intelligenceDiagnostics.finalMoodAfterEvaluation ?? '—'}`"
          >
            {{ intelligenceDiagnostics.moodBeforeResponse ?? '—' }} →
            {{ intelligenceDiagnostics.proposedEmotionalIntent ?? '—' }} →
            {{ intelligenceDiagnostics.finalMoodAfterEvaluation ?? '—' }}
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.decision') }}</dt>
          <dd
            class="playground-diag-row__mono playground-diag-row__cap"
            :title="intelligenceDiagnostics.coordinationNote ?? 'none'"
          >
            {{ intelligenceDiagnostics.coordinationDecision ?? '—' }}
            <span
              v-if="intelligenceDiagnostics.finalStateAfterEvaluation"
              class="playground-diag-row__sub"
            >
              · {{ intelligenceDiagnostics.finalStateAfterEvaluation }}
            </span>
          </dd>
        </div>
        <div class="playground-diag-row">
          <dt>{{ t('playground.diag.emittedEvts') }}</dt>
          <dd
            class="playground-diag-row__mono"
            :title="
              intelligenceDiagnostics.emittedCharacterEvents.length > 0
                ? intelligenceDiagnostics.emittedCharacterEvents.join(', ')
                : (intelligenceDiagnostics.triggeredCharacterEvent ?? 'none')
            "
          >
            {{
              intelligenceDiagnostics.emittedCharacterEvents.length > 0
                ? intelligenceDiagnostics.emittedCharacterEvents.join(', ')
                : (intelligenceDiagnostics.triggeredCharacterEvent ?? 'none')
            }}
          </dd>
        </div>
        <div v-if="intelligenceDiagnostics.lastErrorCode" class="playground-diag-row">
          <dt>{{ t('playground.diag.errorCode') }}</dt>
          <dd
            class="playground-diag-row__mono playground-diag-row__error"
            :title="intelligenceDiagnostics.lastError ?? intelligenceDiagnostics.lastErrorCode"
          >
            {{ intelligenceDiagnostics.lastErrorCode }}
          </dd>
        </div>
        <div v-if="localizedLastErrorExplanation" class="playground-diag-row">
          <dt>{{ t('playground.diag.errorExplanation') }}</dt>
          <dd
            class="playground-diag-row__error"
            :title="localizedLastErrorExplanation"
          >
            {{ localizedLastErrorExplanation }}
          </dd>
        </div>
        <div v-if="intelligenceDiagnostics.lastError" class="playground-diag-row">
          <dt>{{ t('playground.diag.aiError') }}</dt>
          <dd
            class="playground-diag-row__error"
            :title="intelligenceDiagnostics.lastError"
          >
            {{ intelligenceDiagnostics.lastError }}
          </dd>
        </div>
      </dl>

      <!-- Interactions -->
      <div class="playground-section">
        <div class="playground-section__label">
          <span>{{ t('playground.interactions.title') }}</span>
        </div>
        <div class="playground-triggers playground-triggers--5">
          <button
            type="button"
            class="playground-action-btn"
            @click="emit('dispatch-event', { type: 'USER_TAP' })"
          >
            {{ t('playground.interactions.tap') }}
          </button>
          <button
            type="button"
            class="playground-action-btn"
            @click="emit('dispatch-event', { type: 'USER_DOUBLE_TAP' })"
          >
            {{ t('playground.interactions.doubleTap') }}
          </button>
          <button
            type="button"
            class="playground-action-btn"
            @click="emit('dispatch-event', { type: 'USER_PET', intensity: 1 })"
          >
            {{ t('playground.interactions.pet') }}
          </button>
          <button
            type="button"
            class="playground-action-btn"
            @click="emit('dispatch-event', { type: 'USER_POKE' })"
          >
            {{ t('playground.interactions.poke') }}
          </button>
          <button
            type="button"
            class="playground-action-btn"
            :class="{ 'playground-action-btn--active': isSimulatingHold }"
            @click="handleSimulateHold"
          >
            {{ t('playground.interactions.hold') }}
          </button>
        </div>
      </div>

      <!-- Interaction Boundaries Simulation -->
      <div class="playground-section">
        <div class="playground-section__label">
          <span>{{ t('playground.boundaries.title') }}</span>
          <button
            type="button"
            class="playground-section__reset"
            @click="emit('reset-tolerance')"
          >
            {{ t('playground.boundaries.resetTolerance') }}
          </button>
        </div>
        <div class="playground-grid">
          <button
            type="button"
            class="playground-action-btn"
            :disabled="isDragging"
            @click="emit('simulate-shaking', 'prolonged')"
          >
            {{ t('playground.boundaries.prolongedShake') }}
          </button>
          <button
            type="button"
            class="playground-action-btn"
            :disabled="isDragging"
            @click="emit('simulate-shaking', 'aggressive')"
          >
            {{ t('playground.boundaries.aggressiveShake') }}
          </button>
          <button
            type="button"
            class="playground-action-btn"
            :disabled="isDragging"
            @click="emit('simulate-petting', 'prolonged')"
          >
            {{ t('playground.boundaries.prolongedPet') }}
          </button>
          <button
            type="button"
            class="playground-action-btn"
            :disabled="isDragging"
            @click="emit('simulate-petting', 'excessive')"
          >
            {{ t('playground.boundaries.excessivePet') }}
          </button>
        </div>
      </div>

      <!-- Emotional Continuity Controls -->
      <div class="playground-section">
        <div class="playground-section__label">
          <span>{{ t('playground.continuity.title') }}</span>
          <button
            type="button"
            class="playground-section__reset"
            @click="emit('reset-continuity')"
          >
            {{ t('playground.continuity.resetContext') }}
          </button>
        </div>
        <div class="playground-grid">
          <button
            type="button"
            class="playground-action-btn"
            :disabled="isDragging"
            @click="emit('simulate-positive')"
          >
            {{ t('playground.continuity.positiveEvent') }}
          </button>
          <button
            type="button"
            class="playground-action-btn"
            :disabled="isDragging"
            @click="emit('simulate-negative')"
          >
            {{ t('playground.continuity.negativeEvent') }}
          </button>
          <button
            type="button"
            class="playground-action-btn"
            @click="emit('adjust-comfort', -15)"
          >
            {{ t('playground.continuity.comfortMinus') }}
          </button>
          <button
            type="button"
            class="playground-action-btn"
            @click="emit('adjust-comfort', 15)"
          >
            {{ t('playground.continuity.comfortPlus') }}
          </button>
        </div>
        <button
          type="button"
          class="playground-action-btn playground-action-btn--full"
          :disabled="isDragging"
          @click="emit('trigger-recovery')"
        >
          {{ t('playground.continuity.triggerRecovery') }}
        </button>
      </div>

      <!-- Autonomous & Lifecycle -->
      <div class="playground-section">
        <div class="playground-section__label">
          <span>{{ t('playground.autonomous.title') }}</span>
        </div>
        <div class="playground-inline-row">
          <select
            v-model="selectedAutonomousId"
            class="playground-select"
            :aria-label="t('playground.autonomous.selectAria')"
          >
            <option
              v-for="action in AUTONOMOUS_ACTION_LIST"
              :key="action.id"
              :value="action.id"
            >
              {{ t(`playground.autonomous.actions.${action.id}`) }}
            </option>
          </select>
          <button
            type="button"
            class="playground-action-btn playground-action-btn--fit"
            @click="emit('trigger-autonomous', selectedAutonomousId)"
          >
            {{ t('common.run') }}
          </button>
        </div>

        <div class="playground-triggers playground-triggers--4">
          <button
            type="button"
            class="playground-action-btn"
            @click="emit('simulate-inactivity', 'short')"
          >
            {{ t('playground.autonomous.pause') }}
          </button>
          <button
            type="button"
            class="playground-action-btn"
            @click="emit('simulate-inactivity', 'sleep')"
          >
            {{ t('playground.autonomous.sleep') }}
          </button>
          <button
            type="button"
            class="playground-action-btn"
            @click="emit('simulate-return')"
          >
            {{ t('playground.autonomous.return') }}
          </button>
          <button
            type="button"
            class="playground-action-btn"
            @click="emit('trigger-thought')"
          >
            {{ t('playground.autonomous.thought') }}
          </button>
        </div>
      </div>

      <!-- Active AI Provider & Model Diagnostics (Read-Only) -->
      <div class="playground-section" :aria-label="t('playground.providerDiag.aria')">
        <div class="playground-section__label">
          <span>{{ t('playground.providerDiag.title') }}</span>
          <button
            type="button"
            class="playground-section__reset"
            :disabled="intelligenceDiagnostics.providerCatalog.loading"
            @click="emit('refresh-providers')"
          >
            {{
              intelligenceDiagnostics.providerCatalog.loading
                ? t('common.refreshing')
                : t('common.refresh')
            }}
          </button>
        </div>

        <div v-if="activeProviderDescriptor" class="playground-provider-summary">
          <div class="playground-provider-summary__row">
            <span>{{ t('playground.providerDiag.provider') }}</span>
            <strong>{{ activeProviderDescriptor.name }}</strong>
          </div>
          <div class="playground-provider-summary__row">
            <span>{{ t('playground.providerDiag.model') }}</span>
            <span class="playground-diag-row__mono">
              {{ activeProviderDescriptor.modelDisplayName }}
            </span>
          </div>
          <div class="playground-provider-summary__row">
            <span>{{ t('playground.providerDiag.apiModelId') }}</span>
            <span class="playground-diag-row__mono">
              {{ activeProviderDescriptor.model
              }}<template v-if="activeProviderDescriptor.thinkingLevel">
                · {{ activeProviderDescriptor.thinkingLevel }}</template
              >
            </span>
          </div>
          <div class="playground-provider-summary__row">
            <span>{{ t('playground.providerDiag.configReadiness') }}</span>
            <span
              class="playground-provider-badge"
              :class="`playground-provider-badge--${activeProviderDescriptor.configurationStatus}`"
            >
              {{
                t('playground.providerDiag.localTag', {
                  status: formatReadinessLabel(activeProviderDescriptor.configurationStatus),
                })
              }}
            </span>
          </div>
          <div v-if="activeModelDescriptor" class="playground-provider-summary__row">
            <span>{{ t('playground.providerDiag.modelReadiness') }}</span>
            <span
              class="playground-provider-badge"
              :class="
                activeModelDescriptor.available
                  ? 'playground-provider-badge--ready'
                  : 'playground-provider-badge--unconfigured'
              "
            >
              {{
                activeModelDescriptor.available
                  ? t('settings.assistant.available')
                  : t('settings.assistant.unavailable')
              }}
            </span>
          </div>
          <div class="playground-provider-summary__row">
            <span>{{ t('playground.providerDiag.startupDefault') }}</span>
            <span class="playground-diag-row__mono">
              {{ intelligenceDiagnostics.providerCatalog.startupProvider ?? 'cloudflare' }}
            </span>
          </div>
          <div
            v-if="intelligenceDiagnostics.lastRequestDiagnostics"
            class="playground-provider-summary__row"
          >
            <span>{{ t('playground.providerDiag.lastRequest') }}</span>
            <span class="playground-diag-row__mono">
              {{ intelligenceDiagnostics.lastRequestDiagnostics.totalDurationMs }}ms
              <template v-if="intelligenceDiagnostics.lastRequestDiagnostics.errorCode">
                · {{ intelligenceDiagnostics.lastRequestDiagnostics.errorCode }}
              </template>
              <template v-else-if="intelligenceDiagnostics.lastUsage">
                · in {{ intelligenceDiagnostics.lastUsage.inputTokens ?? '—' }} / out
                {{ intelligenceDiagnostics.lastUsage.outputTokens ?? '—' }}
                <template v-if="intelligenceDiagnostics.lastUsage.thinkingTokens !== null">
                  / thk {{ intelligenceDiagnostics.lastUsage.thinkingTokens }}
                </template>
              </template>
            </span>
          </div>
          <p
            v-if="activeModelDescriptor?.quota"
            class="playground-provider-summary__hint"
          >
            <strong>{{ t('playground.providerDiag.informationalNotePrefix') }}</strong>
            {{ activeModelDescriptor.quota.freeTierNote }}
          </p>
          <p class="playground-provider-summary__hint">
            {{ t('playground.providerDiag.managedInSettingsPrefix') }}
            <strong>{{ t('playground.providerDiag.managedInSettingsPath') }}</strong
            >.
          </p>
        </div>

        <p v-else class="playground-note">
          {{
            intelligenceDiagnostics.providerCatalog.loading
              ? t('playground.providerDiag.loadingStatus')
              : t('playground.providerDiag.unavailableStatus')
          }}
        </p>

        <button
          type="button"
          class="playground-action-btn playground-action-btn--full"
          @click="emit('open-ai-settings')"
        >
          {{ t('playground.providerDiag.openSettingsBtn') }}
        </button>
      </div>

      <!-- Cloudflare Diagnostics -->
      <div class="playground-section" :aria-label="t('playground.cloudflare.aria')">
        <div class="playground-section__label">
          <span>{{ t('playground.cloudflare.title') }}</span>
          <button
            type="button"
            class="playground-section__reset"
            :disabled="
              intelligenceDiagnostics.cloudflareDiagnostics.loading || isCloudflareBusy
            "
            @click="emit('refresh-cloudflare-diagnostics')"
          >
            {{
              intelligenceDiagnostics.cloudflareDiagnostics.loading
                ? t('common.refreshing')
                : t('common.refresh')
            }}
          </button>
        </div>

        <p
          v-if="activeProviderDescriptor?.id === 'cloudflare-workers-ai'"
          class="playground-provider-summary__hint"
        >
          {{ t('playground.cloudflare.workersAiDirectNote') }}
        </p>

        <template v-if="cloudflareDiagSnapshot">
          <div class="playground-provider-summary">
            <div class="playground-provider-summary__row">
              <span>{{ t('playground.cloudflare.configuredModel') }}</span>
              <span class="playground-diag-row__mono">
                {{ cloudflareDiagSnapshot.configuredModel }}
              </span>
            </div>
            <div
              v-if="cloudflareDiagSnapshot.configuredThinkingLevel"
              class="playground-provider-summary__row"
            >
              <span>{{ t('playground.cloudflare.thinkingLevel') }}</span>
              <span class="playground-diag-row__mono">
                {{ cloudflareDiagSnapshot.configuredThinkingLevel }}
              </span>
            </div>
            <div class="playground-provider-summary__row">
              <span>{{ t('playground.cloudflare.localConfig') }}</span>
              <span
                class="playground-provider-badge"
                :class="`playground-provider-badge--${cloudflareDiagSnapshot.gatewayReadiness.status}`"
              >
                {{
                  t('playground.providerDiag.localTag', {
                    status: formatReadinessLabel(
                      cloudflareDiagSnapshot.gatewayReadiness.status,
                    ),
                  })
                }}
              </span>
            </div>
            <div class="playground-provider-summary__row">
              <span>{{ t('playground.cloudflare.upstreamInference') }}</span>
              <span
                class="playground-provider-badge"
                :class="
                  cloudflareDiagSnapshot.minimalProbe
                    ? cloudflareDiagSnapshot.minimalProbe.ok
                      ? 'playground-provider-badge--ready'
                      : 'playground-provider-badge--error'
                    : 'playground-provider-badge--unconfigured'
                "
              >
                {{
                  cloudflareDiagSnapshot.minimalProbe
                    ? cloudflareDiagSnapshot.minimalProbe.ok
                      ? t('playground.cloudflare.verifiedMs', {
                          ms: cloudflareDiagSnapshot.minimalProbe.durationMs,
                        })
                      : t('playground.cloudflare.failedStatus', {
                          status: cloudflareDiagSnapshot.minimalProbe.httpStatus ?? 'net',
                        })
                    : t('playground.cloudflare.notTested')
                }}
              </span>
            </div>

            <template v-if="cloudflareDiagSnapshot.lastRequest">
              <div class="playground-diag-divider" aria-hidden="true" />
              <div class="playground-provider-summary__row">
                <span>{{ t('playground.cloudflare.lastHttpCode') }}</span>
                <span class="playground-diag-row__mono">
                  {{ cloudflareDiagSnapshot.lastRequest.httpStatus ?? '—'
                  }}<template v-if="cloudflareDiagSnapshot.lastRequest.cloudflareErrorCode">
                    · {{ cloudflareDiagSnapshot.lastRequest.cloudflareErrorCode }}</template
                  >
                  ({{ cloudflareDiagSnapshot.lastRequest.durationMs }}ms)
                </span>
              </div>
              <div
                v-if="cloudflareDiagSnapshot.lastRequest.requestedModel"
                class="playground-provider-summary__row"
              >
                <span>{{ t('playground.cloudflare.requestedModel') }}</span>
                <span class="playground-diag-row__mono">
                  {{ cloudflareDiagSnapshot.lastRequest.requestedModel }}
                </span>
              </div>
              <div
                v-if="cloudflareDiagSnapshot.lastRequest.reportedModel !== undefined"
                class="playground-provider-summary__row"
              >
                <span>{{ t('playground.cloudflare.reportedModel') }}</span>
                <span class="playground-diag-row__mono">
                  {{
                    cloudflareDiagSnapshot.lastRequest.reportedModel ??
                    t('playground.cloudflare.notReported')
                  }}
                </span>
              </div>
              <div
                v-if="cloudflareDiagSnapshot.lastRequest.category"
                class="playground-provider-summary__row"
              >
                <span>{{ t('playground.cloudflare.classification') }}</span>
                <strong>
                  {{ formatCloudflareCategory(cloudflareDiagSnapshot.lastRequest.category) }}
                </strong>
              </div>
              <div
                v-if="cloudflareDiagSnapshot.lastRequest.responseContentType"
                class="playground-provider-summary__row"
              >
                <span>{{ t('playground.cloudflare.contentType') }}</span>
                <span class="playground-diag-row__mono">
                  {{ cloudflareDiagSnapshot.lastRequest.responseContentType.split(';')[0] }}
                </span>
              </div>
              <p
                class="playground-cf-detail"
                :class="{
                  'playground-cf-detail--error': !cloudflareDiagSnapshot.lastRequest.ok,
                }"
              >
                {{ cloudflareDiagSnapshot.lastRequest.sanitizedMessage }}
              </p>
            </template>
          </div>

          <div class="playground-grid">
            <button
              type="button"
              class="playground-action-btn"
              :disabled="!cloudflareDiagSnapshot.gatewayReadiness.configured || isCloudflareBusy"
              @click="emit('run-cloudflare-diagnostic-test', 'minimal')"
            >
              {{
                intelligenceDiagnostics.cloudflareDiagnostics.runningMode === 'minimal'
                  ? t('common.testing')
                  : t('playground.cloudflare.runMinimalTest')
              }}
            </button>
            <button
              type="button"
              class="playground-action-btn"
              :disabled="!canTestCloudflareParams"
              :title="t('playground.cloudflare.testAllParamsTitle')"
              @click="emit('run-cloudflare-diagnostic-test', 'parameters')"
            >
              {{
                intelligenceDiagnostics.cloudflareDiagnostics.runningMode === 'parameters'
                  ? t('common.testing')
                  : t('playground.cloudflare.testAllParams')
              }}
            </button>
          </div>

          <div class="playground-cf-params">
            <div
              v-for="paramKey in CLOUDFLARE_PARAM_KEYS"
              :key="paramKey"
              class="playground-cf-param-row"
            >
              <div class="playground-cf-param-row__head">
                <code class="playground-cf-param-row__key">{{ paramKey }}</code>
                <div class="playground-cf-param-row__actions">
                  <span
                    class="playground-provider-badge"
                    :class="
                      !cloudflareDiagSnapshot.parameterCompatibility[paramKey].tested
                        ? 'playground-provider-badge--unconfigured'
                        : cloudflareDiagSnapshot.parameterCompatibility[paramKey].supported
                          ? 'playground-provider-badge--ready'
                          : 'playground-provider-badge--error'
                    "
                  >
                    {{
                      intelligenceDiagnostics.cloudflareDiagnostics.runningMode === paramKey
                        ? t('common.testing')
                        : !cloudflareDiagSnapshot.parameterCompatibility[paramKey].tested
                          ? t('playground.cloudflare.untested')
                          : cloudflareDiagSnapshot.parameterCompatibility[paramKey].supported
                            ? t('playground.cloudflare.okStatus', {
                                status:
                                  cloudflareDiagSnapshot.parameterCompatibility[paramKey]
                                    .httpStatus ?? 200,
                              })
                            : t('playground.cloudflare.rejectedStatus', {
                                status:
                                  cloudflareDiagSnapshot.parameterCompatibility[paramKey]
                                    .httpStatus ?? 'err',
                              })
                    }}
                  </span>
                  <button
                    type="button"
                    class="playground-section__reset"
                    :disabled="!canTestCloudflareParams"
                    @click="emit('run-cloudflare-diagnostic-test', paramKey)"
                  >
                    {{ t('common.test') }}
                  </button>
                </div>
              </div>
              <p
                v-if="
                  cloudflareDiagSnapshot.parameterCompatibility[paramKey].tested &&
                  !cloudflareDiagSnapshot.parameterCompatibility[paramKey].supported &&
                  cloudflareDiagSnapshot.parameterCompatibility[paramKey].sanitizedMessage
                "
                class="playground-cf-param-row__msg"
              >
                <template
                  v-if="cloudflareDiagSnapshot.parameterCompatibility[paramKey].cloudflareErrorCode"
                >
                  [{{
                    cloudflareDiagSnapshot.parameterCompatibility[paramKey].cloudflareErrorCode
                  }}]
                </template>
                {{ cloudflareDiagSnapshot.parameterCompatibility[paramKey].sanitizedMessage }}
              </p>
            </div>
          </div>

          <p
            v-if="!cloudflareDiagSnapshot.minimalProbe?.ok"
            class="playground-provider-summary__hint"
          >
            {{ t('playground.cloudflare.minimalTestHint') }}
          </p>
        </template>

        <p v-else class="playground-note">
          {{
            intelligenceDiagnostics.cloudflareDiagnostics.loading
              ? t('playground.cloudflare.loading')
              : t('playground.cloudflare.unavailable')
          }}
        </p>

        <div
          v-if="intelligenceDiagnostics.cloudflareDiagnostics.error"
          class="playground-provider-error"
          role="alert"
        >
          {{ intelligenceDiagnostics.cloudflareDiagnostics.error }}
        </div>
      </div>

      <!-- Context Monitoring (Developer Telemetry) -->
      <div class="playground-section" :aria-label="t('playground.contextMonitoring.aria')">
        <div class="playground-section__label">
          <span>{{ t('playground.contextMonitoring.title') }}</span>
          <span
            v-if="contextOverviewSnapshot"
            class="playground-provider-badge"
            :class="{
              'playground-provider-badge--ready':
                contextOverviewSnapshot.capacity.utilizationStatus === 'normal',
              'playground-provider-badge--unconfigured':
                contextOverviewSnapshot.capacity.utilizationStatus === 'elevated' ||
                contextOverviewSnapshot.capacity.utilizationStatus === 'high' ||
                contextOverviewSnapshot.capacity.utilizationStatus === 'unknown',
              'playground-provider-badge--error':
                contextOverviewSnapshot.capacity.utilizationStatus === 'critical' ||
                contextOverviewSnapshot.capacity.utilizationStatus === 'exceeded',
            }"
          >
            {{
              contextOverviewSnapshot.capacity.exceeded
                ? t('playground.contextMonitoring.overflow', {
                    tokens: formatContextNumber(contextOverviewSnapshot.capacity.overflowTokens),
                  })
                : contextOverviewSnapshot.capacity.utilizationPercent !== null
                  ? formatPercentValue(contextOverviewSnapshot.capacity.utilizationPercent, 1)
                  : t('common.unknown')
            }}
          </span>
        </div>

        <div v-if="contextOverviewSnapshot" class="playground-provider-summary">
          <div class="playground-provider-summary__row">
            <span>{{ t('playground.contextMonitoring.chatReq') }}</span>
            <span
              class="playground-diag-row__mono"
              :title="`${contextOverviewSnapshot.conversationId} · ${contextOverviewSnapshot.requestId}`"
            >
              {{ contextOverviewSnapshot.conversationId }} · {{ contextOverviewSnapshot.requestId }}
            </span>
          </div>
          <div class="playground-provider-summary__row">
            <span>{{ t('playground.contextMonitoring.modeConf') }}</span>
            <span class="playground-diag-row__mono">
              {{ contextOverviewSnapshot.diagnostics.estimationMode }} ·
              {{ contextOverviewSnapshot.diagnostics.confidence }}
            </span>
          </div>
          <div class="playground-provider-summary__row">
            <span>{{ t('playground.contextMonitoring.windowMaxOut') }}</span>
            <span class="playground-diag-row__mono">
              {{ formatContextNumber(contextOverviewSnapshot.capabilities.contextWindowTokens) }} /
              {{ formatContextNumber(contextOverviewSnapshot.capabilities.maxOutputTokens) }}
            </span>
          </div>
          <div class="playground-provider-summary__row">
            <span>{{ t('playground.contextMonitoring.usableResRem') }}</span>
            <span class="playground-diag-row__mono">
              {{ formatContextNumber(contextOverviewSnapshot.capacity.usableInputTokens) }} /
              {{ formatContextNumber(contextOverviewSnapshot.capacity.reservedOutputTokens) }} /
              {{ formatContextNumber(contextOverviewSnapshot.capacity.availableInputTokens) }}
            </span>
          </div>

          <div class="playground-diag-divider" aria-hidden="true" />

          <div class="playground-provider-summary__row">
            <span>{{ t('playground.contextMonitoring.l1Identity') }}</span>
            <span class="playground-diag-row__mono">
              {{ formatShortMetric(contextOverviewSnapshot.contextComposition.characterIdentity) }}
            </span>
          </div>
          <div class="playground-provider-summary__row">
            <span>{{ t('playground.contextMonitoring.l2Emotion') }}</span>
            <span class="playground-diag-row__mono">
              {{ formatShortMetric(contextOverviewSnapshot.contextComposition.emotionalContext) }}
            </span>
          </div>
          <div class="playground-provider-summary__row">
            <span>{{ t('playground.contextMonitoring.l3Conversation') }}</span>
            <span class="playground-diag-row__mono">
              {{
                formatShortMetric(
                  contextOverviewSnapshot.contextComposition.currentConversation,
                )
              }}
            </span>
          </div>
          <div class="playground-provider-summary__row">
            <span>{{ t('playground.contextMonitoring.l4UserContext') }}</span>
            <span class="playground-diag-row__mono">
              {{ formatShortMetric(contextOverviewSnapshot.contextComposition.userContext) }}
            </span>
          </div>
          <div class="playground-provider-summary__row">
            <span>{{ t('playground.contextMonitoring.addtlInstr') }}</span>
            <span class="playground-diag-row__mono">
              {{
                formatShortMetric(
                  contextOverviewSnapshot.contextComposition.additionalInstructions,
                )
              }}
            </span>
          </div>
          <div class="playground-provider-summary__row">
            <strong>{{ t('playground.contextMonitoring.estInputTotal') }}</strong>
            <strong class="playground-diag-row__mono">
              {{
                formatShortMetric(
                  contextOverviewSnapshot.contextComposition.totalEstimatedInputTokens,
                )
              }}
            </strong>
          </div>

          <template v-if="latestContextSnapshot">
            <div class="playground-diag-divider" aria-hidden="true" />
            <div class="playground-provider-summary__row">
              <span>{{ t('playground.contextMonitoring.lastReq') }}</span>
              <span class="playground-diag-row__mono">
                {{ latestContextSnapshot.requestId }} ·
                {{
                  latestContextSnapshot.diagnostics.requestDurationMs !== null
                    ? `${latestContextSnapshot.diagnostics.requestDurationMs}ms`
                    : '—'
                }}
              </span>
            </div>
            <div class="playground-provider-summary__row">
              <span>{{ t('playground.contextMonitoring.actVsEstIn') }}</span>
              <span class="playground-diag-row__mono">
                {{ formatShortMetric(latestContextSnapshot.usage.inputTokens) }} vs
                {{
                  formatShortMetric(
                    latestContextSnapshot.contextComposition.totalEstimatedInputTokens,
                  )
                }}
              </span>
            </div>
            <div class="playground-provider-summary__row">
              <span>{{ t('playground.contextMonitoring.outThinkTot') }}</span>
              <span class="playground-diag-row__mono">
                {{ formatContextNumber(latestContextSnapshot.usage.outputTokens.value) }} /
                {{ formatContextNumber(latestContextSnapshot.usage.thinkingTokens.value) }} /
                {{ formatContextNumber(latestContextSnapshot.usage.totalTokens.value) }}
                ({{ formatSourceShort(latestContextSnapshot.usage.totalTokens.source) }})
              </span>
            </div>
          </template>

          <div class="playground-diag-divider" aria-hidden="true" />
          <div class="playground-provider-summary__row">
            <span>{{ t('playground.contextMonitoring.capabilities') }}</span>
            <button
              type="button"
              class="playground-section__reset"
              :aria-expanded="showMonitoringCapabilities"
              @click="showMonitoringCapabilities = !showMonitoringCapabilities"
            >
              {{ showMonitoringCapabilities ? t('common.hide') : t('common.details') }}
            </button>
          </div>

          <div v-if="showMonitoringCapabilities" class="playground-context-details">
            <div>
              source={{ contextOverviewSnapshot.capabilities.capabilitySource }} · usageReporting={{
                contextOverviewSnapshot.capabilities.supportsUsageReporting ? 'yes' : 'no'
              }}
              · mode={{ contextOverviewSnapshot.capabilities.tokenEstimationMode }}
            </div>
            <div v-if="contextOverviewSnapshot.capabilities.capabilityNote">
              {{ contextOverviewSnapshot.capabilities.capabilityNote }}
            </div>
            <div
              v-for="(note, idx) in contextOverviewSnapshot.diagnostics.notes"
              :key="idx"
            >
              • {{ note }}
            </div>
          </div>
        </div>

        <p v-else class="playground-note">
          {{ t('playground.contextMonitoring.unavailable') }}
        </p>
      </div>

      <!-- Companion Intelligence Controls -->
      <div class="playground-section">
        <div class="playground-section__label">
          <span>{{ t('playground.intelligence.title') }}</span>
          <span class="playground-section__meta">
            {{
              intelligenceDiagnostics.providerMode === 'real'
                ? t('playground.intelligence.proxy')
                : t('playground.intelligence.mock')
            }}
          </span>
        </div>

        <div class="playground-triggers playground-triggers--5">
          <button
            v-for="profile in PERSONALITY_PROFILES"
            :key="profile.id"
            type="button"
            class="playground-action-btn"
            :class="{ 'playground-action-btn--active': personalityId === profile.id }"
            :title="profile.description"
            @click="emit('select-personality', profile.id)"
          >
            {{ t(`playground.intelligence.personalities.${profile.id}`) }}
          </button>
        </div>

        <div class="playground-grid">
          <button
            type="button"
            class="playground-action-btn"
            :class="{
              'playground-action-btn--active': intelligenceDiagnostics.providerMode === 'mock',
            }"
            @click="emit('select-provider-mode', 'mock')"
          >
            {{ t('playground.intelligence.mockProvider') }}
          </button>
          <button
            type="button"
            class="playground-action-btn"
            :class="{
              'playground-action-btn--active': intelligenceDiagnostics.providerMode === 'real',
            }"
            @click="emit('select-provider-mode', 'real')"
          >
            {{ t('playground.intelligence.realBackend')
            }}{{
              intelligenceDiagnostics.backend.activeProvider
                ? ` (${intelligenceDiagnostics.backend.activeProvider})`
                : ''
            }}
          </button>
        </div>

        <div class="playground-triggers playground-triggers--4">
          <button
            v-for="size in CONTEXT_WINDOW_OPTIONS"
            :key="size"
            type="button"
            class="playground-action-btn"
            :class="{
              'playground-action-btn--active':
                intelligenceDiagnostics.contextWindowSize === size,
            }"
            @click="emit('select-context-window', size)"
          >
            {{ t('playground.intelligence.winOption', { size }) }}
          </button>
        </div>

        <select
          v-if="intelligenceDiagnostics.providerMode === 'mock'"
          :value="mockFaultMode"
          class="playground-select"
          :aria-label="t('playground.intelligence.mockFaultAria')"
          @change="handleMockFaultChange"
        >
          <option
            v-for="faultVal in MOCK_FAULT_VALUES"
            :key="faultVal"
            :value="faultVal"
          >
            {{ t(`playground.intelligence.mockFaults.${faultVal}`) }}
          </option>
        </select>

        <p
          v-else-if="intelligenceDiagnostics.configurationNote"
          class="playground-note"
        >
          {{ intelligenceDiagnostics.configurationNote }}
        </p>
      </div>

      <!-- Test Messages -->
      <div class="playground-section">
        <div class="playground-section__label">
          <span>{{ t('playground.testConversation.title') }}</span>
        </div>
        <div class="playground-triggers playground-triggers--4">
          <button
            v-for="sample in testMessages"
            :key="sample.key"
            type="button"
            class="playground-action-btn"
            :title="sample.text"
            @click="emit('send-test-message', sample.text)"
          >
            {{ sample.label }}
          </button>
        </div>
        <form class="playground-inline-row" @submit.prevent="handleSendCustomMessage">
          <input
            v-model="customTestMessage"
            type="text"
            class="playground-input"
            :placeholder="t('playground.testConversation.placeholder')"
            maxlength="120"
          />
          <button
            type="submit"
            class="playground-action-btn playground-action-btn--fit"
            :disabled="!customTestMessage.trim()"
          >
            {{ t('common.send') }}
          </button>
        </form>
      </div>

      <!-- Mood -->
      <div class="playground-section">
        <div class="playground-section__label">
          <span>{{ t('playground.moodSection.title') }}</span>
          <button
            v-if="pinnedMood !== null"
            type="button"
            class="playground-section__reset"
            @click="emit('select-mood', null)"
          >
            {{ t('playground.moodSection.lockedAuto') }}
          </button>
          <span v-else class="playground-section__meta">{{ t('common.auto') }}</span>
        </div>

        <div class="playground-grid">
          <button
            v-for="moodKey in ALL_CHARACTER_MOODS"
            :key="moodKey"
            type="button"
            class="playground-chip-btn"
            :class="{
              'playground-chip-btn--active': activeMood === moodKey,
              'playground-chip-btn--pinned': pinnedMood === moodKey,
            }"
            @click="handleMoodClick(moodKey)"
          >
            {{ t(`character.moods.${moodKey}`) }}
          </button>
        </div>
      </div>

      <!-- State -->
      <div class="playground-section">
        <div class="playground-section__label">
          <span>{{ t('playground.stateSection.title') }}</span>
          <button
            v-if="pinnedState !== null"
            type="button"
            class="playground-section__reset"
            @click="emit('select-state', null)"
          >
            {{ t('playground.stateSection.lockedAuto') }}
          </button>
          <span v-else class="playground-section__meta">{{ t('common.auto') }}</span>
        </div>

        <div class="playground-grid">
          <button
            v-for="stateKey in ALL_CHARACTER_STATES"
            :key="stateKey"
            type="button"
            class="playground-chip-btn"
            :class="{
              'playground-chip-btn--active': activeState === stateKey,
              'playground-chip-btn--pinned': pinnedState === stateKey,
            }"
            :disabled="isDragging"
            @click="handleStateClick(stateKey)"
          >
            {{ t(`character.states.${stateKey}`) }}
          </button>
        </div>
      </div>

      <!-- Animation Intensity -->
      <div class="playground-section">
        <div class="playground-section__label">
          <label for="gramy-intensity-slider">{{ t('playground.animationIntensity') }}</label>
          <span class="playground-section__value">
            {{ n(animationIntensity, 'decimal2') }}×
          </span>
        </div>
        <input
          id="gramy-intensity-slider"
          type="range"
          min="0.4"
          max="1.8"
          step="0.05"
          :value="animationIntensity"
          class="playground-slider"
          @input="handleIntensityInput"
        />
      </div>
    </div>
  </aside>
</template>

<style scoped lang="scss">
.playground-root {
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.playground-panel {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 14px;

  &__header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  &__title {
    font-size: $font-size-xs;
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    color: $color-text-muted;
  }

  &__header-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }
}

.playground-diagnostics {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 10px 0;
  border-top: 1px solid $color-border-subtle;
  border-bottom: 1px solid $color-border-subtle;
  font-size: 0.72rem;
}

.playground-diag-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;

  dt {
    color: $color-text-muted;
    flex-shrink: 0;
  }

  dd {
    color: $color-text-primary;
    font-weight: 500;
    text-align: right;
    min-width: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__mono {
    font-variant-numeric: tabular-nums;
    color: $color-accent-text;
  }

  &__sub {
    color: $color-text-secondary;
    font-weight: 400;
  }

  &__cap {
    text-transform: capitalize;
  }

  &__inline {
    display: inline-flex;
    align-items: baseline;
    justify-content: flex-end;
    gap: 8px;
  }

  &__error {
    color: $color-text-primary;
    opacity: 0.9;
  }
}

.playground-diag-divider {
  height: 1px;
  margin: 3px 0;
  background-color: $color-border-subtle;
}

.playground-records {
  list-style: none;
  margin: 4px 0 0;
  padding: 6px 0 2px;
  border-top: 1px dashed $color-border-subtle;
  max-height: 124px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;

  &__empty {
    color: $color-text-muted;
    font-size: 0.7rem;
  }

  &__item {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: 0.7rem;
    line-height: 1.3;
  }

  &__mark {
    width: 10px;
    text-align: center;
    font-weight: 600;
    flex-shrink: 0;

    &--positive {
      color: $color-accent-text;
    }

    &--negative {
      color: $color-text-primary;
    }

    &--neutral {
      color: $color-text-muted;
    }
  }

  &__label {
    flex: 1;
    min-width: 0;
    color: $color-text-primary;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  &__meta {
    flex-shrink: 0;
    color: $color-text-muted;
    font-variant-numeric: tabular-nums;
  }
}

.playground-json {
  margin: 4px 0;
  padding: 7px 8px;
  border-radius: 7px;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  color: $color-text-primary;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 0.65rem;
  line-height: 1.38;
  max-height: 140px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

.playground-mode-btn {
  height: 28px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid $color-border-subtle;
  background: transparent;
  color: $color-text-secondary;
  font-size: $font-size-xs;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background-color $duration-fast $ease-out-expo,
    color $duration-fast $ease-out-expo,
    border-color $duration-fast $ease-out-expo;

  &:hover {
    color: $color-text-primary;
    border-color: $color-border-hover;
  }

  &:focus-visible {
    @include focus-ring;
  }
}

.playground-section {
  display: flex;
  flex-direction: column;
  gap: 7px;

  &__label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: $font-size-xs;
    color: $color-text-secondary;
  }

  &__meta {
    color: $color-text-muted;
  }

  &__reset {
    border: none;
    background: transparent;
    padding: 0;
    font-size: $font-size-xs;
    color: $color-accent-text;
    cursor: pointer;

    &:hover {
      text-decoration: underline;
    }

    &:focus-visible {
      @include focus-ring;
    }
  }

  &__value {
    color: $color-accent-text;
    font-variant-numeric: tabular-nums;
    font-weight: 500;
  }
}

.playground-inline-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.playground-select,
.playground-input {
  flex: 1;
  min-width: 0;
  height: 32px;
  padding: 0 9px;
  border-radius: 8px;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  color: $color-text-primary;
  font-size: $font-size-xs;
  outline: none;

  &:focus {
    border-color: $color-border-focus;
  }
}

.playground-select option {
  background-color: $color-bg-elevated;
  color: $color-text-primary;
}

.playground-note {
  margin: 0;
  font-size: 0.7rem;
  line-height: 1.4;
  color: $color-text-muted;
}

.playground-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

.playground-chip-btn {
  height: 30px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  color: $color-text-secondary;
  font-size: $font-size-xs;
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  transition:
    background-color $duration-fast $ease-out-expo,
    border-color $duration-fast $ease-out-expo,
    color $duration-fast $ease-out-expo;

  &:hover:not(:disabled) {
    background-color: var(--control-subtle-hover);
    color: $color-text-primary;
  }

  &:disabled {
    opacity: 0.45;
    cursor: not-allowed;
  }

  &:focus-visible {
    @include focus-ring;
  }

  &--active {
    color: $color-text-primary;
    border-color: $color-border-focus;
    background-color: var(--control-subtle-hover);
  }

  &--pinned {
    color: $color-accent-ink;
    background-color: $color-accent-surface;
    border-color: transparent;

    &:hover:not(:disabled) {
      background-color: $color-accent-surface-hover;
      color: $color-accent-ink;
    }
  }
}

.playground-slider {
  width: 100%;
  height: 4px;
  accent-color: $color-lavender-500;
  cursor: pointer;

  &:focus-visible {
    @include focus-ring;
  }
}

.playground-triggers {
  display: grid;
  gap: 5px;

  &--4 {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }

  &--5 {
    grid-template-columns: repeat(5, minmax(0, 1fr));
  }
}

.playground-action-btn {
  min-width: 0;
  height: 32px;
  padding: 0 6px;
  border-radius: 8px;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  color: $color-text-secondary;
  font-size: 0.72rem;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
  transition:
    background-color $duration-fast $ease-out-expo,
    color $duration-fast $ease-out-expo,
    border-color $duration-fast $ease-out-expo;

  &:hover:not(:disabled) {
    background-color: var(--control-subtle-hover);
    border-color: $color-border-hover;
    color: $color-text-primary;
  }

  &:disabled {
    opacity: 0.45;
    cursor: default;
  }

  &:focus-visible {
    @include focus-ring;
  }

  &--fit {
    padding: 0 12px;
    flex-shrink: 0;
  }

  &--full {
    width: 100%;
  }

  &--active {
    border-color: $color-border-focus;
    color: $color-accent-text;
    background-color: var(--control-subtle-hover);
  }
}

.playground-provider-badge {
  flex-shrink: 0;
  padding: 2px 6px;
  border-radius: 5px;
  font-size: 0.63rem;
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

.playground-provider-error {
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid rgba(239, 68, 68, 0.32);
  background-color: rgba(239, 68, 68, 0.1);
  color: #fca5a5;
  font-size: 0.69rem;
  line-height: 1.4;
}

.playground-provider-summary {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  font-size: 0.68rem;

  &__row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
    color: $color-text-secondary;

    strong {
      font-weight: 600;
      color: $color-text-primary;
    }
  }

  &__hint {
    margin: 4px 0 0;
    padding-top: 5px;
    border-top: 1px dashed $color-border-subtle;
    font-size: 0.65rem;
    line-height: 1.4;
    color: $color-text-muted;

    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      color: $color-accent-text;
    }
  }
}

.playground-context-details {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding-top: 4px;
  font-size: 0.64rem;
  line-height: 1.38;
  color: $color-text-muted;
  word-break: break-word;
}

.playground-cf-detail {
  margin: 3px 0 0;
  font-size: 0.66rem;
  line-height: 1.4;
  color: $color-text-secondary;
  word-break: break-word;

  &--error {
    color: #fca5a5;
  }
}

.playground-cf-params {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.playground-cf-param-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 8px;
  border-radius: 7px;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);

  &__head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  &__key {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.67rem;
    color: $color-text-primary;
  }

  &__actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  &__msg {
    margin: 0;
    font-size: 0.64rem;
    line-height: 1.35;
    color: #fca5a5;
    word-break: break-word;
  }
}
</style>
