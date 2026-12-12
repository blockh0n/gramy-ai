import { onMounted, onUnmounted, watch, type DeepReadonly, type Ref } from 'vue';
import type {
  CharacterMood,
  CharacterState,
  DragPhysicsState,
  MicroAnimationSignal,
  MicroAnimationType,
  PointerSnapshot,
  ReactionVariant,
  SpeakingSignal,
} from '@/types/character';
import type { PersonalityTraits } from '@/types/companion';
import { GRAMY_DEFAULT_PERSONALITY } from '@/core/personalityEngine';

interface CloudLobe {
  cx: number;
  cy: number;
  r: number;
  freq: number;
  phase: number;
  amp: number;
  /** Vertical role weight: -1 top, 0 mid, +1 bottom */
  verticalZone: number;
}

const BASE_LOBES: CloudLobe[] = [
  { cx: 109, cy: 89, r: 42, freq: 0.89, phase: 0.0, amp: 2.25, verticalZone: -1 },
  { cx: 168, cy: 92, r: 39, freq: 1.13, phase: 1.24, amp: 2.05, verticalZone: -1 },
  { cx: 196, cy: 132, r: 38, freq: 0.79, phase: 2.41, amp: 2.3, verticalZone: 0 },
  { cx: 185, cy: 173, r: 34, freq: 1.21, phase: 3.19, amp: 1.95, verticalZone: 0.6 },
  { cx: 145, cy: 194, r: 35, freq: 0.97, phase: 4.12, amp: 2.15, verticalZone: 1 },
  { cx: 100, cy: 183, r: 36, freq: 1.09, phase: 5.03, amp: 2.2, verticalZone: 0.7 },
  { cx: 82, cy: 138, r: 41, freq: 0.83, phase: 5.89, amp: 2.35, verticalZone: 0 },
];

const BODY_CENTER_X = 140;
const BODY_CENTER_Y = 142;
const VALLEY_FILLET_PX = 5.2;
const TWO_PI = Math.PI * 2;
const MAX_DT_SEC = 0.033;

// Near-critically damped spring (zeta ~ 0.882) for soft, plush drag return without shaking
const DRAG_SPRING_STIFFNESS = 110;
const DRAG_SPRING_DAMPING = 18.5;

/**
 * Combined resolved visual profile composed orthogonally from State + Mood.
 */
interface ComposedProfile {
  scaleX: number;
  scaleY: number;
  offsetY: number;
  tiltDeg: number;
  wobbleTiltAmp: number;
  wobbleTiltFreq: number;
  speed: number;
  floatAmp: number;
  morphEnergy: number;
  bounceAmp: number;
  bounceFreq: number;
  lobeTopShift: number;
  lobeBottomShift: number;
  leftEyeRx: number;
  leftEyeRy: number;
  rightEyeRx: number;
  rightEyeRy: number;
  leftEyeDy: number;
  rightEyeDy: number;
  eyeBiasX: number;
  eyeBiasY: number;
  happyEyes: number;
  sleepEyes: number;
  sadLids: number;
  annoyedLids: number;
  blush: number;
  reactionScale: number;
}

interface StateMotionProfile {
  scaleX: number;
  scaleY: number;
  offsetY: number;
  tiltDeg: number;
  speed: number;
  floatAmp: number;
  morphEnergy: number;
  lobeTopShift: number;
  lobeBottomShift: number;
  eyeScale: number;
  eyeBiasY: number;
  sleepEyes: number;
}

interface MoodExpressionProfile {
  scaleX: number;
  scaleY: number;
  offsetY: number;
  tiltDeg: number;
  wobbleTiltAmp: number;
  wobbleTiltFreq: number;
  speedMul: number;
  floatMul: number;
  morphMul: number;
  bounceAmp: number;
  bounceFreq: number;
  lobeTopShift: number;
  lobeBottomShift: number;
  leftEyeRx: number;
  leftEyeRy: number;
  rightEyeRx: number;
  rightEyeRy: number;
  leftEyeDy: number;
  rightEyeDy: number;
  eyeBiasX: number;
  eyeBiasY: number;
  happyEyes: number;
  sadLids: number;
  annoyedLids: number;
  blush: number;
  reactionScale: number;
}

const STATE_PROFILES: Record<CharacterState, StateMotionProfile> = {
  idle: {
    scaleX: 1,
    scaleY: 1,
    offsetY: 0,
    tiltDeg: 0,
    speed: 1,
    floatAmp: 5.6,
    morphEnergy: 0.96,
    lobeTopShift: 0,
    lobeBottomShift: 0,
    eyeScale: 1,
    eyeBiasY: 0,
    sleepEyes: 0,
  },
  watching: {
    scaleX: 1,
    scaleY: 1.012,
    offsetY: -0.5,
    tiltDeg: 0,
    speed: 1.02,
    floatAmp: 5.0,
    morphEnergy: 1.02,
    lobeTopShift: 0,
    lobeBottomShift: 0,
    eyeScale: 1.03,
    eyeBiasY: 0,
    sleepEyes: 0,
  },
  listening: {
    scaleX: 0.986,
    scaleY: 1.032,
    offsetY: -3.5,
    tiltDeg: 3.0,
    speed: 1.08,
    floatAmp: 4.4,
    morphEnergy: 1.08,
    lobeTopShift: -1.5,
    lobeBottomShift: 0,
    eyeScale: 1.06,
    eyeBiasY: 2.2,
    sleepEyes: 0,
  },
  thinking: {
    scaleX: 0.982,
    scaleY: 1.028,
    offsetY: -4.2,
    tiltDeg: -3.6,
    speed: 1.08,
    floatAmp: 4.1,
    morphEnergy: 1.24,
    lobeTopShift: -1.8,
    lobeBottomShift: 0,
    eyeScale: 1.01,
    eyeBiasY: -2.0,
    sleepEyes: 0,
  },
  speaking: {
    scaleX: 1.008,
    scaleY: 1.014,
    offsetY: -2.5,
    tiltDeg: 0,
    speed: 1.2,
    floatAmp: 4.4,
    morphEnergy: 1.22,
    lobeTopShift: -0.8,
    lobeBottomShift: 0,
    eyeScale: 1.03,
    eyeBiasY: 0,
    sleepEyes: 0,
  },
  reacting: {
    scaleX: 1,
    scaleY: 1,
    offsetY: 0,
    tiltDeg: 0,
    speed: 1.28,
    floatAmp: 4.8,
    morphEnergy: 1.32,
    lobeTopShift: 0,
    lobeBottomShift: 0,
    eyeScale: 1.04,
    eyeBiasY: 0,
    sleepEyes: 0,
  },
  sleeping: {
    scaleX: 1.068,
    scaleY: 0.918,
    offsetY: 11.5,
    tiltDeg: 0,
    speed: 0.56,
    floatAmp: 2.0,
    morphEnergy: 0.5,
    lobeTopShift: 2.9,
    lobeBottomShift: -2.4,
    eyeScale: 1,
    eyeBiasY: 5,
    sleepEyes: 1,
  },
};

