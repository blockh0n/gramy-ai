import {
  REQUEST_LIMITS,
  type CompanionApiMessage,
  type CompanionApiRequestPayload,
  type CompanionApiUsageDiagnostics,
} from '../../shared/companionApi.ts';
import {
  estimatePreparedConversationTokens,
  estimateTextTokens,
} from '../../shared/contextMonitoring.ts';
import type {
  AggregateTokenUsageSource,
  RequestTokenAccounting,
  TokenUsageMetrics,
} from '../../shared/subscription/subscriptionTypes.ts';
import {
  safeAddNonNegativeIntegers,
  toNonNegativeSafeInteger,
} from '../../shared/subscription/subscriptionUtils.ts';

const DEFAULT_OUTPUT_RESERVATION_TOKENS = 512;

export interface NormalizeRequestUsageInput {
  providerMode: 'mock' | 'real';
  providerUsage?: CompanionApiUsageDiagnostics | null;
  systemPrompt: string;
  messages: readonly CompanionApiMessage[];
  userMessage: string;
  responseText: string;
  additionalInstructionsText?: string | null;
  customCharsPerToken?: number | null;
}

export interface ReservationEstimate {
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
  recommendedReservationTokens: number;
}

function toExactProviderTokenCount(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.min(Number.MAX_SAFE_INTEGER, Math.round(value));
}

function deriveAggregateUsageSource(
  providerRequestsCount: number,
  estimatedRequestsCount: number,
): AggregateTokenUsageSource {
  if (providerRequestsCount > 0 && estimatedRequestsCount > 0) {
    return 'mixed';
  }
  if (providerRequestsCount > 0) {
    return 'provider';
  }
  if (estimatedRequestsCount > 0) {
    return 'estimated';
  }
  return 'none';
}

/**
 * UsageService
 *
 * Centralizes token accounting and conservative pre-flight quota estimation:
 * - Always prefers provider-reported input/output token usage when available.
 * - Falls back to transparent local estimation (reusing shared multilingual estimators)
 *   when a provider omits usage metadata or runs in mock mode, marking estimated usage
 *   explicitly so it is never confused with exact provider usage.
 * - Never makes extra LLM calls for token counting.
 */
export class UsageService {
  /**
   * Estimates a conservative, bounded quota reservation for an incoming request
   * using request text and generation config rather than reserving the entire model context window.
   *
   * Limitation: Exact provider tokenization and final assistant output length cannot be known
   * before inference completes. This estimate reserves projected input + bounded output tokens,
   * and final actual/estimated usage is reconciled on completion.
   */
  estimateReservation(payload: CompanionApiRequestPayload): ReservationEstimate {
    const systemTokens = estimateTextTokens(payload.systemPrompt);
    const conversationTokens = estimatePreparedConversationTokens(
      payload.messages,
      payload.userMessage,
    );
    const estimatedInputTokens = Math.max(
      1,
      safeAddNonNegativeIntegers(systemTokens, conversationTokens),
    );

    const requestedMaxOutput =
      typeof payload.options?.maxOutputTokens === 'number' &&
      Number.isFinite(payload.options.maxOutputTokens)
        ? Math.min(
            REQUEST_LIMITS.maxOutputTokens,
            Math.max(REQUEST_LIMITS.minOutputTokens, Math.round(payload.options.maxOutputTokens)),
          )
        : DEFAULT_OUTPUT_RESERVATION_TOKENS;

    // Conservative reservation: estimated input + requested output cap (never entire context window)
    const recommendedReservationTokens = Math.max(
      1,
      safeAddNonNegativeIntegers(estimatedInputTokens, requestedMaxOutput),
    );

    return {
      estimatedInputTokens,
      estimatedOutputTokens: requestedMaxOutput,
      recommendedReservationTokens,
    };
  }

