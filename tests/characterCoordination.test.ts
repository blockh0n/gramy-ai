import test from 'node:test';
import assert from 'node:assert/strict';
import { EmotionalContinuityEngine } from '@/core/emotionalContinuity';
import { getPersonalityProfileById } from '@/core/personalityEngine';
import { buildStructuredSystemPrompt } from '@/intelligence/personalityPromptBuilder';
import { parseAndValidateAIResponse } from '@/intelligence/responseParser';
import {
  buildCoordinatedPayload,
  mapToCharacterConversationIntent,
} from '@/intelligence/responseCoordinator';
import type { CharacterEmotionalSnapshot } from '@/types/intelligence';

function createFreshContinuity(): EmotionalContinuityEngine {
  return new EmotionalContinuityEngine(
    {},
    {
      recoveryTickMs: 60_000, // Keep tests deterministic without background interval ticks
    },
  );
}

test('positive AI proposal is accepted when Character Engine is calm and neutral', () => {
  const continuity = createFreshContinuity();
  const friendly = getPersonalityProfileById('friendly');

  const validated = parseAndValidateAIResponse({
    message: 'That is wonderful news!',
    emotionalIntent: { emotion: 'happy', intensity: 0.65, reason: 'Celebrating with user' },
    conversationalIntent: { type: 'reacting' },
  });

  const payload = buildCoordinatedPayload({
    validated,
    originConversationId: 'chat-1',
    activeConversationId: 'chat-1',
    requestSeq: 1,
    latestRequestSeq: 1,
    channel: 'text',
  });

  const resolved = continuity.resolveContextualMood({
    candidateMood: payload.proposedMood!,
    source: 'conversation',
    currentMood: 'neutral',
    conversationIntent: mapToCharacterConversationIntent(
      payload.conversationalIntent,
      payload.emotionalTone,
    ),
    emotionalTone: payload.emotionalTone,
    proposedIntensity: payload.proposedIntensity,
    traits: friendly.traits,
  });

  assert.equal(resolved.mood, 'happy');
  assert.equal(resolved.softenedFromPositive, false);
  continuity.dispose();
});

test('positive AI proposal cannot abruptly override strong negative Emotional Continuity', () => {
  const continuity = createFreshContinuity();
  const playful = getPersonalityProfileById('playful');

  // Accumulate strong negative physical interactions (e.g. rough shaking)
  continuity.recordInteraction({
    type: 'shaking',
    label: 'Aggressive shaking',
    intensity: 0.95,
    outcome: 'negative',
    moodImpact: 'upset',
  });
  continuity.recordInteraction({
    type: 'shaking',
    label: 'Rough shaking',
    intensity: 0.9,
    outcome: 'negative',
    moodImpact: 'annoyed',
  });

  const resolved = continuity.resolveContextualMood({
    candidateMood: 'excited',
    source: 'conversation',
    currentMood: 'upset',
    conversationIntent: 'positive',
    emotionalTone: 'positive',
    proposedIntensity: 0.85,
    traits: playful.traits,
  });

  assert.equal(resolved.softenedFromPositive, true);
  assert.notEqual(resolved.mood, 'excited');
  assert.notEqual(resolved.mood, 'happy');
  assert.ok(resolved.mood === 'uncomfortable' || resolved.mood === 'neutral');
  continuity.dispose();
});

test('positive AI proposal cannot bypass active Interaction Boundaries stress', () => {
  const continuity = createFreshContinuity();
  continuity.setActiveStateSignals({ boundaryStress: 74, currentMood: 'annoyed' });

  const resolved = continuity.resolveContextualMood({
    candidateMood: 'happy',
    source: 'conversation',
    currentMood: 'annoyed',
    conversationIntent: 'positive',
    emotionalTone: 'positive',
    proposedIntensity: 0.7,
    interactionBoundaryActive: true,
  });

  assert.equal(resolved.softenedFromPositive, true);
  assert.equal(resolved.mood, 'uncomfortable');
  continuity.dispose();
});

