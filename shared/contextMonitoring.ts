import type {
  AIModelContextCapabilities,
  ContextTokenEstimationMode,
} from './aiModelCatalog.ts';

/**
 * Context Monitoring v1 — Shared Pure TypeScript Subsystem
 *
 * Strictly observational:
 * - Estimates tokens transparently across multilingual text (English, Russian/Cyrillic, CJK, symbols).
 * - Preserves clear separation between provider-reported `'actual'`, locally `'estimated'`,
 *   and `'unavailable'` metrics (never merging estimates into an actual provider total).
 * - Calculates context utilization and explicit overflow state without truncating or mutating prompts.
 * - Never stores raw conversation text, prompts, or credentials in monitoring snapshots.
 */

export type MetricSource = 'actual' | 'estimated' | 'unavailable';

export interface MetricValue {
  value: number | null;
  source: MetricSource;
}

export type ContextConfidenceLevel = 'high' | 'medium' | 'low' | 'unknown';

export type ContextUtilizationStatus =
  | 'normal'
  | 'elevated'
  | 'high'
  | 'critical'
  | 'exceeded'
  | 'unknown';

export interface ContextCompositionMetrics {
  characterIdentity: MetricValue;
  emotionalContext: MetricValue;
  currentConversation: MetricValue;
  userContext: MetricValue;
  additionalInstructions: MetricValue;
  totalEstimatedInputTokens: MetricValue;
}

export interface ContextCapacityMetrics {
  contextWindowTokens: number | null;
  reservedOutputTokens: number | null;
  usableInputTokens: number | null;
  availableInputTokens: number | null;
  utilizationPercent: number | null;
  utilizationStatus: ContextUtilizationStatus;
  exceeded: boolean;
  overflowTokens: number;
}

export interface ContextMonitoringUsage {
  inputTokens: MetricValue;
  outputTokens: MetricValue;
  thinkingTokens: MetricValue;
  totalTokens: MetricValue;
}

export interface ContextMonitoringDiagnostics {
  estimationMode: ContextTokenEstimationMode | 'hybrid';
  confidence: ContextConfidenceLevel;
  requestDurationMs: number | null;
  timestamp: string;
  notes: string[];
}

export interface ContextMonitoringSnapshot {
  requestId: string;
  conversationId: string;
  provider: string;
  providerMode: 'mock' | 'real';
  model: string;
  modelDisplayName?: string | null;
  capabilities: {
    contextWindowTokens: number | null;
    maxOutputTokens: number | null;
    supportsUsageReporting: boolean;
    tokenEstimationMode: ContextTokenEstimationMode;
    capabilitySource: AIModelContextCapabilities['capabilitySource'];
    capabilityNote?: string;
  };
  usage: ContextMonitoringUsage;
  contextComposition: ContextCompositionMetrics;
  capacity: ContextCapacityMetrics;
  diagnostics: ContextMonitoringDiagnostics;
}

export interface TokenEstimationParameters {
  latinCharsPerToken: number;
  cyrillicCharsPerToken: number;
  cjkCharsPerToken: number;
  symbolCharsPerToken: number;
  whitespaceCharsPerToken: number;
  messageFramingTokens: number;
  customCharsPerToken?: number | null;
}

export const DEFAULT_TOKEN_ESTIMATION_PARAMS: Readonly<TokenEstimationParameters> = {
  latinCharsPerToken: 3.8,
  cyrillicCharsPerToken: 2.1,
  cjkCharsPerToken: 1.3,
  symbolCharsPerToken: 2.8,
  whitespaceCharsPerToken: 4.5,
  messageFramingTokens: 4,
  customCharsPerToken: null,
};

export interface CompanionContextLayerBreakdownInput {
  characterIdentityTokens?: number | null;
  emotionalContextTokens?: number | null;
  currentConversationTokens?: number | null;
  userContextTokens?: number | null;
  additionalInstructionsTokens?: number | null;
}

