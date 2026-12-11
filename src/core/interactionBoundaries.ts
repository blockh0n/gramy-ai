import type { CharacterMood } from '@/types/character';
import type {
  BoundaryDiagnostics,
  BoundaryInteractionType,
  BoundaryReactionDefinition,
  BoundaryReactionOutcome,
  BoundaryReactionPhase,
  InteractionIntensity,
  InteractionSession,
  InteractionStage,
} from '@/types/companion';
import { selectWeightedOption, type WeightedCandidate } from './personalityEngine';

export interface BoundaryThresholds {
  shakeSpeedMinPx: number;
  shakeStage1Stress: number;
  shakeStage2Stress: number;
  shakeStage3Stress: number;
  petStage2Stress: number;
  petStage3Stress: number;
  petContactStressBase: number;
  petDurationStressPerSec: number;
  petSessionIdleEndMs: number;
  pettingRefusalMs: number;
  recoveryPerSecondIdle: number;
  recoveryPerSecondDeep: number;
  recoveryTickMs: number;
  speechMinIntervalMs: number;
}

export const DEFAULT_BOUNDARY_THRESHOLDS: BoundaryThresholds = {
  shakeSpeedMinPx: 14,
  shakeStage1Stress: 18,
  shakeStage2Stress: 46,
  shakeStage3Stress: 76,
  petStage2Stress: 44,
  petStage3Stress: 74,
  petContactStressBase: 14,
  petDurationStressPerSec: 3.4,
  petSessionIdleEndMs: 1850,
  pettingRefusalMs: 6500,
  recoveryPerSecondIdle: 7.5,
  recoveryPerSecondDeep: 9.5,
  recoveryTickMs: 850,
  speechMinIntervalMs: 2200,
};

const INTENSITY_RANK: Record<InteractionIntensity, number> = {
  normal: 1,
  prolonged: 2,
  excessive: 3,
};

/**
 * Curated weighted reaction registry across shaking and petting stages.
 * Emotionally consistent by phase and intensity band, with cooldowns and variation.
 */