test('calm personality tempers moderate excited proposal to happy', () => {
  const continuity = createFreshContinuity();
  const calm = getPersonalityProfileById('calm');

  const resolved = continuity.resolveContextualMood({
    candidateMood: 'excited',
    source: 'conversation',
    currentMood: 'neutral',
    conversationIntent: 'positive',
    emotionalTone: 'positive',
    proposedIntensity: 0.55,
    traits: calm.traits,
  });

  assert.equal(resolved.mood, 'happy');
  continuity.dispose();
});

test('neutral factual response preserves current Mood and emits no visual reaction', () => {
  const validated = parseAndValidateAIResponse({
    message: '2 + 2 is 4.',
    conversationalIntent: { type: 'answering', reason: 'Factual arithmetic' },
  });

  const payload = buildCoordinatedPayload({
    validated,
    originConversationId: 'chat-1',
    activeConversationId: 'chat-1',
    requestSeq: 2,
    latestRequestSeq: 2,
    channel: 'text',
  });

  assert.equal(payload.proposedMood, undefined);
  assert.equal(payload.reaction, undefined);
  assert.equal(payload.emotionalTone, 'neutral');
  assert.equal(payload.applyToCharacter, true);
});

test('unsupported AI emotion is ignored cleanly and behaves as neutral preservation', () => {
  const validated = parseAndValidateAIResponse({
    message: 'Interesting point.',
    emotionalIntent: { emotion: 'nonexistent_mood', intensity: 0.8 },
    conversationalIntent: { type: 'answering' },
  });

  const payload = buildCoordinatedPayload({
    validated,
    originConversationId: 'chat-1',
    activeConversationId: 'chat-1',
    requestSeq: 3,
    latestRequestSeq: 3,
    channel: 'text',
  });

  assert.equal(payload.proposedMood, undefined);
  assert.equal(payload.reaction, undefined);
});

test('personality prompt builder produces distinct 7-dimension prompts and includes interactionBoundaries', () => {
  const snapshot: CharacterEmotionalSnapshot = {
    currentMood: 'uncomfortable',
    currentState: 'idle',
    comfort: 42,
    positiveExperience: 10,
    negativeExperience: 45,
    emotionalIntensity: 0.55,
    recoveryStatus: 'recovering',
    recentInteractions: [],
    interactionBoundaries: {
      tolerancePercent: 48,
      accumulatedStress: 52,
      stage: 'stage-2-warning',
      pettingRefused: true,
      recoveryStatus: 'recovering',
    },
  };

  const curiousProfile = getPersonalityProfileById('curious');
  const calmProfile = getPersonalityProfileById('calm');

  const curiousPrompt = buildStructuredSystemPrompt(
    {
      characterName: 'Gramy',
      personality: curiousProfile,
      dominantTrait: 'curious',
      responseStyle: 'friendly',
      responseLength: 'balanced',
    },
    snapshot,
  );

  const calmPrompt = buildStructuredSystemPrompt(
    {
      characterName: 'Gramy',
      personality: calmProfile,
      dominantTrait: 'calm',
      responseStyle: 'friendly',
      responseLength: 'balanced',
    },
    snapshot,
  );

  assert.notEqual(curiousPrompt.systemPrompt, calmPrompt.systemPrompt);
  assert.ok(curiousPrompt.systemPrompt.includes('Communication style:'));
  assert.ok(curiousPrompt.systemPrompt.includes('Humor frequency:'));
  assert.ok(curiousPrompt.systemPrompt.includes('Question frequency:'));
  assert.ok(curiousPrompt.systemPrompt.includes('Interaction Boundaries: tolerance=48%'));
  assert.ok(curiousPrompt.systemPrompt.includes('personal space requested'));
  assert.ok(curiousPrompt.identityChars > 0);
  assert.ok(curiousPrompt.emotionalContextChars > 0);
});