const MOOD_PROFILES: Record<CharacterMood, MoodExpressionProfile> = {
  neutral: {
    scaleX: 1,
    scaleY: 1,
    offsetY: 0,
    tiltDeg: 0,
    wobbleTiltAmp: 1.05,
    wobbleTiltFreq: 0.72,
    speedMul: 1,
    floatMul: 1,
    morphMul: 1,
    bounceAmp: 0,
    bounceFreq: 0,
    lobeTopShift: 0,
    lobeBottomShift: 0,
    leftEyeRx: 10.4,
    leftEyeRy: 15.8,
    rightEyeRx: 10.4,
    rightEyeRy: 15.8,
    leftEyeDy: 0,
    rightEyeDy: 0,
    eyeBiasX: 0,
    eyeBiasY: 0,
    happyEyes: 0,
    sadLids: 0,
    annoyedLids: 0,
    blush: 0,
    reactionScale: 1,
  },
  happy: {
    scaleX: 1.024,
    scaleY: 1.028,
    offsetY: -6.2,
    tiltDeg: 0,
    wobbleTiltAmp: 2.3,
    wobbleTiltFreq: 1.75,
    speedMul: 1.18,
    floatMul: 1.15,
    morphMul: 1.18,
    bounceAmp: 2.4,
    bounceFreq: 3.4,
    lobeTopShift: -1.8,
    lobeBottomShift: 0,
    leftEyeRx: 10.6,
    leftEyeRy: 16.2,
    rightEyeRx: 10.6,
    rightEyeRy: 16.2,
    leftEyeDy: 0,
    rightEyeDy: 0,
    eyeBiasX: 0,
    eyeBiasY: -0.8,
    happyEyes: 1,
    sadLids: 0,
    annoyedLids: 0,
    blush: 0.55,
    reactionScale: 1.12,
  },
  curious: {
    scaleX: 0.992,
    scaleY: 1.024,
    offsetY: -3.0,
    tiltDeg: -7.8,
    wobbleTiltAmp: 1.35,
    wobbleTiltFreq: 1.2,
    speedMul: 1.1,
    floatMul: 0.92,
    morphMul: 1.14,
    bounceAmp: 0,
    bounceFreq: 0,
    lobeTopShift: -1.2,
    lobeBottomShift: 0,
    leftEyeRx: 11.2,
    leftEyeRy: 17.5,
    rightEyeRx: 9.7,
    rightEyeRy: 14.0,
    leftEyeDy: -2.1,
    rightEyeDy: 1.7,
    eyeBiasX: 2.2,
    eyeBiasY: -1.0,
    happyEyes: 0,
    sadLids: 0,
    annoyedLids: 0,
    blush: 0,
    reactionScale: 1.05,
  },
  excited: {
    scaleX: 0.982,
    scaleY: 1.052,
    offsetY: -8.2,
    tiltDeg: 0,
    wobbleTiltAmp: 2.5,
    wobbleTiltFreq: 2.45,
    speedMul: 1.42,
    floatMul: 1.26,
    morphMul: 1.42,
    bounceAmp: 3.8,
    bounceFreq: 4.9,
    lobeTopShift: -2.6,
    lobeBottomShift: 0,
    leftEyeRx: 11.4,
    leftEyeRy: 17.8,
    rightEyeRx: 11.4,
    rightEyeRy: 17.8,
    leftEyeDy: 0,
    rightEyeDy: 0,
    eyeBiasX: 0,
    eyeBiasY: -2.2,
    happyEyes: 0,
    sadLids: 0,
    annoyedLids: 0,
    blush: 0.45,
    reactionScale: 1.25,
  },
  surprised: {
    scaleX: 0.942,
    scaleY: 1.084,
    offsetY: -7.5,
    tiltDeg: 0,
    wobbleTiltAmp: 0.6,
    wobbleTiltFreq: 1.0,
    speedMul: 1.14,
    floatMul: 0.65,
    morphMul: 1.06,
    bounceAmp: 0,
    bounceFreq: 0,
    lobeTopShift: -3.0,
    lobeBottomShift: 1.4,
    leftEyeRx: 11.8,
    leftEyeRy: 19.0,
    rightEyeRx: 11.8,
    rightEyeRy: 19.0,
    leftEyeDy: 0,
    rightEyeDy: 0,
    eyeBiasX: 0,
    eyeBiasY: -3.8,
    happyEyes: 0,
    sadLids: 0,
    annoyedLids: 0,
    blush: 0,
    reactionScale: 1.15,
  },
  confused: {
    scaleX: 1.022,
    scaleY: 0.982,
    offsetY: 1.2,
    tiltDeg: 6.8,
    wobbleTiltAmp: 2.5,
    wobbleTiltFreq: 1.6,
    speedMul: 0.92,
    floatMul: 0.72,
    morphMul: 1.18,
    bounceAmp: 0,
    bounceFreq: 0,
    lobeTopShift: 0,
    lobeBottomShift: 0,
    leftEyeRx: 9.6,
    leftEyeRy: 12.6,
    rightEyeRx: 11.3,
    rightEyeRy: 17.4,
    leftEyeDy: 2.5,
    rightEyeDy: -2.3,
    eyeBiasX: -2.0,
    eyeBiasY: 0,
    happyEyes: 0,
    sadLids: 0,
    annoyedLids: 0,
    blush: 0,
    reactionScale: 0.92,
  },
  shy: {
    scaleX: 0.948,
    scaleY: 0.944,
    offsetY: 4.8,
    tiltDeg: 6.2,
    wobbleTiltAmp: 1.15,
    wobbleTiltFreq: 1.05,
    speedMul: 0.88,
    floatMul: 0.66,
    morphMul: 0.84,
    bounceAmp: 0,
    bounceFreq: 0,
    lobeTopShift: 1.4,
    lobeBottomShift: 0,
    leftEyeRx: 9.5,
    leftEyeRy: 13.6,
    rightEyeRx: 9.5,
    rightEyeRy: 13.6,
    leftEyeDy: 0,
    rightEyeDy: 0,
    eyeBiasX: -6.0,
    eyeBiasY: 5.8,
    happyEyes: 0,
    sadLids: 0,
    annoyedLids: 0,
    blush: 0.95,
    reactionScale: 0.86,
  },
  sad: {
    scaleX: 1.048,
    scaleY: 0.928,
    offsetY: 9.6,
    tiltDeg: -2.8,
    wobbleTiltAmp: 0.7,
    wobbleTiltFreq: 0.5,
    speedMul: 0.64,
    floatMul: 0.48,
    morphMul: 0.64,
    bounceAmp: 0,
    bounceFreq: 0,
    lobeTopShift: 3.0,
    lobeBottomShift: -2.0,
    leftEyeRx: 9.6,
    leftEyeRy: 13.2,
    rightEyeRx: 9.6,
    rightEyeRy: 13.2,
    leftEyeDy: 0,
    rightEyeDy: 0,
    eyeBiasX: 0,
    eyeBiasY: 6.8,
    happyEyes: 0,
    sadLids: 1,
    annoyedLids: 0,
    blush: 0,
    reactionScale: 0.78,
  },
  uncomfortable: {
    scaleX: 0.968,
    scaleY: 0.964,
    offsetY: 3.4,
    tiltDeg: -5.4,
    wobbleTiltAmp: 1.55,
    wobbleTiltFreq: 1.45,
    speedMul: 0.92,
    floatMul: 0.62,
    morphMul: 0.94,
    bounceAmp: 0,
    bounceFreq: 0,
    lobeTopShift: 1.2,
    lobeBottomShift: -0.6,
    leftEyeRx: 9.8,
    leftEyeRy: 13.4,
    rightEyeRx: 9.4,
    rightEyeRy: 12.6,
    leftEyeDy: 0.8,
    rightEyeDy: -0.6,
    eyeBiasX: -3.2,
    eyeBiasY: 2.0,
    happyEyes: 0,
    sadLids: 0.24,
    annoyedLids: 0.44,
    blush: 0,
    reactionScale: 0.9,
  },
  annoyed: {
    scaleX: 1.046,
    scaleY: 0.962,
    offsetY: 2.2,
    tiltDeg: 5.8,
    wobbleTiltAmp: 1.15,
    wobbleTiltFreq: 1.8,
    speedMul: 1.05,
    floatMul: 0.56,
    morphMul: 1.05,
    bounceAmp: 0,
    bounceFreq: 0,
    lobeTopShift: 1.6,
    lobeBottomShift: -0.8,
    leftEyeRx: 10.2,
    leftEyeRy: 12.6,
    rightEyeRx: 10.2,
    rightEyeRy: 12.6,
    leftEyeDy: 0,
    rightEyeDy: 0,
    eyeBiasX: 2.4,
    eyeBiasY: 1.4,
    happyEyes: 0,
    sadLids: 0,
    annoyedLids: 1,
    blush: 0.28,
    reactionScale: 1.04,
  },
  upset: {
    scaleX: 1.032,
    scaleY: 0.938,
    offsetY: 7.4,
    tiltDeg: -6.2,
    wobbleTiltAmp: 0.8,
    wobbleTiltFreq: 0.72,
    speedMul: 0.74,
    floatMul: 0.5,
    morphMul: 0.76,
    bounceAmp: 0,
    bounceFreq: 0,
    lobeTopShift: 2.2,
    lobeBottomShift: -1.4,
    leftEyeRx: 9.5,
    leftEyeRy: 12.8,
    rightEyeRx: 9.5,
    rightEyeRy: 12.8,
    leftEyeDy: 0.6,
    rightEyeDy: 0.6,
    eyeBiasX: -4.2,
    eyeBiasY: 5.2,
    happyEyes: 0,
    sadLids: 0.72,
    annoyedLids: 0.34,
    blush: 0,
    reactionScale: 0.84,
  },
};

function composeStateAndMood(
  state: CharacterState,
  mood: CharacterMood,
  traits: PersonalityTraits = GRAMY_DEFAULT_PERSONALITY.traits,
): ComposedProfile {
  const s = STATE_PROFILES[state];
  const m = MOOD_PROFILES[mood];
  const isSleeping = state === 'sleeping';
  const isThinking = state === 'thinking';

  // While sleeping, sleep posture calmly dominates eyes & bounce while preserving subtle warmth
  const moodWeight = isSleeping ? 0.15 : 1;

  // Personality-aware nuances during Thinking without changing conversational mood or lifecycle
  const thinkingTiltOffset = isThinking
    ? -(traits.curious - 0.65) * 3.8 + (traits.friendly - 0.7) * 1.4
    : 0;
  const thinkingSpeedMul = isThinking
    ? clamp(1 + traits.playful * 0.14 - traits.calm * 0.18 + traits.curious * 0.06, 0.78, 1.22)
    : 1;
  const thinkingFloatMul = isThinking
    ? clamp(1 + traits.playful * 0.16 - traits.calm * 0.12, 0.82, 1.24)
    : 1;
  const thinkingWobbleAmpAdd = isThinking
    ? Math.max(0, traits.playful * 0.55 - traits.calm * 0.25)
    : 0;
  const thinkingEyeBiasX = isThinking ? 1.8 + traits.curious * 1.2 : 0;

  return {
    scaleX: s.scaleX * lerp(1, m.scaleX, moodWeight),
    scaleY: s.scaleY * lerp(1, m.scaleY, moodWeight),
    offsetY: s.offsetY + m.offsetY * moodWeight,
    tiltDeg: s.tiltDeg + thinkingTiltOffset + m.tiltDeg * moodWeight,
    wobbleTiltAmp: (isSleeping ? 0.5 : m.wobbleTiltAmp) + thinkingWobbleAmpAdd,
    wobbleTiltFreq: isSleeping ? 0.45 : m.wobbleTiltFreq,
    speed: s.speed * thinkingSpeedMul * lerp(1, m.speedMul, moodWeight),
    floatAmp: s.floatAmp * thinkingFloatMul * lerp(1, m.floatMul, moodWeight),
    morphEnergy: s.morphEnergy * lerp(1, m.morphMul, moodWeight),
    bounceAmp: isSleeping ? 0 : m.bounceAmp,
    bounceFreq: isSleeping ? 0 : m.bounceFreq,
    lobeTopShift: s.lobeTopShift + m.lobeTopShift * moodWeight,
    lobeBottomShift: s.lobeBottomShift + m.lobeBottomShift * moodWeight,
    leftEyeRx: m.leftEyeRx * s.eyeScale,
    leftEyeRy: m.leftEyeRy * s.eyeScale,
    rightEyeRx: m.rightEyeRx * s.eyeScale,
    rightEyeRy: m.rightEyeRy * s.eyeScale,
    leftEyeDy: m.leftEyeDy * moodWeight,
    rightEyeDy: m.rightEyeDy * moodWeight,
    eyeBiasX: m.eyeBiasX * moodWeight + thinkingEyeBiasX,
    eyeBiasY: s.eyeBiasY + m.eyeBiasY * moodWeight,
    happyEyes: isSleeping ? 0 : m.happyEyes,
    sleepEyes: s.sleepEyes,
    sadLids: isSleeping ? 0 : m.sadLids,
    annoyedLids: isSleeping ? 0 : m.annoyedLids,
    blush: m.blush * (isSleeping ? 0.35 : 1),
    reactionScale: m.reactionScale,
  };
}