export const BOUNDARY_REACTIONS: BoundaryReactionDefinition[] = [
  // --- SHAKING: DURING ---
  {
    id: 'shake-stage1-surprised',
    compatibleTypes: ['shaking'],
    phase: 'during-stage-1',
    mood: 'surprised',
    minIntensity: 'normal',
    maxIntensity: 'normal',
    micro: 'poke-jolt',
    moodDecayMs: 2800,
    cooldownMs: 3200,
    weight: 1.2,
  },
  {
    id: 'shake-stage1-confused',
    compatibleTypes: ['shaking'],
    phase: 'during-stage-1',
    mood: 'confused',
    minIntensity: 'normal',
    maxIntensity: 'normal',
    micro: 'tilt-nod',
    moodDecayMs: 3000,
    cooldownMs: 3500,
    weight: 0.9,
  },
  {
    id: 'shake-stage2-uncomfortable',
    compatibleTypes: ['shaking'],
    phase: 'during-stage-2',
    mood: 'uncomfortable',
    minIntensity: 'prolonged',
    speech: 'Whoa, easy there...',
    speechProbability: 0.6,
    reaction: 'boundary-recoil',
    moodDecayMs: 4200,
    cooldownMs: 5200,
    weight: 1.2,
  },
  {
    id: 'shake-stage2-confused-protest',
    compatibleTypes: ['shaking'],
    phase: 'during-stage-2',
    mood: 'confused',
    minIntensity: 'prolonged',
    speech: 'Hey, slow down!',
    speechProbability: 0.55,
    micro: 'pull-away',
    moodDecayMs: 4000,
    cooldownMs: 5200,
    weight: 1.0,
  },
  {
    id: 'shake-stage3-hey-easy',
    compatibleTypes: ['shaking'],
    phase: 'during-stage-3',
    mood: 'annoyed',
    minIntensity: 'excessive',
    speech: 'Hey! Easy!',
    speechProbability: 0.92,
    reaction: 'annoyed-huff',
    moodDecayMs: 6200,
    cooldownMs: 6500,
    weight: 1.2,
  },
  {
    id: 'shake-stage3-stop-shaking',
    compatibleTypes: ['shaking'],
    phase: 'during-stage-3',
    mood: 'annoyed',
    minIntensity: 'excessive',
    speech: 'Stop shaking me!',
    speechProbability: 0.92,
    reaction: 'annoyed-huff',
    moodDecayMs: 6500,
    cooldownMs: 6500,
    weight: 1.15,
  },

  // --- SHAKING: RELEASE REACTIONS ---
  {
    id: 'shake-release-mild-surprised',
    compatibleTypes: ['shaking'],
    phase: 'release',
    mood: 'surprised',
    minIntensity: 'normal',
    maxIntensity: 'normal',
    micro: 'tilt-nod',
    moodDecayMs: 3200,
    cooldownMs: 3600,
    weight: 1.1,
  },
  {
    id: 'shake-release-mild-what-was-that',
    compatibleTypes: ['shaking'],
    phase: 'release',
    mood: 'confused',
    minIntensity: 'normal',
    maxIntensity: 'prolonged',
    speech: 'What was that?',
    speechProbability: 0.72,
    reaction: 'boundary-recoil',
    moodDecayMs: 4200,
    cooldownMs: 6000,
    weight: 1.15,
  },
  {
    id: 'shake-release-prolonged-gentler',
    compatibleTypes: ['shaking'],
    phase: 'release',
    mood: 'uncomfortable',
    minIntensity: 'prolonged',
    speech: 'Can you be a little gentler?',
    speechProbability: 0.88,
    reaction: 'boundary-recoil',
    moodDecayMs: 5200,
    cooldownMs: 7000,
    weight: 1.25,
  },
  {
    id: 'shake-release-prolonged-sigh',
    compatibleTypes: ['shaking'],
    phase: 'release',
    mood: 'confused',
    minIntensity: 'prolonged',
    maxIntensity: 'prolonged',
    reaction: 'gentle-sigh',
    moodDecayMs: 4400,
    cooldownMs: 5600,
    weight: 0.85,
  },
  {
    id: 'shake-release-excessive-not-nice',
    compatibleTypes: ['shaking'],
    phase: 'release',
    mood: 'annoyed',
    minIntensity: 'excessive',
    speech: "That wasn't very nice!",
    speechProbability: 0.95,
    reaction: 'annoyed-huff',
    moodDecayMs: 6800,
    cooldownMs: 7500,
    weight: 1.35,
  },
  {
    id: 'shake-release-excessive-didnt-like',
    compatibleTypes: ['shaking'],
    phase: 'release',
    mood: 'upset',
    minIntensity: 'excessive',
    speech: "Hey, I didn't like that!",
    speechProbability: 0.95,
    reaction: 'upset-pout',
    moodDecayMs: 7000,
    cooldownMs: 7500,
    weight: 1.3,
  },
  {
    id: 'shake-release-excessive-gentler',
    compatibleTypes: ['shaking'],
    phase: 'release',
    mood: 'annoyed',
    minIntensity: 'excessive',
    speech: 'Can you be a little gentler?',
    speechProbability: 0.92,
    reaction: 'annoyed-huff',
    moodDecayMs: 6400,
    cooldownMs: 7500,
    weight: 1.05,
  },

  // --- PETTING: STAGE 1 (ENJOYING) ---
  {
    id: 'pet-enjoy-hehe',
    compatibleTypes: ['petting'],
    phase: 'during-stage-1',
    mood: 'happy',
    minIntensity: 'normal',
    maxIntensity: 'normal',
    speech: 'Hehe!',
    speechProbability: 0.36,
    reaction: 'pet-nuzzle',
    moodDecayMs: 4600,
    cooldownMs: 5500,
    weight: 1.15,
  },
  {
    id: 'pet-enjoy-feels-nice',
    compatibleTypes: ['petting'],
    phase: 'during-stage-1',
    mood: 'happy',
    minIntensity: 'normal',
    maxIntensity: 'normal',
    speech: 'That feels nice!',
    speechProbability: 0.34,
    micro: 'pet-sway',
    moodDecayMs: 4800,
    cooldownMs: 6200,
    weight: 1.1,
  },
  {
    id: 'pet-enjoy-like-this',
    compatibleTypes: ['petting'],
    phase: 'during-stage-1',
    mood: 'happy',
    minIntensity: 'normal',
    maxIntensity: 'normal',
    speech: 'I like this!',
    speechProbability: 0.32,
    reaction: 'pet-nuzzle',
    moodDecayMs: 4800,
    cooldownMs: 6500,
    weight: 1.0,
  },
  {
    id: 'pet-enjoy-quiet-sway',
    compatibleTypes: ['petting'],
    phase: 'during-stage-1',
    mood: 'happy',
    minIntensity: 'normal',
    maxIntensity: 'normal',
    micro: 'pet-sway',
    moodDecayMs: 4500,
    cooldownMs: 2600,
    weight: 1.25,
  },

  // --- PETTING: STAGE 2 (GENTLE WARNING) ---
  {
    id: 'pet-warn-enough',
    compatibleTypes: ['petting'],
    phase: 'during-stage-2',
    mood: 'uncomfortable',
    minIntensity: 'prolonged',
    speech: "Okay, that's enough...",
    speechProbability: 0.9,
    reaction: 'boundary-recoil',
    moodDecayMs: 5200,
    cooldownMs: 6500,
    weight: 1.25,
  },
  {
    id: 'pet-warn-too-much',
    compatibleTypes: ['petting'],
    phase: 'during-stage-2',
    mood: 'confused',
    minIntensity: 'prolonged',
    speech: 'A little too much!',
    speechProbability: 0.88,
    micro: 'pull-away',
    moodDecayMs: 5000,
    cooldownMs: 6500,
    weight: 1.1,
  },
  {
    id: 'pet-warn-break',
    compatibleTypes: ['petting'],
    phase: 'during-stage-2',
    mood: 'uncomfortable',
    minIntensity: 'prolonged',
    speech: 'Can we take a break?',
    speechProbability: 0.88,
    reaction: 'boundary-recoil',
    moodDecayMs: 5400,
    cooldownMs: 6800,
    weight: 1.15,
  },
  {
    id: 'pet-warn-thats-a-lot',
    compatibleTypes: ['petting'],
    phase: 'during-stage-2',
    mood: 'confused',
    minIntensity: 'prolonged',
    speech: "Hehe... that's a lot!",
    speechProbability: 0.85,
    micro: 'pull-away',
    moodDecayMs: 4800,
    cooldownMs: 6500,
    weight: 1.0,
  },

  // --- PETTING: STAGE 3 (OVERSTIMULATION) ---
  {
    id: 'pet-excess-said-enough',
    compatibleTypes: ['petting'],
    phase: 'during-stage-3',
    mood: 'annoyed',
    minIntensity: 'excessive',
    speech: "Hey! I said that's enough!",
    speechProbability: 0.95,
    reaction: 'annoyed-huff',
    moodDecayMs: 6800,
    cooldownMs: 7200,
    weight: 1.3,
  },
  {
    id: 'pet-excess-little-break',
    compatibleTypes: ['petting'],
    phase: 'during-stage-3',
    mood: 'annoyed',
    minIntensity: 'excessive',
    speech: 'Give me a little break!',
    speechProbability: 0.95,
    reaction: 'annoyed-huff',
    moodDecayMs: 6600,
    cooldownMs: 7200,
    weight: 1.2,
  },
  {
    id: 'pet-excess-too-much',
    compatibleTypes: ['petting'],
    phase: 'during-stage-3',
    mood: 'annoyed',
    minIntensity: 'excessive',
    speech: 'Too much petting!',
    speechProbability: 0.92,
    reaction: 'boundary-recoil',
    moodDecayMs: 6400,
    cooldownMs: 7200,
    weight: 1.15,
  },
  {
    id: 'pet-excess-not-right-now',
    compatibleTypes: ['petting'],
    phase: 'during-stage-3',
    mood: 'annoyed',
    minIntensity: 'excessive',
    speech: 'Not right now!',
    speechProbability: 0.9,
    micro: 'pull-away',
    moodDecayMs: 6200,
    cooldownMs: 6000,
    weight: 1.1,
  },

  // --- RECOVERY REACTIONS ---
  {
    id: 'recovery-gentle-sigh',
    compatibleTypes: ['shaking', 'petting'],
    phase: 'recovery',
    mood: 'neutral',
    minIntensity: 'normal',
    reaction: 'gentle-sigh',
    moodDecayMs: 2800,
    cooldownMs: 5500,
    weight: 1.2,
  },
  {
    id: 'recovery-calm-breath',
    compatibleTypes: ['shaking', 'petting'],
    phase: 'recovery',
    mood: 'neutral',
    minIntensity: 'normal',
    speech: 'Okay... feeling better now.',
    speechProbability: 0.35,
    micro: 'recover-sigh',
    moodDecayMs: 2800,
    cooldownMs: 9000,
    weight: 0.9,
  },
];

