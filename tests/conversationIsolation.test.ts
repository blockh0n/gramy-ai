import test from 'node:test';
import assert from 'node:assert/strict';
import { ref, readonly } from 'vue';
import { buildCompanionAIRequest } from '@/intelligence/contextBuilder';
import { getPersonalityProfileById } from '@/core/personalityEngine';
import { useConversations } from '@/composables/useConversations';
import { useCompanionIntelligence } from '@/composables/useCompanionIntelligence';
import type { CharacterController } from '@/composables/useCharacter';
import type { ChatSession } from '@/types/conversation';
import type { AppSettings } from '@/types/settings';
import {
  CompanionAIError,
  type AIProvider,
  type CharacterCoordinationResult,
  type CharacterEmotionalSnapshot,
  type CompanionAIRequest,
  type CoordinatedCharacterPayload,
  type GenerationOptions,
} from '@/types/intelligence';
import type { CharacterMood, CharacterState } from '@/types/character';

const TEST_SETTINGS: AppSettings = {
  general: {
    characterName: 'Gramy',
    language: 'English',
    appearance: 'dark',
    soundEffects: true,
  },
  character: {
    characterSize: 'md',
    idleAnimationsEnabled: true,
    animationIntensity: 1,
    interactionSensitivity: 1,
    autoMoodEnabled: true,
  },
  voice: {
    voiceResponsesEnabled: true,
    volume: 0.85,
    speed: 1,
    selectedVoice: 'soft-cloud',
  },
  assistant: {
    responseStyle: 'friendly',
    responseLength: 'balanced',
    webSearchEnabled: false,
  },
  subscription: {
    currentPlan: 'free',
  },
};

function createSnapshot(): CharacterEmotionalSnapshot {
  return {
    currentMood: 'neutral',
    currentState: 'idle',
    comfort: 72,
    positiveExperience: 10,
    negativeExperience: 0,
    emotionalIntensity: 0.15,
    recoveryStatus: 'stable',
    recentInteractions: [],
  };
}

function createCharacterHarness() {
  const mood = ref<CharacterMood>('neutral');
  const state = ref<CharacterState>('idle');
  const personality = ref(getPersonalityProfileById('balanced'));
  const appliedPayloads: CoordinatedCharacterPayload[] = [];
  const interruptedCalls: Array<{ reason: 'error' | 'cancelled'; conversationId: string }> = [];

  const controller = {
    mood: readonly(mood),
    state: readonly(state),
    personality: readonly(personality),
    getEmotionalSnapshot: (): CharacterEmotionalSnapshot => ({
      ...createSnapshot(),
      currentMood: mood.value,
      currentState: state.value,
    }),
    beginConversationTurn: () => {
      state.value = 'thinking';
    },
    applyOrchestratedResponse: (
      payload: CoordinatedCharacterPayload,
    ): CharacterCoordinationResult => {
      appliedPayloads.push(payload);
      const moodBefore = mood.value;
      if (payload.proposedMood) {
        mood.value = payload.proposedMood;
      }
      state.value = 'speaking';
      return {
        moodBefore,
        proposedMood: payload.proposedMood ?? null,
        proposedIntensity: payload.proposedIntensity ?? null,
        decision: payload.proposedMood ? 'accepted' : 'preserved',
        finalMood: mood.value,
        finalState: state.value,
        triggeredEvent: 'ASSISTANT_RESPONSE',
        emittedEvents: ['ASSISTANT_RESPONSE', 'STATE:speaking'],
        note: payload.proposedMood
          ? `Accepted proposed ${payload.proposedMood}`
          : `Neutral turn preserved ${mood.value} mood`,
      };
    },
    handleConversationInterrupted: (reason: 'error' | 'cancelled', conversationId: string) => {
      interruptedCalls.push({ reason, conversationId });
      state.value = 'idle';
    },
  } as unknown as CharacterController;

  return { controller, mood, state, appliedPayloads, interruptedCalls };
}

