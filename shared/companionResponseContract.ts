/**
 * Shared Structured AI Response Contract & Runtime Validator
 *
 * Single source of truth used by BOTH backend (server AI providers) and frontend
 * (Companion Intelligence responseParser). Zero Vue, DOM, or Node-only imports.
 */

import { normalizeOutgoingMessage } from './messageText.ts';

export const SUPPORTED_COMPANION_EMOTIONS = [
  'neutral',
  'happy',
  'excited',
  'surprised',
  'curious',
  'confused',
  'shy',
  'sad',
  'uncomfortable',
  'annoyed',
  'upset',
] as const;

export type CompanionEmotion = (typeof SUPPORTED_COMPANION_EMOTIONS)[number];

export const CONVERSATIONAL_INTENT_CATEGORIES = [
  'greeting',
  'follow_up',
  'answering',
  'asking_question',
  'comforting',
  'joking',
  'reacting',
  'ending_conversation',
  'other',
] as const;

export type ConversationalIntentCategory =
  (typeof CONVERSATIONAL_INTENT_CATEGORIES)[number];

export interface StructuredEmotionalIntent {
  /** Canonical Character Engine emotion identifier */
  emotion?: CompanionEmotion;
  /** Backward-compatible alias mirrored with emotion */
  mood?: CompanionEmotion;
  /** Bounded proposed intensity (0..1) */
  intensity?: number;
  /** Optional short explanation */
  reason?: string;
}

export interface StructuredConversationalIntent {
  type: ConversationalIntentCategory;
  reason?: string;
}

export interface NormalizedCompanionResponse {
  message: string;
  emotionalIntent?: StructuredEmotionalIntent;
  conversationalIntent?: StructuredConversationalIntent;
}

export type ContractValidationStatus = 'valid' | 'sanitized';

export interface CompanionResponseValidationSuccess {
  ok: true;
  response: NormalizedCompanionResponse;
  validationStatus: ContractValidationStatus;
  validationNotes: string[];
}

export interface CompanionResponseValidationFailure {
  ok: false;
  errorCode: 'EMPTY_RESPONSE' | 'INVALID_RESPONSE';
  message: string;
  notes: string[];
}

export type CompanionResponseValidationResult =
  | CompanionResponseValidationSuccess
  | CompanionResponseValidationFailure;

const VALID_EMOTION_SET = new Set<string>(SUPPORTED_COMPANION_EMOTIONS);
const VALID_CONVERSATIONAL_INTENT_SET = new Set<string>(CONVERSATIONAL_INTENT_CATEGORIES);

/**
 * Explicit controlled mapping from natural LLM emotion synonyms onto Character Engine moods.
 * Any label outside SUPPORTED_COMPANION_EMOTIONS and this map is safely ignored.
 */
const EMOTION_ALIAS_MAP: Record<string, CompanionEmotion> = {
  concerned: 'sad',
  empathetic: 'neutral',
  calm: 'neutral',
  relaxed: 'neutral',
  warm: 'happy',
  cheerful: 'happy',
  delighted: 'happy',
  grateful: 'happy',
  pleased: 'happy',
  playful: 'excited',
  enthusiastic: 'excited',
  intrigued: 'curious',
  inquisitive: 'curious',
  interested: 'curious',
  puzzled: 'confused',
  uncertain: 'confused',
  bashful: 'shy',
  flattered: 'shy',
  uneasy: 'uncomfortable',
  cautious: 'uncomfortable',
  awkward: 'uncomfortable',
  irritated: 'annoyed',
  frustrated: 'annoyed',
  hurt: 'upset',
  distressed: 'upset',
};

/**
 * Backward-compatible mapping from v1 conversationalIntent labels and close synonyms
 * onto the canonical v2 ConversationalIntentCategory union.
 */
const CONVERSATIONAL_INTENT_ALIAS_MAP: Record<string, ConversationalIntentCategory> = {
  answer: 'answering',
  question: 'asking_question',
  support: 'comforting',
  supportive: 'comforting',
  empathy: 'comforting',
  joke: 'joking',
  humor: 'joking',
  reaction: 'reacting',
  suggestion: 'follow_up',
  followup: 'follow_up',
  follow_up: 'follow_up',
  farewell: 'ending_conversation',
  goodbye: 'ending_conversation',
  greet: 'greeting',
  casual: 'other',
};