export interface BoundaryControllerCallbacks {
  onOutcome: (outcome: BoundaryReactionOutcome) => void;
  onRecovered: () => void;
  onStateChanged?: () => void;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Unified Interaction Boundary & Tolerance Controller.
 * Evaluates prolonged or aggressive interactions (shaking and petting)
 * through a shared gradual stress/tolerance model with weighted reaction
 * selection, cooldowns, and visibility-safe recovery.
 */
export class InteractionBoundaryController {
  private readonly thresholds: BoundaryThresholds;
  private readonly callbacks: BoundaryControllerCallbacks;

  private activeSession: InteractionSession | null = null;
  private accumulatedStress = 0; // 0..100 (Interaction Tolerance = 100 - accumulatedStress)
  private lastStage: InteractionStage = 'idle';
  private lastIntensity: InteractionIntensity = 'normal';
  private lastDurationMs = 0;
  private lastInteractionType: BoundaryInteractionType | 'none' = 'none';
  private lastWarningShown = false;
  private lastReactionId: string | null = null;
  private pettingRefusedUntil = 0;
  private lastSpeechAt = 0;

  // Shaking velocity tracking
  private lastDragX = 0;
  private lastDragY = 0;
  private lastMoveDirX = 0;
  private lastMoveDirY = 0;
  private hasLastDragPoint = false;
  private lastShakeStageEmitAt = 0;

  // Cooldown & anti-repetition tracking
  private readonly reactionCooldowns = new Map<string, number>();
  private readonly recentReactionIds: string[] = [];