export interface PreparedContextCollectionInput {
  systemPrompt: string;
  messages: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>;
  userMessage: string;
  /** Optional pre-computed layer breakdown from Context Builder (numeric token estimates only). */
  layerBreakdown?: CompanionContextLayerBreakdownInput | null;
  /** Optional provider-appended system instructions/format reminders (measurable overhead). */
  additionalInstructionsText?: string | null;
  /** Optional custom model-specific estimation parameters. */
  estimationParams?: Partial<TokenEstimationParameters>;
}

export interface ProviderReportedUsageInput {
  inputTokens?: number | null;
  outputTokens?: number | null;
  thinkingTokens?: number | null;
  totalTokens?: number | null;
}

export interface ContextMonitoringSnapshotBuildInput {
  requestId: string;
  conversationId: string;
  provider: string;
  providerMode: 'mock' | 'real';
  model: string;
  modelDisplayName?: string | null;
  capabilities: AIModelContextCapabilities;
  contextComposition: ContextCompositionMetrics;
  providerUsage?: ProviderReportedUsageInput | null;
  reservedOutputTokens?: number | null;
  requestDurationMs?: number | null;
  timestamp?: string;
  extraNotes?: readonly string[];
}

export function unavailableMetric(): MetricValue {
  return { value: null, source: 'unavailable' };
}

export function estimatedMetric(value: number): MetricValue {
  return {
    value: Number.isFinite(value) && value >= 0 ? Math.round(value) : 0,
    source: 'estimated',
  };
}

export function actualMetric(value: number): MetricValue {
  return {
    value: Number.isFinite(value) && value >= 0 ? Math.round(value) : 0,
    source: 'actual',
  };
}

function toValidNonNegativeInt(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.round(value);
}

/**
 * Estimates tokens for an arbitrary UTF-16 string using script-aware weighting:
 * - English / Latin characters average ~3.8 chars/token
 * - Russian / Cyrillic characters tokenize more densely (~2.1 chars/token in typical BPE vocabularies)
 * - CJK & emoji astral pairs (~1.3 chars/token)
 * - JSON / punctuation symbols (~2.8 chars/token)
 *
 * Clearly approximate: never intended as an exact tokenizer replacement.
 */
export function estimateTextTokens(
  text: string | null | undefined,
  overrides?: Partial<TokenEstimationParameters>,
): number {
  if (typeof text !== 'string') {
    return 0;
  }
  const trimmed = text.trim();
  if (!trimmed) {
    return 0;
  }

  const params: TokenEstimationParameters = {
    ...DEFAULT_TOKEN_ESTIMATION_PARAMS,
    ...(overrides ?? {}),
  };

  let scale = 1;
  if (
    typeof params.customCharsPerToken === 'number' &&
    Number.isFinite(params.customCharsPerToken) &&
    params.customCharsPerToken > 0
  ) {
    scale = DEFAULT_TOKEN_ESTIMATION_PARAMS.latinCharsPerToken / params.customCharsPerToken;
  }

  let cyrillicCount = 0;
  let cjkOrEmojiCount = 0;
  let symbolCount = 0;
  let whitespaceCount = 0;
  let latinOrDigitCount = 0;

  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);

    // Handle UTF-16 surrogate pairs (emoji / supplemental symbols) as single CJK/emoji unit
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < trimmed.length) {
      const next = trimmed.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        cjkOrEmojiCount += 1;
        i += 1;
        continue;
      }
    }

    if (code <= 0x20 || code === 0x00a0) {
      whitespaceCount += 1;
    } else if (code >= 0x0400 && code <= 0x04ff) {
      cyrillicCount += 1;
    } else if (
      (code >= 0x3000 && code <= 0x30ff) ||
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      cjkOrEmojiCount += 1;
    } else if (
      (code >= 0x30 && code <= 0x39) ||
      (code >= 0x41 && code <= 0x5a) ||
      (code >= 0x61 && code <= 0x7a) ||
      (code >= 0x00c0 && code <= 0x024f)
    ) {
      latinOrDigitCount += 1;
    } else {
      symbolCount += 1;
    }
  }

  const rawTokens =
    (latinOrDigitCount / Math.max(0.5, params.latinCharsPerToken) +
      cyrillicCount / Math.max(0.5, params.cyrillicCharsPerToken) +
      cjkOrEmojiCount / Math.max(0.3, params.cjkCharsPerToken) +
      symbolCount / Math.max(0.5, params.symbolCharsPerToken) +
      whitespaceCount / Math.max(1, params.whitespaceCharsPerToken)) *
    scale;

  return Math.max(1, Math.ceil(rawTokens));
}

