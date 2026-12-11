import { ALL_CHARACTER_MOODS, type CharacterMood } from '@/types/character';
import {
  CompanionAIError,
  type ConversationalIntentType,
  type ProposedEmotionalIntent,
  type ValidatedCompanionAIResponse,
} from '@/types/intelligence';

const VALID_MOOD_SET = new Set<string>(ALL_CHARACTER_MOODS);

const VALID_CONVERSATIONAL_INTENTS = new Set<ConversationalIntentType>([
  'answer',
  'question',
  'support',
  'joke',
  'reaction',
  'suggestion',
]);

/**
 * Controlled synonym mapping from natural LLM emotion labels onto existing CharacterMood values.
 * Unknown or unauthorized labels are rejected rather than introducing duplicate moods.
 */
const MOOD_ALIAS_MAP: Record<string, CharacterMood> = {
  concerned: 'sad',
  empathetic: 'neutral',
  calm: 'neutral',
  warm: 'happy',
  cheerful: 'happy',
  delighted: 'happy',
  playful: 'excited',
  intrigued: 'curious',
  inquisitive: 'curious',
  puzzled: 'confused',
  bashful: 'shy',
  uneasy: 'uncomfortable',
  cautious: 'uncomfortable',
  irritated: 'annoyed',
  hurt: 'upset',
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
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function tryParseJsonPayload(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new CompanionAIError('EMPTY_RESPONSE', 'Provider returned an empty response.', true);
  }

  // Strip optional markdown ```json ... ``` fences
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  if (candidate.startsWith('{') || candidate.startsWith('[')) {
    try {
      return JSON.parse(candidate);
    } catch (err) {
      throw new CompanionAIError(
        'INVALID_RESPONSE',
        'Provider returned malformed JSON output.',
        true,
        err,
      );
    }
  }

  // Plain text fallback wrapped cleanly into the contract (without trusting any commands)
  return { message: candidate };
}

function normalizeMoodProposal(rawMood: unknown, notes: string[]): CharacterMood | undefined {
  if (rawMood === undefined || rawMood === null || rawMood === '') {
    return undefined;
  }
  if (typeof rawMood !== 'string') {
    notes.push('Ignored non-string emotionalIntent.mood');
    return undefined;
  }
  const normalized = rawMood.trim().toLowerCase();
  if (VALID_MOOD_SET.has(normalized)) {
    return normalized as CharacterMood;
  }
  if (normalized in MOOD_ALIAS_MAP) {
    const mapped = MOOD_ALIAS_MAP[normalized];
    notes.push(`Mapped proposed mood "${rawMood}" → "${mapped}"`);
    return mapped;
  }
  notes.push(`Rejected unknown proposed mood "${rawMood}"`);
  return undefined;
}

/**
 * Validates and normalizes untrusted AI provider output into a strict ValidatedCompanionAIResponse.
 * Rejects malformed payloads, empty messages, unknown moods, and arbitrary animation/state commands.
 */
export function parseAndValidateAIResponse(raw: unknown): ValidatedCompanionAIResponse {
  const notes: string[] = [];

  if (raw === null || raw === undefined) {
    throw new CompanionAIError('EMPTY_RESPONSE', 'Provider returned an empty response.', true);
  }

  const parsed: unknown = typeof raw === 'string' ? tryParseJsonPayload(raw) : raw;

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new CompanionAIError(
      'INVALID_RESPONSE',
      'Provider response did not match the expected object contract.',
      true,
    );
  }

  const record = parsed as Record<string, unknown>;

  // Strip and flag any unauthorized animation/state/action commands
  for (const forbidden of FORBIDDEN_COMMAND_KEYS) {
    if (forbidden in record && record[forbidden] !== undefined) {
      notes.push(`Blocked unauthorized model field "${forbidden}"`);
    }
  }

  const rawMessage = record.message;
  if (typeof rawMessage !== 'string') {
    throw new CompanionAIError(
      'INVALID_RESPONSE',
      'Provider response is missing a valid text message.',
      true,
    );
  }

  const cleanedMessage = rawMessage.replace(/\s+/g, ' ').trim();
  if (!cleanedMessage) {
    throw new CompanionAIError('EMPTY_RESPONSE', 'Provider returned a blank message.', true);
  }

  // Validate optional emotionalIntent proposal
  let emotionalIntent: ProposedEmotionalIntent | null = null;
  if (record.emotionalIntent !== undefined && record.emotionalIntent !== null) {
    if (typeof record.emotionalIntent === 'object' && !Array.isArray(record.emotionalIntent)) {
      const intentObj = record.emotionalIntent as Record<string, unknown>;
      const mood = normalizeMoodProposal(intentObj.mood, notes);
      let intensity: number | undefined;

      if (typeof intentObj.intensity === 'number' && Number.isFinite(intentObj.intensity)) {
        const clamped = clamp(intentObj.intensity, 0, 1);
        if (clamped !== intentObj.intensity) {
          notes.push('Clamped emotionalIntent.intensity to 0..1');
        }
        intensity = clamped;
      } else if (intentObj.intensity !== undefined) {
        notes.push('Ignored invalid emotionalIntent.intensity');
      }

      const reason =
        typeof intentObj.reason === 'string' && intentObj.reason.trim().length > 0
          ? intentObj.reason.trim().slice(0, 120)
          : undefined;

      if (mood !== undefined || reason !== undefined) {
        emotionalIntent = {
          ...(mood !== undefined ? { mood } : {}),
          ...(intensity !== undefined ? { intensity } : {}),
          ...(reason !== undefined ? { reason } : {}),
        };
      }
    } else {
      notes.push('Ignored malformed emotionalIntent block');
    }
  }

  // Validate optional conversationalIntent
  let conversationalIntent: ConversationalIntentType = 'answer';
  if (record.conversationalIntent !== undefined && record.conversationalIntent !== null) {
    let rawType: unknown;
    if (typeof record.conversationalIntent === 'string') {
      rawType = record.conversationalIntent;
    } else if (
      typeof record.conversationalIntent === 'object' &&
      !Array.isArray(record.conversationalIntent)
    ) {
      rawType = (record.conversationalIntent as Record<string, unknown>).type;
    }

    if (
      typeof rawType === 'string' &&
      VALID_CONVERSATIONAL_INTENTS.has(rawType as ConversationalIntentType)
    ) {
      conversationalIntent = rawType as ConversationalIntentType;
    } else if (rawType !== undefined) {
      notes.push(`Defaulted unknown conversationalIntent "${String(rawType)}" → "answer"`);
    }
  }

  return {
    message: cleanedMessage.slice(0, 1200),
    emotionalIntent,
    conversationalIntent,
    validationStatus: notes.length > 0 ? 'sanitized' : 'valid',
    validationNotes: notes,
  };
}