  // Single-owner timers (suspended cleanly when tab is hidden)
  private petIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private recoveryTimer: ReturnType<typeof setInterval> | null = null;
  private isHiddenPaused = false;
  private lastRecoveryTickAt = 0;

  constructor(
    callbacks: BoundaryControllerCallbacks,
    thresholds: Partial<BoundaryThresholds> = {},
  ) {
    this.callbacks = callbacks;
    this.thresholds = { ...DEFAULT_BOUNDARY_THRESHOLDS, ...thresholds };
  }

  private clearPetIdleTimer(): void {
    if (this.petIdleTimer !== null) {
      clearTimeout(this.petIdleTimer);
      this.petIdleTimer = null;
    }
  }

  private stopRecoveryLoop(): void {
    if (this.recoveryTimer !== null) {
      clearInterval(this.recoveryTimer);
      this.recoveryTimer = null;
    }
  }

  private ensureRecoveryLoop(): void {
    if (this.isHiddenPaused || this.recoveryTimer !== null) {
      return;
    }
    this.lastRecoveryTickAt = Date.now();
    this.recoveryTimer = setInterval(() => {
      this.tickRecovery();
    }, this.thresholds.recoveryTickMs);
  }

  private tickRecovery(): void {
    if (this.isHiddenPaused) {
      return;
    }
    const now = Date.now();
    const dtSec = clamp((now - this.lastRecoveryTickAt) / 1000, 0.1, 1.5);
    this.lastRecoveryTickAt = now;

    // Do not decay stress while the user is actively interacting
    if (this.activeSession !== null) {
      return;
    }

    const wasRefusing = this.pettingRefusedUntil > now;
    const prevStress = this.accumulatedStress;

    if (this.accumulatedStress > 0) {
      const rate =
        this.accumulatedStress > 60
          ? this.thresholds.recoveryPerSecondDeep
          : this.thresholds.recoveryPerSecondIdle;
      this.accumulatedStress = Math.max(0, this.accumulatedStress - rate * dtSec);
    }

    // Transition from recovering -> idle once stress drops safely low and refusal expires
    if (this.accumulatedStress <= 6 && !wasRefusing) {
      this.accumulatedStress = 0;
      this.pettingRefusedUntil = 0;
      const neededRecoverySignal =
        this.lastStage === 'recovering' ||
        this.lastStage === 'stage-3-excessive' ||
        this.lastStage === 'stage-2-warning';
      this.lastStage = 'idle';
      this.lastIntensity = 'normal';
      this.lastWarningShown = false;
      this.lastInteractionType = 'none';
      this.lastDurationMs = 0;
      this.stopRecoveryLoop();

      if (neededRecoverySignal) {
        this.callbacks.onRecovered();
      }
      this.callbacks.onStateChanged?.();
      return;
    }

    if (Math.abs(prevStress - this.accumulatedStress) > 0.25) {
      this.callbacks.onStateChanged?.();
    }
  }

  private computeIntensity(type: BoundaryInteractionType, stress: number): InteractionIntensity {
    if (type === 'shaking') {
      if (stress >= this.thresholds.shakeStage3Stress) {
        return 'excessive';
      }
      if (stress >= this.thresholds.shakeStage2Stress) {
        return 'prolonged';
      }
      return 'normal';
    }
    if (stress >= this.thresholds.petStage3Stress) {
      return 'excessive';
    }
    if (stress >= this.thresholds.petStage2Stress) {
      return 'prolonged';
    }
    return 'normal';
  }

  private computeStage(type: BoundaryInteractionType, stress: number): InteractionStage {
    const intensity = this.computeIntensity(type, stress);
    if (intensity === 'excessive') {
      return 'stage-3-excessive';
    }
    if (intensity === 'prolonged') {
      return 'stage-2-warning';
    }
    if (type === 'shaking' && stress < this.thresholds.shakeStage1Stress) {
      return 'idle';
    }
    return 'stage-1';
  }