/**
 * Estimates tokens for the prepared Layer 3 conversation slice plus the active user turn,
 * mirroring how providers deduplicate trailing user turns when assembling API messages.
 */
export function estimatePreparedConversationTokens(
  messages: ReadonlyArray<{ role: 'user' | 'assistant'; content: string }>,
  userMessage: string,
  overrides?: Partial<TokenEstimationParameters>,
): number {
  const framing = Math.max(
    0,
    overrides?.messageFramingTokens ?? DEFAULT_TOKEN_ESTIMATION_PARAMS.messageFramingTokens,
  );
  let total = 0;

  for (const msg of messages) {
    const content = msg.content.trim();
    if (!content) {
      continue;
    }
    total += estimateTextTokens(content, overrides) + framing;
  }

  const trimmedUserMsg = userMessage.trim();
  const last = messages[messages.length - 1];
  const lastContent = last?.content.trim();
  if (trimmedUserMsg && (!last || last.role !== 'user' || lastContent !== trimmedUserMsg)) {
    total += estimateTextTokens(trimmedUserMsg, overrides) + framing;
  }

  return total;
}

const LAYER_1_MARKER = '[Layer 1 — Character Identity';
const LAYER_2_MARKER = '[Layer 2 — Current Emotional Context';
const LAYER_4_MARKER = '[Layer 4 — User Context]';

/**
 * Extracts individual layer segments from a compiled 4-layer systemPrompt when explicit
 * Context Builder metrics were not supplied (e.g., direct API callers or tests).
 */
export function extractPromptLayerSegments(systemPrompt: string): {
  characterIdentityText: string;
  emotionalContextText: string;
  userContextText: string;
  unstructuredText: string;
} {
  const trimmed = systemPrompt.trim();
  if (!trimmed) {
    return {
      characterIdentityText: '',
      emotionalContextText: '',
      userContextText: '',
      unstructuredText: '',
    };
  }

  const idx1 = trimmed.indexOf(LAYER_1_MARKER);
  const idx2 = trimmed.indexOf(LAYER_2_MARKER);
  const idx4 = trimmed.indexOf(LAYER_4_MARKER);

  if (idx1 === -1 && idx2 === -1 && idx4 === -1) {
    return {
      characterIdentityText: '',
      emotionalContextText: '',
      userContextText: '',
      unstructuredText: trimmed,
    };
  }

  const markers: Array<{ key: 'identity' | 'emotion' | 'user'; index: number }> = [];
  if (idx1 !== -1) markers.push({ key: 'identity', index: idx1 });
  if (idx2 !== -1) markers.push({ key: 'emotion', index: idx2 });
  if (idx4 !== -1) markers.push({ key: 'user', index: idx4 });
  markers.sort((a, b) => a.index - b.index);

  let characterIdentityText = '';
  let emotionalContextText = '';
  let userContextText = '';
  const leadingPrefix = markers[0].index > 0 ? trimmed.slice(0, markers[0].index).trim() : '';

  for (let i = 0; i < markers.length; i += 1) {
    const current = markers[i];
    const nextIndex = i + 1 < markers.length ? markers[i + 1].index : trimmed.length;
    const segment = trimmed.slice(current.index, nextIndex).trim();
    if (current.key === 'identity') {
      characterIdentityText = segment;
    } else if (current.key === 'emotion') {
      emotionalContextText = segment;
    } else {
      userContextText = segment;
    }
  }

  return {
    characterIdentityText,
    emotionalContextText,
    userContextText,
    unstructuredText: leadingPrefix,
  };
}

