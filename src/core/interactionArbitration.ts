import type { CharacterMood, MicroAnimationType } from '@/types/character';
import type { ConversationBehavioralContext } from '@/types/companion';

export type ArbitratedInteractionEventType =
  | 'USER_TAP'
  | 'USER_DOUBLE_TAP'
  | 'USER_HOLD'
  | 'USER_PET'
  | 'USER_POKE'
  | 'USER_DRAG_START'
  | 'USER_DRAG_MOVE'
  | 'USER_DRAG_END'
  | 'CURSOR_NEAR_FACE'
  | 'USER_RETURNED'
  | 'BOUNDARY_REACTION';

export type InteractionPolicyTier = 'normal' | 'limited' | 'ignored';

export interface TurnInteractionCounters {
  taps: number;
  pokes: number;
  pets: number;
}

export interface InteractionArbitrationInput {
  context: ConversationBehavioralContext;
  eventType: ArbitratedInteractionEventType;
  currentMood: CharacterMood;
  consecutiveTaps?: number;
  turnCounters: TurnInteractionCounters;
  pettingRefused?: boolean;
  holdActive?: boolean;
}

export interface InteractionArbitrationDecision {
  tier: InteractionPolicyTier;
  allowStateChange: boolean;
  allowMoodChange: boolean;
  allowContinuityRecord: boolean;
  allowBoundaryTracking: boolean;
  allowVisualReaction: boolean;
  allowPetIndicator: boolean;
  limitedMicro?: MicroAnimationType;
  reason: string;
}

const RESERVED_OR_NEGATIVE_MOODS = new Set<CharacterMood>([
  'sad',
  'uncomfortable',
  'annoyed',
  'upset',
]);

/**
 * Context-aware Interaction Arbitration Policy used by the Character Engine.
 *
 * Ensures direct user interactions during active Thinking or Response phases
 * cannot hijack conversational states, trigger contradicting moods, or escalate
 * boundary anger mid-conversation, while preserving normal interaction & boundary
 * behavior during Idle.
 */
export function evaluateInteractionPolicy(
  input: InteractionArbitrationInput,
): InteractionArbitrationDecision {
  const {
    context,
    eventType,
    currentMood,
    consecutiveTaps = 0,
    turnCounters,
    pettingRefused = false,
    holdActive = true,
  } = input;

  if (context === 'idle') {
    return {
      tier: 'normal',
      allowStateChange: true,
      allowMoodChange: true,
      allowContinuityRecord: true,
      allowBoundaryTracking: true,
      allowVisualReaction: true,
      allowPetIndicator: true,
      reason: 'Idle context permits normal interaction and boundary rules',
    };
  }

  const isNegativeConversationMood = RESERVED_OR_NEGATIVE_MOODS.has(currentMood);

  switch (eventType) {
    case 'USER_PET': {
      // Light petting is accepted as a subtle positive visual reaction during Thinking/Response,
      // unless petting is already refused, mood is negative, or petting repeats excessively mid-turn.
      if (pettingRefused || isNegativeConversationMood || turnCounters.pets >= 3) {
        return {
          tier: 'ignored',
          allowStateChange: false,
          allowMoodChange: false,
          allowContinuityRecord: false,
          allowBoundaryTracking: false,
          allowVisualReaction: false,
          allowPetIndicator: false,
          reason: `Petting muted/ignored during ${context} to preserve conversational direction`,
        };
      }
      return {
        tier: 'limited',
        allowStateChange: false,
        allowMoodChange: false,
        allowContinuityRecord: false,
        allowBoundaryTracking: false,
        allowVisualReaction: false,
        allowPetIndicator: true,
        limitedMicro: 'pet-sway',
        reason: `Light petting produces subtle visual warmth without disrupting ${context}`,
      };
    }

    case 'USER_TAP': {
      const isSingleTap = turnCounters.taps <= 1 && consecutiveTaps <= 1;
      if (!isSingleTap) {
        return {
          tier: 'ignored',
          allowStateChange: false,
          allowMoodChange: false,
          allowContinuityRecord: false,
          allowBoundaryTracking: false,
          allowVisualReaction: false,
          allowPetIndicator: false,
          reason: `Repeated tapping ignored during ${context}`,
        };
      }
      const micro: MicroAnimationType =
        context === 'thinking' || isNegativeConversationMood ? 'tilt-nod' : 'tiny-hop';
      return {
        tier: 'limited',
        allowStateChange: false,
        allowMoodChange: false,
        allowContinuityRecord: false,
        allowBoundaryTracking: false,
        allowVisualReaction: false,
        allowPetIndicator: false,
        limitedMicro: micro,
        reason: `Single tap limited to subtle micro-reaction during ${context}`,
      };
    }

    case 'USER_POKE': {
      // First poke produces at most a subtle non-disruptive glance/nod; repeated poking is ignored.
      if (turnCounters.pokes >= 2) {
        return {
          tier: 'ignored',
          allowStateChange: false,
          allowMoodChange: false,
          allowContinuityRecord: false,
          allowBoundaryTracking: false,
          allowVisualReaction: false,
          allowPetIndicator: false,
          reason: `Repeated poking ignored during ${context}`,
        };
      }
      return {
        tier: 'limited',
        allowStateChange: false,
        allowMoodChange: false,
        allowContinuityRecord: false,
        allowBoundaryTracking: false,
        allowVisualReaction: false,
        allowPetIndicator: false,
        limitedMicro: 'tilt-nod',
        reason: `Face poke restricted during ${context} to avoid mood override`,
      };
    }

    case 'USER_DOUBLE_TAP': {
      return {
        tier: 'ignored',
        allowStateChange: false,
        allowMoodChange: false,
        allowContinuityRecord: false,
        allowBoundaryTracking: false,
        allowVisualReaction: false,
        allowPetIndicator: false,
        reason: `Double-tap escalation restricted during ${context}`,
      };
    }

    case 'USER_HOLD': {
      return {
        tier: 'limited',
        allowStateChange: false,
        allowMoodChange: false,
        allowContinuityRecord: false,
        allowBoundaryTracking: false,
        allowVisualReaction: false,
        allowPetIndicator: false,
        limitedMicro: holdActive ? 'hold-notice' : 'settle-pose',
        reason: `Hold limited to subtle awareness without leaving ${context}`,
      };
    }

    case 'USER_DRAG_START':
    case 'USER_DRAG_MOVE':
    case 'USER_DRAG_END': {
      // Dragging may move/return the spring wrapper visually, but shaking boundary stress and mood shifts
      // are restricted so dragging/shaking cannot interrupt Thinking or turn a friendly reply angry.
      return {
        tier: 'limited',
        allowStateChange: false,
        allowMoodChange: false,
        allowContinuityRecord: false,
        allowBoundaryTracking: false,
        allowVisualReaction: false,
        allowPetIndicator: false,
        limitedMicro:
          eventType === 'USER_DRAG_END' && context === 'thinking' ? 'settle-pose' : undefined,
        reason: `Drag/shake emotional & boundary effects restricted during ${context}`,
      };
    }

    case 'BOUNDARY_REACTION':
    case 'CURSOR_NEAR_FACE':
    case 'USER_RETURNED': {
      return {
        tier: 'ignored',
        allowStateChange: false,
        allowMoodChange: false,
        allowContinuityRecord: false,
        allowBoundaryTracking: false,
        allowVisualReaction: false,
        allowPetIndicator: false,
        reason: `${eventType} suppressed during active ${context}`,
      };
    }
  }
}