  private selectReaction(
    type: BoundaryInteractionType,
    phase: BoundaryReactionPhase,
    intensity: InteractionIntensity,
    currentMood: CharacterMood,
    forceSpeech = false,
  ): BoundaryReactionOutcome | null {
    const now = Date.now();
    const rank = INTENSITY_RANK[intensity];

    const matching = BOUNDARY_REACTIONS.filter((def) => {
      if (!def.compatibleTypes.includes(type)) {
        return false;
      }
      if (def.phase !== phase) {
        return false;
      }
      if (rank < INTENSITY_RANK[def.minIntensity]) {
        return false;
      }
      if (def.maxIntensity && rank > INTENSITY_RANK[def.maxIntensity]) {
        return false;
      }
      return true;
    });

    if (matching.length === 0) {
      return null;
    }

    // Prefer reactions not currently on cooldown; fall back to all matching if all are cooling down
    const offCooldown = matching.filter((def) => {
      const lastUsed = this.reactionCooldowns.get(def.id) ?? 0;
      return now - lastUsed >= def.cooldownMs;
    });
    const pool = offCooldown.length > 0 ? offCooldown : matching;

    const candidates: WeightedCandidate<BoundaryReactionDefinition>[] = pool.map((def) => {
      // Slight continuity boost if the reaction matches current mood trajectory
      const moodBonus = def.mood === currentMood ? 1.15 : 1.0;
      return {
        id: def.id,
        weight: def.weight * moodBonus,
        value: def,
      };
    });

    const picked = selectWeightedOption(candidates, this.recentReactionIds).value;
    this.reactionCooldowns.set(picked.id, now);
    this.recentReactionIds.push(picked.id);
    if (this.recentReactionIds.length > 5) {
      this.recentReactionIds.shift();
    }
    this.lastReactionId = picked.id;

    // Rate-limit speech bubbles so they appear meaningfully and never spam
    let speechText: string | undefined;
    if (picked.speech) {
      const isHighUrgency =
        forceSpeech ||
        phase === 'during-stage-3' ||
        (phase === 'release' && intensity === 'excessive') ||
        (phase === 'during-stage-2' && type === 'petting');

      const speechCooldownClear =
        now - this.lastSpeechAt >= (isHighUrgency ? 900 : this.thresholds.speechMinIntervalMs);
      const prob = forceSpeech ? 1 : (picked.speechProbability ?? 0.75);

      if (speechCooldownClear && Math.random() <= prob) {
        speechText = picked.speech;
        this.lastSpeechAt = now;
      }
    }

    const stage = this.activeSession?.stage ?? this.lastStage;
    const isUncomfortableOrWorse =
      picked.mood === 'uncomfortable' || picked.mood === 'annoyed' || picked.mood === 'upset';

    return {
      id: picked.id,
      interactionType: type,
      phase,
      stage,
      intensity,
      mood: picked.mood,
      moodDecayMs: picked.moodDecayMs,
      speech: speechText,
      reaction: picked.reaction,
      micro: picked.micro,
      shouldAvoidPointer: isUncomfortableOrWorse,
      refusesPetting: this.isPettingRefused(now),
    };
  }

  private startSession(type: BoundaryInteractionType, now: number): InteractionSession {
    // Prevent duplicate sessions across dragging and petting
    if (this.activeSession && this.activeSession.type !== type) {
      this.clearPetIdleTimer();
      this.activeSession = null;
    }

    if (!this.activeSession) {
      const initialIntensity = this.computeIntensity(type, this.accumulatedStress);
      const initialStage = this.computeStage(type, this.accumulatedStress);
      this.activeSession = {
        type,
        startedAt: now,
        lastActivityAt: now,
        durationMs: 0,
        intensity: initialIntensity,
        stage: initialStage,
        accumulatedStress: this.accumulatedStress,
        directionChanges: 0,
        contactCount: 0,
        warningShown: initialStage === 'stage-2-warning' || initialStage === 'stage-3-excessive',
        excessiveTriggered: initialStage === 'stage-3-excessive',
      };
      this.lastInteractionType = type;
    }

    return this.activeSession;
  }

  // =========================================================================
  // SHAKING (DRAG) LIFECYCLE
  // =========================================================================

  beginShakingWatch(initialX = 0, initialY = 0): void {
    const now = Date.now();
    this.clearPetIdleTimer();
    this.startSession('shaking', now);
    this.lastDragX = initialX;
    this.lastDragY = initialY;
    this.lastMoveDirX = 0;
    this.lastMoveDirY = 0;
    this.hasLastDragPoint = true;
    this.callbacks.onStateChanged?.();
  }