interface Circle2D {
  cx: number;
  cy: number;
  r: number;
}

interface Point2D {
  x: number;
  y: number;
}

function normalizeAngle(rad: number): number {
  return ((rad % TWO_PI) + TWO_PI) % TWO_PI;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function computeOuterIntersection(c1: Circle2D, c2: Circle2D): Point2D {
  const dx = c2.cx - c1.cx;
  const dy = c2.cy - c1.cy;
  const d = Math.hypot(dx, dy);

  if (d < 0.001) {
    return { x: c1.cx, y: c1.cy - c1.r };
  }

  const a = (c1.r * c1.r - c2.r * c2.r + d * d) / (2 * d);
  const hSq = Math.max(0, c1.r * c1.r - a * a);
  const h = Math.sqrt(hSq);

  const mx = c1.cx + (a * dx) / d;
  const my = c1.cy + (a * dy) / d;

  return {
    x: mx + (h * dy) / d,
    y: my - (h * dx) / d,
  };
}

function buildCloudPath(circles: Circle2D[]): string {
  const count = circles.length;
  const valleys: Point2D[] = new Array(count);

  for (let i = 0; i < count; i += 1) {
    const prev = circles[(i - 1 + count) % count];
    const curr = circles[i];
    valleys[i] = computeOuterIntersection(prev, curr);
  }

  const parts: string[] = [];

  for (let i = 0; i < count; i += 1) {
    const curr = circles[i];
    const vStart = valleys[i];
    const vEnd = valleys[(i + 1) % count];

    const filletAngle = Math.min(0.28, VALLEY_FILLET_PX / Math.max(12, curr.r));

    const rawStartAngle = Math.atan2(vStart.y - curr.cy, vStart.x - curr.cx);
    const rawEndAngle = Math.atan2(vEnd.y - curr.cy, vEnd.x - curr.cx);

    const arcStartAngle = rawStartAngle + filletAngle;
    const arcEndAngle = rawEndAngle - filletAngle;

    const sx = curr.cx + Math.cos(arcStartAngle) * curr.r;
    const sy = curr.cy + Math.sin(arcStartAngle) * curr.r;
    const ex = curr.cx + Math.cos(arcEndAngle) * curr.r;
    const ey = curr.cy + Math.sin(arcEndAngle) * curr.r;

    const sweep = normalizeAngle(arcEndAngle - arcStartAngle);
    const largeArc = sweep > Math.PI ? 1 : 0;

    if (i === 0) {
      parts.push(`M ${sx.toFixed(2)} ${sy.toFixed(2)}`);
    } else {
      parts.push(`Q ${vStart.x.toFixed(2)} ${vStart.y.toFixed(2)} ${sx.toFixed(2)} ${sy.toFixed(2)}`);
    }

    parts.push(
      `A ${curr.r.toFixed(2)} ${curr.r.toFixed(2)} 0 ${largeArc} 1 ${ex.toFixed(2)} ${ey.toFixed(2)}`,
    );
  }

  const firstCircle = circles[0];
  const v0 = valleys[0];
  const firstFillet = Math.min(0.28, VALLEY_FILLET_PX / Math.max(12, firstCircle.r));
  const a0 = Math.atan2(v0.y - firstCircle.cy, v0.x - firstCircle.cx) + firstFillet;
  const startX = firstCircle.cx + Math.cos(a0) * firstCircle.r;
  const startY = firstCircle.cy + Math.sin(a0) * firstCircle.r;
  parts.push(`Q ${v0.x.toFixed(2)} ${v0.y.toFixed(2)} ${startX.toFixed(2)} ${startY.toFixed(2)} Z`);

  return parts.join(' ');
}

export const STATIC_CLOUD_PATH = buildCloudPath(
  BASE_LOBES.map((l) => ({ cx: l.cx, cy: l.cy, r: l.r })),
);

export interface CharacterAnimationRefs {
  containerRef: Ref<HTMLElement | null>;
  dragWrapperRef: Ref<HTMLElement | null>;
  bodyMotionGroupRef: Ref<SVGGElement | null>;
  bodyRotateGroupRef: Ref<SVGGElement | null>;
  bodyScaleGroupRef: Ref<SVGGElement | null>;
  cloudPathRef: Ref<SVGPathElement | null>;
  innerHighlightPathRef: Ref<SVGPathElement | null>;
  eyesGroupRef: Ref<SVGGElement | null>;
  leftEyeRef: Ref<SVGEllipseElement | null>;
  rightEyeRef: Ref<SVGEllipseElement | null>;
  mouthRef: Ref<SVGEllipseElement | null>;
  sleepEyesGroupRef: Ref<SVGGElement | null>;
  happyEyesGroupRef: Ref<SVGGElement | null>;
  sadLidsGroupRef: Ref<SVGGElement | null>;
  annoyedLidsGroupRef: Ref<SVGGElement | null>;
  blushGroupRef: Ref<SVGGElement | null>;
  shadowRef: Ref<HTMLDivElement | null>;
}

export interface CharacterAnimationParams {
  state: DeepReadonly<Ref<CharacterState>>;
  mood: DeepReadonly<Ref<CharacterMood>>;
  personalityTraits?: DeepReadonly<Ref<PersonalityTraits>>;
  reactionVariant: DeepReadonly<Ref<ReactionVariant>>;
  reactionNonce: DeepReadonly<Ref<number>>;
  microSignal: DeepReadonly<Ref<MicroAnimationSignal>>;
  typingProgress: DeepReadonly<Ref<number>>;
  avoidPointer?: DeepReadonly<Ref<boolean>>;
  animationIntensity: Ref<number>;
  idleAnimationsEnabled: Ref<boolean>;
  interactionSensitivity: Ref<number>;
  prefersReducedMotion: Ref<boolean>;
  isDocumentHidden: Ref<boolean>;
  pointer: PointerSnapshot;
  dragPhysics: DragPhysicsState;
  speakingSignal: SpeakingSignal;
  onCursorNearFace?: () => void;
  refs: CharacterAnimationRefs;
}

/**
 * Drives Gramy's continuous 60fps organic deformation, orthogonal State + Mood blending,
 * amplitude-driven speaking animation, eye anticipation & tracking, blinking,
 * tactile press compression, and near-critically damped drag-and-drop physics.
 */
export function useCharacterAnimation(params: CharacterAnimationParams): void {
  const {
    state,
    mood,
    personalityTraits,
    reactionVariant,
    reactionNonce,
    microSignal,
    typingProgress,
    avoidPointer,
    animationIntensity,
    idleAnimationsEnabled,
    interactionSensitivity,
    prefersReducedMotion,
    isDocumentHidden,
    pointer,
    dragPhysics,
    speakingSignal,
    onCursorNearFace,
    refs,
  } = params;

  let rafId: number | null = null;
  let lastFrameTime = 0;

  // Monotonic phase accumulators (guarantees smooth continuous transitions with zero FM-chirp)
  let elapsedSec = 0;
  let breathPhase = 0;
  let wobblePhase = 0;
  let bouncePhase = 0;
  let speakPhase = 0;

  const liveProfile: ComposedProfile = composeStateAndMood(
    state.value,
    mood.value,
    personalityTraits?.value ?? GRAMY_DEFAULT_PERSONALITY.traits,
  );

  // Smooth speaking amplitude envelope (decoupled from voice UI for real TTS audio readiness)
  let smoothedSpeakAmp = 0;

  // Smooth idle weight so toggling idleAnimationsEnabled fades gracefully
  let idleMotionWeight = idleAnimationsEnabled.value ? 1 : 0;

  // Smooth gaze + anticipation velocity channels
  let gazeX = 0;
  let gazeY = 0;
  let prevTargetGazeX = 0;
  let prevTargetGazeY = 0;
  let gazeAnticipateX = 0;
  let gazeAnticipateY = 0;

  // Body lean & proximity response
  let leanX = 0;
  let leanY = 0;
  let leanTilt = 0;
  let faceRecoilX = 0;
  let faceRecoilY = 0;
  let nearFaceAccumSec = 0;

  // Low-pass filtered drag inertia deformation
  let smoothedDragTilt = 0;
  let smoothedDragStretchX = 1;
  let smoothedDragStretchY = 1;

  // Smoothly blended transient overlay channels
  let transientY = 0;
  let transientTilt = 0;
  let transientScaleX = 1;
  let transientScaleY = 1;
  let transientHappyEyes = 0;
  let transientBlush = 0;

  // Reaction & mood entry pulse state
  let reactionElapsed = 99;
  let activeReaction: ReactionVariant = 'joyful-hop';
  let moodEntryElapsed = 99;
  let lastObservedMood: CharacterMood = mood.value;

  // Micro-animation state
  let microElapsed = 99;
  let activeMicro: MicroAnimationType = 'none';
  let microGlanceX = 0;
  let microGlanceY = 0;

  // Natural blinking & double-blinking
  let nextBlinkAt = 2.2 + Math.random() * 2.6;
  let blinkProgress = 1;
  let pendingDoubleBlink = false;

  function stopLoop(): void {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastFrameTime = 0;
  }

  function startLoop(): void {
    stopLoop();
    if (isDocumentHidden.value || (typeof document !== 'undefined' && document.hidden)) {
      return;
    }
    lastFrameTime = 0;
    rafId = requestAnimationFrame(step);
  }

  function suspendForHiddenTab(): void {
    stopLoop();
    dragPhysics.velocityX = 0;
    dragPhysics.velocityY = 0;
    dragPhysics.pressAmount = 0;
    gazeAnticipateX = 0;
    gazeAnticipateY = 0;
    smoothedDragTilt = 0;
    smoothedDragStretchX = 1;
    smoothedDragStretchY = 1;
    smoothedSpeakAmp = 0;
    nearFaceAccumSec = 0;
    reactionElapsed = 99;
    moodEntryElapsed = 99;
    microElapsed = 99;
    activeMicro = 'none';
  }

  const stopWatchVisibility = watch(isDocumentHidden, (hidden) => {
    if (hidden) {
      suspendForHiddenTab();
    } else {
      startLoop();
    }
  });

  const stopWatchReaction = watch(reactionNonce, () => {
    if (isDocumentHidden.value) {
      return;
    }
    reactionElapsed = 0;
    activeReaction = reactionVariant.value;
    activeMicro = 'none';
    microElapsed = 99;
  });

  const stopWatchMicro = watch(
    () => microSignal.value.nonce,
    () => {
      if (isDocumentHidden.value) {
        return;
      }
      const nextType = microSignal.value.type;
      if (nextType === 'none') {
        return;
      }
      if (nextType === 'double-blink') {
        blinkProgress = 0;
        pendingDoubleBlink = true;
        return;
      }
      activeMicro = nextType;
      microElapsed = 0;
      if (nextType === 'glance') {
        const angle = Math.random() * TWO_PI;
        microGlanceX = Math.cos(angle) * 0.68;
        microGlanceY = Math.sin(angle) * 0.42;
      } else if (nextType === 'look-left') {
        microGlanceX = -0.78;
        microGlanceY = -0.06;
      } else if (nextType === 'look-right') {
        microGlanceX = 0.78;
        microGlanceY = -0.06;
      } else if (nextType === 'look-up') {
        microGlanceX = 0.08;
        microGlanceY = -0.72;
      } else if (nextType === 'look-at-user') {
        microGlanceX = 0;
        microGlanceY = -0.04;
      }
    },
  );

  function applyLayeredTransforms(
    dragX: number,
    dragY: number,
    bodyX: number,
    bodyY: number,
    tiltDeg: number,
    scaleX: number,
    scaleY: number,
    eyeX: number,
    eyeY: number,
  ): void {
    if (refs.dragWrapperRef.value) {
      refs.dragWrapperRef.value.style.transform = `translate3d(${dragX.toFixed(2)}px, ${dragY.toFixed(2)}px, 0)`;
    }
    if (refs.bodyMotionGroupRef.value) {
      refs.bodyMotionGroupRef.value.setAttribute(
        'transform',
        `translate(${bodyX.toFixed(2)} ${bodyY.toFixed(2)})`,
      );
    }
    if (refs.bodyRotateGroupRef.value) {
      refs.bodyRotateGroupRef.value.setAttribute(
        'transform',
        `translate(${BODY_CENTER_X} ${BODY_CENTER_Y}) rotate(${tiltDeg.toFixed(2)}) translate(${-BODY_CENTER_X} ${-BODY_CENTER_Y})`,
      );
    }
    if (refs.bodyScaleGroupRef.value) {
      refs.bodyScaleGroupRef.value.setAttribute(
        'transform',
        `translate(${BODY_CENTER_X} ${BODY_CENTER_Y}) scale(${scaleX.toFixed(4)} ${scaleY.toFixed(4)}) translate(${-BODY_CENTER_X} ${-BODY_CENTER_Y})`,
      );
    }
    if (refs.eyesGroupRef.value) {
      refs.eyesGroupRef.value.setAttribute(
        'transform',
        `translate(${eyeX.toFixed(2)} ${eyeY.toFixed(2)})`,
      );
    }
  }

  function applyReducedMotionPose(): void {
    const profile = composeStateAndMood(
      state.value,
      mood.value,
      personalityTraits?.value ?? GRAMY_DEFAULT_PERSONALITY.traits,
    );

    if (!dragPhysics.isDragging) {
      dragPhysics.currentX = 0;
      dragPhysics.currentY = 0;
      dragPhysics.velocityX = 0;
      dragPhysics.velocityY = 0;
    } else {
      dragPhysics.currentX = dragPhysics.targetX;
      dragPhysics.currentY = dragPhysics.targetY;
    }

    if (refs.cloudPathRef.value) {
      refs.cloudPathRef.value.setAttribute('d', STATIC_CLOUD_PATH);
    }
    if (refs.innerHighlightPathRef.value) {
      refs.innerHighlightPathRef.value.setAttribute('d', STATIC_CLOUD_PATH);
    }

    applyLayeredTransforms(
      dragPhysics.currentX,
      dragPhysics.currentY,
      0,
      profile.offsetY,
      profile.tiltDeg * 0.5,
      profile.scaleX,
      profile.scaleY,
      profile.eyeBiasX,
      profile.eyeBiasY,
    );

    if (refs.leftEyeRef.value && refs.rightEyeRef.value) {
      const openVis = Math.max(0, 1 - profile.sleepEyes - profile.happyEyes);
      refs.leftEyeRef.value.setAttribute('opacity', openVis.toFixed(2));
      refs.rightEyeRef.value.setAttribute('opacity', openVis.toFixed(2));
      refs.leftEyeRef.value.setAttribute('rx', profile.leftEyeRx.toFixed(1));
      refs.leftEyeRef.value.setAttribute('ry', profile.leftEyeRy.toFixed(1));
      refs.rightEyeRef.value.setAttribute('rx', profile.rightEyeRx.toFixed(1));
      refs.rightEyeRef.value.setAttribute('ry', profile.rightEyeRy.toFixed(1));
      refs.leftEyeRef.value.setAttribute('cy', (119 + profile.leftEyeDy).toFixed(1));
      refs.rightEyeRef.value.setAttribute('cy', (119 + profile.rightEyeDy).toFixed(1));
    }
    if (refs.mouthRef.value) {
      refs.mouthRef.value.setAttribute('opacity', speakingSignal.active ? '0.6' : '0');
      refs.mouthRef.value.setAttribute('rx', '4.0');
      refs.mouthRef.value.setAttribute('ry', '2.5');
    }
    if (refs.sleepEyesGroupRef.value) {
      refs.sleepEyesGroupRef.value.setAttribute('opacity', profile.sleepEyes.toFixed(2));
    }
    if (refs.happyEyesGroupRef.value) {
      refs.happyEyesGroupRef.value.setAttribute('opacity', profile.happyEyes.toFixed(2));
    }
    if (refs.sadLidsGroupRef.value) {
      refs.sadLidsGroupRef.value.setAttribute('opacity', profile.sadLids.toFixed(2));
    }
    if (refs.annoyedLidsGroupRef.value) {
      refs.annoyedLidsGroupRef.value.setAttribute('opacity', profile.annoyedLids.toFixed(2));
    }
    if (refs.blushGroupRef.value) {
      refs.blushGroupRef.value.setAttribute('opacity', (profile.blush * 0.52).toFixed(2));
    }
  }

  /**
   * Generates a soft, natural syllable/phrase speech envelope (0..1)
   * with organic pauses between spoken words so Gramy feels like a talking creature
   * rather than a mechanical audio equalizer.
   */
  function sampleDemoSpeechAmplitude(phase: number): number {
    // Slow phrase pause gate (~0.75 Hz) creates natural breathing gaps between words
    const phraseGate = clamp(0.55 + 0.58 * Math.sin(phase * 0.34) + 0.25 * Math.cos(phase * 0.57), 0, 1);
    // Soft syllable cadence (~2.6–3.4 Hz, smooth rounded peaks)
    const syllableA = 0.5 + 0.5 * Math.sin(phase * 1.9);
    const syllableB = 0.5 + 0.5 * Math.sin(phase * 3.15 + 1.2);
    const raw = (syllableA * 0.62 + syllableB * 0.38) * phraseGate;
    return clamp(raw, 0, 1);
  }

  function step(now: number): void {
    rafId = null;

    if (isDocumentHidden.value || (typeof document !== 'undefined' && document.hidden)) {
      lastFrameTime = 0;
      return;
    }

    if (lastFrameTime === 0) {
      lastFrameTime = now;
    }
    const dt = clamp((now - lastFrameTime) / 1000, 0.001, MAX_DT_SEC);
    lastFrameTime = now;

    if (prefersReducedMotion.value) {
      applyReducedMotionPose();
      rafId = requestAnimationFrame(step);
      return;
    }

    const currentState = state.value;
    const currentMood = mood.value;

    if (currentMood !== lastObservedMood) {
      lastObservedMood = currentMood;
      moodEntryElapsed = 0;
    }

    const activeTraits = personalityTraits?.value ?? GRAMY_DEFAULT_PERSONALITY.traits;
    const intensity = clamp(animationIntensity.value, 0.35, 1.8);
    const sensitivity = clamp(interactionSensitivity.value, 0.4, 1.8);
    const targetProfile = composeStateAndMood(currentState, currentMood, activeTraits);

    // Smoothly blend all composed State + Mood profile parameters
    const profileBlend = 1 - Math.exp(-5.0 * dt);
    const keys = Object.keys(liveProfile) as (keyof ComposedProfile)[];
    for (let i = 0; i < keys.length; i += 1) {
      const k = keys[i];
      liveProfile[k] = lerp(liveProfile[k], targetProfile[k], profileBlend);
    }

    // Smoothly enable/disable ambient idle motion based on user settings
    const targetIdleWeight = idleAnimationsEnabled.value ? 1 : 0;
    idleMotionWeight = lerp(idleMotionWeight, targetIdleWeight, 1 - Math.exp(-4.5 * dt));

    // Monotonic phase accumulators
    elapsedSec += dt;
    breathPhase += dt * liveProfile.speed * Math.max(0.15, idleMotionWeight);
    wobblePhase = (wobblePhase + dt * liveProfile.wobbleTiltFreq * Math.max(0.15, idleMotionWeight)) % TWO_PI;
    bouncePhase = (bouncePhase + dt * liveProfile.bounceFreq) % TWO_PI;

    const isSpeaking = speakingSignal.active || currentState === 'speaking';
    if (isSpeaking) {
      const voiceRate = clamp(speakingSignal.speedMultiplier, 0.7, 1.5);
      speakPhase += dt * 4.4 * voiceRate;
    }

    const targetSpeakAmp = isSpeaking
      ? speakingSignal.externalAmplitude !== null
        ? clamp(speakingSignal.externalAmplitude, 0, 1)
        : sampleDemoSpeechAmplitude(speakPhase)
      : 0;

    // Smooth speaking amplitude envelope (fast organic attack, gentle release)
    const speakSmooth = 1 - Math.exp(-(targetSpeakAmp > smoothedSpeakAmp ? 14 : 9) * dt);
    smoothedSpeakAmp = lerp(smoothedSpeakAmp, targetSpeakAmp, speakSmooth);

    reactionElapsed += dt;
    moodEntryElapsed += dt;
    microElapsed += dt;

    const isSleeping = currentState === 'sleeping';
    const isThinking = currentState === 'thinking';
    const isListening = currentState === 'listening';

    // 1. Touch press compression & near-critically damped drag-and-drop spring
    const targetPress = dragPhysics.isPressed && !dragPhysics.isDragging ? 1 : 0;
    dragPhysics.pressAmount += (targetPress - dragPhysics.pressAmount) * (1 - Math.exp(-16 * dt));

    if (dragPhysics.isDragging) {
      const followFactor = 1 - Math.exp(-20 * dt);
      const prevX = dragPhysics.currentX;
      const prevY = dragPhysics.currentY;
      dragPhysics.currentX += (dragPhysics.targetX - dragPhysics.currentX) * followFactor;
      dragPhysics.currentY += (dragPhysics.targetY - dragPhysics.currentY) * followFactor;
      const instVx = (dragPhysics.currentX - prevX) / dt;
      const instVy = (dragPhysics.currentY - prevY) / dt;
      const velSmooth = 1 - Math.exp(-14 * dt);
      dragPhysics.velocityX = lerp(dragPhysics.velocityX, instVx, velSmooth);
      dragPhysics.velocityY = lerp(dragPhysics.velocityY, instVy, velSmooth);
    } else {
      const subSteps = 2;
      const subDt = dt / subSteps;
      for (let s = 0; s < subSteps; s += 1) {
        const ax =
          (dragPhysics.targetX - dragPhysics.currentX) * DRAG_SPRING_STIFFNESS -
          dragPhysics.velocityX * DRAG_SPRING_DAMPING;
        const ay =
          (dragPhysics.targetY - dragPhysics.currentY) * DRAG_SPRING_STIFFNESS -
          dragPhysics.velocityY * DRAG_SPRING_DAMPING;
        dragPhysics.velocityX += ax * subDt;
        dragPhysics.velocityY += ay * subDt;
        dragPhysics.currentX += dragPhysics.velocityX * subDt;
        dragPhysics.currentY += dragPhysics.velocityY * subDt;
      }

      if (
        Math.abs(dragPhysics.currentX - dragPhysics.targetX) < 0.12 &&
        Math.abs(dragPhysics.currentY - dragPhysics.targetY) < 0.12 &&
        Math.hypot(dragPhysics.velocityX, dragPhysics.velocityY) < 0.8
      ) {
        dragPhysics.currentX = dragPhysics.targetX;
        dragPhysics.currentY = dragPhysics.targetY;
        dragPhysics.velocityX = 0;
        dragPhysics.velocityY = 0;
      }
    }

    const dragVelX = clamp(dragPhysics.velocityX / 1100, -0.75, 0.75);
    const dragVelY = clamp(dragPhysics.velocityY / 1100, -0.75, 0.75);
    const dragSpeedNorm = Math.min(1, Math.hypot(dragVelX, dragVelY));
    const targetDragTilt = clamp(dragVelX * 10.5, -8.5, 8.5);
    const targetDragStretchX = clamp(1 + (Math.abs(dragVelX) - Math.abs(dragVelY)) * 0.055, 0.945, 1.055);
    const targetDragStretchY = clamp(1 + (Math.abs(dragVelY) - Math.abs(dragVelX)) * 0.055, 0.945, 1.055);

    const dragDeformSmooth = 1 - Math.exp(-9.5 * dt);
    smoothedDragTilt = lerp(smoothedDragTilt, targetDragTilt, dragDeformSmooth);
    smoothedDragStretchX = lerp(smoothedDragStretchX, targetDragStretchX, dragDeformSmooth);
    smoothedDragStretchY = lerp(smoothedDragStretchY, targetDragStretchY, dragDeformSmooth);

    // 2. Cursor proximity, eye anticipation & face-approach response
    let targetGazeX = 0;
    let targetGazeY = 0;
    let proximity = 0;
    let targetRecoilX = 0;
    let targetRecoilY = 0;

    const isAvoidingPointer =
      Boolean(avoidPointer?.value) ||
      currentMood === 'uncomfortable' ||
      currentMood === 'annoyed' ||
      currentMood === 'upset';
    let avoidTiltBias = 0;

    const container = refs.containerRef.value;
    if (container && pointer.isActive && !isSleeping) {
      const rect = container.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2 + dragPhysics.currentX;
      const centerY = rect.top + rect.height / 2 + dragPhysics.currentY;
      const dx = pointer.clientX - centerX;
      const dy = pointer.clientY - centerY;
      const dist = Math.hypot(dx, dy);

      const maxReach = Math.max(rect.width * 1.35, 330);
      const normalizedDist = Math.min(1, dist / maxReach);
      const angle = Math.atan2(dy, dx);
      const easedReach = Math.tanh(normalizedDist * 1.65);

      targetGazeX = Math.cos(angle) * easedReach;
      targetGazeY = Math.sin(angle) * easedReach;

      const proximityRadius = Math.max(rect.width * 1.85, 390) * (0.75 + sensitivity * 0.25);
      proximity = Math.max(0, 1 - dist / proximityRadius);

      if (isAvoidingPointer && !dragPhysics.isDragging) {
        const avoidRadius = rect.width * 0.98 * (0.85 + sensitivity * 0.15);
        if (dist < avoidRadius) {
          const closeness = 1 - dist / avoidRadius;
          const avoidStrength = currentMood === 'annoyed' ? 1.15 : 0.85;
          targetRecoilX = -Math.cos(angle) * closeness * 16.5 * avoidStrength;
          targetRecoilY = -Math.sin(angle) * closeness * 11.0 * avoidStrength;
          avoidTiltBias = -Math.cos(angle) * closeness * 6.2 * avoidStrength;
          // Subtly avert eyes away from the approaching cursor when needing space
          targetGazeX = lerp(targetGazeX, -Math.cos(angle) * 0.55, closeness * 0.72);
          targetGazeY = lerp(targetGazeY, -Math.sin(angle) * 0.35 + 0.18, closeness * 0.65);
        }
        nearFaceAccumSec = 0;
      } else {
        const faceRadius = rect.width * 0.34 * (0.8 + sensitivity * 0.2);
        if (dist < faceRadius && !dragPhysics.isDragging && !dragPhysics.isPressed) {
          const closeness = 1 - dist / faceRadius;
          targetRecoilX = -Math.cos(angle) * closeness * 5.8 * sensitivity;
          targetRecoilY = -Math.sin(angle) * closeness * 4.0 * sensitivity;
          nearFaceAccumSec += dt;
          if (nearFaceAccumSec > 0.45) {
            nearFaceAccumSec = 0;
            onCursorNearFace?.();
          }
        } else {
          nearFaceAccumSec = Math.max(0, nearFaceAccumSec - dt * 1.5);
        }
      }
    }

    if (dragPhysics.isDragging && dragSpeedNorm > 0.14) {
      targetGazeX = clamp(dragVelX * 1.1, -0.9, 0.9);
      targetGazeY = clamp(dragVelY * 1.0, -0.85, 0.85);
    } else if (isThinking) {
      // Subtle upward/slightly-aside pondering gaze modulated gently by personality traits
      const curiousBias = (activeTraits.curious - activeTraits.calm * 0.4) * 0.12;
      const ponderPace = 0.65 + activeTraits.playful * 0.22 - activeTraits.calm * 0.18;
      const ponderDriftX =
        0.34 + Math.sin(elapsedSec * ponderPace) * (0.14 + Math.max(0, curiousBias) * 0.35);
      const ponderDriftY = -0.34 + Math.cos(elapsedSec * (ponderPace * 0.72)) * 0.08;
      targetGazeX = targetGazeX * 0.2 + ponderDriftX * 0.8;
      targetGazeY = targetGazeY * 0.2 + ponderDriftY * 0.8;
    } else if (isListening) {
      const inputLookX = (typingProgress.value - 0.5) * 0.78;
      const inputLookY = 0.32;
      targetGazeX = targetGazeX * 0.3 + inputLookX * 0.7;
      targetGazeY = targetGazeY * 0.28 + inputLookY * 0.72;
    } else if (isSleeping) {
      targetGazeX = 0;
      targetGazeY = 0.28;
      proximity = 0;
    } else if (!pointer.isActive && idleMotionWeight > 0.1) {
      targetGazeX =
        (Math.sin(elapsedSec * 0.41) * 0.15 + Math.sin(elapsedSec * 0.97) * 0.05) *
        idleMotionWeight;
      targetGazeY =
        (Math.cos(elapsedSec * 0.29) * 0.1 + Math.sin(elapsedSec * 0.67) * 0.04) *
        idleMotionWeight;
    }

    if (
      (activeMicro === 'glance' ||
        activeMicro === 'look-left' ||
        activeMicro === 'look-right' ||
        activeMicro === 'look-up' ||
        activeMicro === 'look-at-user') &&
      microElapsed < 1.35
    ) {
      const glanceEnv = Math.sin((microElapsed / 1.35) * Math.PI);
      targetGazeX = lerp(targetGazeX, microGlanceX, glanceEnv * 0.85);
      targetGazeY = lerp(targetGazeY, microGlanceY, glanceEnv * 0.85);
    }

    const gazeVelX = clamp((targetGazeX - prevTargetGazeX) / dt, -3.2, 3.2);
    const gazeVelY = clamp((targetGazeY - prevTargetGazeY) / dt, -3.2, 3.2);
    prevTargetGazeX = targetGazeX;
    prevTargetGazeY = targetGazeY;

    const anticipateDecay = 1 - Math.exp(-9.5 * dt);
    gazeAnticipateX += (gazeVelX * 0.068 - gazeAnticipateX) * anticipateDecay;
    gazeAnticipateY += (gazeVelY * 0.06 - gazeAnticipateY) * anticipateDecay;

    const eyeSmooth = 1 - Math.exp(-9.0 * dt);
    const bodySmooth = 1 - Math.exp(-4.0 * dt);

    gazeX += (targetGazeX + gazeAnticipateX - gazeX) * eyeSmooth;
    gazeY += (targetGazeY + gazeAnticipateY - gazeY) * eyeSmooth;

    faceRecoilX += (targetRecoilX - faceRecoilX) * (1 - Math.exp(-6.0 * dt));
    faceRecoilY += (targetRecoilY - faceRecoilY) * (1 - Math.exp(-6.0 * dt));

    const leanStrength =
      isSleeping || dragPhysics.isDragging
        ? 0
        : (0.36 + proximity * 0.64) * intensity * sensitivity;
    const leanFactor = isAvoidingPointer ? 0.22 : 1;
    const targetLeanX = targetGazeX * 7.8 * leanStrength * leanFactor + faceRecoilX;
    const targetLeanY = targetGazeY * 4.5 * leanStrength * leanFactor + faceRecoilY;
    const targetTilt = targetGazeX * 4.0 * leanStrength * leanFactor + avoidTiltBias;

    leanX += (targetLeanX - leanX) * bodySmooth;
    leanY += (targetLeanY - leanY) * bodySmooth;
    leanTilt += (targetTilt - leanTilt) * bodySmooth;

    // 3. Temporary reaction & micro-animation layer (scaled subtly by current Mood!)
    let targetTransY = 0;
    let targetTransScaleX = 1;
    let targetTransScaleY = 1;
    let targetTransTilt = 0;
    let targetTransHappyEyes = 0;
    let targetTransBlush = 0;

    if (reactionElapsed < 0.95) {
      const t = reactionElapsed;
      const amp = intensity * liveProfile.reactionScale;
      const endFade = t > 0.7 ? Math.max(0, 1 - (t - 0.7) / 0.25) : 1;

      if (activeReaction === 'joyful-hop') {
        if (t < 0.12) {
          const p = t / 0.12;
          targetTransY = Math.sin(p * Math.PI * 0.5) * 6.5 * amp;
          targetTransScaleX = 1 + 0.075 * p * amp;
          targetTransScaleY = 1 - 0.08 * p * amp;
        } else {
          const p = t - 0.12;
          const jumpArc = Math.sin(Math.min(1, p / 0.44) * Math.PI);
          const landingSquash =
            p > 0.42 ? Math.sin(Math.min(1, (p - 0.42) / 0.34) * Math.PI) * 0.055 : 0;
          targetTransY = (-jumpArc * 23 + landingSquash * 42) * amp * endFade;
          targetTransScaleX = 1 + (-jumpArc * 0.065 + landingSquash) * amp * endFade;
          targetTransScaleY = 1 + (jumpArc * 0.085 - landingSquash) * amp * endFade;
          targetTransTilt = Math.sin(p * 6.8) * Math.exp(-p * 4.5) * 4.5 * amp * endFade;
        }
        targetTransHappyEyes = t > 0.08 && t < 0.72 ? 1 : 0;
      } else if (activeReaction === 'curious-wiggle') {
        const decay = Math.exp(-t * 3.8) * endFade;
        targetTransY = -Math.sin(Math.min(1, t / 0.46) * Math.PI) * 15 * amp;
        targetTransTilt = Math.sin(t * 9.5) * decay * 6.8 * amp;
        targetTransScaleX = 1 + Math.sin(t * 8.5) * decay * 0.05 * amp;
        targetTransScaleY = 1 - Math.sin(t * 8.5) * decay * 0.05 * amp;
        targetTransHappyEyes = t > 0.1 && t < 0.68 ? 1 : 0;
      } else if (activeReaction === 'giggle-squish') {
        const decay = Math.exp(-t * 3.5) * endFade;
        const pulse = Math.sin(t * 10.5);
        targetTransY = -Math.abs(pulse) * decay * 10 * amp;
        targetTransScaleX = 1 + pulse * decay * 0.065 * amp;
        targetTransScaleY = 1 - pulse * decay * 0.062 * amp;
        targetTransTilt = Math.cos(t * 8.0) * decay * 4.8 * amp;
        targetTransHappyEyes = t < 0.78 ? 1 : 0;
        targetTransBlush = t < 0.82 ? 0.65 : 0;
      } else if (activeReaction === 'twirl-pop') {
        const decay = Math.exp(-t * 4.0) * endFade;
        const hop = Math.sin(Math.min(1, t / 0.48) * Math.PI);
        targetTransY = -hop * 24 * amp;
        targetTransTilt = Math.sin(t * 8.2) * decay * 9.2 * amp;
        targetTransScaleX = 1 - hop * 0.068 * amp;
        targetTransScaleY = 1 + hop * 0.092 * amp;
        targetTransHappyEyes = t > 0.06 && t < 0.75 ? 1 : 0;
      } else if (activeReaction === 'shy-tuck') {
        const env = Math.sin(Math.min(1, t / 0.9) * Math.PI);
        targetTransY = env * 5.5 * amp;
        targetTransScaleX = 1 - env * 0.062 * amp;
        targetTransScaleY = 1 - env * 0.055 * amp;
        targetTransTilt = env * 8.2 * amp;
        targetTransBlush = env * 0.95;
      } else if (activeReaction === 'pet-nuzzle') {
        const env = Math.sin(Math.min(1, t / 0.94) * Math.PI);
        targetTransY = env * 3.8 * amp;
        targetTransScaleX = 1 + env * 0.055 * amp;
        targetTransScaleY = 1 - env * 0.042 * amp;
        targetTransTilt = Math.sin(t * 5.6) * env * 6.4 * amp;
        targetTransHappyEyes = env > 0.12 ? 1 : 0;
        targetTransBlush = env * 0.88;
      } else if (activeReaction === 'poke-hop') {
        const pop = Math.sin(Math.min(1, t / 0.36) * Math.PI);
        const settle = t > 0.34 ? Math.sin(Math.min(1, (t - 0.34) / 0.42) * Math.PI) : 0;
        targetTransY = (-pop * 16 + settle * 4.5) * amp * endFade;
        targetTransScaleX = 1 + (-pop * 0.06 + settle * 0.035) * amp * endFade;
        targetTransScaleY = 1 + (pop * 0.085 - settle * 0.03) * amp * endFade;
        targetTransTilt = Math.sin(t * 7.8) * Math.exp(-t * 4.8) * 5.2 * amp * endFade;
      } else if (activeReaction === 'excited-pop') {
        const arcA = Math.sin(Math.min(1, t / 0.38) * Math.PI);
        const arcB = t > 0.36 ? Math.sin(Math.min(1, (t - 0.36) / 0.38) * Math.PI) * 0.72 : 0;
        const combinedArc = arcA + arcB;
        targetTransY = -combinedArc * 21 * amp * endFade;
        targetTransScaleX = 1 - combinedArc * 0.058 * amp * endFade;
        targetTransScaleY = 1 + combinedArc * 0.082 * amp * endFade;
        targetTransTilt = Math.sin(t * 7.6) * Math.exp(-t * 3.2) * 6.5 * amp * endFade;
        targetTransHappyEyes = t > 0.05 && t < 0.8 ? 1 : 0;
        targetTransBlush = t < 0.8 ? 0.55 : 0;
      } else if (activeReaction === 'warm-greet') {
        const env = Math.sin(Math.min(1, t / 0.92) * Math.PI);
        targetTransY = -env * 13 * amp;
        targetTransScaleX = 1 - env * 0.035 * amp;
        targetTransScaleY = 1 + env * 0.055 * amp;
        targetTransTilt = Math.sin(t * 5.2) * env * 6.2 * amp;
        targetTransHappyEyes = env > 0.1 ? 1 : 0;
        targetTransBlush = env * 0.65;
      } else if (activeReaction === 'boundary-recoil') {
        const env = Math.sin(Math.min(1, t / 0.88) * Math.PI);
        targetTransY = env * 5.2 * amp;
        targetTransScaleX = 1 - env * 0.052 * amp;
        targetTransScaleY = 1 - env * 0.044 * amp;
        targetTransTilt = -env * 7.4 * amp;
      } else if (activeReaction === 'annoyed-huff') {
        const puff = Math.sin(Math.min(1, t / 0.52) * Math.PI);
        const settle = t > 0.48 ? Math.sin(Math.min(1, (t - 0.48) / 0.44) * Math.PI) : 0;
        targetTransY = (-puff * 6.5 + settle * 4.2) * amp * endFade;
        targetTransScaleX = 1 + (puff * 0.088 - settle * 0.025) * amp * endFade;
        targetTransScaleY = 1 + (-puff * 0.035 + settle * 0.02) * amp * endFade;
        targetTransTilt = (puff * 7.2 - settle * 3.5) * amp * endFade;
        targetTransBlush = puff * 0.36;
      } else if (activeReaction === 'upset-pout') {
        const env = Math.sin(Math.min(1, t / 0.92) * Math.PI);
        targetTransY = env * 8.6 * amp;
        targetTransScaleX = 1 + env * 0.048 * amp;
        targetTransScaleY = 1 - env * 0.068 * amp;
        targetTransTilt = -env * 7.8 * amp;
      } else if (activeReaction === 'gentle-sigh') {
        const env = Math.sin(Math.min(1, t / 0.94) * Math.PI);
        targetTransY = -env * 3.8 * amp;
        targetTransScaleX = 1 + env * 0.056 * amp;
        targetTransScaleY = 1 + env * 0.036 * amp;
      } else {
        const hop = Math.sin(Math.min(1, t / 0.4) * Math.PI);
        const cushion =
          t > 0.38 ? Math.sin(Math.min(1, (t - 0.38) / 0.34) * Math.PI) * 0.05 : 0;
        targetTransY = (-hop * 18 + cushion * 35) * amp * endFade;
        targetTransScaleX = 1 + (-hop * 0.055 + cushion) * amp * endFade;
        targetTransScaleY = 1 + (hop * 0.072 - cushion) * amp * endFade;
        targetTransTilt = Math.sin(t * 7.0) * Math.exp(-t * 4.6) * 3.4 * amp * endFade;
        targetTransHappyEyes = t > 0.08 && t < 0.62 ? 1 : 0;
      }
    }

    // Crisp single-pulse entry punctuation when switching into Surprised or Excited mood
    if (moodEntryElapsed < 0.38 && (currentMood === 'surprised' || currentMood === 'excited')) {
      const env = Math.sin((moodEntryElapsed / 0.38) * Math.PI);
      const popAmp = currentMood === 'surprised' ? 1 : 0.6;
      targetTransScaleY *= 1 + env * 0.058 * popAmp * intensity;
      targetTransScaleX *= 1 - env * 0.045 * popAmp * intensity;
      targetTransY -= env * 8.5 * popAmp * intensity;
    }

    // Micro-animations
    if (activeMicro === 'wake-stretch' && microElapsed < 1.35) {
      const t = microElapsed;
      if (t < 0.72) {
        const stretch = Math.sin((t / 0.72) * Math.PI * 0.5);
        targetTransScaleY *= 1 + stretch * 0.13 * intensity;
        targetTransScaleX *= 1 - stretch * 0.075 * intensity;
        targetTransY -= stretch * 9.5 * intensity;
        targetTransTilt += Math.sin(t * 3.8) * 3.0 * intensity;
        targetTransHappyEyes = Math.max(targetTransHappyEyes, stretch);
      } else {
        const p = (t - 0.72) / 0.63;
        const easeBack = Math.cos(p * Math.PI * 0.5);
        targetTransScaleY *= 1 + easeBack * 0.13 * intensity;
        targetTransScaleX *= 1 - easeBack * 0.075 * intensity;
        targetTransY -= easeBack * 9.5 * intensity;
        targetTransTilt += Math.sin(p * Math.PI * 2) * (1 - p) * 3.2 * intensity;
        targetTransHappyEyes = Math.max(targetTransHappyEyes, Math.max(0, 1 - p * 1.4));
      }
    } else if (activeMicro === 'puff-sigh' && microElapsed < 1.45) {
      const wave = Math.sin((microElapsed / 1.45) * Math.PI);
      targetTransScaleX *= 1 + wave * 0.05 * intensity;
      targetTransScaleY *= 1 + wave * 0.045 * intensity;
      targetTransY -= wave * 3.2 * intensity;
    } else if (activeMicro === 'tiny-hop' && microElapsed < 0.62) {
      const hop = Math.sin((microElapsed / 0.62) * Math.PI);
      targetTransY -= hop * 10.5 * intensity;
      targetTransScaleY *= 1 + hop * 0.05 * intensity;
      targetTransScaleX *= 1 - hop * 0.04 * intensity;
    } else if (activeMicro === 'tilt-nod' && microElapsed < 1.1) {
      const env = Math.sin((microElapsed / 1.1) * Math.PI);
      targetTransTilt += Math.sin(microElapsed * 7.2) * env * 5.2 * intensity;
      targetTransY += Math.sin(microElapsed * 8.5) * env * 2.0 * intensity;
    } else if ((activeMicro === 'look-left' || activeMicro === 'look-right') && microElapsed < 1.35) {
      const env = Math.sin((microElapsed / 1.35) * Math.PI);
      const dir = activeMicro === 'look-left' ? -1 : 1;
      targetTransTilt += dir * env * 4.4 * intensity;
      targetTransY -= env * 2.0 * intensity;
    } else if (activeMicro === 'look-up' && microElapsed < 1.4) {
      const env = Math.sin((microElapsed / 1.4) * Math.PI);
      targetTransY -= env * 5.0 * intensity;
      targetTransScaleY *= 1 + env * 0.032 * intensity;
      targetTransScaleX *= 1 - env * 0.02 * intensity;
    } else if (activeMicro === 'look-at-user' && microElapsed < 1.25) {
      const env = Math.sin((microElapsed / 1.25) * Math.PI);
      targetTransY -= env * 3.2 * intensity;
      targetTransScaleX *= 1 + env * 0.024 * intensity;
      targetTransScaleY *= 1 + env * 0.024 * intensity;
    } else if (activeMicro === 'pet-sway' && microElapsed < 1.15) {
      const env = Math.sin((microElapsed / 1.15) * Math.PI);
      targetTransTilt += Math.sin(microElapsed * 5.4) * env * 6.0 * intensity;
      targetTransScaleX *= 1 + env * 0.044 * intensity;
      targetTransScaleY *= 1 - env * 0.03 * intensity;
      targetTransHappyEyes = Math.max(targetTransHappyEyes, env * 0.95);
      targetTransBlush = Math.max(targetTransBlush, env * 0.8);
    } else if (activeMicro === 'hold-notice' && microElapsed < 0.95) {
      const env = Math.sin((microElapsed / 0.95) * Math.PI);
      targetTransScaleX *= 1 + env * 0.035 * intensity;
      targetTransScaleY *= 1 + env * 0.04 * intensity;
      targetTransY -= env * 3.4 * intensity;
    } else if (activeMicro === 'poke-jolt' && microElapsed < 0.65) {
      const env = Math.sin((microElapsed / 0.65) * Math.PI);
      targetTransY -= env * 11 * intensity;
      targetTransScaleY *= 1 + env * 0.055 * intensity;
      targetTransScaleX *= 1 - env * 0.045 * intensity;
    } else if (activeMicro === 'return-greet' && microElapsed < 1.2) {
      const env = Math.sin((microElapsed / 1.2) * Math.PI);
      targetTransY -= env * 8.5 * intensity;
      targetTransTilt += Math.sin(microElapsed * 5.8) * env * 5.5 * intensity;
      targetTransHappyEyes = Math.max(targetTransHappyEyes, env * 0.95);
      targetTransBlush = Math.max(targetTransBlush, env * 0.55);
    } else if (activeMicro === 'settle-pose' && microElapsed < 0.95) {
      const env = Math.sin((microElapsed / 0.95) * Math.PI);
      targetTransScaleX *= 1 + env * 0.028 * intensity;
      targetTransScaleY *= 1 - env * 0.022 * intensity;
      targetTransY += env * 2.2 * intensity;
    } else if (activeMicro === 'pull-away' && microElapsed < 0.85) {
      const env = Math.sin((microElapsed / 0.85) * Math.PI);
      targetTransScaleX *= 1 - env * 0.042 * intensity;
      targetTransScaleY *= 1 - env * 0.032 * intensity;
      targetTransTilt -= env * 6.5 * intensity;
      targetTransY += env * 3.8 * intensity;
    } else if (activeMicro === 'recover-sigh' && microElapsed < 1.35) {
      const env = Math.sin((microElapsed / 1.35) * Math.PI);
      targetTransScaleX *= 1 + env * 0.048 * intensity;
      targetTransScaleY *= 1 + env * 0.034 * intensity;
      targetTransY -= env * 3.0 * intensity;
    }

    const transBlend = 1 - Math.exp(-18 * dt);
    transientY = lerp(transientY, targetTransY, transBlend);
    transientTilt = lerp(transientTilt, targetTransTilt, transBlend);
    transientScaleX = lerp(transientScaleX, targetTransScaleX, transBlend);
    transientScaleY = lerp(transientScaleY, targetTransScaleY, transBlend);
    transientHappyEyes = lerp(transientHappyEyes, targetTransHappyEyes, transBlend);
    transientBlush = lerp(transientBlush, targetTransBlush, transBlend);

    // Touch press compression
    const pressScaleX = 1 + dragPhysics.pressAmount * 0.08;
    const pressScaleY = 1 - dragPhysics.pressAmount * 0.095;
    const pressOffsetY = dragPhysics.pressAmount * 6.0;

    // 4. Dedicated organic speaking animation (amplitude-driven, soft & expressive)
    const speakY = -smoothedSpeakAmp * 4.8 * intensity;
    const speakScaleY = 1 + smoothedSpeakAmp * 0.042 * intensity;
    const speakScaleX = 1 - smoothedSpeakAmp * 0.026 * intensity;
    const speakTilt = Math.sin(speakPhase * 0.65) * smoothedSpeakAmp * 2.4 * intensity;

    // 5. Persistent idle/mood breathing, floating & buoyant sway
    const breathWave =
      (Math.sin(breathPhase * 1.38) * 0.7 + Math.sin(breathPhase * 0.87 + 1.1) * 0.3) *
      idleMotionWeight;

    const floatY =
      (Math.sin(breathPhase * 1.21) * liveProfile.floatAmp +
        Math.sin(breathPhase * 0.53 + 0.7) * (liveProfile.floatAmp * 0.26)) *
      intensity *
      idleMotionWeight;

    const moodBounceY =
      liveProfile.bounceAmp > 0.05
        ? -Math.abs(Math.sin(bouncePhase)) * liveProfile.bounceAmp * intensity * idleMotionWeight
        : 0;

    const moodBounceSquash =
      liveProfile.bounceAmp > 0.05
        ? Math.cos(bouncePhase * 2) * (liveProfile.bounceAmp * 0.004) * intensity * idleMotionWeight
        : 0;

    const breathScaleX = 1 + breathWave * 0.016 * intensity;
    const breathScaleY = 1 - breathWave * 0.014 * intensity;

    const bodyX = leanX;
    const bodyY =
      liveProfile.offsetY +
      floatY +
      leanY +
      moodBounceY +
      speakY +
      transientY +
      pressOffsetY;

    const totalScaleX = clamp(
      liveProfile.scaleX *
        breathScaleX *
        (1 + moodBounceSquash) *
        speakScaleX *
        transientScaleX *
        pressScaleX *
        smoothedDragStretchX,
      0.82,
      1.22,
    );

    const totalScaleY = clamp(
      liveProfile.scaleY *
        breathScaleY *
        (1 - moodBounceSquash) *
        speakScaleY *
        transientScaleY *
        pressScaleY *
        smoothedDragStretchY,
      0.8,
      1.24,
    );

    const moodWobbleTilt =
      Math.sin(wobblePhase) * liveProfile.wobbleTiltAmp * intensity * idleMotionWeight;

    const totalTilt = clamp(
      liveProfile.tiltDeg +
        moodWobbleTilt +
        speakTilt +
        leanTilt +
        transientTilt +
        smoothedDragTilt,
      -20,
      20,
    );

    // 6. Organic lobe-by-lobe cloud contour morphing (responds subtly to speaking too!)
    const morphEnergy = clamp(liveProfile.morphEnergy * intensity * idleMotionWeight, 0, 1.95);

    const morphedCircles: Circle2D[] = BASE_LOBES.map((lobe, idx) => {
      const waveA = Math.sin(breathPhase * lobe.freq * 1.28 + lobe.phase);
      const waveB = Math.cos(breathPhase * lobe.freq * 0.67 + lobe.phase * 1.47);
      const bounceRipple =
        liveProfile.bounceAmp > 0.1
          ? Math.sin(bouncePhase + idx * 0.95) * 1.1 * intensity * idleMotionWeight
          : 0;
      const speakPuff =
        smoothedSpeakAmp * (0.9 + 0.55 * Math.sin(speakPhase * 0.9 + idx * 0.85)) * intensity;

      const rDelta = clamp((waveA * lobe.amp * 0.7 + bounceRipple) * morphEnergy + speakPuff, -4.2, 4.4);
      const cxDelta = clamp(waveB * lobe.amp * 0.42 * morphEnergy, -3.2, 3.2);
      const cyDelta = clamp(waveA * lobe.amp * 0.4 * morphEnergy, -3.2, 3.2);

      const zoneShiftY =
        lobe.verticalZone < 0
          ? liveProfile.lobeTopShift
          : lobe.verticalZone > 0
            ? liveProfile.lobeBottomShift
            : 0;

      return {
        cx: lobe.cx + cxDelta,
        cy: lobe.cy + cyDelta + zoneShiftY,
        r: lobe.r + rDelta,
      };
    });

    const cloudD = buildCloudPath(morphedCircles);
    if (refs.cloudPathRef.value) {
      refs.cloudPathRef.value.setAttribute('d', cloudD);
    }
    if (refs.innerHighlightPathRef.value) {
      refs.innerHighlightPathRef.value.setAttribute('d', cloudD);
    }

    // 7. Natural blinking, emotional eyes & subtle speaking vocal dot
    const combinedHappyEyes = clamp(
      Math.max(liveProfile.happyEyes, transientHappyEyes),
      0,
      1,
    );
    const combinedSleepEyes = clamp(liveProfile.sleepEyes, 0, 1);
    const combinedSadLids = clamp(liveProfile.sadLids, 0, 1);
    const combinedBlush = clamp(Math.max(liveProfile.blush, transientBlush), 0, 1);

    if (elapsedSec >= nextBlinkAt && combinedSleepEyes < 0.4 && combinedHappyEyes < 0.5) {
      blinkProgress = 0;
      const triggerDouble = Math.random() < 0.24;
      pendingDoubleBlink = triggerDouble;
      nextBlinkAt = elapsedSec + 2.4 + Math.random() * 4.2;
    }

    let blinkScaleY = 1;
    if (blinkProgress < 1) {
      blinkProgress = Math.min(1, blinkProgress + dt / 0.155);
      const closeFactor = Math.sin(blinkProgress * Math.PI);
      blinkScaleY = Math.max(0.08, 1 - closeFactor * 0.92);

      if (blinkProgress >= 1 && pendingDoubleBlink) {
        pendingDoubleBlink = false;
        nextBlinkAt = elapsedSec + 0.12;
      }
    }

    const eyeShiftX = gazeX * 13.0 + liveProfile.eyeBiasX;
    const eyeShiftY =
      gazeY * 9.0 +
      liveProfile.eyeBiasY -
      smoothedSpeakAmp * 1.2 +
      (liveProfile.bounceAmp > 0.1 ? Math.sin(bouncePhase) * 0.65 * idleMotionWeight : 0);

    applyLayeredTransforms(
      dragPhysics.currentX,
      dragPhysics.currentY,
      bodyX,
      bodyY,
      totalTilt,
      totalScaleX,
      totalScaleY,
      eyeShiftX,
      eyeShiftY,
    );

    const eyeMoveStretch = Math.min(0.75, Math.hypot(gazeAnticipateX, gazeAnticipateY) * 2.0);
    const openEyeVisibility = clamp(
      (1 - combinedSleepEyes * 1.45) * (1 - combinedHappyEyes * 1.15),
      0,
      1,
    );

    const leftRy = Math.max(
      1.2,
      (liveProfile.leftEyeRy + eyeMoveStretch) * blinkScaleY * (1 - combinedSleepEyes * 0.85),
    );
    const rightRy = Math.max(
      1.2,
      (liveProfile.rightEyeRy + eyeMoveStretch) * blinkScaleY * (1 - combinedSleepEyes * 0.85),
    );
    const leftRx = liveProfile.leftEyeRx + (1 - blinkScaleY) * 0.9;
    const rightRx = liveProfile.rightEyeRx + (1 - blinkScaleY) * 0.9;

    if (refs.leftEyeRef.value && refs.rightEyeRef.value) {
      refs.leftEyeRef.value.setAttribute('rx', leftRx.toFixed(2));
      refs.leftEyeRef.value.setAttribute('ry', leftRy.toFixed(2));
      refs.leftEyeRef.value.setAttribute('cy', (119 + liveProfile.leftEyeDy).toFixed(2));
      refs.leftEyeRef.value.setAttribute('opacity', openEyeVisibility.toFixed(3));

      refs.rightEyeRef.value.setAttribute('rx', rightRx.toFixed(2));
      refs.rightEyeRef.value.setAttribute('ry', rightRy.toFixed(2));
      refs.rightEyeRef.value.setAttribute('cy', (119 + liveProfile.rightEyeDy).toFixed(2));
      refs.rightEyeRef.value.setAttribute('opacity', openEyeVisibility.toFixed(3));
    }

    // Subtle soft speaking mouth oval — completely invisible unless Gramy is actively speaking
    if (refs.mouthRef.value) {
      const mouthActive = clamp((smoothedSpeakAmp - 0.08) / 0.6, 0, 1) * (1 - combinedSleepEyes);
      const mouthRx = 2.6 + smoothedSpeakAmp * 2.4;
      const mouthRy = 1.2 + smoothedSpeakAmp * 2.5;
      refs.mouthRef.value.setAttribute('rx', mouthRx.toFixed(2));
      refs.mouthRef.value.setAttribute('ry', mouthRy.toFixed(2));
      refs.mouthRef.value.setAttribute('opacity', (mouthActive * 0.72).toFixed(3));
    }

    if (refs.sleepEyesGroupRef.value) {
      const sleepEyeOpacity = clamp((combinedSleepEyes - 0.3) / 0.55, 0, 1);
      refs.sleepEyesGroupRef.value.setAttribute('opacity', sleepEyeOpacity.toFixed(3));
    }

    if (refs.happyEyesGroupRef.value) {
      refs.happyEyesGroupRef.value.setAttribute('opacity', combinedHappyEyes.toFixed(3));
    }

    if (refs.sadLidsGroupRef.value) {
      const sadOpacity = clamp(combinedSadLids * openEyeVisibility, 0, 1);
      refs.sadLidsGroupRef.value.setAttribute('opacity', sadOpacity.toFixed(3));
    }

    if (refs.annoyedLidsGroupRef.value) {
      const annoyedOpacity = clamp(liveProfile.annoyedLids * openEyeVisibility, 0, 1);
      refs.annoyedLidsGroupRef.value.setAttribute('opacity', annoyedOpacity.toFixed(3));
    }

    if (refs.blushGroupRef.value) {
      refs.blushGroupRef.value.setAttribute('opacity', (combinedBlush * 0.52).toFixed(3));
    }

    // 8. Ground shadow responds smoothly to vertical float and drag offset
    if (refs.shadowRef.value) {
      const dragLift = Math.hypot(dragPhysics.currentX, dragPhysics.currentY);
      const liftFade = clamp(1 - dragLift / 260, 0.14, 1);
      const heightFactor = clamp(1 + bodyY * 0.0085 - dragLift * 0.0012, 0.54, 1.18);
      const shadowOpacity = clamp((0.36 + bodyY * 0.0055) * liftFade, 0.08, 0.56);
      refs.shadowRef.value.style.transform = `translate3d(${(bodyX * 0.45 + dragPhysics.currentX * 0.35).toFixed(1)}px, 0, 0) scaleX(${heightFactor.toFixed(3)})`;
      refs.shadowRef.value.style.opacity = shadowOpacity.toFixed(3);
    }

    rafId = requestAnimationFrame(step);
  }

  onMounted(() => {
    startLoop();
  });

  onUnmounted(() => {
    stopWatchVisibility();
    stopWatchReaction();
    stopWatchMicro();
    stopLoop();
  });
}
