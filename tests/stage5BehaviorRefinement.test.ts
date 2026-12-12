import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { nextTick } from 'vue';
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc';
import { evaluateInteractionPolicy } from '@/core/interactionArbitration';
import { useConversations } from '@/composables/useConversations';
import { useCharacter } from '@/composables/useCharacter';
import { useCompanionIntelligence } from '@/composables/useCompanionIntelligence';
import type { AppSettings } from '@/types/settings';
import {
  CompanionAIError,
  type AIProvider,
  type CompanionAIRequest,
  type GenerationOptions,
} from '@/types/intelligence';

function createTestSettings(): AppSettings {
  return {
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
}

interface PendingGeneration {
  request: CompanionAIRequest;
  signal: AbortSignal;
  resolve: (raw: unknown) => void;
  reject: (err: unknown) => void;
}

function createDeferredAIProvider() {
  const pending: PendingGeneration[] = [];

  const provider: AIProvider = {
    id: 'deferred-mock',
    name: 'Deferred Test Provider',
    mode: 'mock',
    model: 'gramy-stage5-test',
    connectionStatus: 'ready',
    supportsStreaming: false,
    generateResponse(request: CompanionAIRequest, options?: GenerationOptions): Promise<unknown> {
      return new Promise<unknown>((resolve, reject) => {
        const signal = options?.signal ?? new AbortController().signal;
        const entry: PendingGeneration = { request, signal, resolve, reject };
        pending.push(entry);

        if (signal.aborted) {
          reject(new CompanionAIError('CANCELLED', 'Aborted', false));
          return;
        }
        signal.addEventListener(
          'abort',
          () => {
            reject(new CompanionAIError('CANCELLED', 'Aborted', false));
          },
          { once: true },
        );
      });
    },
  };

  return { provider, pending };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('evaluateInteractionPolicy enforces Idle vs Thinking vs Responding arbitration matrix', () => {
  const freshCounters = { taps: 0, pokes: 0, pets: 0 };

  // Idle permits normal interactions & boundaries
  const idleDrag = evaluateInteractionPolicy({
    context: 'idle',
    eventType: 'USER_DRAG_START',
    currentMood: 'neutral',
    turnCounters: freshCounters,
  });
  assert.equal(idleDrag.tier, 'normal');
  assert.equal(idleDrag.allowBoundaryTracking, true);
  assert.equal(idleDrag.allowMoodChange, true);
  assert.equal(idleDrag.allowStateChange, true);

  // Thinking: light petting -> limited positive visual reaction without boundary/mood override
  const thinkingPet = evaluateInteractionPolicy({
    context: 'thinking',
    eventType: 'USER_PET',
    currentMood: 'happy',
    turnCounters: { taps: 0, pokes: 0, pets: 1 },
  });
  assert.equal(thinkingPet.tier, 'limited');
  assert.equal(thinkingPet.limitedMicro, 'pet-sway');
  assert.equal(thinkingPet.allowPetIndicator, true);
  assert.equal(thinkingPet.allowStateChange, false);
  assert.equal(thinkingPet.allowMoodChange, false);
  assert.equal(thinkingPet.allowBoundaryTracking, false);

  // Thinking with negative mood: petting is ignored rather than contradicting conversation mood
  const negativeThinkingPet = evaluateInteractionPolicy({
    context: 'thinking',
    eventType: 'USER_PET',
    currentMood: 'uncomfortable',
    turnCounters: { taps: 0, pokes: 0, pets: 1 },
  });
  assert.equal(negativeThinkingPet.tier, 'ignored');

  // Single tap vs repeated taps during Thinking
  const firstTap = evaluateInteractionPolicy({
    context: 'thinking',
    eventType: 'USER_TAP',
    currentMood: 'neutral',
    consecutiveTaps: 1,
    turnCounters: { taps: 1, pokes: 0, pets: 0 },
  });
  assert.equal(firstTap.tier, 'limited');
  assert.equal(firstTap.limitedMicro, 'tilt-nod');
  assert.equal(firstTap.allowMoodChange, false);

  const repeatedTap = evaluateInteractionPolicy({
    context: 'thinking',
    eventType: 'USER_TAP',
    currentMood: 'neutral',
    consecutiveTaps: 2,
    turnCounters: { taps: 2, pokes: 0, pets: 0 },
  });
  assert.equal(repeatedTap.tier, 'ignored');

  // Repeated pokes, double taps, boundary reactions suppressed during Response
  const repeatedPoke = evaluateInteractionPolicy({
    context: 'responding',
    eventType: 'USER_POKE',
    currentMood: 'happy',
    turnCounters: { taps: 0, pokes: 2, pets: 0 },
  });
  assert.equal(repeatedPoke.tier, 'ignored');

  const doubleTapResponse = evaluateInteractionPolicy({
    context: 'responding',
    eventType: 'USER_DOUBLE_TAP',
    currentMood: 'happy',
    turnCounters: freshCounters,
  });
  assert.equal(doubleTapResponse.tier, 'ignored');

  const boundaryResponse = evaluateInteractionPolicy({
    context: 'responding',
    eventType: 'BOUNDARY_REACTION',
    currentMood: 'happy',
    turnCounters: freshCounters,
  });
  assert.equal(boundaryResponse.tier, 'ignored');
});

test('Case A & Draft Isolation: draft typing stays in listening while real AI requests drive Thinking and thought bubbles', async () => {
  const settings = createTestSettings();
  const conversations = useConversations({ persist: false });
  const chat = conversations.createConversation(true);
  const character = useCharacter({
    settings,
    conversations,
    thinkingBubbleDelayMs: 25,
    sleepTimeoutMs: 600,
    speechHoldDurationMs: 200,
  });

  const { provider, pending } = createDeferredAIProvider();
  const intelligence = useCompanionIntelligence({
    conversations,
    character,
    settings,
    providers: { mock: provider },
  });

  // Focusing & typing draft never enters Thinking or shows thought bubbles
  character.handleInputFocus();
  assert.equal(character.state.value, 'listening');
  character.handleInputTyping('Hey Gramy, what do you think?');
  assert.equal(character.state.value, 'listening');
  assert.equal(character.thinkingBubblesVisible.value, false);
  character.handleInputBlur();
  assert.notEqual(character.state.value, 'thinking');

  // Starting an actual AI request transitions synchronously to Thinking
  const sendPromise = intelligence.sendMessage('Tell me something uplifting', {
    conversationId: chat.id,
    channel: 'text',
  });

  assert.equal(character.state.value, 'thinking');
  assert.equal(character.conversationPhase.value, 'thinking');
  assert.equal(character.thinkingBubblesVisible.value, false);

  // Thought bubbles appear after the brief initial delay
  await sleep(45);
  assert.equal(character.state.value, 'thinking');
  assert.equal(character.thinkingBubblesVisible.value, true);

  // Typing or focusing the input mid-request must NOT break Thinking
  character.handleInputFocus();
  character.handleInputTyping('actually wait...');
  assert.equal(character.state.value, 'thinking');
  assert.equal(character.thinkingBubblesVisible.value, true);

  // Validated response ends Thinking immediately, hides bubbles, and enters Speaking
  assert.equal(pending.length, 1);
  pending[0].resolve({
    message: 'Here is a warm thought for your day!',
    emotionalIntent: { emotion: 'happy', intensity: 0.75 },
    conversationalIntent: { type: 'celebrate' },
  });

  await sendPromise;
  assert.equal(character.state.value, 'speaking');
  assert.equal(character.conversationPhase.value, 'responding');
  assert.equal(character.thinkingBubblesVisible.value, false);
  assert.equal(character.mood.value, 'happy');

  character.resetToDefault();
});

test('Case B & C & D: interactions during Thinking and Response respect arbitration without contradicting mood or triggering boundaries', async () => {
  const settings = createTestSettings();
  const conversations = useConversations({ persist: false });
  const chat = conversations.createConversation(true);
  const character = useCharacter({
    settings,
    conversations,
    thinkingBubbleDelayMs: 10,
    sleepTimeoutMs: 600,
    speechHoldDurationMs: 200,
  });

  const { provider, pending } = createDeferredAIProvider();
  const intelligence = useCompanionIntelligence({
    conversations,
    character,
    settings,
    providers: { mock: provider },
  });

  // Turn 1: establish a friendly happy mood
  const turn1 = intelligence.sendMessage('Hi friend!', {
    conversationId: chat.id,
    channel: 'text',
  });
  assert.equal(pending.length, 1);
  pending[0].resolve({
    message: 'So happy to chat with you!',
    emotionalIntent: { emotion: 'happy', intensity: 0.8 },
    conversationalIntent: { type: 'celebrate' },
  });
  await turn1;

  assert.equal(character.state.value, 'speaking');
  assert.equal(character.mood.value, 'happy');

  // Case B: Disruptive taps, pokes, double-taps, and aggressive drag/shake during Response
  const initialStress = character.diagnostics.value.boundaries.accumulatedStress;
  assert.equal(initialStress, 0);

  character.triggerReaction();
  character.triggerReaction();
  character.handleDoubleTap();
  character.handlePoke();
  character.handlePoke();

  character.handleDragStart();
  for (let i = 0; i < 12; i += 1) {
    character.handleDragMove(i % 2 === 0 ? 180 : -180, 120, 2600);
  }
  character.handleDragEnd(900, -800, false);

  // Mood remains happy, state remains speaking, boundaries were NOT escalated
  assert.equal(character.state.value, 'speaking');
  assert.equal(character.mood.value, 'happy');
  assert.equal(character.diagnostics.value.boundaries.accumulatedStress, 0);

  // Case C: Start Turn 2 while happy -> Thinking preserves happy mood, resists dragging/shaking/poking
  const turn2 = intelligence.sendMessage('Can you help me brainstorm?', {
    conversationId: chat.id,
    channel: 'text',
  });
  assert.equal(character.state.value, 'thinking');
  assert.equal(character.mood.value, 'happy');

  await sleep(25);
  assert.equal(character.thinkingBubblesVisible.value, true);

  // Violent drag/shake & repeated pokes during Thinking
  character.handleDragStart();
  for (let i = 0; i < 14; i += 1) {
    character.handleDragMove(i % 2 === 0 ? 220 : -220, -140, 2900);
  }
  character.handleDragEnd(1200, 900, false);
  character.handleDoubleTap();
  character.handlePoke();
  character.handlePoke();

  assert.equal(character.state.value, 'thinking');
  assert.equal(character.mood.value, 'happy');
  assert.equal(character.thinkingBubblesVisible.value, true);
  assert.equal(character.diagnostics.value.boundaries.accumulatedStress, 0);

  // Case D: Light petting during Thinking produces subtle micro-reaction without disrupting Thinking or boundaries
  const nonceBeforePet = character.microSignal.value.nonce;
  character.handlePet(1);
  assert.equal(character.state.value, 'thinking');
  assert.equal(character.mood.value, 'happy');
  assert.equal(character.activeInteraction.value, 'pet');
  assert.equal(character.microSignal.value.type, 'pet-sway');
  assert.ok(character.microSignal.value.nonce > nonceBeforePet);
  assert.equal(character.diagnostics.value.boundaries.accumulatedStress, 0);

  // Turn 2 completes with friendly reply
  assert.equal(pending.length, 2);
  pending[1].resolve({
    message: 'Of course! Let us brainstorm together.',
    emotionalIntent: { emotion: 'happy', intensity: 0.72 },
    conversationalIntent: { type: 'encourage' },
  });
  await turn2;
  assert.equal(character.state.value, 'speaking');
  assert.equal(character.mood.value, 'happy');
  assert.equal(character.thinkingBubblesVisible.value, false);

  character.resetToDefault();
});

test('Case E: request cancellation and failure cleanly stop Thinking and hide thought bubbles', async () => {
  const settings = createTestSettings();
  const conversations = useConversations({ persist: false });
  const chat = conversations.createConversation(true);
  const character = useCharacter({
    settings,
    conversations,
    thinkingBubbleDelayMs: 10,
    sleepTimeoutMs: 600,
  });

  const { provider, pending } = createDeferredAIProvider();
  const intelligence = useCompanionIntelligence({
    conversations,
    character,
    settings,
    providers: { mock: provider },
  });

  // 1. Cancellation clears Thinking + bubbles immediately
  const cancelSend = intelligence.sendMessage('Generate something long', {
    conversationId: chat.id,
    channel: 'text',
  });
  assert.equal(character.state.value, 'thinking');
  await sleep(25);
  assert.equal(character.thinkingBubblesVisible.value, true);

  intelligence.cancelGeneration();
  await cancelSend;

  assert.notEqual(character.state.value, 'thinking');
  assert.equal(character.thinkingBubblesVisible.value, false);
  assert.equal(character.conversationPhase.value, 'idle');

  // 2. Provider error clears Thinking + bubbles cleanly and emits subtle tilt-nod
  const errorSend = intelligence.sendMessage('Trigger provider failure', {
    conversationId: chat.id,
    channel: 'text',
  });
  assert.equal(character.state.value, 'thinking');
  await sleep(25);
  assert.equal(character.thinkingBubblesVisible.value, true);

  assert.equal(pending.length, 2);
  pending[1].reject(new CompanionAIError('PROVIDER_ERROR', 'Upstream temporary error', true));
  await errorSend;

  assert.notEqual(character.state.value, 'thinking');
  assert.equal(character.thinkingBubblesVisible.value, false);
  assert.equal(character.microSignal.value.type, 'tilt-nod');

  character.resetToDefault();
});

test('Case F: conversation switching and stale requests never stick or overwrite wrong conversation state', async () => {
  const settings = createTestSettings();
  const conversations = useConversations({ persist: false });
  const chat1 = conversations.createConversation(true);
  const chat2 = conversations.createConversation(false);
  conversations.selectConversation(chat1.id);

  const character = useCharacter({
    settings,
    conversations,
    thinkingBubbleDelayMs: 10,
    sleepTimeoutMs: 600,
    speechHoldDurationMs: 200,
  });

  const { provider, pending } = createDeferredAIProvider();
  const intelligence = useCompanionIntelligence({
    conversations,
    character,
    settings,
    providers: { mock: provider },
  });

  // Start request in Chat 1 -> Thinking + bubbles
  const chat1Promise = intelligence.sendMessage('Chat 1 question', {
    conversationId: chat1.id,
    channel: 'text',
  });
  assert.equal(character.state.value, 'thinking');
  await sleep(25);
  assert.equal(character.thinkingBubblesVisible.value, true);

  // Switch to Chat 2 -> Chat 1's Thinking visual clears on Chat 2
  conversations.selectConversation(chat2.id);
  await nextTick();
  assert.notEqual(character.state.value, 'thinking');
  assert.equal(character.thinkingBubblesVisible.value, false);

  // Switch back to Chat 1 while request is still active -> Thinking resumes cleanly
  conversations.selectConversation(chat1.id);
  await nextTick();
  assert.equal(character.state.value, 'thinking');

  // Switch again to Chat 2 before completion
  conversations.selectConversation(chat2.id);
  await nextTick();
  assert.notEqual(character.state.value, 'thinking');
  assert.equal(character.thinkingBubblesVisible.value, false);

  // Chat 1 finishes while user is in Chat 2 -> Chat 2's character state & mood stay undisturbed
  assert.equal(pending.length, 1);
  pending[0].resolve({
    message: 'Reply saved to Chat 1',
    emotionalIntent: { emotion: 'excited', intensity: 0.9 },
    conversationalIntent: { type: 'celebrate' },
  });
  await chat1Promise;

  assert.equal(character.state.value, 'idle');
  assert.equal(character.mood.value, 'neutral');
  assert.equal(character.thinkingBubblesVisible.value, false);

  // Verify switching back to Chat 1 after completion does NOT re-enter Thinking
  conversations.selectConversation(chat1.id);
  await nextTick();
  assert.equal(character.state.value, 'idle');
  assert.equal(character.thinkingBubblesVisible.value, false);

  // Concurrent requests across Chat 1 and Chat 2: Chat 1 completing in background must NOT stop Chat 2's Thinking
  const chat1Concurrent = intelligence.sendMessage('Slow prompt in Chat 1', {
    conversationId: chat1.id,
    channel: 'text',
  });
  assert.equal(character.state.value, 'thinking');

  conversations.selectConversation(chat2.id);
  await nextTick();
  assert.notEqual(character.state.value, 'thinking');

  const chat2Concurrent = intelligence.sendMessage('Active prompt in Chat 2', {
    conversationId: chat2.id,
    channel: 'text',
  });
  assert.equal(character.state.value, 'thinking');
  assert.equal(pending.length, 3);

  // Chat 1 finishes while Chat 2 is still Thinking -> Chat 2 remains Thinking!
  pending[1].resolve({
    message: 'Background Chat 1 reply',
    emotionalIntent: { emotion: 'sad', intensity: 0.9 },
    conversationalIntent: { type: 'sympathize' },
  });
  await chat1Concurrent;
  assert.equal(character.state.value, 'thinking');
  assert.equal(character.mood.value, 'neutral');

  // Chat 2 finishes -> applies Chat 2's happy mood and enters speaking
  pending[2].resolve({
    message: 'Foreground Chat 2 reply',
    emotionalIntent: { emotion: 'happy', intensity: 0.8 },
    conversationalIntent: { type: 'celebrate' },
  });
  await chat2Concurrent;
  assert.equal(character.state.value, 'speaking');
  assert.equal(character.mood.value, 'happy');

  character.resetToDefault();
  conversations.selectConversation(chat1.id);
  await nextTick();

  // Direct Character Engine stale requestId / requestSeq safeguard
  character.beginConversationTurn('Turn 1', chat1.id, { requestId: 'req-1', requestSeq: 1 });
  character.beginConversationTurn('Turn 2', chat1.id, { requestId: 'req-2', requestSeq: 2 });
  assert.equal(character.state.value, 'thinking');

  // Stale interruption from req-1 must NOT cancel req-2's Thinking
  character.handleConversationInterrupted('cancelled', chat1.id, {
    requestId: 'req-1',
    requestSeq: 1,
  });
  assert.equal(character.state.value, 'thinking');

  // Stale response from req-1 must be ignored
  const staleRes = character.applyOrchestratedResponse({
    text: 'Stale response',
    conversationId: chat1.id,
    requestId: 'req-1',
    requestSeq: 1,
    proposedMood: 'sad',
    proposedIntensity: 0.9,
    conversationalIntent: 'comforting',
    emotionalTone: 'negative',
    emotionalImpact: 0.8,
    speakingDurationMs: 1800,
    channel: 'text',
    applyToCharacter: true,
  });
  assert.equal(staleRes.decision, 'ignored');
  assert.equal(staleRes.triggeredEvent, 'IGNORED_STALE');
  assert.equal(character.state.value, 'thinking');
  assert.equal(character.mood.value, 'neutral');

  // Active req-2 completes normally
  const freshRes = character.applyOrchestratedResponse({
    text: 'Fresh response',
    conversationId: chat1.id,
    requestId: 'req-2',
    requestSeq: 2,
    proposedMood: 'happy',
    proposedIntensity: 0.75,
    conversationalIntent: 'reacting',
    emotionalTone: 'positive',
    emotionalImpact: 0.7,
    speakingDurationMs: 1800,
    channel: 'text',
    applyToCharacter: true,
  });
  assert.equal(freshRes.decision, 'accepted');
  assert.equal(character.state.value, 'speaking');
  assert.equal(character.mood.value, 'happy');

  character.resetToDefault();
});

test('Case G & H: Idle restores normal interaction boundaries and personalities preserve Thinking lifecycle', async () => {
  const settings = createTestSettings();
  const conversations = useConversations({ persist: false });
  const chat = conversations.createConversation(true);
  const character = useCharacter({
    settings,
    conversations,
    thinkingBubbleDelayMs: 0,
    reactionDurationMs: 120,
    speechHoldDurationMs: 50,
    sleepTimeoutMs: 600,
  });

  // Case H: Thinking works smoothly across different personality profiles
  for (const profileId of ['curious', 'calm', 'playful', 'friendly'] as const) {
    character.setPersonalityProfile(profileId);
    character.beginConversationTurn(`Prompt under ${profileId}`, chat.id, {
      requestId: `req-${profileId}`,
      requestSeq: 1,
    });
    assert.equal(character.state.value, 'thinking');
    assert.equal(character.thinkingBubblesVisible.value, true);

    character.handleConversationInterrupted('cancelled', chat.id, {
      requestId: `req-${profileId}`,
      requestSeq: 1,
    });
    assert.equal(character.state.value, 'idle');
    assert.equal(character.thinkingBubblesVisible.value, false);
  }

  // Case G: In Idle, normal interactions and shaking boundaries trigger as before
  character.triggerReaction();
  assert.equal(character.state.value, 'reacting');

  // Settle back to idle
  await sleep(160);
  character.handleDragStart();
  for (let i = 0; i < 16; i += 1) {
    character.handleDragMove(i % 2 === 0 ? 220 : -220, 0, 2600);
  }
  character.handleDragEnd(1000, 0, false);

  assert.ok(character.diagnostics.value.boundaries.accumulatedStress > 0);
  character.resetToDefault();
});

test('GramyCharacter and HomeView compile cleanly with abstract non-interactive thought bubbles and personality wiring', () => {
  const root = process.cwd();
  const gramySource = fs.readFileSync(
    path.join(root, 'src/components/character/GramyCharacter.vue'),
    'utf-8',
  );
  const homeSource = fs.readFileSync(path.join(root, 'src/views/HomeView.vue'), 'utf-8');

  // Ensure SFC compiles without errors
  for (const [filename, source] of [
    ['src/components/character/GramyCharacter.vue', gramySource],
    ['src/views/HomeView.vue', homeSource],
  ] as const) {
    const { descriptor, errors } = parse(source, { filename });
    assert.equal(errors.length, 0, `Parse errors in ${filename}`);
    compileScript(descriptor, { id: filename });
    if (descriptor.template) {
      const tpl = compileTemplate({
        id: filename,
        filename,
        source: descriptor.template.content,
      });
      assert.equal(tpl.errors.length, 0, `Template errors in ${filename}`);
    }
  }

  // Abstract thought bubbles exist, are pointer-events: none, and contain zero text/CoT bindings
  assert.match(gramySource, /class="gramy-thinking-bubbles"/);
  assert.match(gramySource, /pointer-events:\s*none;/);
  const bubbleBlockMatch = gramySource.match(
    /<div[\s\S]*?class="gramy-thinking-bubbles"[\s\S]*?<\/div>\s*<\/Transition>/,
  );
  assert.ok(bubbleBlockMatch, 'Expected .gramy-thinking-bubbles block in GramyCharacter.vue');
  assert.doesNotMatch(bubbleBlockMatch[0], /\{\{/);

  // HomeView passes personalityTraits and thinkingBubblesVisible while keeping GramyCharacter always mounted
  assert.match(homeSource, /:personality-traits="character\.personality\.value\.traits"/);
  assert.match(homeSource, /:thinking-bubbles-visible="character\.thinkingBubblesVisible"/);
  assert.doesNotMatch(homeSource, /<GramyCharacter[^>]*v-if=/);
});