test('Context Builder isolates active conversation, bounds window, deduplicates tail, and excludes failed turns', () => {
  const chatA: ChatSession = {
    id: 'chat-a',
    title: 'Chat A',
    createdAt: 1000,
    updatedAt: 5000,
    messages: [
      { id: 'm1', role: 'user', content: 'Secret topic from Chat A turn 1', createdAt: 1001, channel: 'text' },
      { id: 'm2', role: 'assistant', content: 'Reply A1', createdAt: 1002, channel: 'text' },
      { id: 'm3', role: 'user', content: 'Failed turn to exclude', createdAt: 1003, channel: 'text' },
      { id: 'm4', role: 'user', content: 'Current question', createdAt: 1004, channel: 'text' },
      { id: 'm5', role: 'user', content: 'Current question', createdAt: 1005, channel: 'text' },
    ],
  };

  const chatB: ChatSession = {
    id: 'chat-b',
    title: 'Chat B',
    createdAt: 2000,
    updatedAt: 3000,
    messages: [
      { id: 'b1', role: 'user', content: 'Completely separate Chat B message', createdAt: 2001, channel: 'text' },
    ],
  };

  const reqA = buildCompanionAIRequest({
    requestId: 'req-a',
    conversation: chatA,
    userMessage: 'Current question',
    channel: 'text',
    personality: getPersonalityProfileById('curious'),
    emotionalSnapshot: createSnapshot(),
    settings: TEST_SETTINGS,
    model: 'test-model',
    contextWindowSize: 4,
    excludedMessageIds: new Set(['m3']),
  });

  const reqB = buildCompanionAIRequest({
    requestId: 'req-b',
    conversation: chatB,
    userMessage: 'Completely separate Chat B message',
    channel: 'text',
    personality: getPersonalityProfileById('curious'),
    emotionalSnapshot: createSnapshot(),
    settings: TEST_SETTINGS,
    model: 'test-model',
    contextWindowSize: 4,
  });

  // Excluded message omitted & duplicate trailing user message collapsed
  assert.deepEqual(
    reqA.conversationContext.messages.map((m) => m.content),
    ['Secret topic from Chat A turn 1', 'Reply A1', 'Current question'],
  );
  // Strict conversation isolation
  assert.equal(
    reqB.conversationContext.messages.some((m) => m.content.includes('Chat A')),
    false,
  );
  assert.equal(reqA.contextMetrics.includedMessageCount, 3);
  assert.equal(reqA.contextMetrics.totalConversationMessages, 5);
  assert.ok(reqA.contextMetrics.totalPromptChars > reqA.contextMetrics.identityChars);
});

test('switching conversations mid-request saves reply strictly to originating chat without mutating active character state', async () => {
  const conversations = useConversations();
  const chatA = conversations.createConversation();
  const chatB = conversations.createConversation();
  conversations.selectConversation(chatA.id);

  const harness = createCharacterHarness();

  let resolveGeneration!: (value: unknown) => void;
  const deferredProvider: AIProvider = {
    id: 'deferred-mock',
    name: 'Deferred Mock',
    mode: 'mock',
    model: 'deferred-v1',
    connectionStatus: 'ready',
    supportsStreaming: false,
    generateResponse: () =>
      new Promise((resolve) => {
        resolveGeneration = resolve;
      }),
  };

  const intelligence = useCompanionIntelligence({
    conversations,
    character: harness.controller,
    settings: TEST_SETTINGS,
    providers: { mock: deferredProvider },
  });

  // Start request in Chat A
  const pending = intelligence.sendMessage('Hello from Chat A');

  // Switch active conversation to Chat B while Chat A request is in flight
  conversations.selectConversation(chatB.id);

  // Resolve Chat A's response
  resolveGeneration({
    message: 'Reply meant only for Chat A!',
    emotionalIntent: { emotion: 'excited', intensity: 0.9 },
    conversationalIntent: { type: 'greeting' },
  });
  await pending;

  const updatedA = conversations.getConversationById(chatA.id);
  const updatedB = conversations.getConversationById(chatB.id);

  assert.equal(updatedA?.messages.length, 2);
  assert.equal(updatedA?.messages[1].role, 'assistant');
  assert.equal(updatedA?.messages[1].content, 'Reply meant only for Chat A!');
  assert.equal(updatedB?.messages.length, 0);

  // Character Engine was NOT overwritten by the background conversation's response
  assert.equal(harness.appliedPayloads.length, 0);
  assert.equal(harness.mood.value, 'neutral');
  assert.equal(intelligence.diagnostics.value.coordinationDecision, 'skipped');
  assert.equal(intelligence.diagnostics.value.triggeredCharacterEvent, 'SAVED_BACKGROUND');
});

