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
  if (conversationalIntent === 'joking') {
    return 'positive';
  }
  return 'neutral';
}

function selectPermittedReaction(
  proposedMood: CharacterMood | undefined,
  conversationalIntent: ConversationalIntentType,
  intensity: number,
): ReactionVariant | undefined {
  // Neutral factual or casual answers without emotional intent should NOT trigger exaggerated reactions
  if (
    !proposedMood &&
    (conversationalIntent === 'answering' ||
      conversationalIntent === 'other' ||
      conversationalIntent === 'follow_up')
  ) {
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
    if (conversationalIntent === 'joking') {
      return 'giggle-squish';
    }
    return intensity >= 0.5 ? 'joyful-hop' : undefined;
  }
  if (
    proposedMood === 'curious' &&
    (conversationalIntent === 'asking_question' || conversationalIntent === 'follow_up')
  ) {
    return 'curious-wiggle';
  }
  if (conversationalIntent === 'comforting') {
    return 'gentle-sigh';
  }
  return undefined;
}

/**
 * Maps validated v2 conversational intent onto existing Character Engine ConversationIntent
 * so EmotionalContinuityEngine rules apply seamlessly without duplicate classifications.
 */
export function mapToCharacterConversationIntent(
  conversationalIntent: ConversationalIntentType,
  tone: InteractionOutcome,
): ConversationIntent {
  if (conversationalIntent === 'comforting') {
    return 'supportive';
  }
  if (conversationalIntent === 'greeting') {
    return 'greeting';
  }
  if (
    conversationalIntent === 'asking_question' ||
    conversationalIntent === 'follow_up' ||
    conversationalIntent === 'answering'
  ) {
    return 'question';
  }
  if (tone === 'positive' || conversationalIntent === 'joking') {
    return 'positive';
  }
  return 'casual';
}

export interface CoordinateResponseParams {
  validated: ValidatedCompanionAIResponse;
  originConversationId: string;
  activeConversationId: string | null;
  requestId?: string;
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
    requestId,
    requestSeq,
    latestRequestSeq,
    channel,
  } = params;

  const proposedMood = validated.emotionalIntent?.emotion ?? validated.emotionalIntent?.mood;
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
    requestId,
    requestSeq,
    channel,
    proposedMood,
    proposedIntensity: rawIntensity,
    proposedReason: validated.emotionalIntent?.reason,
    emotionalTone,
    emotionalImpact,
    reaction,
    speakingDurationMs: estimateSpeakingDurationMs(validated.message),
    conversationalIntent: validated.conversationalIntent,
    conversationalIntentDetail: validated.normalizedResponse.conversationalIntent,
    applyToCharacter,
    skipReason,
  };
}