  recordDragSample(
    offsetX: number,
    offsetY: number,
    stepSpeedPx: number,
    currentMood: CharacterMood,
  ): BoundaryReactionOutcome | null {
    const now = Date.now();
    const session = this.startSession('shaking', now);
    session.durationMs = now - session.startedAt;
    session.lastActivityAt = now;

    if (!this.hasLastDragPoint) {
      this.lastDragX = offsetX;
      this.lastDragY = offsetY;
      this.hasLastDragPoint = true;
      return null;
    }

    const dx = offsetX - this.lastDragX;
    const dy = offsetY - this.lastDragY;
    this.lastDragX = offsetX;
    this.lastDragY = offsetY;

    const dirX = Math.abs(dx) > 4 ? Math.sign(dx) : 0;
    const dirY = Math.abs(dy) > 4 ? Math.sign(dy) : 0;

    let reversed = false;
    if (dirX !== 0 && this.lastMoveDirX !== 0 && dirX !== this.lastMoveDirX) {
      reversed = true;
    }
    if (dirY !== 0 && this.lastMoveDirY !== 0 && dirY !== this.lastMoveDirY) {
      reversed = true;
    }
    if (dirX !== 0) {
      this.lastMoveDirX = dirX;
    }
    if (dirY !== 0) {
      this.lastMoveDirY = dirY;
    }

    // Gentle movement does not accumulate shaking stress
    if (stepSpeedPx >= this.thresholds.shakeSpeedMinPx) {
      const speedExcess = clamp((stepSpeedPx - this.thresholds.shakeSpeedMinPx) / 28, 0.15, 2.2);
      const durationFactor = 1 + clamp(session.durationMs / 3500, 0, 0.9);
      let stressGain = speedExcess * 2.1 * durationFactor;

      if (reversed) {
        session.directionChanges += 1;
        stressGain += 6.8 * Math.min(1.6, 0.85 + speedExcess * 0.45);
      }

      this.accumulatedStress = clamp(this.accumulatedStress + stressGain, 0, 100);
    }

    session.accumulatedStress = this.accumulatedStress;
    const prevStage = session.stage;
    const nextIntensity = this.computeIntensity('shaking', this.accumulatedStress);
    const nextStage = this.computeStage('shaking', this.accumulatedStress);

    session.intensity = nextIntensity;
    session.stage = nextStage;
    this.lastStage = nextStage;
    this.lastIntensity = nextIntensity;
    this.lastDurationMs = session.durationMs;

    let outcome: BoundaryReactionOutcome | null = null;
    const canEmitDuring = now - this.lastShakeStageEmitAt >= 680;

    if (nextStage === 'stage-3-excessive' && (!session.excessiveTriggered || (canEmitDuring && now - this.lastShakeStageEmitAt >= 2600))) {
      session.warningShown = true;
      session.excessiveTriggered = true;
      this.lastWarningShown = true;
      this.lastShakeStageEmitAt = now;
      outcome = this.selectReaction('shaking', 'during-stage-3', 'excessive', currentMood);
    } else if (nextStage === 'stage-2-warning' && (!session.warningShown || prevStage !== nextStage)) {
      session.warningShown = true;
      this.lastWarningShown = true;
      this.lastShakeStageEmitAt = now;
      outcome = this.selectReaction('shaking', 'during-stage-2', 'prolonged', currentMood);
    } else if (nextStage === 'stage-1' && prevStage === 'idle' && canEmitDuring) {
      this.lastShakeStageEmitAt = now;
      outcome = this.selectReaction('shaking', 'during-stage-1', 'normal', currentMood);
    }

    if (outcome) {
      this.callbacks.onOutcome(outcome);
    }
    this.callbacks.onStateChanged?.();
    return outcome;
  }

  /**
   * Finalizes a drag/shaking session on release.
   * Returns a context-appropriate release reaction if shaking occurred,
   * or null if it was simply a calm, gentle move.
   */
  finalizeShakingSession(
    currentMood: CharacterMood,
    cancelled = false,
  ): BoundaryReactionOutcome | null {
    const session = this.activeSession?.type === 'shaking' ? this.activeSession : null;
    this.hasLastDragPoint = false;
    this.lastMoveDirX = 0;
    this.lastMoveDirY = 0;

    if (!session) {
      return null;
    }

    const now = Date.now();
    session.durationMs = now - session.startedAt;
    const finalStress = this.accumulatedStress;
    const finalIntensity = this.computeIntensity('shaking', finalStress);
    const hadMeaningfulShake =
      !cancelled &&
      (finalStress >= this.thresholds.shakeStage1Stress ||
        session.directionChanges >= 2 ||
        session.warningShown);

    this.lastDurationMs = session.durationMs;
    this.lastIntensity = finalIntensity;
    this.lastWarningShown = session.warningShown;
    this.activeSession = null;

    if (finalStress > 0) {
      this.ensureRecoveryLoop();
    }

    if (!hadMeaningfulShake) {
      this.lastStage = finalStress > 6 ? 'recovering' : 'idle';
      this.callbacks.onStateChanged?.();
      return null;
    }

    this.lastStage = 'recovering';
    if (finalIntensity === 'excessive') {
      // Brief protective cooldown against immediate affectionate triggers after aggressive shaking
      this.pettingRefusedUntil = Math.max(
        this.pettingRefusedUntil,
        now + Math.round(this.thresholds.pettingRefusalMs * 0.75),
      );
    }

    const outcome = this.selectReaction(
      'shaking',
      'release',
      finalIntensity,
      currentMood,
      finalIntensity === 'excessive',
    );

    if (outcome) {
      this.callbacks.onOutcome(outcome);
    }
    this.callbacks.onStateChanged?.();
    return outcome;
  }

  // =========================================================================
  // PETTING LIFECYCLE (AFFECTION -> GENTLE WARNING -> OVERSTIMULATION)
  // =========================================================================

  isPettingRefused(now = Date.now()): boolean {
    return this.pettingRefusedUntil > now;
  }

