import { ALL_CHARACTER_MOODS, type CharacterMood } from '@/types/character';
import type {
  BoundaryReactionOutcome,
  ConversationIntent,
  EmotionalContext,
  EmotionalContinuityDiagnostics,
  EmotionalRecoveryState,
  EmotionalTransitionInfo,
  InteractionOutcome,
  InteractionRecord,
  PersonalityTraits,
} from '@/types/companion';

export interface EmotionalContinuityConfig {
  baselineComfort: number;
  maxHistoryRecords: number;
  memoryHalfLifeMs: number;
  /** Idle recovery tick interval in ms (paused when tab is hidden or context is at baseline) */
  recoveryTickMs: number;
  /** Negative experience decay per second during calm idle */
  negativeDecayPerSec: number;
  /** Positive experience decay per second during calm idle */
  positiveDecayPerSec: number;
  /** Comfort drift back toward baseline per second */
  comfortDriftPerSec: number;
  /** Maximum sessionStorage snapshot age in ms before discarding */
  sessionSnapshotMaxAgeMs: number;
  /** Maximum age for retaining negative mood across page reloads */
  negativeSnapshotMaxAgeMs: number;
  storageKey: string;
}

export const DEFAULT_CONTINUITY_CONFIG: EmotionalContinuityConfig = {
  baselineComfort: 72,
  maxHistoryRecords: 12,
  memoryHalfLifeMs: 55_000,
  recoveryTickMs: 1200,
  negativeDecayPerSec: 3.1,
  positiveDecayPerSec: 2.2,
  comfortDriftPerSec: 2.8,
  sessionSnapshotMaxAgeMs: 10 * 60 * 1000,
  negativeSnapshotMaxAgeMs: 75_000,
  storageKey: 'gramy-ai-emotional-context-v1',
};

export interface RecordInteractionInput {
  type: string;
  label: string;
  intensity: number; // 0..1
  outcome: InteractionOutcome;
  moodImpact?: CharacterMood;
  now?: number;
}

export interface ContextualMoodResolution {
  mood: CharacterMood;
  moodDecayMs: number;
  softenedFromPositive: boolean;
  transitionReason: string | null;
}

export interface RecoveryStepResult {
  changed: boolean;
  suggestedMood: CharacterMood | null;
  reason: string | null;
}

export interface EmotionalContinuityCallbacks {
  onRecoveryTransition?: (nextMood: CharacterMood, reason: string) => void;
  onStateChanged?: () => void;
}

interface StoredEmotionalSnapshot {
  version: 1;
  savedAt: number;
  currentMood: CharacterMood;
  comfort: number;
  positiveExperience: number;
  negativeExperience: number;
  lastInteractionAt: number | null;
  lastEmotionalEventAt: number | null;
  recentInteractions: InteractionRecord[];
}

const NEGATIVE_MOODS = new Set<CharacterMood>(['uncomfortable', 'annoyed', 'upset']);
const POSITIVE_MOODS = new Set<CharacterMood>(['happy', 'excited']);

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function isValidMood(val: unknown): val is CharacterMood {
  return typeof val === 'string' && (ALL_CHARACTER_MOODS as readonly string[]).includes(val);
}

/**
 * Computes weighted recent positive and negative momentum (0..1+) from rolling memory,
 * giving fresher events stronger influence while old events fade naturally.
 */
export function computeRecentMomentum(
  records: readonly InteractionRecord[],
  nowMs: number,
  halfLifeMs = DEFAULT_CONTINUITY_CONFIG.memoryHalfLifeMs,
): { positiveScore: number; negativeScore: number; recentNegativeCount: number; recentPositiveCount: number } {
  let positiveScore = 0;
  let negativeScore = 0;
  let recentNegativeCount = 0;
  let recentPositiveCount = 0;

  for (const rec of records) {
    const ageMs = Math.max(0, nowMs - rec.timestamp);
    const decay = Math.exp((-ageMs * Math.LN2) / Math.max(5000, halfLifeMs));
    const contribution = clamp(rec.intensity, 0.1, 1) * decay;

    if (rec.outcome === 'positive') {
      positiveScore += contribution;
      if (ageMs <= 35_000) {
        recentPositiveCount += 1;
      }
    } else if (rec.outcome === 'negative') {
      negativeScore += contribution;
      if (ageMs <= 45_000) {
        recentNegativeCount += 1;
      }
    }
  }

  return { positiveScore, negativeScore, recentNegativeCount, recentPositiveCount };
}

