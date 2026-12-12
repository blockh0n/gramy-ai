<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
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
  CHARACTER_MOOD_MAP,
  CHARACTER_STATUS_MAP,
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
import { AUTONOMOUS_ACTION_LIST } from '@/core/autonomousBehavior';
import { PERSONALITY_PROFILES } from '@/core/personalityEngine';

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

const TEST_MESSAGES: { label: string; text: string }[] = [
  { label: 'Positive', text: "I'm feeling great today!" },
  { label: 'Negative', text: "You're annoying." },
  { label: 'Check-in', text: 'Hey, how are you?' },
  { label: 'Neutral', text: 'What time is it?' },
];

const CONTEXT_WINDOW_OPTIONS = [4, 8, 10, 16];

const MOCK_FAULT_OPTIONS: { value: MockFaultMode; label: string }[] = [
  { value: 'none', label: 'Fault: None (Healthy)' },
  { value: 'network', label: 'Fault: Network Error' },
  { value: 'provider', label: 'Fault: Provider 503' },
  { value: 'invalid-json', label: 'Fault: Malformed JSON' },
  { value: 'empty', label: 'Fault: Empty Response' },
  { value: 'timeout', label: 'Fault: Timeout' },
  { value: 'rate-limit', label: 'Fault: Rate Limit' },
];

const isOpen = ref(false);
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
      return 'Ready';
    case 'unconfigured':
      return 'Unconfigured';
    default:
      return 'Error';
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
  switch (category) {
    case 'invalid_model':
      return 'Invalid Model';
    case 'unsupported_parameter':
      return 'Unsupported Param';
    case 'missing_provider_credentials':
      return 'Missing Provider Key';
    case 'insufficient_billing':
      return 'Billing / Credits';
    case 'invalid_api_token':
      return 'Invalid Token / Perms';
    case 'gateway_auth_or_config':
      return 'Gateway Auth / Config';
    case 'rate_limit':
      return 'Rate Limit';
    case 'upstream_provider_error':
      return 'Upstream Failure';
    case 'timeout':
      return 'Timeout';
    case 'network_error':
      return 'Network Error';
    case 'unknown_http_error':
      return 'Unclassified HTTP Error';
    default:
      return '—';
  }
}

const contextOverviewSnapshot = computed(
  () => props.intelligenceDiagnostics.currentContextOverview,
);

const latestContextSnapshot = computed(
  () => props.intelligenceDiagnostics.latestRequestMonitoring,
);

const showMonitoringCapabilities = ref(false);

function formatContextNumber(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 'Unavailable';
  }
  return Math.round(value).toLocaleString();
}

function formatShortMetric(metric: MetricValue): string {
  const src =
    metric.source === 'actual' ? 'act' : metric.source === 'estimated' ? 'est' : 'unavail';
  if (metric.value === null) {
    return `Unavailable [${src}]`;
  }
  return `${Math.round(metric.value).toLocaleString()} [${src}]`;
}

function formatSourceShort(source: MetricSource): string {
  if (source === 'actual') return 'actual';
  if (source === 'estimated') return 'estimated';
  return 'unavailable';
}

function toggleOpen(): void {
  isOpen.value = !isOpen.value;
  if (isOpen.value) {
    emit('refresh-providers');
    emit('refresh-cloudflare-diagnostics');
  }
}

function formatBoundaryStage(stage: CharacterDiagnostics['boundaries']['stage']): string {
  switch (stage) {
    case 'stage-1':
      return 'Stage 1';
    case 'stage-2-warning':
      return 'Stage 2 · Warning';
    case 'stage-3-excessive':
      return 'Stage 3 · Limit';
    case 'recovering':
      return 'Recovering';
    default:
      return 'Idle';
  }
}

function formatRecoveryState(status: EmotionalRecoveryState): string {
  switch (status) {
    case 'recovering':
      return 'Recovering';
    case 'soothing':
      return 'Soothing';
    case 'reserved':
      return 'Reserved';
    default:
      return 'Stable';
  }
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
    return 'now';
  }
  if (deltaSec < 60) {
    return `${deltaSec}s`;
  }
  return `${Math.floor(deltaSec / 60)}m`;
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

function handleGlobalKeyDown(event: KeyboardEvent): void {
  if (event.altKey && event.key.toLowerCase() === 'p') {
    event.preventDefault();
    toggleOpen();
  } else if (event.key === 'Escape' && isOpen.value) {
    isOpen.value = false;
  }
}

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeyDown);
});

onUnmounted(() => {
  if (holdReleaseTimer !== null) {
    clearTimeout(holdReleaseTimer);
    holdReleaseTimer = null;
  }
  window.removeEventListener('keydown', handleGlobalKeyDown);
});
</script>