  recordPettingContact(
    intensityFactor: number,
    currentMood: CharacterMood,
  ): BoundaryReactionOutcome | null {
    const now = Date.now();

    // If Gramy is currently taking a break from overstimulation, refuse petting playfully
    if (this.isPettingRefused(now)) {
      this.accumulatedStress = clamp(this.accumulatedStress + 6, 0, 100);
      this.lastStage = 'stage-3-excessive';
      this.lastIntensity = 'excessive';
      this.lastInteractionType = 'petting';
      this.ensureRecoveryLoop();
      const refusal = this.selectReaction('petting', 'during-stage-3', 'excessive', currentMood);
      if (refusal) {
        this.callbacks.onOutcome(refusal);
      }
      this.callbacks.onStateChanged?.();
      return refusal;
    }

    const session = this.startSession('petting', now);
    const dtSinceLastSec = clamp((now - session.lastActivityAt) / 1000, 0, 2.5);
    session.lastActivityAt = now;
    session.durationMs = now - session.startedAt;
    session.contactCount += 1;

    // Gradual overstimulation buildup from repeated strokes + continuous duration
    const repeatMultiplier = session.contactCount >= 3 ? 1.18 : 0.92;
    const stressGain =
      (this.thresholds.petContactStressBase * clamp(intensityFactor, 0.7, 1.4) +
        dtSinceLastSec * this.thresholds.petDurationStressPerSec) *
      repeatMultiplier;

    this.accumulatedStress = clamp(this.accumulatedStress + stressGain, 0, 100);
    session.accumulatedStress = this.accumulatedStress;

    const nextIntensity = this.computeIntensity('petting', this.accumulatedStress);
    const nextStage = this.computeStage('petting', this.accumulatedStress);
    session.intensity = nextIntensity;
    session.stage = nextStage;

    this.lastStage = nextStage;
    this.lastIntensity = nextIntensity;
    this.lastDurationMs = session.durationMs;

    let outcome: BoundaryReactionOutcome | null = null;

    if (nextStage === 'stage-3-excessive') {
      session.warningShown = true;
      session.excessiveTriggered = true;
      this.lastWarningShown = true;
      this.pettingRefusedUntil = now + this.thresholds.pettingRefusalMs;
      outcome = this.selectReaction('petting', 'during-stage-3', 'excessive', currentMood, true);
    } else if (nextStage === 'stage-2-warning') {
      const firstWarning = !session.warningShown;
      session.warningShown = true;
      this.lastWarningShown = true;
      outcome = this.selectReaction(
        'petting',
        'during-stage-2',
        'prolonged',
        currentMood,
        firstWarning,
      );
    } else {
      outcome = this.selectReaction('petting', 'during-stage-1', 'normal', currentMood);
    }

    // Schedule clean session finalization once the user stops petting
    this.clearPetIdleTimer();
    this.petIdleTimer = setTimeout(() => {
      this.petIdleTimer = null;
      this.finalizePettingSession(currentMood);
    }, this.thresholds.petSessionIdleEndMs);

    if (outcome) {
      this.callbacks.onOutcome(outcome);
    }
    this.callbacks.onStateChanged?.();
    return outcome;
  }

  finalizePettingSession(currentMood: CharacterMood): void {
    const session = this.activeSession?.type === 'petting' ? this.activeSession : null;
    this.clearPetIdleTimer();
    if (!session) {
      return;
    }

    const wasExcessive = session.excessiveTriggered;
    const wasWarning = session.warningShown;
    this.lastDurationMs = Date.now() - session.startedAt;
    this.lastWarningShown = wasWarning;
    this.activeSession = null;

    if (wasExcessive || wasWarning) {
      this.lastStage = 'recovering';
    } else {
      this.lastStage = 'idle';
    }

    if (this.accumulatedStress > 0) {
      this.ensureRecoveryLoop();
    }

    // Short recovery reaction only after overstimulation stops (not immediately back to Happy!)
    if (wasExcessive) {
      const recovery = this.selectReaction('petting', 'recovery', 'normal', currentMood);
      if (recovery) {
        // Keep mood calmly neutral/recovering rather than jumping to Happy
        this.callbacks.onOutcome(recovery);
      }
    }

    this.callbacks.onStateChanged?.();
  }

  // =========================================================================
  // DEVELOPER PLAYGROUND SIMULATION & RESET HELPERS
  // =========================================================================

  simulateShaking(severity: 'prolonged' | 'aggressive', currentMood: CharacterMood): void {
    const now = Date.now();
    this.clearPetIdleTimer();
    const targetStress =
      severity === 'aggressive'
        ? Math.max(this.accumulatedStress, 88)
        : Math.max(this.accumulatedStress, 58);

    this.accumulatedStress = targetStress;
    const session = this.startSession('shaking', now - (severity === 'aggressive' ? 3200 : 1900));
    session.durationMs = severity === 'aggressive' ? 3200 : 1900;
    session.directionChanges = severity === 'aggressive' ? 9 : 4;
    session.accumulatedStress = targetStress;
    session.intensity = severity === 'aggressive' ? 'excessive' : 'prolonged';
    session.stage = severity === 'aggressive' ? 'stage-3-excessive' : 'stage-2-warning';
    session.warningShown = true;
    session.excessiveTriggered = severity === 'aggressive';

    this.lastStage = session.stage;
    this.lastIntensity = session.intensity;
    this.lastWarningShown = true;
    this.lastDurationMs = session.durationMs;

    // Emit the release reaction directly as if the user just finished that shake
    this.finalizeShakingSession(currentMood, false);
  }