/**
 * Emotional Continuity Engine v1.
 * Maintains session-scoped emotional context, bounded short-term memory,
 * contextual Mood transitions, and gradual visibility-safe recovery.
 * Cooperates with InteractionBoundaryController without duplicating tolerance math.
 */
export class EmotionalContinuityEngine {
  private readonly config: EmotionalContinuityConfig;
  private readonly callbacks: EmotionalContinuityCallbacks;

  private context: EmotionalContext;
  private recordCounter = 0;
  private lastInteractionLabel: string | null = null;
  private lastEmotionalEventLabel: string | null = null;
  private lastTransition: EmotionalTransitionInfo | null = null;

  private recoveryTimer: ReturnType<typeof setInterval> | null = null;
  private lastRecoveryTickAt = 0;
  private isHiddenPaused = false;
  private isUserInteracting = false;
  private latestBoundaryStress = 0;
  private calmTrait = 0.8;

  constructor(
    callbacks: EmotionalContinuityCallbacks = {},
    config: Partial<EmotionalContinuityConfig> = {},
  ) {
    this.callbacks = callbacks;
    this.config = { ...DEFAULT_CONTINUITY_CONFIG, ...config };
    this.context = this.createBaselineContext();
    this.restoreSessionSnapshot();
  }

  private createBaselineContext(): EmotionalContext {
    return {
      currentMood: 'neutral',
      comfort: this.config.baselineComfort,
      positiveExperience: 8,
      negativeExperience: 0,
      lastInteractionAt: null,
      lastEmotionalEventAt: null,
      recentInteractions: [],
    };
  }

