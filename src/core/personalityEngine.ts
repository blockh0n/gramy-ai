import type { CharacterMood, CharacterState, ReactionVariant } from '@/types/character';
import {
  BehaviorPriority,
  type BehaviorDecision,
  type CharacterEvent,
  type EmotionalContext,
  type PersonalityProfile,
  type PersonalityTraits,
} from '@/types/companion';

/**
 * Default Gramy AI personality profile.
 * Traits are independently weighted (0..1) and configurable for future customization.
 */
export const GRAMY_DEFAULT_PERSONALITY: PersonalityProfile = {
  id: 'gramy-default',
  name: 'Balanced',
  traits: {
    curious: 0.84,
    friendly: 0.9,
    playful: 0.72,
    calm: 0.8,
  },
};

export const PERSONALITY_PROFILES: readonly PersonalityProfile[] = [
  GRAMY_DEFAULT_PERSONALITY,
  {
    id: 'curious',
    name: 'Curious',
    traits: {
      curious: 0.96,
      friendly: 0.76,
      playful: 0.64,
      calm: 0.68,
    },
  },
  {
    id: 'friendly',
    name: 'Friendly',
    traits: {
      curious: 0.72,
      friendly: 0.96,
      playful: 0.68,
      calm: 0.78,
    },
  },
  {
    id: 'playful',
    name: 'Playful',
    traits: {
      curious: 0.78,
      friendly: 0.82,
      playful: 0.96,
      calm: 0.46,
    },
  },
  {
    id: 'calm',
    name: 'Calm',
    traits: {
      curious: 0.64,
      friendly: 0.76,
      playful: 0.36,
      calm: 0.96,
    },
  },
];

export function getPersonalityProfileById(profileId: string): PersonalityProfile {
  const found = PERSONALITY_PROFILES.find((p) => p.id === profileId) ?? GRAMY_DEFAULT_PERSONALITY;
  return {
    ...found,
    traits: { ...found.traits },
  };
}

export function getDominantPersonalityTrait(traits: PersonalityTraits): keyof PersonalityTraits {
  const entries: [keyof PersonalityTraits, number][] = [
    ['curious', traits.curious],
    ['friendly', traits.friendly],
    ['playful', traits.playful],
    ['calm', traits.calm],
  ];
  entries.sort((a, b) => b[1] - a[1]);
  return entries[0][0];
}

export interface WeightedCandidate<T> {
  id: string;
  weight: number;
  value: T;
}

/**
 * Weighted random picker that avoids repeating recent choices when alternatives exist.
 */
export function selectWeightedOption<T>(
  candidates: WeightedCandidate<T>[],
  recentIds: string[] = [],
): WeightedCandidate<T> {
  if (candidates.length === 1) {
    return candidates[0];
  }

  const lastId = recentIds[recentIds.length - 1];
  const prevId = recentIds[recentIds.length - 2];

  const adjusted = candidates.map((item) => {
    let penalty = 1;
    if (item.id === lastId) {
      penalty = 0.08;
    } else if (item.id === prevId) {
      penalty = 0.35;
    }
    return {
      item,
      effectiveWeight: Math.max(0.01, item.weight * penalty),
    };
  });

  const total = adjusted.reduce((acc, entry) => acc + entry.effectiveWeight, 0);
  let cursor = Math.random() * total;

  for (const entry of adjusted) {
    cursor -= entry.effectiveWeight;
    if (cursor <= 0) {
      return entry.item;
    }
  }

  return adjusted[adjusted.length - 1].item;
}

export interface ReactionSelectionContext {
  state: CharacterState;
  mood: CharacterMood;
  traits: PersonalityTraits;
  consecutiveTaps: number;
  recentReactionIds: string[];
  emotionalContext?: EmotionalContext;
}

/**
 * Computes subtle reaction intensity multiplier derived from personality traits.
 */
export function computePersonalityEnergy(traits: PersonalityTraits): number {
  const lively = traits.playful * 0.55 + traits.curious * 0.45;
  const steadiness = traits.calm * 0.35;
  return Math.max(0.72, Math.min(1.22, 0.95 + (lively - steadiness) * 0.28));
}

/**
 * Contextual behavior & reaction resolver.
 * Maps a typed CharacterEvent + current State/Mood + Personality traits
 * into a single non-competing BehaviorDecision with explicit priority.
 */