/**
 * Collects per-layer context composition metrics strictly from the prepared request payload
 * and optional provider-specific prompt overhead without storing raw prompt text.
 */
export function collectPreparedContextComposition(
  input: PreparedContextCollectionInput,
): ContextCompositionMetrics {
  const params = input.estimationParams;
  const breakdown = input.layerBreakdown;
  const extracted = extractPromptLayerSegments(input.systemPrompt);

  const identityTokens = toValidNonNegativeInt(breakdown?.characterIdentityTokens);
  const emotionalTokens = toValidNonNegativeInt(breakdown?.emotionalContextTokens);
  const conversationTokens = toValidNonNegativeInt(breakdown?.currentConversationTokens);
  const userTokens = toValidNonNegativeInt(breakdown?.userContextTokens);
  const breakdownAdditionalTokens = toValidNonNegativeInt(
    breakdown?.additionalInstructionsTokens,
  );

  const characterIdentity: MetricValue =
    identityTokens !== null
      ? estimatedMetric(identityTokens)
      : extracted.characterIdentityText
        ? estimatedMetric(estimateTextTokens(extracted.characterIdentityText, params))
        : unavailableMetric();

  const emotionalContext: MetricValue =
    emotionalTokens !== null
      ? estimatedMetric(emotionalTokens)
      : extracted.emotionalContextText
        ? estimatedMetric(estimateTextTokens(extracted.emotionalContextText, params))
        : unavailableMetric();

  const currentConversation: MetricValue =
    conversationTokens !== null
      ? estimatedMetric(conversationTokens)
      : estimatedMetric(
          estimatePreparedConversationTokens(input.messages, input.userMessage, params),
        );

  const userContext: MetricValue =
    userTokens !== null
      ? estimatedMetric(userTokens)
      : extracted.userContextText
        ? estimatedMetric(estimateTextTokens(extracted.userContextText, params))
        : unavailableMetric();

  const providerAddedText = input.additionalInstructionsText;
  const combinedAdditionalText = [extracted.unstructuredText, providerAddedText ?? '']
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n\n');

  let additionalInstructions: MetricValue;
  if (breakdownAdditionalTokens !== null) {
    const providerOverhead = providerAddedText ? estimateTextTokens(providerAddedText, params) : 0;
    additionalInstructions = estimatedMetric(breakdownAdditionalTokens + providerOverhead);
  } else if (combinedAdditionalText.length > 0) {
    additionalInstructions = estimatedMetric(estimateTextTokens(combinedAdditionalText, params));
  } else if (providerAddedText === '') {
    // Explicitly verified zero provider-specific prompt additions
    additionalInstructions = estimatedMetric(0);
  } else {
    additionalInstructions = unavailableMetric();
  }

  const numericComponents = [
    characterIdentity,
    emotionalContext,
    currentConversation,
    userContext,
    additionalInstructions,
  ].filter((m) => m.value !== null && m.source !== 'unavailable');

  const totalEstimatedInputTokens: MetricValue =
    numericComponents.length > 0
      ? estimatedMetric(
          numericComponents.reduce((sum, item) => sum + (item.value ?? 0), 0),
        )
      : unavailableMetric();

  return {
    characterIdentity,
    emotionalContext,
    currentConversation,
    userContext,
    additionalInstructions,
    totalEstimatedInputTokens,
  };
}

/**
 * Calculates usable capacity, remaining input tokens, utilization %, and explicit overflow state.
 *
 * - Never fabricates a percentage if contextWindowTokens or inputTokens is unknown.
 * - Never silently clamps utilization above 100%; exposes `exceeded: true` and `overflowTokens`.
 * - Safely handles `reservedOutputTokens >= contextWindowTokens` without dividing by zero.
 */