  private restoreSessionSnapshot(): void {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return;
    }
    try {
      const raw = window.sessionStorage.getItem(this.config.storageKey);
      if (!raw) {
        return;
      }
      const parsed = JSON.parse(raw) as Partial<StoredEmotionalSnapshot>;
      if (!parsed || parsed.version !== 1 || typeof parsed.savedAt !== 'number') {
        return;
      }
      const now = Date.now();
      const ageMs = now - parsed.savedAt;
      if (ageMs < 0 || ageMs > this.config.sessionSnapshotMaxAgeMs) {
        window.sessionStorage.removeItem(this.config.storageKey);
        return;
      }

      // Gently attenuate stored values across page reloads rather than restoring stale extremes
      const gentleAttenuation = Math.exp(-ageMs / 90_000);
      const rawComfort = typeof parsed.comfort === 'number' ? clamp(parsed.comfort, 0, 100) : this.config.baselineComfort;
      const rawPos = typeof parsed.positiveExperience === 'number' ? clamp(parsed.positiveExperience, 0, 100) : 0;
      const rawNeg = typeof parsed.negativeExperience === 'number' ? clamp(parsed.negativeExperience, 0, 100) : 0;

      const restoredPos = Math.round(rawPos * gentleAttenuation);
      const restoredNeg =
        ageMs > this.config.negativeSnapshotMaxAgeMs ? 0 : Math.round(rawNeg * gentleAttenuation * 0.75);
      const restoredComfort = Math.round(
        this.config.baselineComfort + (rawComfort - this.config.baselineComfort) * gentleAttenuation,
      );

      let restoredMood: CharacterMood = isValidMood(parsed.currentMood) ? parsed.currentMood : 'neutral';
      // Never restore expired negative moods indefinitely
      if (NEGATIVE_MOODS.has(restoredMood) && (restoredNeg < 24 || ageMs > this.config.negativeSnapshotMaxAgeMs)) {
        restoredMood = 'neutral';
      }

      const safeRecords: InteractionRecord[] = Array.isArray(parsed.recentInteractions)
        ? parsed.recentInteractions
            .filter(
              (item): item is InteractionRecord =>
                Boolean(item) &&
                typeof item.type === 'string' &&
                typeof item.label === 'string' &&
                typeof item.timestamp === 'number' &&
                typeof item.intensity === 'number' &&
                (item.outcome === 'positive' || item.outcome === 'neutral' || item.outcome === 'negative') &&
                now - item.timestamp <= this.config.sessionSnapshotMaxAgeMs,
            )
            .slice(-this.config.maxHistoryRecords)
        : [];

      this.recordCounter = safeRecords.reduce((maxId, rec) => Math.max(maxId, rec.id || 0), 0);

      this.context = {
        currentMood: restoredMood,
        comfort: clamp(restoredComfort, 0, 100),
        positiveExperience: clamp(restoredPos, 0, 100),
        negativeExperience: clamp(restoredNeg, 0, 100),
        lastInteractionAt: typeof parsed.lastInteractionAt === 'number' ? parsed.lastInteractionAt : null,
        lastEmotionalEventAt:
          typeof parsed.lastEmotionalEventAt === 'number' ? parsed.lastEmotionalEventAt : null,
        recentInteractions: safeRecords,
      };

      const latest = safeRecords[safeRecords.length - 1];
      if (latest) {
        this.lastInteractionLabel = latest.label;
      }

      if (this.needsRecoveryTick()) {
        this.ensureRecoveryLoop();
      }
    } catch {
      // Safely ignore malformed or restricted sessionStorage
    }
  }

  private persistSessionSnapshot(): void {
    if (typeof window === 'undefined' || !window.sessionStorage) {
      return;
    }
    try {
      const snapshot: StoredEmotionalSnapshot = {
        version: 1,
        savedAt: Date.now(),
        currentMood: this.context.currentMood,
        comfort: Math.round(this.context.comfort),
        positiveExperience: Math.round(this.context.positiveExperience),
        negativeExperience: Math.round(this.context.negativeExperience),
        lastInteractionAt: this.context.lastInteractionAt,
        lastEmotionalEventAt: this.context.lastEmotionalEventAt,
        recentInteractions: this.context.recentInteractions.slice(-this.config.maxHistoryRecords),
      };
      window.sessionStorage.setItem(this.config.storageKey, JSON.stringify(snapshot));
    } catch {
      // Ignore storage quota/privacy mode failures
    }
  }

  private needsRecoveryTick(): boolean {
    const comfortDiff = Math.abs(this.context.comfort - this.config.baselineComfort);
    return (
      this.context.negativeExperience > 0.5 ||
      this.context.positiveExperience > 0.5 ||
      comfortDiff > 1.2 ||
      NEGATIVE_MOODS.has(this.context.currentMood)
    );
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
    }, this.config.recoveryTickMs);
  }

  setActiveStateSignals(params: {
    isInteracting?: boolean;
    boundaryStress?: number;
    currentMood?: CharacterMood;
    calmTrait?: number;
  }): void {
    if (typeof params.isInteracting === 'boolean') {
      this.isUserInteracting = params.isInteracting;
    }
    if (typeof params.boundaryStress === 'number') {
      this.latestBoundaryStress = clamp(params.boundaryStress, 0, 100);
    }
    if (params.currentMood) {
      this.context.currentMood = params.currentMood;
    }
    if (typeof params.calmTrait === 'number') {
      this.calmTrait = clamp(params.calmTrait, 0.2, 1);
    }
  }

  syncCurrentMood(mood: CharacterMood): void {
    if (this.context.currentMood !== mood) {
      this.context.currentMood = mood;
      if (this.needsRecoveryTick()) {
        this.ensureRecoveryLoop();
      }
      this.persistSessionSnapshot();
      this.callbacks.onStateChanged?.();
    }
  }

  recordInteraction(input: RecordInteractionInput): InteractionRecord {
    const now = input.now ?? Date.now();
    const intensity = clamp(input.intensity, 0.05, 1);
    this.recordCounter += 1;

    const record: InteractionRecord = {
      id: this.recordCounter,
      type: input.type,
      label: input.label,
      timestamp: now,
      intensity,
      outcome: input.outcome,
      moodImpact: input.moodImpact,
    };

    this.context.recentInteractions = [
      ...this.context.recentInteractions.slice(-(this.config.maxHistoryRecords - 1)),
      record,
    ];
    this.context.lastInteractionAt = now;
    this.lastInteractionLabel = input.label;

    const momentum = computeRecentMomentum(
      this.context.recentInteractions,
      now,
      this.config.memoryHalfLifeMs,
    );

    if (input.outcome === 'positive') {
      // Positive interactions gradually restore comfort and build warmth,
      // but cannot erase strong recent negative experience in a single touch.
      const comfortGain =
        this.context.negativeExperience >= 45
          ? 7 + intensity * 7
          : 5 + intensity * 10;
      const positiveGain =
        this.context.negativeExperience >= 55
          ? 5 + intensity * 7
          : 9 + intensity * 15 + Math.min(8, momentum.recentPositiveCount * 2.2);
      const negativeSoothing = 4 + intensity * 8;

      this.context.comfort = clamp(this.context.comfort + comfortGain, 0, 100);
      this.context.positiveExperience = clamp(
        this.context.positiveExperience + positiveGain,
        0,
        100,
      );
      this.context.negativeExperience = clamp(
        this.context.negativeExperience - negativeSoothing,
        0,
        100,
      );
      this.context.lastEmotionalEventAt = now;
      this.lastEmotionalEventLabel = `${input.label} (+comfort)`;
    } else if (input.outcome === 'negative') {
      // Repeated negative interactions compound slightly to reflect reduced patience
      const repeatAmplifier = 1 + Math.min(0.45, Math.max(0, momentum.recentNegativeCount - 1) * 0.14);
      const comfortDrop = (10 + intensity * 24) * repeatAmplifier;
      const negativeGain = (12 + intensity * 30) * repeatAmplifier;
      const positiveDrop = 8 + intensity * 16;

      this.context.comfort = clamp(this.context.comfort - comfortDrop, 0, 100);
      this.context.negativeExperience = clamp(
        this.context.negativeExperience + negativeGain,
        0,
        100,
      );
      this.context.positiveExperience = clamp(
        this.context.positiveExperience - positiveDrop,
        0,
        100,
      );
      this.context.lastEmotionalEventAt = now;
      this.lastEmotionalEventLabel = `${input.label} (-comfort)`;
    } else {
      // Neutral interactions gently nudge comfort slightly toward baseline if calm
      const drift = (this.config.baselineComfort - this.context.comfort) * 0.06;
      this.context.comfort = clamp(this.context.comfort + drift, 0, 100);
    }

    if (this.needsRecoveryTick()) {
      this.ensureRecoveryLoop();
    }
    this.persistSessionSnapshot();
    this.callbacks.onStateChanged?.();
    return record;
  }

  /**
   * Translates an InteractionBoundaryController outcome into emotional memory
   * without duplicating tolerance calculations.
   */
  recordBoundaryOutcome(outcome: BoundaryReactionOutcome, boundaryStress: number): void {
    this.latestBoundaryStress = clamp(boundaryStress, 0, 100);

    if (outcome.phase === 'recovery') {
      this.context.negativeExperience = Math.max(0, this.context.negativeExperience - 12);
      this.context.comfort = clamp(this.context.comfort + 8, 0, 100);
      this.lastEmotionalEventLabel = 'Calming breath';
      this.context.lastEmotionalEventAt = Date.now();
      this.persistSessionSnapshot();
      this.callbacks.onStateChanged?.();
      return;
    }

    const intensityNorm =
      outcome.intensity === 'excessive' ? 0.95 : outcome.intensity === 'prolonged' ? 0.62 : 0.35;

    if (outcome.interactionType === 'petting' && outcome.phase === 'during-stage-1') {
      this.recordInteraction({
        type: 'petting',
        label: 'Gentle petting',
        intensity: 0.55,
        outcome: 'positive',
        moodImpact: outcome.mood,
      });
      return;
    }

    if (outcome.interactionType === 'petting') {
      const label =
        outcome.phase === 'during-stage-3' ? 'Excessive petting' : 'Prolonged petting';
      this.recordInteraction({
        type: 'petting-boundary',
        label,
        intensity: intensityNorm,
        outcome: 'negative',
        moodImpact: outcome.mood,
      });
      return;
    }

    // Shaking (during or release)
    const isMild = outcome.intensity === 'normal' && outcome.phase === 'during-stage-1';
    const label =
      outcome.phase === 'release'
        ? outcome.intensity === 'excessive'
          ? 'Aggressive shaking'
          : outcome.intensity === 'prolonged'
            ? 'Prolonged shaking'
            : 'Quick shake'
        : outcome.intensity === 'excessive'
          ? 'Rough shaking'
          : 'Shaking';

    this.recordInteraction({
      type: 'shaking',
      label,
      intensity: isMild ? 0.28 : intensityNorm,
      outcome: isMild ? 'neutral' : 'negative',
      moodImpact: outcome.mood,
    });
  }

  /**
   * Resolves the final contextual Mood from an event's candidate mood,
   * preventing abrupt negative -> happy jumps while keeping immediate reactions responsive.
   */
  resolveContextualMood(params: {
    candidateMood: CharacterMood;
    source: 'interaction' | 'petting' | 'boundary' | 'conversation' | 'return' | 'autonomous';
    currentMood: CharacterMood;
    baseDecayMs?: number;
    conversationIntent?: ConversationIntent;
    emotionalTone?: InteractionOutcome;
    proposedIntensity?: number;
    interactionBoundaryActive?: boolean;
    isImmediateReaction?: boolean;
    traits?: PersonalityTraits;
  }): ContextualMoodResolution {
    const {
      candidateMood,
      source,
      currentMood,
      baseDecayMs = 4500,
      conversationIntent,
      emotionalTone,
      proposedIntensity,
      interactionBoundaryActive = false,
      isImmediateReaction = false,
      traits,
    } = params;

    const comfort = this.context.comfort;
    const neg = this.context.negativeExperience;
    const pos = this.context.positiveExperience;
    const calmTrait = traits?.calm ?? this.calmTrait;
    const calmFactor = 1.14 - calmTrait * 0.24;
    const hasBoundaryStress = interactionBoundaryActive || this.latestBoundaryStress >= 48;
    const intensity =
      proposedIntensity !== undefined && Number.isFinite(proposedIntensity)
        ? clamp(proposedIntensity, 0, 1)
        : undefined;

    let finalMood: CharacterMood = candidateMood;
    let softenedFromPositive = false;
    let transitionReason: string | null = null;

    // 1. Immediate responsive reactions (like Surprise jolt or strong negative boundary reactions) stay responsive
    if (isImmediateReaction || source === 'boundary') {
      finalMood = candidateMood;
      if (NEGATIVE_MOODS.has(candidateMood)) {
        transitionReason = `${currentMood} → ${candidateMood} (boundary reaction)`;
      }
    }
    // 2. Gentle petting or positive interaction shortly after strong negative experience:
    //    gradually warms up instead of snapping immediately to Happy / Excited!
    else if (
      (source === 'petting' || source === 'interaction' || source === 'return') &&
      POSITIVE_MOODS.has(candidateMood)
    ) {
      if (neg >= 60 || comfort <= 30 || hasBoundaryStress) {
        finalMood = 'uncomfortable';
        softenedFromPositive = true;
        transitionReason = `${currentMood} → uncomfortable (still cautious)`;
      } else if (neg >= 34 || comfort <= 48) {
        finalMood = source === 'return' ? 'curious' : 'neutral';
        softenedFromPositive = true;
        transitionReason = `${currentMood} → ${finalMood} (gradually relaxing)`;
      } else if (pos >= 58 && candidateMood === 'happy' && source !== 'return' && Math.random() < 0.35) {
        finalMood = 'excited';
        transitionReason = `${currentMood} → excited (playful streak)`;
      }
    }
    // 3. Conversation continuity: AI proposes, Character Engine evaluates against
    //    current Mood, Personality, Emotional Continuity, Recent Interactions, and Interaction Boundaries
    else if (source === 'conversation') {
      if (emotionalTone === 'negative' || NEGATIVE_MOODS.has(candidateMood)) {
        // High-comfort calm Gramy starts cautiously at uncomfortable before annoyed on mild/moderate remarks
        if (
          candidateMood === 'annoyed' &&
          comfort >= 64 &&
          neg < 42 &&
          !hasBoundaryStress &&
          (intensity === undefined || intensity < 0.85)
        ) {
          finalMood = 'uncomfortable';
          transitionReason = `${currentMood} → uncomfortable (cautious reaction to sharp words)`;
        } else if (
          (neg >= 48 || hasBoundaryStress) &&
          (candidateMood === 'uncomfortable' || candidateMood === 'annoyed') &&
          (intensity ?? 0.65) >= 0.7
        ) {
          finalMood = neg >= 68 || this.latestBoundaryStress >= 72 ? 'upset' : 'annoyed';
          transitionReason = `${currentMood} → ${finalMood} (compounded discomfort)`;
        } else {
          finalMood = candidateMood;
          transitionReason = `${currentMood} → ${finalMood} (emotional response to chat)`;
        }
      } else if (emotionalTone === 'positive' || POSITIVE_MOODS.has(candidateMood)) {
        // Positive AI proposals cannot erase accumulated negative experience or bypass active boundaries
        if (
          hasBoundaryStress ||
          neg >= 55 ||
          comfort <= 34 ||
          currentMood === 'upset' ||
          currentMood === 'annoyed'
        ) {
          if (this.latestBoundaryStress >= 68 || neg >= 68 || comfort <= 28) {
            finalMood = 'uncomfortable';
            softenedFromPositive = true;
            transitionReason = `${currentMood} → uncomfortable (boundary/discomfort still active)`;
          } else {
            finalMood = 'neutral';
            softenedFromPositive = true;
            transitionReason = `${currentMood} → neutral (soothed gradually from discomfort)`;
          }
        } else if (neg >= 32 || comfort <= 48 || currentMood === 'uncomfortable') {
          finalMood = 'curious';
          softenedFromPositive = true;
          transitionReason = `${currentMood} → curious (gradually warming up)`;
        } else if (intensity !== undefined && intensity < 0.25 && currentMood !== 'neutral') {
          finalMood = currentMood;
          transitionReason = `Preserved ${currentMood} (low-intensity ${candidateMood})`;
        } else if (
          candidateMood === 'excited' &&
          calmTrait >= 0.88 &&
          (intensity ?? 0.5) < 0.72
        ) {
          finalMood = 'happy';
          transitionReason = `${currentMood} → happy (tempered by calm personality)`;
        }
      } else if (conversationIntent === 'supportive') {
        // Empathetic reaction; preserves calm warmth without jarring jumps
        finalMood = neg >= 55 || hasBoundaryStress ? 'uncomfortable' : 'neutral';
        transitionReason = 'Empathetic conversation';
      } else if (conversationIntent === 'question' || conversationIntent === 'casual') {
        // Neutral questions do not erase an existing negative or strong warm emotional context
        if (hasBoundaryStress || neg >= 44 || comfort <= 42) {
          finalMood =
            neg >= 62 || this.latestBoundaryStress >= 65 ? 'uncomfortable' : 'neutral';
          transitionReason = `Reserved reply (comfort ${Math.round(comfort)}%)`;
        } else if (POSITIVE_MOODS.has(currentMood) && candidateMood === 'curious' && pos >= 48) {
          finalMood = 'happy';
        } else if (
          intensity !== undefined &&
          intensity < 0.25 &&
          currentMood !== 'neutral' &&
          (neg >= 35 || pos >= 45)
        ) {
          finalMood = currentMood;
          transitionReason = `Preserved ${currentMood} (subtle ${candidateMood})`;
        }
      } else if (
        intensity !== undefined &&
        intensity < 0.25 &&
        currentMood !== 'neutral' &&
        (neg >= 35 || pos >= 45)
      ) {
        finalMood = currentMood;
        transitionReason = `Preserved ${currentMood} (low-intensity ${candidateMood})`;
      }
    }
    // 4. Autonomous actions must never randomly overwrite negative or active positive moods
    else if (source === 'autonomous') {
      if (NEGATIVE_MOODS.has(currentMood) || neg >= 26) {
        finalMood = currentMood;
      } else if (POSITIVE_MOODS.has(currentMood) && candidateMood === 'neutral' && pos >= 36) {
        finalMood = currentMood;
      }
    }

    // Contextual persistence duration (not arbitrary fixed timers)
    let decayMs = baseDecayMs;
    if (NEGATIVE_MOODS.has(finalMood)) {
      const severityExtra = (neg / 100) * 4200 + (this.latestBoundaryStress / 100) * 1800;
      decayMs = Math.round(clamp((4800 + severityExtra) * calmFactor, 4600, 10_500));
    } else if (POSITIVE_MOODS.has(finalMood)) {
      const warmthExtra = (pos / 100) * 2600;
      decayMs = Math.round(clamp((baseDecayMs + warmthExtra) * calmFactor, 3600, 8200));
    } else {
      decayMs = Math.round(clamp(baseDecayMs * calmFactor, 2600, 6200));
    }

    if (finalMood !== currentMood) {
      this.recordTransition(
        currentMood,
        finalMood,
        transitionReason ?? `${currentMood} → ${finalMood}`,
      );
    } else if (transitionReason) {
      this.recordTransition(currentMood, finalMood, transitionReason);
    }

    this.context.currentMood = finalMood;
    this.persistSessionSnapshot();
    this.callbacks.onStateChanged?.();

    return {
      mood: finalMood,
      moodDecayMs: decayMs,
      softenedFromPositive,
      transitionReason,
    };
  }

  private recordTransition(fromMood: CharacterMood, toMood: CharacterMood, reason: string): void {
    this.lastTransition = {
      fromMood,
      toMood,
      reason,
      at: Date.now(),
    };
  }

  /**
   * Advances natural emotional recovery by dtSec.
   * Calm, bounded, never locks negative moods permanently.
   */
  stepRecovery(dtSec: number): RecoveryStepResult {
    const dt = clamp(dtSec, 0.05, 2.5);
    const prevComfort = this.context.comfort;
    const prevPos = this.context.positiveExperience;
    const prevNeg = this.context.negativeExperience;

    // Pause active recovery while user is physically handling the character
    if (this.isUserInteracting) {
      return { changed: false, suggestedMood: null, reason: null };
    }

    const calmBoost = 0.85 + this.calmTrait * 0.35;
    // Strong discomfort recovers slightly slower at first, then eases smoothly
    const negPaceFactor = this.context.negativeExperience > 62 ? 0.72 : 1.0;

    if (this.context.negativeExperience > 0) {
      const negStep = this.config.negativeDecayPerSec * calmBoost * negPaceFactor * dt;
      this.context.negativeExperience = Math.max(0, this.context.negativeExperience - negStep);
    }

    if (this.context.positiveExperience > 0) {
      const posStep = this.config.positiveDecayPerSec * dt;
      this.context.positiveExperience = Math.max(0, this.context.positiveExperience - posStep);
    }

    // Comfort glides softly back toward baseline (tempered by any lingering boundary stress)
    const effectiveTargetComfort = clamp(
      this.config.baselineComfort - this.latestBoundaryStress * 0.32,
      20,
      this.config.baselineComfort,
    );
    const comfortDelta = effectiveTargetComfort - this.context.comfort;
    if (Math.abs(comfortDelta) > 0.4) {
      const maxStep = this.config.comfortDriftPerSec * calmBoost * dt;
      this.context.comfort = clamp(
        this.context.comfort + clamp(comfortDelta, -maxStep, maxStep),
        0,
        100,
      );
    } else {
      this.context.comfort = effectiveTargetComfort;
    }

    // Determine gradual Mood step-down transitions
    let suggestedMood: CharacterMood | null = null;
    let reason: string | null = null;
    const curr = this.context.currentMood;

    if ((curr === 'annoyed' || curr === 'upset') && this.context.negativeExperience <= 44 && this.latestBoundaryStress < 42) {
      suggestedMood = 'uncomfortable';
      reason = `${curr} → uncomfortable (cooling down)`;
    } else if (curr === 'uncomfortable' && this.context.negativeExperience <= 16 && this.context.comfort >= 54 && this.latestBoundaryStress < 18) {
      suggestedMood = 'neutral';
      reason = 'uncomfortable → neutral (recovered)';
    } else if ((curr === 'happy' || curr === 'excited') && this.context.positiveExperience <= 10) {
      suggestedMood = 'neutral';
      reason = `${curr} → neutral (calm settle)`;
    }

    if (suggestedMood) {
      this.recordTransition(curr, suggestedMood, reason ?? `${curr} → ${suggestedMood}`);
      this.context.currentMood = suggestedMood;
    }

    const changed =
      suggestedMood !== null ||
      Math.abs(prevComfort - this.context.comfort) >= 0.6 ||
      Math.abs(prevPos - this.context.positiveExperience) >= 0.6 ||
      Math.abs(prevNeg - this.context.negativeExperience) >= 0.6;

    if (!this.needsRecoveryTick()) {
      this.stopRecoveryLoop();
    }

    if (changed) {
      this.persistSessionSnapshot();
      this.callbacks.onStateChanged?.();
    }

    return { changed, suggestedMood, reason };
  }

  private tickRecovery(): void {
    if (this.isHiddenPaused) {
      return;
    }
    const now = Date.now();
    const dtSec = clamp((now - this.lastRecoveryTickAt) / 1000, 0.1, 2.0);
    this.lastRecoveryTickAt = now;

    const result = this.stepRecovery(dtSec);
    if (result.suggestedMood && result.reason) {
      this.callbacks.onRecoveryTransition?.(result.suggestedMood, result.reason);
    }
  }

  // =========================================================================
  // PLAYGROUND CONTROLS
  // =========================================================================

  adjustComfort(delta: number): void {
    const now = Date.now();
    this.context.comfort = clamp(this.context.comfort + delta, 0, 100);
    if (delta < 0) {
      this.context.negativeExperience = clamp(
        this.context.negativeExperience + Math.abs(delta) * 0.75,
        0,
        100,
      );
      this.lastEmotionalEventLabel = `Comfort ${delta}`;
    } else if (delta > 0) {
      this.context.positiveExperience = clamp(
        this.context.positiveExperience + delta * 0.6,
        0,
        100,
      );
      this.context.negativeExperience = clamp(
        this.context.negativeExperience - delta * 0.5,
        0,
        100,
      );
      this.lastEmotionalEventLabel = `Comfort +${delta}`;
    }
    this.context.lastEmotionalEventAt = now;

    if (this.needsRecoveryTick()) {
      this.ensureRecoveryLoop();
    }
    this.persistSessionSnapshot();
    this.callbacks.onStateChanged?.();
  }

  triggerManualRecovery(): RecoveryStepResult {
    // Advance recovery meaningfully (~8s worth of calm rest) for quick developer inspection
    const result = this.stepRecovery(2.5);
    this.context.negativeExperience = Math.max(0, this.context.negativeExperience - 24);
    this.context.comfort = clamp(
      this.context.comfort + (this.config.baselineComfort - this.context.comfort) * 0.5,
      0,
      100,
    );
    this.lastEmotionalEventLabel = 'Manual recovery step';
    this.context.lastEmotionalEventAt = Date.now();

    const curr = this.context.currentMood;
    let suggestedMood = result.suggestedMood;
    let reason = result.reason;

    if (!suggestedMood) {
      if (curr === 'annoyed' || curr === 'upset') {
        suggestedMood = this.context.negativeExperience <= 18 ? 'neutral' : 'uncomfortable';
        reason = `${curr} → ${suggestedMood} (recovery)`;
      } else if (curr === 'uncomfortable' && this.context.negativeExperience <= 20) {
        suggestedMood = 'neutral';
        reason = 'uncomfortable → neutral (recovery)';
      } else if (curr !== 'neutral' && this.context.positiveExperience <= 18) {
        suggestedMood = 'neutral';
        reason = `${curr} → neutral (recovery)`;
      }
    }

    if (suggestedMood && reason) {
      this.recordTransition(curr, suggestedMood, reason);
      this.context.currentMood = suggestedMood;
      this.callbacks.onRecoveryTransition?.(suggestedMood, reason);
    }

    if (this.needsRecoveryTick()) {
      this.ensureRecoveryLoop();
    } else {
      this.stopRecoveryLoop();
    }

    this.persistSessionSnapshot();
    this.callbacks.onStateChanged?.();
    return { changed: true, suggestedMood, reason };
  }

  resetContext(): void {
    this.stopRecoveryLoop();
    this.context = this.createBaselineContext();
    this.lastInteractionLabel = null;
    this.lastEmotionalEventLabel = 'Context reset';
    this.lastTransition = null;
    this.latestBoundaryStress = 0;

    if (typeof window !== 'undefined' && window.sessionStorage) {
      try {
        window.sessionStorage.removeItem(this.config.storageKey);
      } catch {
        // Ignore storage errors
      }
    }
    this.callbacks.onStateChanged?.();
  }

  // =========================================================================
  // VISIBILITY & LIFECYCLE SAFETY
  // =========================================================================

  pauseForHiddenTab(): void {
    this.isHiddenPaused = true;
    this.isUserInteracting = false;
    this.stopRecoveryLoop();
    this.persistSessionSnapshot();
  }

  resumeFromHiddenTab(): void {
    this.isHiddenPaused = false;
    // Do not dump accumulated hidden-tab time as a burst; smoothly resume ticking if needed
    if (this.needsRecoveryTick()) {
      this.ensureRecoveryLoop();
    }
  }

  dispose(): void {
    this.stopRecoveryLoop();
    this.persistSessionSnapshot();
  }

  getContext(): EmotionalContext {
    return {
      ...this.context,
      comfort: Math.round(this.context.comfort),
      positiveExperience: Math.round(this.context.positiveExperience),
      negativeExperience: Math.round(this.context.negativeExperience),
      recentInteractions: [...this.context.recentInteractions],
    };
  }

  getRecoveryStatus(): EmotionalRecoveryState {
    if (this.context.negativeExperience >= 52 || this.context.comfort <= 34) {
      return 'reserved';
    }
    if (this.context.negativeExperience >= 14 || NEGATIVE_MOODS.has(this.context.currentMood)) {
      return 'recovering';
    }
    if (this.context.positiveExperience >= 38 && this.context.comfort >= 78) {
      return 'soothing';
    }
    return 'stable';
  }

  getDiagnostics(): EmotionalContinuityDiagnostics {
    const now = Date.now();
    const activeTransition =
      this.lastTransition && now - this.lastTransition.at <= 12_000
        ? this.lastTransition.reason
        : null;

    return {
      comfort: Math.round(this.context.comfort),
      positiveExperience: Math.round(this.context.positiveExperience),
      negativeExperience: Math.round(this.context.negativeExperience),
      recentRecordCount: this.context.recentInteractions.length,
      recentInteractions: [...this.context.recentInteractions].reverse(),
      lastInteractionLabel: this.lastInteractionLabel,
      lastEmotionalEventLabel: this.lastEmotionalEventLabel,
      recoveryStatus: this.getRecoveryStatus(),
      activeTransition,
    };
  }
}