  simulatePetting(severity: 'prolonged' | 'excessive', currentMood: CharacterMood): void {
    const now = Date.now();
    this.clearPetIdleTimer();
    this.pettingRefusedUntil = 0;

    const targetStress =
      severity === 'excessive'
        ? Math.max(this.accumulatedStress, 84)
        : Math.max(this.accumulatedStress, 54);

    this.accumulatedStress = targetStress;
    const session = this.startSession('petting', now - (severity === 'excessive' ? 5400 : 3100));
    session.durationMs = severity === 'excessive' ? 5400 : 3100;
    session.contactCount = severity === 'excessive' ? 6 : 4;
    session.accumulatedStress = targetStress;
    session.intensity = severity === 'excessive' ? 'excessive' : 'prolonged';
    session.stage = severity === 'excessive' ? 'stage-3-excessive' : 'stage-2-warning';
    session.warningShown = true;
    session.excessiveTriggered = severity === 'excessive';

    this.lastStage = session.stage;
    this.lastIntensity = session.intensity;
    this.lastWarningShown = true;
    this.lastDurationMs = session.durationMs;

    if (severity === 'excessive') {
      this.pettingRefusedUntil = now + this.thresholds.pettingRefusalMs;
    }

    const phase: BoundaryReactionPhase =
      severity === 'excessive' ? 'during-stage-3' : 'during-stage-2';
    const outcome = this.selectReaction(
      'petting',
      phase,
      session.intensity,
      currentMood,
      true,
    );

    if (outcome) {
      this.callbacks.onOutcome(outcome);
    }

    this.petIdleTimer = setTimeout(() => {
      this.petIdleTimer = null;
      this.finalizePettingSession(currentMood);
    }, this.thresholds.petSessionIdleEndMs);

    this.callbacks.onStateChanged?.();
  }

  resetTolerance(): void {
    this.clearPetIdleTimer();
    this.stopRecoveryLoop();
    this.activeSession = null;
    this.accumulatedStress = 0;
    this.lastStage = 'idle';
    this.lastIntensity = 'normal';
    this.lastDurationMs = 0;
    this.lastInteractionType = 'none';
    this.lastWarningShown = false;
    this.lastReactionId = null;
    this.pettingRefusedUntil = 0;
    this.hasLastDragPoint = false;
    this.reactionCooldowns.clear();
    this.callbacks.onStateChanged?.();
  }

  // =========================================================================
  // VISIBILITY & LIFECYCLE SAFETY
  // =========================================================================

  pauseForHiddenTab(): void {
    this.isHiddenPaused = true;
    this.clearPetIdleTimer();
    this.stopRecoveryLoop();
    this.activeSession = null;
    this.hasLastDragPoint = false;
  }

  resumeFromHiddenTab(): void {
    this.isHiddenPaused = false;
    // Do not accumulate elapsed hidden time — simply restart smooth recovery from current stress
    if (this.accumulatedStress > 0 || this.isPettingRefused()) {
      this.ensureRecoveryLoop();
    }
  }

  dispose(): void {
    this.clearPetIdleTimer();
    this.stopRecoveryLoop();
    this.activeSession = null;
  }

  getDiagnostics(): BoundaryDiagnostics {
    const now = Date.now();
    const session = this.activeSession;
    const pettingRefused = this.isPettingRefused(now);
    const stress = Math.round(this.accumulatedStress);

    let recoveryStatus: BoundaryDiagnostics['recoveryStatus'] = 'ready';
    if (pettingRefused) {
      recoveryStatus = 'cooling-down';
    } else if (stress > 0 && !session) {
      recoveryStatus = 'recovering';
    }

    return {
      interactionType: session ? session.type : this.lastInteractionType,
      durationMs: session ? now - session.startedAt : this.lastDurationMs,
      intensity: session ? session.intensity : this.lastIntensity,
      accumulatedStress: stress,
      tolerancePercent: clamp(100 - stress, 0, 100),
      stage: session ? session.stage : this.lastStage,
      warningShown: session ? session.warningShown : this.lastWarningShown,
      lastReactionId: this.lastReactionId,
      recoveryStatus,
      pettingRefused,
    };
  }

  shouldAvoidPointer(): boolean {
    const now = Date.now();
    if (this.isPettingRefused(now)) {
      return true;
    }
    const stage = this.activeSession?.stage ?? this.lastStage;
    return stage === 'stage-2-warning' || stage === 'stage-3-excessive';
  }
}
