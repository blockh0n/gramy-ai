import type { CharacterMood, CharacterState } from '@/types/character';
import type {
  AutonomousActionId,
  AutonomousBehaviorDefinition,
  AutonomousTimingConfig,
  EmotionalContext,
  PersonalityTraits,
} from '@/types/companion';
import { selectWeightedOption, type WeightedCandidate } from './personalityEngine';

export const DEFAULT_AUTONOMOUS_TIMING: AutonomousTimingConfig = {
  minIntervalMs: 7800,
  maxIntervalMs: 14_200,
  shortInactivityMs: 7500,
  sleepTimeoutMs: 18_000,
  thoughtMinMs: 24_000,
  thoughtMaxMs: 36_000,
};

/**
 * Registry of autonomous idle behaviors.
 * Most behaviors preserve the current Mood or softly settle to Neutral
 * so Gramy feels alive and serene rather than erratically changing emotions.
 */
export const AUTONOMOUS_BEHAVIORS: Record<AutonomousActionId, AutonomousBehaviorDefinition> = {
  'look-left': {
    id: 'look-left',
    label: 'Look Left',
    state: 'idle',
    durationMs: 1350,
    cooldownMs: 14_000,
    micro: 'look-left',
    baseWeight: 1.0,
    traitWeights: { curious: 1.1, calm: 0.3 },
    allowedStates: ['idle', 'watching'],
    preferredInShortInactivity: true,
  },
  'look-right': {
    id: 'look-right',
    label: 'Look Right',
    state: 'idle',
    durationMs: 1350,
    cooldownMs: 14_000,
    micro: 'look-right',
    baseWeight: 1.0,
    traitWeights: { curious: 1.1, calm: 0.3 },
    allowedStates: ['idle', 'watching'],
    preferredInShortInactivity: true,
  },
  'look-up': {
    id: 'look-up',
    label: 'Look Upward',
    state: 'idle',
    durationMs: 1450,
    cooldownMs: 18_000,
    micro: 'look-up',
    baseWeight: 0.78,
    traitWeights: { curious: 0.9, calm: 0.5 },
    allowedStates: ['idle', 'watching'],
    preferredInShortInactivity: true,
  },
  'soft-blink': {
    id: 'soft-blink',
    label: 'Double Blink',
    state: 'idle',
    durationMs: 550,
    cooldownMs: 12_000,
    micro: 'double-blink',
    baseWeight: 0.95,
    traitWeights: { calm: 1.0 },
    allowedStates: ['idle', 'watching'],
  },
  'gentle-sway': {
    id: 'gentle-sway',
    label: 'Gentle Breath Sway',
    state: 'idle',
    durationMs: 1550,
    cooldownMs: 16_000,
    micro: 'puff-sigh',
    baseWeight: 0.9,
    traitWeights: { calm: 1.2 },
    allowedStates: ['idle'],
  },
  stretch: {
    id: 'stretch',
    label: 'Soft Stretch',
    state: 'idle',
    durationMs: 1450,
    cooldownMs: 28_000,
    micro: 'wake-stretch',
    baseWeight: 0.45,
    traitWeights: { calm: 0.75, friendly: 0.35 },
    allowedStates: ['idle'],
  },
  'happy-bounce': {
    id: 'happy-bounce',
    label: 'Brief Happy Bounce',
    state: 'idle',
    mood: 'happy',
    moodDecayMs: 3200,
    durationMs: 850,
    cooldownMs: 32_000,
    micro: 'tiny-hop',
    baseWeight: 0.32,
    traitWeights: { playful: 1.0, friendly: 0.65 },
    allowedStates: ['idle'],
  },
  'look-at-user': {
    id: 'look-at-user',
    label: 'Look at User',
    state: 'idle',
    durationMs: 1300,
    cooldownMs: 16_000,
    micro: 'look-at-user',
    baseWeight: 0.85,
    traitWeights: { friendly: 1.0, curious: 0.65 },
    allowedStates: ['idle', 'watching'],
    preferredInShortInactivity: true,
  },
  'become-sleepy': {
    id: 'become-sleepy',
    label: 'Drift to Sleep',
    state: 'sleeping',
    mood: 'neutral',
    durationMs: 1200,
    cooldownMs: 45_000,
    baseWeight: 0, // Triggered via inactivity lifecycle or manual playground test
    traitWeights: {},
    allowedStates: ['idle', 'watching'],
  },
  'settle-neutral': {
    id: 'settle-neutral',
    label: 'Settle Calmly',
    state: 'idle',
    mood: 'neutral',
    durationMs: 950,
    cooldownMs: 18_000,
    micro: 'settle-pose',
    baseWeight: 0.55,
    traitWeights: { calm: 1.15 },
    allowedStates: ['idle'],
  },
};