test('cancelling an in-flight request prevents phantom assistant replies and excludes cancelled turn', async () => {
  const conversations = useConversations();
  const chat = conversations.createConversation();
  conversations.selectConversation(chat.id);

  const harness = createCharacterHarness();
  const seenRequests: CompanionAIRequest[] = [];

  let callCount = 0;
  const cancellableProvider: AIProvider = {
    id: 'cancel-mock',
    name: 'Cancel Mock',
    mode: 'mock',
    model: 'cancel-v1',
    connectionStatus: 'ready',
    supportsStreaming: false,
    generateResponse: (req: CompanionAIRequest, opts?: GenerationOptions) => {
      seenRequests.push(req);
      callCount += 1;
      if (callCount === 1) {
        return new Promise((_resolve, reject) => {
          opts?.signal?.addEventListener(
            'abort',
            () => reject(new CompanionAIError('CANCELLED', 'Generation was cancelled.', false)),
            { once: true },
          );
        });
      }
      return Promise.resolve({
        message: 'Fresh reply on second turn.',
        conversationalIntent: { type: 'answering' },
      });
    },
  };

  const intelligence = useCompanionIntelligence({
    conversations,
    character: harness.controller,
    settings: TEST_SETTINGS,
    providers: { mock: cancellableProvider },
  });

  const firstRun = intelligence.sendMessage('Please cancel this message');
  intelligence.cancelGeneration();
  await firstRun;

  assert.equal(intelligence.status.value, 'cancelled');
  assert.equal(harness.interruptedCalls.length, 1);
  assert.equal(harness.interruptedCalls[0].reason, 'cancelled');
  assert.equal(conversations.getConversationById(chat.id)?.messages.length, 1);

  // Send a new message afterwards; the cancelled user turn must be excluded from context
  await intelligence.sendMessage('Fresh question');
  assert.equal(seenRequests.length, 2);
  assert.deepEqual(
    seenRequests[1].conversationContext.messages.map((m) => m.content),
    ['Fresh question'],
  );
});

test('retrying a failed request succeeds without duplicating the user message', async () => {
  const conversations = useConversations();
  const chat = conversations.createConversation();
  conversations.selectConversation(chat.id);

  const harness = createCharacterHarness();
  let attempt = 0;

  const flakyProvider: AIProvider = {
    id: 'flaky-mock',
    name: 'Flaky Mock',
    mode: 'mock',
    model: 'flaky-v1',
    connectionStatus: 'ready',
    supportsStreaming: false,
    generateResponse: async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new CompanionAIError('NETWORK_ERROR', 'Temporary glitch', true);
      }
      return {
        message: 'Recovered cleanly on retry!',
        emotionalIntent: { emotion: 'happy', intensity: 0.5 },
        conversationalIntent: { type: 'answering' },
      };
    },
  };

  const intelligence = useCompanionIntelligence({
    conversations,
    character: harness.controller,
    settings: TEST_SETTINGS,
    providers: { mock: flakyProvider },
  });

  await intelligence.sendMessage('Do not duplicate me');
  assert.equal(intelligence.status.value, 'error');
  assert.ok(intelligence.activeFailedRequest.value);
  assert.equal(conversations.getConversationById(chat.id)?.messages.length, 1);

  await intelligence.retryFailedMessage();

  const updated = conversations.getConversationById(chat.id);
  assert.equal(intelligence.status.value, 'completed');
  assert.equal(intelligence.activeFailedRequest.value, null);
  assert.equal(updated?.messages.length, 2);
  assert.equal(updated?.messages[0].role, 'user');
  assert.equal(updated?.messages[0].content, 'Do not duplicate me');
  assert.equal(updated?.messages[1].role, 'assistant');
  assert.equal(updated?.messages[1].content, 'Recovered cleanly on retry!');
});
