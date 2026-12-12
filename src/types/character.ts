/**
 * Character State describes what the character is currently doing.
 */
export type CharacterState =
  | 'idle'
  | 'watching'
  | 'thinking'
  | 'sleeping'
  | 'listening'
  | 'speaking'
  | 'reacting';

/**
 * Character Mood describes the character's current emotional condition.
 * Independent from CharacterState so any compatible combination is supported.
 */
export type CharacterMood =
  | 'neutral'
  | 'happy'
  | 'curious'
  | 'excited'
  | 'surprised'
  | 'confused'
  | 'shy'
  | 'sad'
  | 'uncomfortable'
  | 'annoyed'
  | 'upset';

export const ALL_CHARACTER_STATES: CharacterState[] = [
  'idle',
  'watching',
  'listening',
  'thinking',
  'speaking',
  'reacting',
  'sleeping',
];

export const ALL_CHARACTER_MOODS: CharacterMood[] = [
  'neutral',
  'happy',
  'curious',
  'excited',
  'surprised',
  'confused',
  'shy',
  'sad',
  'uncomfortable',
  'annoyed',
  'upset',
];

export type ReactionVariant =
  | 'joyful-hop'
  | 'curious-wiggle'
  | 'bubbly-bounce'
  | 'giggle-squish'
  | 'twirl-pop'
  | 'shy-tuck'
  | 'pet-nuzzle'
  | 'poke-hop'
  | 'excited-pop'
  | 'warm-greet'
  | 'boundary-recoil'
  | 'annoyed-huff'
  | 'upset-pout'
  | 'gentle-sigh';

export type MicroAnimationType =
  | 'none'
  | 'wake-stretch'
  | 'glance'
  | 'look-left'
  | 'look-right'
  | 'look-up'
  | 'look-at-user'
  | 'puff-sigh'
  | 'tiny-hop'
  | 'tilt-nod'
  | 'double-blink'
  | 'pet-sway'
  | 'hold-notice'
  | 'poke-jolt'
  | 'return-greet'
  | 'settle-pose'
  | 'pull-away'
  | 'recover-sigh';

export type SpeechKind = 'speech' | 'thought';
export type SpeechSource = 'text' | 'voice' | 'autonomous' | 'boundary';

export interface Vector2D {
  x: number;
  y: number;
}

export interface GazeTarget {
  x: number;
  y: number;
  proximity: number;
}

export interface PointerSnapshot {
  clientX: number;
  clientY: number;
  isActive: boolean;
  lastMovedAt: number;
}

export interface DragPhysicsState {
  isPressed: boolean;
  isDragging: boolean;
  targetX: number;
  targetY: number;
  currentX: number;
  currentY: number;
  velocityX: number;
  velocityY: number;
  pressAmount: number;
}

/**
 * Decoupled speaking signal so either demo timing or future real TTS audio
 * amplitude data can drive Gramy's speaking animation cleanly.
 */
export interface SpeakingSignal {
  active: boolean;
  /** External audio amplitude (0..1); when null, smooth organic demo envelope is used */
  externalAmplitude: number | null;
  /** Speech pace multiplier (aligned with voice speed setting) */
  speedMultiplier: number;
}

export interface SpeechPayload {
  id: number;
  text: string;
  kind: SpeechKind;
  source?: SpeechSource;
  /** 1 = autonomous thought, 2 = boundary/reaction, 3 = active conversation */
  priority?: number;
  createdAt: number;
}

export interface MicroAnimationSignal {
  type: MicroAnimationType;
  nonce: number;
}

export interface CharacterStatusMeta {
  state: CharacterState;
  label: string;
  description: string;
}

export interface CharacterMoodMeta {
  mood: CharacterMood;
  label: string;
}

export interface CharacterControllerOptions {
  /** Inactivity timeout in milliseconds before Gramy drifts to sleep */
  sleepTimeoutMs?: number;
  /** Duration of a click/tap reaction in milliseconds */
  reactionDurationMs?: number;
  /** Duration to keep the speech bubble visible after typing completes */
  speechHoldDurationMs?: number;
  /** Delay before visual thought bubbles appear after entering Thinking */
  thinkingBubbleDelayMs?: number;
}

export const CHARACTER_STATUS_MAP: Record<CharacterState, CharacterStatusMeta> = {
  idle: {
    state: 'idle',
    label: 'Idle',
    description: 'Floating calmly',
  },
  watching: {
    state: 'watching',
    label: 'Watching',
    description: 'Following along',
  },
  listening: {
    state: 'listening',
    label: 'Listening',
    description: 'Ready for you',
  },
  thinking: {
    state: 'thinking',
    label: 'Thinking',
    description: 'Pondering quietly',
  },
  speaking: {
    state: 'speaking',
    label: 'Speaking',
    description: 'Talking with you',
  },
  reacting: {
    state: 'reacting',
    label: 'Reacting',
    description: 'Playful bounce',
  },
  sleeping: {
    state: 'sleeping',
    label: 'Sleeping',
    description: 'Resting softly',
  },
};

export const CHARACTER_MOOD_MAP: Record<CharacterMood, CharacterMoodMeta> = {
  neutral: { mood: 'neutral', label: 'Neutral' },
  happy: { mood: 'happy', label: 'Happy' },
  curious: { mood: 'curious', label: 'Curious' },
  excited: { mood: 'excited', label: 'Excited' },
  surprised: { mood: 'surprised', label: 'Surprised' },
  confused: { mood: 'confused', label: 'Confused' },
  shy: { mood: 'shy', label: 'Shy' },
  sad: { mood: 'sad', label: 'Sad' },
  uncomfortable: { mood: 'uncomfortable', label: 'Uncomfortable' },
  annoyed: { mood: 'annoyed', label: 'Annoyed' },
  upset: { mood: 'upset', label: 'Upset' },
};