export const AUTONOMOUS_ACTION_LIST: AutonomousBehaviorDefinition[] = [
  AUTONOMOUS_BEHAVIORS['look-left'],
  AUTONOMOUS_BEHAVIORS['look-right'],
  AUTONOMOUS_BEHAVIORS['look-up'],
  AUTONOMOUS_BEHAVIORS['look-at-user'],
  AUTONOMOUS_BEHAVIORS['soft-blink'],
  AUTONOMOUS_BEHAVIORS['gentle-sway'],
  AUTONOMOUS_BEHAVIORS['stretch'],
  AUTONOMOUS_BEHAVIORS['happy-bounce'],
  AUTONOMOUS_BEHAVIORS['settle-neutral'],
];

/**
 * Computes the next natural interval between autonomous behaviors,
 * subtly widened by the Calm trait so Gramy never feels hyperactive.
 */
export function sampleAutonomousDelayMs(
  timing: AutonomousTimingConfig,
  traits: PersonalityTraits,
): number {
  const calmStretch = 0.88 + traits.calm * 0.28;
  const span = Math.max(1000, timing.maxIntervalMs - timing.minIntervalMs);
  return Math.round((timing.minIntervalMs + Math.random() * span) * calmStretch);
}

/**
 * Selects an eligible autonomous idle behavior using personality weights,
 * current Mood & EmotionalContext, state compatibility, per-action cooldowns,
 * and anti-repetition history.
 */
export function pickAutonomousBehavior(params: {
  currentState: CharacterState;
  currentMood?: CharacterMood;
  emotionalContext?: EmotionalContext;
  traits: PersonalityTraits;
  nowMs: number;
  cooldownMap: Map<AutonomousActionId, number>;
  recentActions: AutonomousActionId[];
  shortInactivityOnly?: boolean;
}): AutonomousBehaviorDefinition | null {
  const {
    currentState,
    currentMood = 'neutral',
    emotionalContext,
    traits,
    nowMs,
    cooldownMap,
    recentActions,
    shortInactivityOnly,
  } = params;

  const isNegativeContext =
    currentMood === 'uncomfortable' ||
    currentMood === 'annoyed' ||
    currentMood === 'upset' ||
    (emotionalContext?.negativeExperience ?? 0) >= 30 ||
    (emotionalContext?.comfort ?? 72) <= 44;

  const isPositiveContext =
    !isNegativeContext &&
    (currentMood === 'happy' ||
      currentMood === 'excited' ||
      (emotionalContext?.positiveExperience ?? 0) >= 40);

  const isCuriousMood = currentMood === 'curious';

  const eligible: WeightedCandidate<AutonomousBehaviorDefinition>[] = [];

  for (const def of AUTONOMOUS_ACTION_LIST) {
    if (def.baseWeight <= 0) {
      continue;
    }
    if (!def.allowedStates.includes(currentState)) {
      continue;
    }
    if (shortInactivityOnly && !def.preferredInShortInactivity) {
      continue;
    }
    // Suppress cheerful bouncing while uncomfortable, annoyed, or recovering
    if (isNegativeContext && def.id === 'happy-bounce') {
      continue;
    }

    const lastExecuted = cooldownMap.get(def.id) ?? 0;
    if (nowMs - lastExecuted < def.cooldownMs) {
      continue;
    }

    let traitBonus = 0;
    for (const [traitKey, factor] of Object.entries(def.traitWeights) as [
      keyof PersonalityTraits,
      number,
    ][]) {
      traitBonus += traits[traitKey] * factor;
    }

    let moodMultiplier = 1;
    if (isNegativeContext) {
      if (def.id === 'gentle-sway' || def.id === 'soft-blink' || def.id === 'settle-neutral') {
        moodMultiplier = 1.65;
      } else if (def.id === 'stretch' || def.id === 'look-at-user') {
        moodMultiplier = 0.45;
      } else {
        moodMultiplier = 0.65;
      }
    } else if (isPositiveContext) {
      if (def.id === 'happy-bounce') {
        moodMultiplier = 2.2;
      } else if (def.id === 'look-at-user' || def.id === 'stretch') {
        moodMultiplier = 1.35;
      }
    } else if (isCuriousMood) {
      if (
        def.id === 'look-left' ||
        def.id === 'look-right' ||
        def.id === 'look-up' ||
        def.id === 'look-at-user'
      ) {
        moodMultiplier = 1.5;
      }
    }

    eligible.push({
      id: def.id,
      weight: Math.max(0.05, (def.baseWeight + traitBonus) * moodMultiplier),
      value: def,
    });
  }

  if (eligible.length === 0) {
    return null;
  }

  return selectWeightedOption(eligible, recentActions).value;
}