<template>
  <aside class="playground-root" aria-label="Developer character playground">
    <Transition name="playground-panel">
      <div
        v-if="isOpen"
        class="playground-panel"
        role="region"
        aria-label="Character playground controls"
      >
        <div class="playground-panel__header">
          <span class="playground-panel__title">Companion Playground</span>
          <div class="playground-panel__header-actions">
            <button
              type="button"
              class="playground-mode-btn"
              title="Reset mood, state, and position to default"
              @click="emit('reset-default')"
            >
              Reset
            </button>
            <button
              type="button"
              class="playground-close-btn"
              aria-label="Close playground"
              @click="isOpen = false"
            >
              <svg
                width="14"
                height="14"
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
          </div>
        </div>

        <!-- Live Companion Core Diagnostics -->
        <dl class="playground-diagnostics">
          <div class="playground-diag-row">
            <dt>State / Mood</dt>
            <dd>
              {{ CHARACTER_STATUS_MAP[diagnostics.state].label }} ·
              {{ CHARACTER_MOOD_MAP[diagnostics.mood].label }}
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Last Event</dt>
            <dd class="playground-diag-row__mono" :title="diagnostics.lastEventDetail">
              {{ diagnostics.lastEventType }}
              <span v-if="diagnostics.lastEventDetail" class="playground-diag-row__sub">
                ({{ diagnostics.lastEventDetail }})
              </span>
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Autonomous</dt>
            <dd>{{ diagnostics.currentAutonomousAction ?? 'Idle' }}</dd>
          </div>
          <div class="playground-diag-row">
            <dt>Interaction</dt>
            <dd class="playground-diag-row__cap">{{ diagnostics.activeInteraction }}</dd>
          </div>
          <div class="playground-diag-divider" aria-hidden="true" />
          <div class="playground-diag-row">
            <dt>Boundary</dt>
            <dd class="playground-diag-row__cap">
              {{ diagnostics.boundaries.interactionType }} ·
              {{ formatBoundaryStage(diagnostics.boundaries.stage) }}
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Duration / Int.</dt>
            <dd class="playground-diag-row__mono playground-diag-row__cap">
              {{ (diagnostics.boundaries.durationMs / 1000).toFixed(1) }}s ·
              {{ diagnostics.boundaries.intensity }}
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Stress / Tol.</dt>
            <dd class="playground-diag-row__mono">
              {{ diagnostics.boundaries.accumulatedStress }} / 100
              <span class="playground-diag-row__sub">
                ({{ diagnostics.boundaries.tolerancePercent }}%)
              </span>
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Warning / Rec.</dt>
            <dd class="playground-diag-row__cap">
              {{ diagnostics.boundaries.warningShown ? 'Shown' : 'None' }} ·
              {{ diagnostics.boundaries.recoveryStatus }}
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Last Reaction</dt>
            <dd
              class="playground-diag-row__mono"
              :title="diagnostics.boundaries.lastReactionId ?? 'None'"
            >
              {{ diagnostics.boundaries.lastReactionId ?? 'None' }}
            </dd>
          </div>
          <div class="playground-diag-divider" aria-hidden="true" />
          <div class="playground-diag-row">
            <dt>Comfort</dt>
            <dd class="playground-diag-row__mono">
              {{ diagnostics.continuity.comfort }}%
              <span class="playground-diag-row__sub">
                · {{ formatRecoveryState(diagnostics.continuity.recoveryStatus) }}
              </span>
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Pos / Neg Exp</dt>
            <dd class="playground-diag-row__mono">
              +{{ diagnostics.continuity.positiveExperience }} / −{{
                diagnostics.continuity.negativeExperience
              }}
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Last Interact</dt>
            <dd :title="diagnostics.continuity.lastInteractionLabel ?? 'None'">
              {{ diagnostics.continuity.lastInteractionLabel ?? 'None' }}
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Last Emotion</dt>
            <dd :title="diagnostics.continuity.lastEmotionalEventLabel ?? 'None'">
              {{ diagnostics.continuity.lastEmotionalEventLabel ?? 'None' }}
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Transition</dt>
            <dd
              class="playground-diag-row__mono"
              :title="diagnostics.continuity.activeTransition ?? 'Steady'"
            >
              {{ diagnostics.continuity.activeTransition ?? 'Steady' }}
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Memory</dt>
            <dd class="playground-diag-row__inline">
              <span class="playground-diag-row__mono">
                {{ diagnostics.continuity.recentRecordCount }} records
              </span>
              <button
                type="button"
                class="playground-section__reset"
                :aria-expanded="showRecentRecords"
                @click="showRecentRecords = !showRecentRecords"
              >
                {{ showRecentRecords ? 'Hide' : 'View' }}
              </button>
            </dd>
          </div>
          <ul
            v-if="showRecentRecords"
            class="playground-records"
            aria-label="Recent emotional interaction records"
          >
            <li
              v-if="diagnostics.continuity.recentInteractions.length === 0"
              class="playground-records__empty"
            >
              No recent interactions recorded.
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
                {{ Math.round(record.intensity * 100) }}% · {{ formatRecordAge(record.timestamp) }}
              </span>
            </li>
          </ul>
          <div class="playground-diag-divider" aria-hidden="true" />
          <div class="playground-diag-row">
            <dt>Chats / Msgs</dt>
            <dd class="playground-diag-row__mono">
              {{ conversationDiagnostics.totalConversations }} chats
              <span class="playground-diag-row__sub">
                · {{ conversationDiagnostics.activeMessageCount }} msgs
              </span>
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Active Chat</dt>
            <dd :title="conversationDiagnostics.activeConversationTitle">
              {{ conversationDiagnostics.activeConversationTitle }}
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Active ID</dt>
            <dd
              class="playground-diag-row__mono"
              :title="conversationDiagnostics.activeConversationId ?? 'none'"
            >
              {{ conversationDiagnostics.activeConversationId ?? 'none' }}
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Chat Event</dt>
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
                {{ showChatEvents ? 'Hide' : 'Log' }}
              </button>
            </dd>
          </div>
          <ul
            v-if="showChatEvents"
            class="playground-records"
            aria-label="Recent conversation workspace events"
          >
            <li
              v-if="conversationDiagnostics.recentEvents.length === 0"
              class="playground-records__empty"
            >
              No conversation events yet.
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
            <dt>Backend</dt>
            <dd class="playground-diag-row__inline">
              <span
                class="playground-diag-row__mono"
                :title="intelligenceDiagnostics.backend.configurationNote"
              >
                {{
                  intelligenceDiagnostics.backend.checking
                    ? 'Checking…'
                    : intelligenceDiagnostics.backend.reachable
                      ? `Online · ${intelligenceDiagnostics.backend.apiVersion ?? 'v1'} (${intelligenceDiagnostics.backend.healthStatus})`
                      : 'Unreachable'
                }}
              </span>
              <button
                type="button"
                class="playground-section__reset"
                :disabled="intelligenceDiagnostics.backend.checking"
                @click="emit('refresh-backend-health')"
              >
                Check
              </button>
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Server Prov</dt>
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
            <dt>AI Provider</dt>
            <dd :title="intelligenceDiagnostics.activeProvider">
              {{ intelligenceDiagnostics.activeProvider }}
              <span class="playground-diag-row__sub">
                ({{ intelligenceDiagnostics.providerMode }})
              </span>
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Model / Conn</dt>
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
            <dt>Personality</dt>
            <dd>{{ intelligenceDiagnostics.personalityProfile }}</dd>
          </div>
          <div class="playground-diag-row">
            <dt>Context</dt>
            <dd class="playground-diag-row__mono">
              {{ intelligenceDiagnostics.contextMessageCount }} /
              {{ intelligenceDiagnostics.totalConversationMessages }}
              <span class="playground-diag-row__sub">
                (win {{ intelligenceDiagnostics.contextWindowSize }})
              </span>
            </dd>
          </div>
          <div v-if="intelligenceDiagnostics.contextMetrics" class="playground-diag-row">
            <dt>Ctx Layers</dt>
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
            <dt>Req / Status</dt>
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
            <dt>Usage</dt>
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
            <dt>Req Chat ID</dt>
            <dd
              class="playground-diag-row__mono"
              :title="intelligenceDiagnostics.lastRequestConversationId ?? 'none'"
            >
              {{ intelligenceDiagnostics.lastRequestConversationId ?? 'none' }}
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Validation</dt>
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
            <dt>Conv Intent</dt>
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
            <dt>Parsed Msg</dt>
            <dd :title="intelligenceDiagnostics.lastParsedMessage ?? 'none'">
              {{ intelligenceDiagnostics.lastParsedMessage ?? '—' }}
            </dd>
          </div>
          <div class="playground-diag-row">
            <dt>Response JSON</dt>
            <dd class="playground-diag-row__inline">
              <span class="playground-diag-row__sub">
                {{ intelligenceDiagnostics.lastNormalizedResponse ? 'Normalized' : 'None' }}
              </span>
              <button
                v-if="intelligenceDiagnostics.lastNormalizedResponse"
                type="button"
                class="playground-section__reset"
                :aria-expanded="showResponseJson"
                @click="showResponseJson = !showResponseJson"
              >
                {{ showResponseJson ? 'Hide' : 'View' }}
              </button>
            </dd>
          </div>
          <pre
            v-if="showResponseJson && intelligenceDiagnostics.lastNormalizedResponse"
            class="playground-json"
            aria-label="Normalized structured AI response JSON"
          >{{ JSON.stringify(intelligenceDiagnostics.lastNormalizedResponse, null, 2) }}</pre>
          <div class="playground-diag-row">
            <dt>Mood Coord</dt>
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
            <dt>Decision</dt>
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
            <dt>Emitted Evts</dt>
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
            <dt>Error Code</dt>
            <dd
              class="playground-diag-row__mono playground-diag-row__error"
              :title="intelligenceDiagnostics.lastError ?? intelligenceDiagnostics.lastErrorCode"
            >
              {{ intelligenceDiagnostics.lastErrorCode }}
            </dd>
          </div>
          <div v-if="intelligenceDiagnostics.lastError" class="playground-diag-row">
            <dt>AI Error</dt>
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
            <span>Interactions</span>
          </div>
          <div class="playground-triggers playground-triggers--5">
            <button
              type="button"
              class="playground-action-btn"
              @click="emit('dispatch-event', { type: 'USER_TAP' })"
            >
              Tap
            </button>
            <button
              type="button"
              class="playground-action-btn"
              @click="emit('dispatch-event', { type: 'USER_DOUBLE_TAP' })"
            >
              2× Tap
            </button>
            <button
              type="button"
              class="playground-action-btn"
              @click="emit('dispatch-event', { type: 'USER_PET', intensity: 1 })"
            >
              Pet
            </button>
            <button
              type="button"
              class="playground-action-btn"
              @click="emit('dispatch-event', { type: 'USER_POKE' })"
            >
              Poke
            </button>
            <button
              type="button"
              class="playground-action-btn"
              :class="{ 'playground-action-btn--active': isSimulatingHold }"
              @click="handleSimulateHold"
            >
              Hold
            </button>
          </div>
        </div>

        <!-- Interaction Boundaries Simulation -->
        <div class="playground-section">
          <div class="playground-section__label">
            <span>Interaction Boundaries</span>
            <button
              type="button"
              class="playground-section__reset"
              @click="emit('reset-tolerance')"
            >
              Reset Tolerance
            </button>
          </div>
          <div class="playground-grid">
            <button
              type="button"
              class="playground-action-btn"
              :disabled="isDragging"
              @click="emit('simulate-shaking', 'prolonged')"
            >
              Prolonged Shake
            </button>
            <button
              type="button"
              class="playground-action-btn"
              :disabled="isDragging"
              @click="emit('simulate-shaking', 'aggressive')"
            >
              Aggressive Shake
            </button>
            <button
              type="button"
              class="playground-action-btn"
              :disabled="isDragging"
              @click="emit('simulate-petting', 'prolonged')"
            >
              Prolonged Pet
            </button>
            <button
              type="button"
              class="playground-action-btn"
              :disabled="isDragging"
              @click="emit('simulate-petting', 'excessive')"
            >
              Excessive Pet
            </button>
          </div>
        </div>

        <!-- Emotional Continuity Controls -->
        <div class="playground-section">
          <div class="playground-section__label">
            <span>Emotional Continuity</span>
            <button
              type="button"
              class="playground-section__reset"
              @click="emit('reset-continuity')"
            >
              Reset Context
            </button>
          </div>
          <div class="playground-grid">
            <button
              type="button"
              class="playground-action-btn"
              :disabled="isDragging"
              @click="emit('simulate-positive')"
            >
              Positive Event
            </button>
            <button
              type="button"
              class="playground-action-btn"
              :disabled="isDragging"
              @click="emit('simulate-negative')"
            >
              Negative Event
            </button>
            <button
              type="button"
              class="playground-action-btn"
              @click="emit('adjust-comfort', -15)"
            >
              Comfort −15
            </button>
            <button
              type="button"
              class="playground-action-btn"
              @click="emit('adjust-comfort', 15)"
            >
              Comfort +15
            </button>
          </div>
          <button
            type="button"
            class="playground-action-btn playground-action-btn--full"
            :disabled="isDragging"
            @click="emit('trigger-recovery')"
          >
            Trigger Recovery
          </button>
        </div>

        <!-- Autonomous & Lifecycle -->
        <div class="playground-section">
          <div class="playground-section__label">
            <span>Autonomous & Lifecycle</span>
          </div>
          <div class="playground-inline-row">
            <select
              v-model="selectedAutonomousId"
              class="playground-select"
              aria-label="Choose autonomous behavior"
            >
              <option
                v-for="action in AUTONOMOUS_ACTION_LIST"
                :key="action.id"
                :value="action.id"
              >
                {{ action.label }}
              </option>
            </select>
            <button
              type="button"
              class="playground-action-btn playground-action-btn--fit"
              @click="emit('trigger-autonomous', selectedAutonomousId)"
            >
              Run
            </button>
          </div>

          <div class="playground-triggers playground-triggers--4">
            <button
              type="button"
              class="playground-action-btn"
              @click="emit('simulate-inactivity', 'short')"
            >
              Pause
            </button>
            <button
              type="button"
              class="playground-action-btn"
              @click="emit('simulate-inactivity', 'sleep')"
            >
              Sleep
            </button>
            <button
              type="button"
              class="playground-action-btn"
              @click="emit('simulate-return')"
            >
              Return
            </button>
            <button
              type="button"
              class="playground-action-btn"
              @click="emit('trigger-thought')"
            >
              Thought
            </button>
          </div>
        </div>

        <!-- Active AI Provider & Model Diagnostics (Read-Only) -->
        <div class="playground-section" aria-label="Active AI Provider and Model diagnostics">
          <div class="playground-section__label">
            <span>Active AI Provider &amp; Model</span>
            <button
              type="button"
              class="playground-section__reset"
              :disabled="intelligenceDiagnostics.providerCatalog.loading"
              @click="emit('refresh-providers')"
            >
              {{ intelligenceDiagnostics.providerCatalog.loading ? 'Refreshing…' : 'Refresh' }}
            </button>
          </div>

          <div v-if="activeProviderDescriptor" class="playground-provider-summary">
            <div class="playground-provider-summary__row">
              <span>Provider</span>
              <strong>{{ activeProviderDescriptor.name }}</strong>
            </div>
            <div class="playground-provider-summary__row">
              <span>Model</span>
              <span class="playground-diag-row__mono">
                {{ activeProviderDescriptor.modelDisplayName }}
              </span>
            </div>
            <div class="playground-provider-summary__row">
              <span>API Model ID</span>
              <span class="playground-diag-row__mono">
                {{ activeProviderDescriptor.model
                }}<template v-if="activeProviderDescriptor.thinkingLevel">
                  · {{ activeProviderDescriptor.thinkingLevel }}</template
                >
              </span>
            </div>
            <div class="playground-provider-summary__row">
              <span>Config Readiness</span>
              <span
                class="playground-provider-badge"
                :class="`playground-provider-badge--${activeProviderDescriptor.configurationStatus}`"
              >
                {{ formatReadinessLabel(activeProviderDescriptor.configurationStatus) }} (local)
              </span>
            </div>
            <div v-if="activeModelDescriptor" class="playground-provider-summary__row">
              <span>Model Readiness</span>
              <span
                class="playground-provider-badge"
                :class="
                  activeModelDescriptor.available
                    ? 'playground-provider-badge--ready'
                    : 'playground-provider-badge--unconfigured'
                "
              >
                {{ activeModelDescriptor.available ? 'Available' : 'Unavailable' }}
              </span>
            </div>
            <div class="playground-provider-summary__row">
              <span>Startup Default</span>
              <span class="playground-diag-row__mono">
                {{ intelligenceDiagnostics.providerCatalog.startupProvider ?? 'gemini' }}
              </span>
            </div>
            <div
              v-if="intelligenceDiagnostics.lastRequestDiagnostics"
              class="playground-provider-summary__row"
            >
              <span>Last Request</span>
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
              <strong>Informational note (not live quota):</strong>
              {{ activeModelDescriptor.quota.freeTierNote }}
            </p>
            <p class="playground-provider-summary__hint">
              AI provider and model selection is managed in
              <strong>Application Settings → AI Assistant</strong>.
            </p>
          </div>

          <p v-else class="playground-note">
            {{
              intelligenceDiagnostics.providerCatalog.loading
                ? 'Loading active AI provider status…'
                : 'Backend provider status unavailable.'
            }}
          </p>

          <button
            type="button"
            class="playground-action-btn playground-action-btn--full"
            @click="emit('open-ai-settings')"
          >
            Open Settings → AI Assistant
          </button>
        </div>

        <!-- Cloudflare Diagnostics -->
        <div class="playground-section" aria-label="Cloudflare AI Gateway diagnostics">
          <div class="playground-section__label">
            <span>Cloudflare Diagnostics</span>
            <button
              type="button"
              class="playground-section__reset"
              :disabled="
                intelligenceDiagnostics.cloudflareDiagnostics.loading || isCloudflareBusy
              "
              @click="emit('refresh-cloudflare-diagnostics')"
            >
              {{ intelligenceDiagnostics.cloudflareDiagnostics.loading ? 'Refreshing…' : 'Refresh' }}
            </button>
          </div>

          <p
            v-if="activeProviderDescriptor?.id === 'cloudflare-workers-ai'"
            class="playground-provider-summary__hint"
          >
            Cloudflare Workers AI runs directly with account credentials and does not require AI
            Gateway probes below.
          </p>

          <template v-if="cloudflareDiagSnapshot">
            <div class="playground-provider-summary">
              <div class="playground-provider-summary__row">
                <span>Configured Model</span>
                <span class="playground-diag-row__mono">
                  {{ cloudflareDiagSnapshot.configuredModel }}
                </span>
              </div>
              <div class="playground-provider-summary__row">
                <span>Local Config</span>
                <span
                  class="playground-provider-badge"
                  :class="`playground-provider-badge--${cloudflareDiagSnapshot.gatewayReadiness.status}`"
                >
                  {{ formatReadinessLabel(cloudflareDiagSnapshot.gatewayReadiness.status) }}
                  (local)
                </span>
              </div>
              <div class="playground-provider-summary__row">
                <span>Upstream Inference</span>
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
                        ? `Verified (${cloudflareDiagSnapshot.minimalProbe.durationMs}ms)`
                        : `Failed (${cloudflareDiagSnapshot.minimalProbe.httpStatus ?? 'net'})`
                      : 'Not tested'
                  }}
                </span>
              </div>

              <template v-if="cloudflareDiagSnapshot.lastRequest">
                <div class="playground-diag-divider" aria-hidden="true" />
                <div class="playground-provider-summary__row">
                  <span>Last HTTP / Code</span>
                  <span class="playground-diag-row__mono">
                    {{ cloudflareDiagSnapshot.lastRequest.httpStatus ?? '—'
                    }}<template v-if="cloudflareDiagSnapshot.lastRequest.cloudflareErrorCode">
                      · {{ cloudflareDiagSnapshot.lastRequest.cloudflareErrorCode }}</template
                    >
                    ({{ cloudflareDiagSnapshot.lastRequest.durationMs }}ms)
                  </span>
                </div>
                <div
                  v-if="cloudflareDiagSnapshot.lastRequest.category"
                  class="playground-provider-summary__row"
                >
                  <span>Classification</span>
                  <strong>
                    {{ formatCloudflareCategory(cloudflareDiagSnapshot.lastRequest.category) }}
                  </strong>
                </div>
                <div
                  v-if="cloudflareDiagSnapshot.lastRequest.responseContentType"
                  class="playground-provider-summary__row"
                >
                  <span>Content-Type</span>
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
                    ? 'Testing…'
                    : 'Run Minimal Test'
                }}
              </button>
              <button
                type="button"
                class="playground-action-btn"
                :disabled="!canTestCloudflareParams"
                title="Tests temperature, max_tokens, and response_format independently after minimal test succeeds"
                @click="emit('run-cloudflare-diagnostic-test', 'parameters')"
              >
                {{
                  intelligenceDiagnostics.cloudflareDiagnostics.runningMode === 'parameters'
                    ? 'Testing…'
                    : 'Test All Params'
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
                          ? 'Testing…'
                          : !cloudflareDiagSnapshot.parameterCompatibility[paramKey].tested
                            ? 'Untested'
                            : cloudflareDiagSnapshot.parameterCompatibility[paramKey].supported
                              ? `OK (${cloudflareDiagSnapshot.parameterCompatibility[paramKey].httpStatus ?? 200})`
                              : `Rejected (${cloudflareDiagSnapshot.parameterCompatibility[paramKey].httpStatus ?? 'err'})`
                      }}
                    </span>
                    <button
                      type="button"
                      class="playground-section__reset"
                      :disabled="!canTestCloudflareParams"
                      @click="emit('run-cloudflare-diagnostic-test', paramKey)"
                    >
                      Test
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
              Run Minimal Test first (model + 1 user message, no optional params) to verify
              upstream inference before isolating parameter compatibility. Does not modify chats or
              character state.
            </p>
          </template>

          <p v-else class="playground-note">
            {{
              intelligenceDiagnostics.cloudflareDiagnostics.loading
                ? 'Loading Cloudflare diagnostics…'
                : 'Cloudflare diagnostics unavailable.'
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
        <div class="playground-section" aria-label="Context Monitoring developer diagnostics">
          <div class="playground-section__label">
            <span>Context Monitoring</span>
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
                  ? `OVERFLOW +${formatContextNumber(contextOverviewSnapshot.capacity.overflowTokens)}`
                  : contextOverviewSnapshot.capacity.utilizationPercent !== null
                    ? `${contextOverviewSnapshot.capacity.utilizationPercent.toFixed(1)}%`
                    : 'Unknown'
              }}
            </span>
          </div>

          <div v-if="contextOverviewSnapshot" class="playground-provider-summary">
            <div class="playground-provider-summary__row">
              <span>Chat / Req</span>
              <span
                class="playground-diag-row__mono"
                :title="`${contextOverviewSnapshot.conversationId} · ${contextOverviewSnapshot.requestId}`"
              >
                {{ contextOverviewSnapshot.conversationId }} · {{ contextOverviewSnapshot.requestId }}
              </span>
            </div>
            <div class="playground-provider-summary__row">
              <span>Mode / Conf</span>
              <span class="playground-diag-row__mono">
                {{ contextOverviewSnapshot.diagnostics.estimationMode }} ·
                {{ contextOverviewSnapshot.diagnostics.confidence }}
              </span>
            </div>
            <div class="playground-provider-summary__row">
              <span>Window / Max Out</span>
              <span class="playground-diag-row__mono">
                {{ formatContextNumber(contextOverviewSnapshot.capabilities.contextWindowTokens) }} /
                {{ formatContextNumber(contextOverviewSnapshot.capabilities.maxOutputTokens) }}
              </span>
            </div>
            <div class="playground-provider-summary__row">
              <span>Usable / Res / Rem</span>
              <span class="playground-diag-row__mono">
                {{ formatContextNumber(contextOverviewSnapshot.capacity.usableInputTokens) }} /
                {{ formatContextNumber(contextOverviewSnapshot.capacity.reservedOutputTokens) }} /
                {{ formatContextNumber(contextOverviewSnapshot.capacity.availableInputTokens) }}
              </span>
            </div>

            <div class="playground-diag-divider" aria-hidden="true" />

            <div class="playground-provider-summary__row">
              <span>L1 Identity</span>
              <span class="playground-diag-row__mono">
                {{ formatShortMetric(contextOverviewSnapshot.contextComposition.characterIdentity) }}
              </span>
            </div>
            <div class="playground-provider-summary__row">
              <span>L2 Emotion</span>
              <span class="playground-diag-row__mono">
                {{ formatShortMetric(contextOverviewSnapshot.contextComposition.emotionalContext) }}
              </span>
            </div>
            <div class="playground-provider-summary__row">
              <span>L3 Conversation</span>
              <span class="playground-diag-row__mono">
                {{
                  formatShortMetric(
                    contextOverviewSnapshot.contextComposition.currentConversation,
                  )
                }}
              </span>
            </div>
            <div class="playground-provider-summary__row">
              <span>L4 User Context</span>
              <span class="playground-diag-row__mono">
                {{ formatShortMetric(contextOverviewSnapshot.contextComposition.userContext) }}
              </span>
            </div>
            <div class="playground-provider-summary__row">
              <span>Addtl Instr</span>
              <span class="playground-diag-row__mono">
                {{
                  formatShortMetric(
                    contextOverviewSnapshot.contextComposition.additionalInstructions,
                  )
                }}
              </span>
            </div>
            <div class="playground-provider-summary__row">
              <strong>Est Input Total</strong>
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
                <span>Last Req</span>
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
                <span>Act vs Est In</span>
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
                <span>Out / Think / Tot</span>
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
              <span>Capabilities</span>
              <button
                type="button"
                class="playground-section__reset"
                :aria-expanded="showMonitoringCapabilities"
                @click="showMonitoringCapabilities = !showMonitoringCapabilities"
              >
                {{ showMonitoringCapabilities ? 'Hide' : 'Details' }}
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
            Context monitoring snapshot unavailable for active state.
          </p>
        </div>

        <!-- Companion Intelligence Controls -->
        <div class="playground-section">
          <div class="playground-section__label">
            <span>Companion Intelligence</span>
            <span class="playground-section__meta">
              {{ intelligenceDiagnostics.providerMode === 'real' ? 'Proxy' : 'Mock' }}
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
              {{ profile.name }}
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
              Mock Provider
            </button>
            <button
              type="button"
              class="playground-action-btn"
              :class="{
                'playground-action-btn--active': intelligenceDiagnostics.providerMode === 'real',
              }"
              @click="emit('select-provider-mode', 'real')"
            >
              Real Backend{{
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
              Win {{ size }}
            </button>
          </div>

          <select
            v-if="intelligenceDiagnostics.providerMode === 'mock'"
            :value="mockFaultMode"
            class="playground-select"
            aria-label="Mock provider fault simulation"
            @change="handleMockFaultChange"
          >
            <option
              v-for="opt in MOCK_FAULT_OPTIONS"
              :key="opt.value"
              :value="opt.value"
            >
              {{ opt.label }}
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
            <span>Test Conversation</span>
          </div>
          <div class="playground-triggers playground-triggers--4">
            <button
              v-for="sample in TEST_MESSAGES"
              :key="sample.label"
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
              placeholder="Send test message…"
              maxlength="120"
            />
            <button
              type="submit"
              class="playground-action-btn playground-action-btn--fit"
              :disabled="!customTestMessage.trim()"
            >
              Send
            </button>
          </form>
        </div>

        <!-- Mood -->
        <div class="playground-section">
          <div class="playground-section__label">
            <span>Mood</span>
            <button
              v-if="pinnedMood !== null"
              type="button"
              class="playground-section__reset"
              @click="emit('select-mood', null)"
            >
              Locked · Auto
            </button>
            <span v-else class="playground-section__meta">Auto</span>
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
              {{ CHARACTER_MOOD_MAP[moodKey].label }}
            </button>
          </div>
        </div>

        <!-- State -->
        <div class="playground-section">
          <div class="playground-section__label">
            <span>State</span>
            <button
              v-if="pinnedState !== null"
              type="button"
              class="playground-section__reset"
              @click="emit('select-state', null)"
            >
              Locked · Auto
            </button>
            <span v-else class="playground-section__meta">Auto</span>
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
              {{ CHARACTER_STATUS_MAP[stateKey].label }}
            </button>
          </div>
        </div>

        <!-- Animation Intensity -->
        <div class="playground-section">
          <div class="playground-section__label">
            <label for="gramy-intensity-slider">Animation Intensity</label>
            <span class="playground-section__value">
              {{ animationIntensity.toFixed(2) }}×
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
    </Transition>

    <button
      type="button"
      class="playground-toggle"
      :class="{
        'playground-toggle--open': isOpen || pinnedState !== null || pinnedMood !== null,
      }"
      :aria-expanded="isOpen"
      title="Toggle Companion Playground (Alt+P)"
      @click="toggleOpen"
    >
      <svg
        width="15"
        height="15"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.8"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <line x1="4" y1="21" x2="4" y2="14" />
        <line x1="4" y1="10" x2="4" y2="3" />
        <line x1="12" y1="21" x2="12" y2="12" />
        <line x1="12" y1="8" x2="12" y2="3" />
        <line x1="20" y1="21" x2="20" y2="16" />
        <line x1="20" y1="12" x2="20" y2="3" />
        <line x1="2" y1="14" x2="6" y2="14" />
        <line x1="10" y1="8" x2="14" y2="8" />
        <line x1="18" y1="16" x2="22" y2="16" />
      </svg>
      <span class="playground-toggle__text">Playground</span>
    </button>
  </aside>
</template>

<style scoped lang="scss">
.playground-root {
  position: absolute;
  right: 24px;
  bottom: 24px;
  max-width: calc(100% - 48px);
  z-index: 40;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 10px;
  pointer-events: none;

  @include mobile-only {
    right: 14px;
    max-width: calc(100% - 28px);
    bottom: calc(92px + env(safe-area-inset-bottom, 0px));
  }
}

.playground-toggle {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 40px;
  padding: 0 13px;
  @include liquid-glass-interactive($radius-sm);
  color: $color-text-secondary;
  font-size: $font-size-xs;
  font-weight: 500;
  letter-spacing: 0.01em;
  white-space: nowrap;
  cursor: pointer;
  opacity: 0.62;

  &:hover,
  &:focus-visible,
  &--open {
    opacity: 1;
    color: $color-text-primary;
  }

  &:focus-visible {
    @include focus-ring;
  }

  &__text {
    @include mobile-only {
      display: none;
    }
  }

  @include mobile-only {
    padding: 0 11px;
  }
}

.playground-panel {
  pointer-events: auto;
  width: min(332px, 100%);
  max-height: min(640px, calc(100dvh - 140px));
  overflow-y: auto;
  padding: 16px;
  @include liquid-glass-elevated($radius-md);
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
    font-size: $font-size-sm;
    font-weight: 600;
    color: $color-text-primary;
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

.playground-close-btn {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  border: 1px solid transparent;
  background: transparent;
  color: $color-text-secondary;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition:
    color $duration-fast $ease-out-expo,
    background-color $duration-fast $ease-out-expo;

  &:hover {
    color: $color-text-primary;
    background-color: var(--control-subtle-hover);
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
  height: 32px;
  padding: 0 6px;
  border-radius: 8px;
  border: 1px solid $color-border-subtle;
  background-color: var(--control-subtle-bg);
  color: $color-text-secondary;
  font-size: 0.72rem;
  font-weight: 500;
  white-space: nowrap;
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

.playground-panel-enter-active,
.playground-panel-leave-active {
  transition:
    opacity 200ms $ease-out-expo,
    transform 220ms $ease-out-expo;
}

.playground-panel-enter-from,
.playground-panel-leave-to {
  opacity: 0;
  transform: translate3d(0, 8px, 0) scale(0.97);
}

@include reduced-motion {
  .playground-panel-enter-active,
  .playground-panel-leave-active {
    transition: opacity 140ms linear;
  }

  .playground-panel-enter-from,
  .playground-panel-leave-to {
    transform: none;
  }
}
</style>