const FORBIDDEN_COMMAND_KEYS = [
  'animation',
  'animations',
  'command',
  'commands',
  'execute',
  'action',
  'actions',
  'state',
  'setState',
  'forceMood',
  'toolCalls',
  'thought',
  'reasoning',
  'internalReasoning',
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function stripMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

/**
 * Attempts safe recovery of a JSON-quoted "message" field when an upstream model returns
 * truncated/malformed JSON whose trailing metadata got cut off.
 */
function tryRecoverMessageFromMalformedJson(candidate: string): string | null {
  const match = candidate.match(/"message"\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (!match) {
    return null;
  }
  try {
    const unescaped = JSON.parse(`"${match[1]}"`) as unknown;
    if (typeof unescaped === 'string') {
      const normalized = normalizeOutgoingMessage(unescaped);
      if (normalized.length > 0) {
        return normalized;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Ensures the user-facing message text does not accidentally embed a raw JSON wrapper
 * or internal metadata blocks, while strictly preserving internal line breaks,
 * consecutive blank lines, paragraph spacing, and indentation.
 */
function sanitizeMessageText(rawMessage: string, notes: string[]): string {
  let cleaned = normalizeOutgoingMessage(rawMessage);

  // If the model nested a JSON payload inside "message", safely unwrap its inner message
  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    try {
      const nested = JSON.parse(cleaned) as unknown;
      if (
        typeof nested === 'object' &&
        nested !== null &&
        !Array.isArray(nested) &&
        typeof (nested as Record<string, unknown>).message === 'string'
      ) {
        cleaned = normalizeOutgoingMessage(String((nested as Record<string, unknown>).message));
        notes.push('Unwrapped nested JSON inside message field');
      }
    } catch {
      // Leave cleaned text for downstream check
    }
  }

  if (cleaned.length > 1200) {
    cleaned = cleaned.slice(0, 1200).trimEnd();
    notes.push('Truncated oversized message to 1200 characters');
  }
  return cleaned;
}

function normalizeEmotionLabel(raw: unknown, notes: string[]): CompanionEmotion | undefined {
  if (raw === undefined || raw === null || raw === '') {
    return undefined;
  }
  if (typeof raw !== 'string') {
    notes.push('Ignored non-string emotionalIntent.emotion');
    return undefined;
  }
  const normalized = raw.trim().toLowerCase().replace(/\s+/g, '_');
  if (VALID_EMOTION_SET.has(normalized)) {
    return normalized as CompanionEmotion;
  }
  if (normalized in EMOTION_ALIAS_MAP) {
    const mapped = EMOTION_ALIAS_MAP[normalized];
    notes.push(`Mapped proposed emotion "${raw}" → "${mapped}"`);
    return mapped;
  }
  notes.push(`Ignored unsupported emotion "${raw}"`);
  return undefined;
}

function normalizeConversationalIntent(
  raw: unknown,
  notes: string[],
): StructuredConversationalIntent | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }

  let rawType: unknown;
  let rawReason: unknown;

  if (typeof raw === 'string') {
    rawType = raw;
  } else if (typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    rawType = obj.type;
    rawReason = obj.reason;
  } else {
    notes.push('Ignored malformed conversationalIntent block');
    return undefined;
  }

  if (typeof rawType !== 'string' || !rawType.trim()) {
    notes.push('Ignored conversationalIntent with missing type');
    return undefined;
  }

  const normalizedKey = rawType.trim().toLowerCase().replace(/[\s-]+/g, '_');
  let resolvedType: ConversationalIntentCategory;

  if (VALID_CONVERSATIONAL_INTENT_SET.has(normalizedKey)) {
    resolvedType = normalizedKey as ConversationalIntentCategory;
  } else if (normalizedKey in CONVERSATIONAL_INTENT_ALIAS_MAP) {
    resolvedType = CONVERSATIONAL_INTENT_ALIAS_MAP[normalizedKey];
    if (normalizedKey !== resolvedType) {
      notes.push(`Mapped conversationalIntent "${rawType}" → "${resolvedType}"`);
    }
  } else {
    resolvedType = 'other';
    notes.push(`Mapped unknown conversationalIntent "${rawType}" → "other"`);
  }

  let reason: string | undefined;
  if (typeof rawReason === 'string' && rawReason.trim().length > 0) {
    reason = rawReason.trim().replace(/\s+/g, ' ').slice(0, 140);
  } else if (rawReason !== undefined && rawReason !== null && rawReason !== '') {
    notes.push('Ignored non-string conversationalIntent.reason');
  }

  return {
    type: resolvedType,
    ...(reason ? { reason } : {}),
  };
}

/**
 * Runtime parser, sanitizer, and validator for Companion AI responses.
 * - Validates required user-facing message (rejects empty/missing/raw-JSON-only payloads).
 * - Preserves valid message even when optional emotionalIntent or conversationalIntent is invalid.
 * - Rejects or ignores unsupported emotions, out-of-range intensities, and forbidden command keys.
 */
export function validateAndNormalizeCompanionResponse(
  raw: unknown,
): CompanionResponseValidationResult {
  const notes: string[] = [];

  if (raw === null || raw === undefined) {
    return {
      ok: false,
      errorCode: 'EMPTY_RESPONSE',
      message: 'Provider returned an empty response.',
      notes,
    };
  }

  let parsed: unknown = raw;

  if (typeof raw === 'string') {
    const candidate = stripMarkdownFences(raw);
    if (!candidate) {
      return {
        ok: false,
        errorCode: 'EMPTY_RESPONSE',
        message: 'Provider returned an empty response.',
        notes,
      };
    }

    if (candidate.startsWith('{') || candidate.startsWith('[')) {
      try {
        parsed = JSON.parse(candidate);
      } catch {
        // Attempt to preserve a valid message if only trailing optional metadata was truncated
        const recovered = tryRecoverMessageFromMalformedJson(candidate);
        if (recovered) {
          notes.push('Recovered message from malformed JSON response; discarded invalid metadata');
          parsed = { message: recovered };
        } else {
          return {
            ok: false,
            errorCode: 'INVALID_RESPONSE',
            message: 'Provider returned malformed JSON output.',
            notes,
          };
        }
      }
    } else if (
      /^<!doctype\s+html\b|^<html\b/i.test(candidate) ||
      (/<head\b[\s\S]*<\/head>/i.test(candidate) && /<body\b/i.test(candidate)) ||
      (/<title\b[^>]*>[\s\S]*<\/title>/i.test(candidate) && /<(?:html|head|body|div|script)\b/i.test(candidate))
    ) {
      return {
        ok: false,
        errorCode: 'INVALID_RESPONSE',
        message: 'Received an HTML document instead of a valid companion response.',
        notes: ['Rejected HTML document payload'],
      };
    } else {
      // Plain text fallback wrapped cleanly into contract without trusting metadata
      notes.push('Wrapped plain-text provider output into structured contract');
      parsed = { message: candidate };
    }
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return {
      ok: false,
      errorCode: 'INVALID_RESPONSE',
      message: 'Provider response did not match the expected object contract.',
      notes,
    };
  }

  const record = parsed as Record<string, unknown>;

  for (const forbidden of FORBIDDEN_COMMAND_KEYS) {
    if (forbidden in record && record[forbidden] !== undefined) {
      notes.push(`Blocked unauthorized model field "${forbidden}"`);
    }
  }

  if (typeof record.message !== 'string') {
    return {
      ok: false,
      errorCode: 'INVALID_RESPONSE',
      message: 'Provider response is missing a valid text message.',
      notes,
    };
  }

  const cleanedMessage = sanitizeMessageText(record.message, notes);
  if (!cleanedMessage) {
    return {
      ok: false,
      errorCode: 'EMPTY_RESPONSE',
      message: 'Provider returned a blank message.',
      notes,
    };
  }

  // Validate optional emotionalIntent (supports canonical "emotion" and backward-compatible "mood")
  let emotionalIntent: StructuredEmotionalIntent | undefined;
  if (record.emotionalIntent !== undefined && record.emotionalIntent !== null) {
    if (typeof record.emotionalIntent === 'object' && !Array.isArray(record.emotionalIntent)) {
      const intentObj = record.emotionalIntent as Record<string, unknown>;
      const rawEmotion = intentObj.emotion !== undefined ? intentObj.emotion : intentObj.mood;
      const emotion = normalizeEmotionLabel(rawEmotion, notes);

      let intensity: number | undefined;
      if (typeof intentObj.intensity === 'number' && Number.isFinite(intentObj.intensity)) {
        const clamped = clamp(intentObj.intensity, 0, 1);
        if (clamped !== intentObj.intensity) {
          notes.push(`Clamped emotionalIntent.intensity (${intentObj.intensity}) to 0..1`);
        }
        intensity = Number(clamped.toFixed(2));
      } else if (intentObj.intensity !== undefined && intentObj.intensity !== null) {
        notes.push('Ignored invalid emotionalIntent.intensity');
      }

      const reason =
        typeof intentObj.reason === 'string' && intentObj.reason.trim().length > 0
          ? intentObj.reason.trim().replace(/\s+/g, ' ').slice(0, 140)
          : undefined;

      // Only preserve emotionalIntent when a supported emotion was actually validated
      if (emotion !== undefined) {
        emotionalIntent = {
          emotion,
          mood: emotion,
          ...(intensity !== undefined ? { intensity } : {}),
          ...(reason !== undefined ? { reason } : {}),
        };
      } else if (rawEmotion !== undefined) {
        // Unsupported emotion was already logged in notes; discard intent cleanly while keeping message
      }
    } else {
      notes.push('Ignored malformed emotionalIntent block');
    }
  }

  // Validate optional conversationalIntent
  const conversationalIntent = normalizeConversationalIntent(record.conversationalIntent, notes);

  const response: NormalizedCompanionResponse = {
    message: cleanedMessage,
    ...(emotionalIntent ? { emotionalIntent } : {}),
    ...(conversationalIntent ? { conversationalIntent } : {}),
  };

  return {
    ok: true,
    response,
    validationStatus: notes.length > 0 ? 'sanitized' : 'valid',
    validationNotes: notes,
  };
}
