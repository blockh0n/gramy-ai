import { validateAndNormalizeCompanionResponse } from '../../shared/companionResponseContract';
import {
  CompanionAIError,
  type ValidatedCompanionAIResponse,
} from '@/types/intelligence';

/**
 * Validates and normalizes untrusted AI provider output into a strict ValidatedCompanionAIResponse
 * by delegating to the single shared contract validator in /shared/companionResponseContract.ts.
 *
 * - Rejects empty messages, malformed unrecoverable payloads, and non-object structures.
 * - Preserves valid messages even when optional metadata is sanitized/ignored.
 * - Strips unauthorized animation/state/reasoning keys and enforces supported emotions.
 */
export function parseAndValidateAIResponse(
  raw: unknown,
  upstreamNotes: readonly string[] = [],
): ValidatedCompanionAIResponse {
  const result = validateAndNormalizeCompanionResponse(raw);

  if (!result.ok) {
    throw new CompanionAIError(result.errorCode, result.message, true);
  }

  const combinedNotes = [...upstreamNotes, ...result.validationNotes];
  const { response } = result;
  const emotionalIntent = response.emotionalIntent ?? null;
  const conversationalIntent = response.conversationalIntent?.type ?? 'answering';

  return {
    message: response.message,
    emotionalIntent,
    conversationalIntent,
    conversationalIntentReason: response.conversationalIntent?.reason,
    normalizedResponse: response,
    validationStatus:
      combinedNotes.length > 0 || result.validationStatus === 'sanitized'
        ? 'sanitized'
        : 'valid',
    validationNotes: combinedNotes,
  };
}
