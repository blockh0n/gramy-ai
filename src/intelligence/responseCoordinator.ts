import type { CharacterMood, ReactionVariant } from '@/types/character';
import type { ConversationIntent, InteractionOutcome } from '@/types/companion';
import type {
  ConversationalIntentType,
  CoordinatedCharacterPayload,
  ValidatedCompanionAIResponse,
} from '@/types/intelligence';

const POSITIVE_MOODS = new Set<CharacterMood>(['happy', 'excited', 'shy']);
const NEGATIVE_MOODS = new Set<CharacterMood>(['uncomfortable', 'annoyed', 'upset']);

function estimateSpeakingDurationMs(text: string): number {
  return Math.min(6800, Math.max(2200, text.length * 46 + 1000));
}

function deriveEmotionalTone(
  proposedMood: CharacterMood | undefined,
  conversationalIntent: ConversationalIntentType,
): InteractionOutcome {
  if (proposedMood && NEGATIVE_MOODS.has(proposedMood)) {
    return 'negative';
  }
  if (proposedMood && POSITIVE_MOODS.has(proposedMood)) {
    return 'positive';
  }
  if (conversationalIntent === 'joke') {
    return 'positive';
  }
  return 'neutral';
}

function selectPermittedReaction(
  proposedMood: CharacterMood | undefined,
  conversationalIntent: ConversationalIntentType,
  intensity: number,
): ReactionVariant | undefined {
  // Neutral factual answers without emotional intent should NOT trigger exaggerated reactions
  if (!proposedMood && conversationalIntent === 'answer') {
    return undefined;
  }

  if (proposedMood === 'annoyed') {
    return 'annoyed-huff';
  }
  if (proposedMood === 'upset') {
    return 'upset-pout';
  }
  if (proposedMood === 'uncomfortable') {
    return 'boundary-recoil';
  }
  if (proposedMood === 'shy') {
    return 'shy-tuck';
  }
  if (proposedMood === 'surprised') {
    return 'poke-hop';
  }
  if (proposedMood === 'excited') {
    return intensity >= 0.55 ? 'bubbly-bounce' : 'joyful-hop';
  }
  if (proposedMood === 'happy') {
    if (conversationalIntent === 'joke') {
      return 'giggle-squish';
    }
    return intensity >= 0.5 ? 'joyful-hop' : undefined;
  }
  if (proposedMood === 'curious' && conversationalIntent === 'question') {
    return 'curious-wiggle';
  }
  if (conversationalIntent === 'support') {
    return 'gentle-sigh';
  }
  return undefined;
}

/**
 * Maps validated conversational intent onto existing Character Engine ConversationIntent
 * so EmotionalContinuityEngine rules apply seamlessly without duplicate classifications.
 */
export function mapToCharacterConversationIntent(
  conversationalIntent: ConversationalIntentType,
  tone: InteractionOutcome,
): ConversationIntent {
  if (conversationalIntent === 'support') {
    return 'supportive';
  }
  if (conversationalIntent === 'question' || conversationalIntent === 'suggestion') {
    return 'question';
  }
  if (tone === 'positive') {
    return 'positive';
  }
  if (conversationalIntent === 'answer') {
    return 'question';
  }
  return 'casual';
}

export interface CoordinateResponseParams {
  validated: ValidatedCompanionAIResponse;
  originConversationId: string;
  activeConversationId: string | null;
  requestSeq: number;
  latestRequestSeq: number;
  channel: 'text' | 'voice';
}

/**
 * Deterministic Response Coordinator.
 * - Converts validated AI output into a safe Character Engine coordination payload.
 * - Enforces strict conversation isolation & recency policy: stale or background-conversation
 *   responses still save to their originating chat, but NEVER hijack current Character state/mood.
 */
export function buildCoordinatedPayload(
  params: CoordinateResponseParams,
): CoordinatedCharacterPayload {
  const {
    validated,
    originConversationId,
    activeConversationId,
    requestSeq,
    latestRequestSeq,
    channel,
  } = params;

  const proposedMood = validated.emotionalIntent?.mood;
  const emotionalTone = deriveEmotionalTone(proposedMood, validated.conversationalIntent);
  const rawIntensity = validated.emotionalIntent?.intensity;

  const emotionalImpact =
    rawIntensity !== undefined
      ? rawIntensity
      : proposedMood === undefined
        ? 0.08
        : emotionalTone === 'negative'
          ? 0.65
          : emotionalTone === 'positive'
            ? 0.45
            : 0.2;

  const reaction = selectPermittedReaction(
    proposedMood,
    validated.conversationalIntent,
    emotionalImpact,
  );

  let applyToCharacter = true;
  let skipReason: string | undefined;

  if (activeConversationId !== originConversationId) {
    applyToCharacter = false;
    skipReason = 'User switched to another conversation before reply arrived';
  } else if (requestSeq < latestRequestSeq) {
    applyToCharacter = false;
    skipReason = 'Superseded by a newer user request';
  }

  return {
    text: validated.message,
    conversationId: originConversationId,
    channel,
    proposedMood,
    emotionalTone,
    emotionalImpact,
    reaction,
    speakingDurationMs: estimateSpeakingDurationMs(validated.message),
    conversationalIntent: validated.conversationalIntent,
    applyToCharacter,
    skipReason,
  };
}