export function calculateContextCapacity(params: {
  contextWindowTokens: number | null;
  inputTokens: number | null;
  reservedOutputTokens: number | null;
}): ContextCapacityMetrics {
  const windowTokens =
    typeof params.contextWindowTokens === 'number' &&
    Number.isFinite(params.contextWindowTokens) &&
    params.contextWindowTokens > 0
      ? Math.round(params.contextWindowTokens)
      : null;

  const reserved = toValidNonNegativeInt(params.reservedOutputTokens);
  const input = toValidNonNegativeInt(params.inputTokens);

  if (windowTokens === null) {
    return {
      contextWindowTokens: null,
      reservedOutputTokens: reserved,
      usableInputTokens: null,
      availableInputTokens: null,
      utilizationPercent: null,
      utilizationStatus: 'unknown',
      exceeded: false,
      overflowTokens: 0,
    };
  }

  const effectiveReserved = reserved ?? 0;
  const usable = windowTokens - effectiveReserved;

  if (usable <= 0) {
    return {
      contextWindowTokens: windowTokens,
      reservedOutputTokens: reserved,
      usableInputTokens: 0,
      availableInputTokens: 0,
      utilizationPercent: null,
      utilizationStatus: 'exceeded',
      exceeded: true,
      overflowTokens: Math.max(0, (input ?? 0) + Math.abs(usable)),
    };
  }

  if (input === null) {
    return {
      contextWindowTokens: windowTokens,
      reservedOutputTokens: reserved,
      usableInputTokens: usable,
      availableInputTokens: null,
      utilizationPercent: null,
      utilizationStatus: 'unknown',
      exceeded: false,
      overflowTokens: 0,
    };
  }

  const utilizationPercent = Math.round(((input / usable) * 100) * 100) / 100;
  const exceeded = input > usable;
  const overflowTokens = exceeded ? input - usable : 0;
  const availableInputTokens = Math.max(0, usable - input);

  let utilizationStatus: ContextUtilizationStatus;
  if (exceeded) {
    utilizationStatus = 'exceeded';
  } else if (utilizationPercent >= 90) {
    utilizationStatus = 'critical';
  } else if (utilizationPercent >= 80) {
    utilizationStatus = 'high';
  } else if (utilizationPercent >= 70) {
    utilizationStatus = 'elevated';
  } else {
    utilizationStatus = 'normal';
  }

  return {
    contextWindowTokens: windowTokens,
    reservedOutputTokens: reserved,
    usableInputTokens: usable,
    availableInputTokens,
    utilizationPercent,
    utilizationStatus,
    exceeded,
    overflowTokens,
  };
}

function resolveUsageMetric(
  rawValue: number | null | undefined,
  isMock: boolean,
): MetricValue {
  if (isMock) {
    return unavailableMetric();
  }
  const clean = toValidNonNegativeInt(rawValue);
  return clean !== null ? actualMetric(clean) : unavailableMetric();
}