  /**
   * Normalizes completed generation token accounting into a provider-agnostic record.
   * Total consumption is strictly `totalTokens = inputTokens + outputTokens`.
   */
  normalizeRequestTokenUsage(input: NormalizeRequestUsageInput): RequestTokenAccounting {
    const overrides =
      typeof input.customCharsPerToken === 'number' &&
      Number.isFinite(input.customCharsPerToken) &&
      input.customCharsPerToken > 0
        ? { customCharsPerToken: input.customCharsPerToken }
        : undefined;

    const providerInput =
      input.providerMode === 'mock'
        ? null
        : toExactProviderTokenCount(input.providerUsage?.inputTokens);
    const providerOutput =
      input.providerMode === 'mock'
        ? null
        : toExactProviderTokenCount(input.providerUsage?.outputTokens);

    // Exact provider-reported usage available for both input and output
    if (providerInput !== null && providerOutput !== null) {
      const totalTokens = safeAddNonNegativeIntegers(providerInput, providerOutput);
      return {
        inputTokens: providerInput,
        outputTokens: providerOutput,
        totalTokens,
        source: 'provider',
        estimatedFallbackReason: null,
      };
    }

    // Local estimation fallback (clearly flagged as 'estimated', never presented as exact provider usage)
    const estimatedInput = safeAddNonNegativeIntegers(
      safeAddNonNegativeIntegers(
        estimateTextTokens(input.systemPrompt, overrides),
        estimateTextTokens(input.additionalInstructionsText ?? '', overrides),
      ),
      estimatePreparedConversationTokens(input.messages, input.userMessage, overrides),
    );
    const estimatedOutput = Math.max(1, estimateTextTokens(input.responseText, overrides));

    const finalInput = providerInput !== null ? providerInput : Math.max(1, estimatedInput);
    const finalOutput = providerOutput !== null ? providerOutput : estimatedOutput;
    const totalTokens = safeAddNonNegativeIntegers(finalInput, finalOutput);

    let estimatedFallbackReason: string;
    if (input.providerMode === 'mock') {
      estimatedFallbackReason = 'Local estimation used for development mock provider.';
    } else if (providerInput === null && providerOutput === null) {
      estimatedFallbackReason = 'Provider did not report token usage; local estimation applied.';
    } else if (providerInput === null) {
      estimatedFallbackReason =
        'Provider omitted input token usage; local estimation applied for missing metric.';
    } else {
      estimatedFallbackReason =
        'Provider omitted output token usage; local estimation applied for missing metric.';
    }

    return {
      inputTokens: finalInput,
      outputTokens: finalOutput,
      totalTokens,
      source: 'estimated',
      estimatedFallbackReason,
    };
  }

  /**
   * Accumulates a single completed request's normalized token accounting onto session metrics
   * using safe non-negative integer arithmetic.
   */
  applyCompletedRequestUsage(
    current: TokenUsageMetrics,
    accounting: RequestTokenAccounting,
    nowIso = new Date().toISOString(),
  ): TokenUsageMetrics {
    const inputDelta = toNonNegativeSafeInteger(accounting.inputTokens);
    const outputDelta = toNonNegativeSafeInteger(accounting.outputTokens);
    const totalDelta = safeAddNonNegativeIntegers(inputDelta, outputDelta);

    const isProviderReported = accounting.source === 'provider';
    const nextProviderRequests =
      current.providerRequestsCount + (isProviderReported ? 1 : 0);
    const nextEstimatedRequests =
      current.estimatedRequestsCount + (isProviderReported ? 0 : 1);

    return {
      inputTokens: safeAddNonNegativeIntegers(current.inputTokens, inputDelta),
      outputTokens: safeAddNonNegativeIntegers(current.outputTokens, outputDelta),
      totalTokens: safeAddNonNegativeIntegers(current.totalTokens, totalDelta),
      providerReportedTokens: isProviderReported
        ? safeAddNonNegativeIntegers(current.providerReportedTokens, totalDelta)
        : current.providerReportedTokens,
      estimatedTokens: isProviderReported
        ? current.estimatedTokens
        : safeAddNonNegativeIntegers(current.estimatedTokens, totalDelta),
      providerRequestsCount: nextProviderRequests,
      estimatedRequestsCount: nextEstimatedRequests,
      completedRequestsCount: safeAddNonNegativeIntegers(current.completedRequestsCount, 1),
      usageSource: deriveAggregateUsageSource(nextProviderRequests, nextEstimatedRequests),
      lastRequestSource: accounting.source,
      updatedAt: nowIso,
    };
  }
}