export function selectContextualReaction(
  event: CharacterEvent,
  ctx: ReactionSelectionContext,
): BehaviorDecision | null {
  const { traits, mood, consecutiveTaps, recentReactionIds, emotionalContext } = ctx;
  const comfort = emotionalContext?.comfort ?? 72;
  const posExp = emotionalContext?.positiveExperience ?? 0;
  const negExp = emotionalContext?.negativeExperience ?? 0;
  const isReserved = negExp >= 38 || comfort <= 44;
  const isWarm = posExp >= 42 && comfort >= 74 && negExp < 20;

  switch (event.type) {
    case 'USER_TAP': {
      const taps = event.consecutiveCount ?? consecutiveTaps;

      // Playful escalation on consecutive taps while remaining warm & non-aggressive
      if (taps >= 5 && !isReserved) {
        return {
          state: 'reacting',
          mood: 'shy',
          moodDecayMs: 4200,
          reaction: 'shy-tuck',
          durationMs: 980,
          priority: BehaviorPriority.Interaction,
        };
      }
      if (taps === 4 && !isReserved) {
        return {
          state: 'reacting',
          mood: 'excited',
          moodDecayMs: 4400,
          reaction: 'giggle-squish',
          durationMs: 960,
          priority: BehaviorPriority.Interaction,
        };
      }

      const tapOptions: WeightedCandidate<Omit<BehaviorDecision, 'priority'>>[] = [
        {
          id: 'tap-happy-bounce',
          weight: isReserved ? 0.15 : (0.9 + traits.friendly * 1.1) * (isWarm ? 1.3 : 1),
          value: {
            state: 'reacting',
            mood: 'happy',
            moodDecayMs: 4200,
            reaction: 'joyful-hop',
            durationMs: 940,
          },
        },
        {
          id: 'tap-curious-look',
          weight: (0.65 + traits.curious * 0.95) * (isReserved ? 1.5 : 1),
          value: {
            state: 'reacting',
            mood: 'curious',
            moodDecayMs: 3800,
            reaction: 'curious-wiggle',
            durationMs: 920,
          },
        },
        {
          id: 'tap-playful-bounce',
          weight: isReserved ? 0.08 : (0.5 + traits.playful * 1.0) * (isWarm ? 1.45 : 1),
          value: {
            state: 'reacting',
            mood: isWarm ? 'excited' : 'happy',
            moodDecayMs: 4200,
            reaction: 'bubbly-bounce',
            durationMs: 920,
          },
        },
        {
          id: 'tap-small-surprise',
          weight: mood === 'neutral' || isReserved ? 0.45 + traits.playful * 0.4 : 0.2,
          value: {
            state: 'reacting',
            mood: 'surprised',
            moodDecayMs: 2800,
            reaction: 'poke-hop',
            durationMs: 820,
          },
        },
      ];

      if (isReserved) {
        tapOptions.push({
          id: 'tap-cautious-recoil',
          weight: 1.15 + (negExp / 100) * 1.2,
          value: {
            state: 'reacting',
            mood: negExp >= 58 ? 'uncomfortable' : 'neutral',
            moodDecayMs: 4200,
            reaction: 'boundary-recoil',
            durationMs: 860,
          },
        });
      }

      const picked = selectWeightedOption(tapOptions, recentReactionIds);
      return {
        ...picked.value,
        priority: BehaviorPriority.Interaction,
      };
    }

    case 'USER_DOUBLE_TAP': {
      const doubleTapOptions: WeightedCandidate<Omit<BehaviorDecision, 'priority'>>[] = [
        {
          id: 'dtap-excited-pop',
          weight: isReserved ? 0.12 : (1.0 + traits.playful * 1.1) * (isWarm ? 1.35 : 1),
          value: {
            state: 'reacting',
            mood: 'excited',
            moodDecayMs: 4800,
            reaction: 'excited-pop',
            durationMs: 1020,
          },
        },
        {
          id: 'dtap-twirl-pop',
          weight: isReserved ? 0.1 : (0.8 + traits.playful * 0.9 + traits.friendly * 0.4) * (isWarm ? 1.25 : 1),
          value: {
            state: 'reacting',
            mood: 'excited',
            moodDecayMs: 4600,
            reaction: 'twirl-pop',
            durationMs: 1020,
          },
        },
        {
          id: 'dtap-surprised-bounce',
          weight: (0.45 + traits.curious * 0.55) * (isReserved ? 1.8 : 1),
          value: {
            state: 'reacting',
            mood: 'surprised',
            moodDecayMs: 3400,
            reaction: isReserved ? 'poke-hop' : 'joyful-hop',
            durationMs: 900,
          },
        },
      ];

      if (isReserved) {
        doubleTapOptions.push({
          id: 'dtap-cautious-tuck',
          weight: 1.2 + (negExp / 100) * 0.9,
          value: {
            state: 'reacting',
            mood: 'uncomfortable',
            moodDecayMs: 4400,
            reaction: 'boundary-recoil',
            durationMs: 900,
          },
        });
      }

      const picked = selectWeightedOption(doubleTapOptions, recentReactionIds);
      return {
        ...picked.value,
        priority: BehaviorPriority.Interaction,
      };
    }

    case 'USER_HOLD': {
      if (event.active === false) {
        return {
          micro: 'settle-pose',
          priority: BehaviorPriority.Interaction,
        };
      }
      const holdMood: CharacterMood = isReserved
        ? negExp >= 55
          ? 'uncomfortable'
          : 'curious'
        : isWarm
          ? 'happy'
          : traits.curious >= traits.friendly
            ? 'curious'
            : 'happy';
      return {
        state: 'watching',
        mood: holdMood,
        moodDecayMs: 4500,
        micro: 'hold-notice',
        priority: BehaviorPriority.Interaction,
      };
    }

    case 'USER_PET': {
      const petOptions: WeightedCandidate<Omit<BehaviorDecision, 'priority'>>[] = [
        {
          id: 'pet-nuzzle',
          weight: 1.1 + traits.friendly * 1.1 + traits.calm * 0.6,
          value: {
            mood: 'happy',
            moodDecayMs: 5200,
            reaction: 'pet-nuzzle',
            durationMs: 960,
          },
        },
        {
          id: 'pet-soft-sway',
          weight: 0.75 + traits.calm * 0.9,
          value: {
            mood: 'happy',
            moodDecayMs: 5000,
            micro: 'pet-sway',
            durationMs: 1150,
          },
        },
        {
          id: 'pet-shy-warmth',
          weight: 0.25 + traits.friendly * 0.35,
          value: {
            mood: 'shy',
            moodDecayMs: 4000,
            micro: 'pet-sway',
            durationMs: 1100,
          },
        },
      ];

      const picked = selectWeightedOption(petOptions, recentReactionIds);
      return {
        ...picked.value,
        priority: BehaviorPriority.Interaction,
      };
    }

    case 'USER_POKE': {
      const pokeOptions: WeightedCandidate<Omit<BehaviorDecision, 'priority'>>[] = [
        {
          id: 'poke-surprised',
          weight: 1.0 + traits.curious * 0.7,
          value: {
            state: 'reacting',
            mood: 'surprised',
            moodDecayMs: 3200,
            reaction: 'poke-hop',
            durationMs: 860,
          },
        },
        {
          id: 'poke-confused',
          weight: 0.7 + traits.curious * 0.6,
          value: {
            state: 'reacting',
            mood: 'confused',
            moodDecayMs: 3400,
            reaction: 'curious-wiggle',
            durationMs: 900,
          },
        },
        {
          id: 'poke-playful-tuck',
          weight: 0.55 + traits.playful * 0.85,
          value: {
            state: 'reacting',
            mood: 'shy',
            moodDecayMs: 3400,
            reaction: 'shy-tuck',
            durationMs: 900,
          },
        },
      ];

      const picked = selectWeightedOption(pokeOptions, recentReactionIds);
      return {
        ...picked.value,
        priority: BehaviorPriority.Interaction,
      };
    }

    case 'USER_DRAG_START': {
      return {
        state: 'watching',
        mood: traits.curious > 0.6 ? 'curious' : 'surprised',
        moodDecayMs: 4200,
        micro: 'hold-notice',
        priority: BehaviorPriority.Protected,
      };
    }

    case 'USER_DRAG_END': {
      if (event.cancelled) {
        return {
          mood: 'neutral',
          priority: BehaviorPriority.Interaction,
        };
      }
      const speed = Math.hypot(event.releaseVx ?? 0, event.releaseVy ?? 0);
      return {
        mood: speed > 440 ? 'excited' : 'happy',
        moodDecayMs: 3600,
        micro: speed > 440 ? 'tiny-hop' : 'settle-pose',
        priority: BehaviorPriority.Interaction,
      };
    }

    case 'USER_MESSAGE': {
      const text = event.text.trim();
      let moodChoice: CharacterMood = 'curious';
      let reactionChoice: ReactionVariant = 'curious-wiggle';

      if (text.endsWith('!')) {
        moodChoice = traits.playful > 0.5 ? 'excited' : 'happy';
        reactionChoice = 'joyful-hop';
      } else if (text.endsWith('?')) {
        moodChoice = 'curious';
        reactionChoice = 'curious-wiggle';
      } else {
        moodChoice = 'curious';
        reactionChoice = 'bubbly-bounce';
      }

      return {
        state: 'reacting',
        mood: moodChoice,
        moodDecayMs: 4200,
        reaction: reactionChoice,
        micro: 'look-at-user',
        durationMs: 340,
        priority: BehaviorPriority.Conversation,
      };
    }

    case 'ASSISTANT_THINKING': {
      return {
        state: 'thinking',
        mood: 'curious',
        moodDecayMs: 5500,
        priority: BehaviorPriority.Conversation,
      };
    }

    case 'ASSISTANT_RESPONSE': {
      const targetMood: CharacterMood =
        event.mood ?? (traits.friendly > 0.6 ? 'happy' : 'neutral');
      return {
        state: 'speaking',
        mood: targetMood,
        moodDecayMs: 6000,
        reaction: event.reaction,
        priority: BehaviorPriority.Conversation,
      };
    }

    case 'VOICE_STARTED': {
      return {
        state: 'listening',
        mood: 'curious',
        moodDecayMs: 12_000,
        micro: 'look-at-user',
        priority: BehaviorPriority.Protected,
      };
    }

    case 'VOICE_FINISHED': {
      return {
        state: 'idle',
        mood: 'neutral',
        priority: BehaviorPriority.Conversation,
      };
    }

    case 'USER_INACTIVE': {
      if (event.level === 'sleep') {
        return {
          state: 'sleeping',
          mood: 'neutral',
          priority: BehaviorPriority.Autonomous,
        };
      }
      // Short inactivity: curious look-around without appearing sad or abandoned
      const lookDir = Math.random() < 0.5 ? 'look-left' : 'look-right';
      return {
        state: 'idle',
        micro: lookDir,
        priority: BehaviorPriority.Autonomous,
      };
    }

    case 'USER_RETURNED': {
      const awayMs = event.awayDurationMs ?? 0;
      const wasLongAway = awayMs >= 14_000;

      const returnOptions: WeightedCandidate<Omit<BehaviorDecision, 'priority'>>[] = [
        {
          id: 'return-warm-happy',
          weight: isReserved ? 0.15 : (wasLongAway ? 1.25 : 0.75) * (isWarm ? 1.35 : 1),
          value: {
            state: 'idle',
            mood: 'happy',
            moodDecayMs: 4000,
            reaction: wasLongAway ? 'warm-greet' : undefined,
            micro: wasLongAway ? 'wake-stretch' : 'return-greet',
          },
        },
        {
          id: 'return-curious-look',
          weight: (wasLongAway ? 0.65 : 1.05) + traits.curious * 0.6 + (isReserved ? 0.85 : 0),
          value: {
            state: 'idle',
            mood: 'curious',
            moodDecayMs: 3600,
            micro: 'look-at-user',
          },
        },
        {
          id: 'return-calm-settle',
          weight: isReserved ? 1.15 : 0.35 + traits.calm * 0.45,
          value: {
            state: 'idle',
            mood: isReserved && negExp >= 55 ? 'uncomfortable' : 'neutral',
            moodDecayMs: 3200,
            micro: isReserved ? 'recover-sigh' : 'tilt-nod',
          },
        },
      ];

      if (isWarm && wasLongAway) {
        returnOptions.push({
          id: 'return-excited-hop',
          weight: 0.7 + traits.playful * 0.7,
          value: {
            state: 'idle',
            mood: 'excited',
            moodDecayMs: 4200,
            reaction: 'joyful-hop',
          },
        });
      }

      const picked = selectWeightedOption(returnOptions, recentReactionIds);
      return {
        ...picked.value,
        priority: BehaviorPriority.Interaction,
      };
    }

    case 'CURSOR_NEAR_FACE': {
      const nearMood: CharacterMood = isReserved
        ? 'curious'
        : Math.random() < 0.48 + traits.friendly * 0.12
          ? 'shy'
          : 'curious';
      return {
        mood: nearMood,
        moodDecayMs: 2800,
        priority: BehaviorPriority.Autonomous,
      };
    }

    default:
      return null;
  }
}