export function buildContextMonitoringSnapshot(
  input: ContextMonitoringSnapshotBuildInput,
): ContextMonitoringSnapshot {
  const isMock = input.providerMode === 'mock' || input.provider === 'mock';

  const usage: ContextMonitoringUsage = {
    inputTokens: resolveUsageMetric(input.providerUsage?.inputTokens, isMock),
    outputTokens: resolveUsageMetric(input.providerUsage?.outputTokens, isMock),
    thinkingTokens: resolveUsageMetric(input.providerUsage?.thinkingTokens, isMock),
    totalTokens: resolveUsageMetric(input.providerUsage?.totalTokens, isMock),
  };

  // Authoritative input tokens: provider actual total takes precedence, never adding local estimates onto actual usage.
  const authoritativeInputTokens =
    usage.inputTokens.source === 'actual' && usage.inputTokens.value !== null
      ? usage.inputTokens.value
      : input.contextComposition.totalEstimatedInputTokens.source === 'estimated'
        ? input.contextComposition.totalEstimatedInputTokens.value
        : null;

  const reservedOutputTokens = toValidNonNegativeInt(input.reservedOutputTokens);
  const capacity = calculateContextCapacity({
    contextWindowTokens: input.capabilities.contextWindowTokens,
    inputTokens: authoritativeInputTokens,
    reservedOutputTokens,
  });

  const hasActualInput = usage.inputTokens.source === 'actual' && usage.inputTokens.value !== null;
  const hasEstimatedInput =
    input.contextComposition.totalEstimatedInputTokens.source === 'estimated' &&
    input.contextComposition.totalEstimatedInputTokens.value !== null;

  let estimationMode: ContextTokenEstimationMode | 'hybrid';
  if (hasActualInput && hasEstimatedInput) {
    estimationMode = 'hybrid';
  } else if (hasActualInput) {
    estimationMode = 'provider';
  } else if (hasEstimatedInput) {
    estimationMode = 'approximate';
  } else {
    estimationMode = 'unavailable';
  }

  let confidence: ContextConfidenceLevel;
  if (isMock || input.capabilities.capabilitySource === 'unknown') {
    confidence = input.capabilities.capabilitySource === 'unknown' ? 'unknown' : 'low';
  } else if (hasActualInput) {
    confidence = input.capabilities.capabilitySource === 'verified' ? 'high' : 'medium';
  } else if (hasEstimatedInput) {
    confidence = input.capabilities.capabilitySource === 'verified' ? 'medium' : 'low';
  } else {
    confidence = 'unknown';
  }

  const notes: string[] = [];
  if (isMock) {
    notes.push(
      'Mock Provider returns simulated responses locally; provider token usage is unavailable and context composition is estimated.',
    );
  } else if (hasActualInput) {
    notes.push(
      'Total input tokens reflect provider-reported usage; individual context layers are locally estimated and may differ from the model tokenizer.',
    );
  } else if (hasEstimatedInput) {
    notes.push(
      'Token counts are approximate local estimates weighted for multilingual text; actual provider tokenization may differ.',
    );
  } else {
    notes.push('Token usage could not be measured for this request.');
  }

  if (input.capabilities.capabilitySource === 'unknown') {
    notes.push(
      'Model context window capacity is unverified/unknown; utilization percentage is omitted.',
    );
  } else if (capacity.exceeded) {
    notes.push(
      `Prepared context exceeds usable input budget by ${capacity.overflowTokens.toLocaleString()} tokens.`,
    );
  }

  if (input.extraNotes) {
    for (const note of input.extraNotes) {
      if (note && !notes.includes(note)) {
        notes.push(note);
      }
    }
  }

  return {
    requestId: input.requestId,
    conversationId: input.conversationId,
    provider: input.provider,
    providerMode: isMock ? 'mock' : 'real',
    model: input.model,
    ...(input.modelDisplayName !== undefined
      ? { modelDisplayName: input.modelDisplayName }
      : {}),
    capabilities: {
      contextWindowTokens: input.capabilities.contextWindowTokens,
      maxOutputTokens: input.capabilities.maxOutputTokens,
      supportsUsageReporting: input.capabilities.supportsUsageReporting,
      tokenEstimationMode: input.capabilities.tokenEstimationMode,
      capabilitySource: input.capabilities.capabilitySource,
      ...(input.capabilities.capabilityNote
        ? { capabilityNote: input.capabilities.capabilityNote }
        : {}),
    },
    usage,
    contextComposition: input.contextComposition,
    capacity,
    diagnostics: {
      estimationMode,
      confidence,
      requestDurationMs: toValidNonNegativeInt(input.requestDurationMs),
      timestamp: input.timestamp ?? new Date().toISOString(),
      notes,
    },
  };
}
