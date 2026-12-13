import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ref, readonly } from 'vue';
import {
  AI_MODEL_CATALOG,
  findCatalogModelById,
  resolveModelContextCapabilities,
} from '../shared/aiModelCatalog.ts';
import type { CompanionApiRequestPayload } from '../shared/companionApi.ts';
import {
  buildContextMonitoringSnapshot,
  calculateContextCapacity,
  collectPreparedContextComposition,
  estimatePreparedConversationTokens,
  estimateTextTokens,
  extractPromptLayerSegments,
} from '../shared/contextMonitoring.ts';
import { CompanionAIService } from '../server/aiService.ts';
import { loadServerConfig, type ServerConfig } from '../server/config.ts';
import { BackendApiError } from '../server/errors.ts';
import { CloudflareAIProvider } from '../server/providers/cloudflareProvider.ts';
import { CloudflareWorkersAIProvider } from '../server/providers/cloudflareWorkersAiProvider.ts';
import { GeminiServerProvider, type GeminiModelsClient } from '../server/providers/geminiProvider.ts';
import { ProviderRegistry } from '../server/providers/providerRegistry.ts';
import { ServerMockProvider } from '../server/providers/serverMockProvider.ts';
import { validateCompanionRequest } from '../server/validation.ts';
import { buildCompanionAIRequest } from '@/intelligence/contextBuilder';
import { getPersonalityProfileById } from '@/core/personalityEngine';
import { useConversations } from '@/composables/useConversations';
import { useCompanionIntelligence } from '@/composables/useCompanionIntelligence';
import type { CharacterController } from '@/composables/useCharacter';
import type { CharacterMood, CharacterState } from '@/types/character';
import type { ChatSession } from '@/types/conversation';
import {
  CompanionAIError,
  type AIProvider,
  type CharacterCoordinationResult,
  type CharacterEmotionalSnapshot,
  type CompanionAIRequest,
  type CoordinatedCharacterPayload,
  type GenerationOptions,
} from '@/types/intelligence';
import type { AppSettings } from '@/types/settings';

const TEST_SETTINGS: AppSettings = {
  general: {
    characterName: 'Gramy',
    language: 'en',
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

function createAllReadyConfig(overrides: Partial<NodeJS.ProcessEnv> = {}): ServerConfig {
  return loadServerConfig({
    NODE_ENV: 'test',
    AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'secret-gemini-test-key',
    GEMINI_MODEL: 'gemini-3.8-flash',
    GEMINI_THINKING_LEVEL: 'LOW',
    CLOUDFLARE_ACCOUNT_ID: 'cf-acc-123',
    CLOUDFLARE_GATEWAY_ID: 'cf-gw-123',
    CLOUDFLARE_API_TOKEN: 'secret-cf-token',
    CLOUDFLARE_MODEL: 'google/gemini-3.8-flash',
    CLOUDFLARE_WORKERS_AI_MODEL: '@cf/zai-org/glm-4.7-flash',
    ...overrides,
  });
}

function createSamplePayload(
  overrides: Partial<CompanionApiRequestPayload> = {},
): CompanionApiRequestPayload {
  const systemPrompt = [
    '[Layer 1 — Character Identity & Personality: Gramy / Gentle]',
    'You are Gramy, a gentle companion.',
    '',
    '[Layer 2 — Current Emotional Context]',
    '- Current Mood: calm | State: idle',
    '',
    '[Layer 4 — User Context]',
    '- User prefers English | Comfort Level: 75/100',
  ].join('\n');

  return {
    requestId: 'req-ctx-mon-1',
    conversationId: 'conv-ctx-mon-1',
    systemPrompt,
    userMessage: 'Hello Gramy, how is our context window looking today?',
    messages: [
      { role: 'user', content: 'Hi Gramy', createdAt: 1000 },
      { role: 'assistant', content: 'Hi there! Calm and ready.', createdAt: 2000 },
      {
        role: 'user',
        content: 'Hello Gramy, how is our context window looking today?',
        createdAt: 3000,
      },
    ],
    characterContext: {
      characterName: 'Gramy',
      personality: 'Gentle',
      mood: 'calm',
      state: 'idle',
    },
    options: {
      temperature: 0.7,
      maxOutputTokens: 256,
    },
    ...overrides,
  };
}

function createSnapshot(): CharacterEmotionalSnapshot {
  return {
    currentMood: 'neutral',
    currentState: 'idle',
    comfort: 75,
    positiveExperience: 8,
    negativeExperience: 0,
    emotionalIntensity: 0.2,
    recoveryStatus: 'stable',
    recentInteractions: [],
  };
}

function createCharacterHarness() {
  const mood = ref<CharacterMood>('neutral');
  const state = ref<CharacterState>('idle');
  const personality = ref(getPersonalityProfileById('balanced'));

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
    applyOrchestratedResponse: (payload: CoordinatedCharacterPayload): CharacterCoordinationResult => {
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
        emittedEvents: ['ASSISTANT_RESPONSE'],
        note: 'Test coordination',
      };
    },
    handleConversationInterrupted: () => {
      state.value = 'idle';
    },
  } as unknown as CharacterController;

  return { controller, mood, state };
}

test('1. Model context capabilities expose per-model verified/configured limits and never invent unknown values', () => {
  assert.equal(AI_MODEL_CATALOG.length, 12);

  const geminiFlash = findCatalogModelById('google-gemini-3-8-flash');
  const gemma26b = findCatalogModelById('google-gemma-4-26b-a4b-it');
  const cfGemini = findCatalogModelById('cloudflare-gemini-3-8-flash');
  const cfFlashLite31 = findCatalogModelById('cloudflare-gemini-3-1-flash-lite');
  const cfFlashLite35 = findCatalogModelById('cloudflare-gemini-3-5-flash-lite');
  const cfGemma26b = findCatalogModelById('cloudflare-gemma-4-26b-a4b-it');
  const cfGemma31b = findCatalogModelById('cloudflare-gemma-4-31b-it');
  const workersGlm = findCatalogModelById('workers-ai-glm-4-7-flash');
  const workersGemma = findCatalogModelById('workers-ai-gemma-4-26b-a4b-it');

  assert.equal(geminiFlash?.contextCapabilities.contextWindowTokens, 1_048_576);
  assert.equal(geminiFlash?.contextCapabilities.maxOutputTokens, 65_536);
  assert.equal(geminiFlash?.contextCapabilities.capabilitySource, 'verified');

  assert.equal(gemma26b?.contextCapabilities.contextWindowTokens, 262_144);
  assert.equal(gemma26b?.contextCapabilities.maxOutputTokens, 32_768);
  assert.equal(gemma26b?.contextCapabilities.capabilitySource, 'verified');

  assert.equal(cfGemini?.contextCapabilities.capabilitySource, 'configured');
  assert.equal(cfFlashLite31?.contextCapabilities.contextWindowTokens, 1_048_576);
  assert.equal(cfFlashLite31?.contextCapabilities.maxOutputTokens, 65_536);
  assert.equal(cfFlashLite35?.contextCapabilities.contextWindowTokens, 1_048_576);
  assert.equal(cfFlashLite35?.contextCapabilities.maxOutputTokens, 65_536);
  assert.equal(cfGemma26b?.contextCapabilities.contextWindowTokens, 262_144);
  assert.equal(cfGemma26b?.contextCapabilities.maxOutputTokens, 32_768);
  assert.equal(cfGemma31b?.contextCapabilities.contextWindowTokens, 262_144);
  assert.equal(cfGemma31b?.contextCapabilities.maxOutputTokens, 32_768);

  assert.equal(workersGlm?.contextCapabilities.contextWindowTokens, 131_072);
  assert.equal(workersGlm?.contextCapabilities.maxOutputTokens, 131_072);
  assert.equal(workersGlm?.contextCapabilities.capabilitySource, 'verified');

  assert.equal(workersGemma?.contextCapabilities.contextWindowTokens, 256_000);
  assert.equal(workersGemma?.contextCapabilities.maxOutputTokens, null);
  assert.equal(workersGemma?.contextCapabilities.capabilitySource, 'verified');

  // Supports Google `models/` prefix stripping
  const prefixed = resolveModelContextCapabilities('gemini', 'models/gemini-3.8-flash');
  assert.equal(prefixed.contextWindowTokens, 1_048_576);
  assert.equal(prefixed.capabilitySource, 'verified');

  // Unknown model never copies sibling family capacity
  const unknownGemma = resolveModelContextCapabilities('gemini', 'gemma-99-experimental');
  assert.equal(unknownGemma.contextWindowTokens, null);
  assert.equal(unknownGemma.maxOutputTokens, null);
  assert.equal(unknownGemma.capabilitySource, 'unknown');
  assert.equal(unknownGemma.tokenEstimationMode, 'approximate');

  // Mock provider is explicitly unavailable for real limits
  const mockCaps = resolveModelContextCapabilities('mock', 'gramy-companion-mock-v1');
  assert.equal(mockCaps.contextWindowTokens, null);
  assert.equal(mockCaps.supportsUsageReporting, false);
  assert.equal(mockCaps.capabilitySource, 'unknown');

  // Configurable overrides allow setting unverified model limits without modifying catalog source
  const overridden = resolveModelContextCapabilities('cloudflare-workers-ai', '@cf/custom/test-model', {
    'cloudflare-workers-ai:@cf/custom/test-model': {
      contextWindowTokens: 65_536,
      maxOutputTokens: 4_096,
      capabilitySource: 'configured',
    },
  });
  assert.equal(overridden.contextWindowTokens, 65_536);
  assert.equal(overridden.maxOutputTokens, 4_096);
  assert.equal(overridden.capabilitySource, 'configured');
});

test('2. Token estimator handles empty text, English, Russian/Cyrillic density, CJK, and prepared conversation deduplication', () => {
  assert.equal(estimateTextTokens(''), 0);
  assert.equal(estimateTextTokens('   \n\t '), 0);

  const enSample = 'Hello my thoughtful companion, how are you feeling this quiet evening?';
  const ruSample = 'Привет мой задумчивый собеседник, как твоё настроение этим тихим вечером?';
  const enTokens = estimateTextTokens(enSample);
  const ruTokens = estimateTextTokens(ruSample);

  assert.ok(enTokens > 10);
  // Same approximate character length in Cyrillic produces noticeably more estimated tokens
  assert.ok(ruTokens > enTokens);

  const customScaled = estimateTextTokens(enSample, { customCharsPerToken: 2 });
  assert.ok(customScaled > enTokens);

  const convTokens = estimatePreparedConversationTokens(
    [
      { role: 'user', content: 'First message' },
      { role: 'assistant', content: 'First reply' },
      { role: 'user', content: 'Duplicate tail message' },
    ],
    'Duplicate tail message',
  );
  const convTokensWithNewTail = estimatePreparedConversationTokens(
    [
      { role: 'user', content: 'First message' },
      { role: 'assistant', content: 'First reply' },
      { role: 'user', content: 'Duplicate tail message' },
    ],
    'Distinct new user prompt',
  );
  assert.ok(convTokens > 0);
  assert.ok(convTokensWithNewTail > convTokens);
});

test('3. Context Builder instruments 4 layers non-invasively without altering semantic prompt or active slice', () => {
  const messages: ChatSession['messages'] = [];
  for (let i = 0; i < 20; i += 1) {
    messages.push({
      id: `m-${i}`,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Turn ${i}: Историческое сообщение №${i} with details that exceed the window.`,
      createdAt: 1000 + i * 100,
      channel: 'text',
    });
  }

  const chat: ChatSession = {
    id: 'chat-slice-check',
    title: 'Slice check',
    createdAt: 1000,
    updatedAt: 5000,
    messages,
  };

  const built = buildCompanionAIRequest({
    requestId: 'req-layer-1',
    conversation: chat,
    userMessage: 'Текущий вопрос про контекстное окно',
    channel: 'text',
    personality: getPersonalityProfileById('balanced'),
    emotionalSnapshot: createSnapshot(),
    settings: TEST_SETTINGS,
    model: 'gemini-3.8-flash',
    contextWindowSize: 4,
  });

  // Only the bounded active window (4 messages) is processed instead of scanning all 20
  assert.equal(built.contextMetrics.includedMessageCount, 4);
  assert.equal(built.contextMetrics.totalConversationMessages, 20);
  assert.ok(built.contextMetrics.layerTokens);
  assert.ok(built.contextMetrics.layerTokens.characterIdentity > 0);
  assert.ok(built.contextMetrics.layerTokens.emotionalContext > 0);
  assert.ok(built.contextMetrics.layerTokens.currentConversation > 0);
  assert.ok(built.contextMetrics.layerTokens.userContext > 0);

  // Prompt structure remains untouched
  assert.ok(built.systemPrompt.includes('[Layer 1 — Character Identity'));
  assert.ok(built.systemPrompt.includes('[Layer 2 — Current Emotional Context'));
  assert.ok(built.systemPrompt.includes('[Layer 4 — User Context]'));

  // Layer extraction fallback parses identical segments from systemPrompt alone
  const extracted = extractPromptLayerSegments(built.systemPrompt);
  assert.ok(extracted.characterIdentityText.includes('[Layer 1'));
  assert.ok(extracted.emotionalContextText.includes('[Layer 2'));
  assert.ok(extracted.userContextText.includes('[Layer 4'));
});

test('4. Capacity calculator handles all utilization states, explicit >100% overflow, zero division, and unknown limits', () => {
  const normal = calculateContextCapacity({
    contextWindowTokens: 10_000,
    reservedOutputTokens: 2_000,
    inputTokens: 4_000,
  });
  assert.equal(normal.usableInputTokens, 8_000);
  assert.equal(normal.availableInputTokens, 4_000);
  assert.equal(normal.utilizationPercent, 50);
  assert.equal(normal.utilizationStatus, 'normal');
  assert.equal(normal.exceeded, false);
  assert.equal(normal.overflowTokens, 0);

  const elevated = calculateContextCapacity({
    contextWindowTokens: 10_000,
    reservedOutputTokens: 0,
    inputTokens: 7_500,
  });
  assert.equal(elevated.utilizationStatus, 'elevated');

  const high = calculateContextCapacity({
    contextWindowTokens: 10_000,
    reservedOutputTokens: 0,
    inputTokens: 8_500,
  });
  assert.equal(high.utilizationStatus, 'high');

  const critical = calculateContextCapacity({
    contextWindowTokens: 10_000,
    reservedOutputTokens: 0,
    inputTokens: 9_500,
  });
  assert.equal(critical.utilizationStatus, 'critical');

  // Exceeded (>100%): NEVER silently clamped to 100
  const exceeded = calculateContextCapacity({
    contextWindowTokens: 10_000,
    reservedOutputTokens: 2_000,
    inputTokens: 9_200,
  });
  assert.equal(exceeded.usableInputTokens, 8_000);
  assert.equal(exceeded.availableInputTokens, 0);
  assert.equal(exceeded.utilizationPercent, 115);
  assert.equal(exceeded.utilizationStatus, 'exceeded');
  assert.equal(exceeded.exceeded, true);
  assert.equal(exceeded.overflowTokens, 1_200);

  // Reserved output >= context window avoids division by zero
  const overReserved = calculateContextCapacity({
    contextWindowTokens: 4_096,
    reservedOutputTokens: 5_000,
    inputTokens: 300,
  });
  assert.equal(overReserved.usableInputTokens, 0);
  assert.equal(overReserved.utilizationPercent, null);
  assert.equal(overReserved.utilizationStatus, 'exceeded');
  assert.equal(overReserved.exceeded, true);
  assert.equal(overReserved.overflowTokens, 1_204);

  // Unknown context window returns null utilization
  const unknownWindow = calculateContextCapacity({
    contextWindowTokens: null,
    reservedOutputTokens: 1_000,
    inputTokens: 500,
  });
  assert.equal(unknownWindow.utilizationPercent, null);
  assert.equal(unknownWindow.utilizationStatus, 'unknown');
  assert.equal(unknownWindow.exceeded, false);
});

test('5. Monitoring snapshot separates actual provider usage from local estimates and strips prompts/credentials', () => {
  const payload = createSamplePayload();
  const composition = collectPreparedContextComposition({
    systemPrompt: payload.systemPrompt,
    messages: payload.messages,
    userMessage: payload.userMessage,
    additionalInstructionsText: 'Output format requirement: Respond with ONLY JSON.',
  });

  const snapshot = buildContextMonitoringSnapshot({
    requestId: 'req-sep-1',
    conversationId: 'conv-sep-1',
    provider: 'gemini',
    providerMode: 'real',
    model: 'gemini-3.8-flash',
    modelDisplayName: 'Gemini 3.8 Flash',
    capabilities: resolveModelContextCapabilities('gemini', 'gemini-3.8-flash'),
    contextComposition: composition,
    providerUsage: {
      inputTokens: 950,
      outputTokens: 140,
      thinkingTokens: 32,
      totalTokens: 1122,
    },
    reservedOutputTokens: 512,
    requestDurationMs: 245,
  });

  assert.equal(snapshot.usage.inputTokens.source, 'actual');
  assert.equal(snapshot.usage.inputTokens.value, 950);
  assert.equal(snapshot.usage.thinkingTokens.source, 'actual');
  assert.equal(snapshot.usage.thinkingTokens.value, 32);

  // Individual layers stay 'estimated', and provider 'actual' total is NOT mutated by local estimates
  assert.equal(snapshot.contextComposition.characterIdentity.source, 'estimated');
  assert.equal(snapshot.contextComposition.additionalInstructions.source, 'estimated');
  assert.notEqual(
    snapshot.usage.inputTokens.value,
    snapshot.contextComposition.totalEstimatedInputTokens.value,
  );
  assert.equal(snapshot.diagnostics.estimationMode, 'hybrid');
  assert.equal(snapshot.diagnostics.confidence, 'high');

  // Snapshot never embeds raw prompt text or API keys
  const serialized = JSON.stringify(snapshot);
  assert.equal(serialized.includes('Hello Gramy, how is our context window looking today?'), false);
  assert.equal(serialized.includes('You are Gramy, a gentle companion.'), false);
});

test('6. Backend service + providers attach ContextMonitoringSnapshot across Gemini, Cloudflare Gateway, Workers AI, and Mock', async () => {
  // A. Gemini AI Studio with usageMetadata & thoughtsTokenCount
  const geminiClient: GeminiModelsClient = {
    models: {
      generateContent: async () => ({
        text: JSON.stringify({
          message: 'Gemini monitoring active.',
          conversationalIntent: { type: 'answering' },
        }),
        usageMetadata: {
          promptTokenCount: 240,
          candidatesTokenCount: 36,
          thoughtsTokenCount: 14,
          totalTokenCount: 290,
        },
      }),
    },
  };
  const cfg = createAllReadyConfig();
  const registry = new ProviderRegistry(cfg);
  (registry as unknown as { providers: Map<string, unknown> }).providers.set(
    'gemini',
    new GeminiServerProvider(cfg, geminiClient),
  );
  const service = new CompanionAIService(registry, 10_000);

  const providerList = service.listProviders(true);
  const gemModelDesc = providerList.providers
    .find((p) => p.id === 'gemini')
    ?.models.find((m) => m.id === 'google-gemini-3-8-flash');
  assert.equal(gemModelDesc?.contextCapabilities?.contextWindowTokens, 1_048_576);
  assert.equal(gemModelDesc?.contextCapabilities?.capabilitySource, 'verified');

  const geminiResult = await service.respond(createSamplePayload(), undefined, {
    logDiagnostics: false,
  });
  assert.ok(geminiResult.contextMonitoring);
  assert.equal(geminiResult.contextMonitoring.providerMode, 'real');
  assert.equal(geminiResult.contextMonitoring.usage.inputTokens.value, 240);
  assert.equal(geminiResult.contextMonitoring.usage.inputTokens.source, 'actual');
  assert.equal(geminiResult.contextMonitoring.usage.thinkingTokens.value, 14);
  assert.equal(geminiResult.contextMonitoring.capabilities.contextWindowTokens, 1_048_576);
  assert.equal(geminiResult.diagnostics?.contextMonitoring?.requestId, 'req-ctx-mon-1');

  // B. Mock Provider exposes unavailable usage (never simulated real usage)
  const mockProvider = new ServerMockProvider();
  const mockResult = await mockProvider.generateResponse(createSamplePayload());
  assert.equal(mockResult.usage, undefined);

  service.setActiveProvider('mock');
  const mockServiceResult = await service.respond(createSamplePayload(), undefined, {
    logDiagnostics: false,
  });
  assert.ok(mockServiceResult.contextMonitoring);
  assert.equal(mockServiceResult.contextMonitoring.providerMode, 'mock');
  assert.deepEqual(mockServiceResult.contextMonitoring.usage.inputTokens, {
    value: null,
    source: 'unavailable',
  });
  assert.deepEqual(mockServiceResult.contextMonitoring.usage.outputTokens, {
    value: null,
    source: 'unavailable',
  });
  assert.deepEqual(mockServiceResult.contextMonitoring.usage.totalTokens, {
    value: null,
    source: 'unavailable',
  });
  assert.equal(mockServiceResult.contextMonitoring.contextComposition.characterIdentity.source, 'estimated');

  // C. Cloudflare AI Gateway with missing partial thinking tokens
  const cfProvider = new CloudflareAIProvider(cfg, async () => {
    return new Response(
      JSON.stringify({
        model: 'google/gemini-3.8-flash',
        choices: [{ message: { content: JSON.stringify({ message: 'Cloudflare ok' }) } }],
        usage: { prompt_tokens: 180, completion_tokens: 24, total_tokens: 204 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  });
  const cfRes = await cfProvider.generateResponse(createSamplePayload());
  assert.ok(cfRes.monitoringMeta?.additionalInstructionsText);
  assert.equal(cfRes.usage?.thinkingTokens, null);

  // D. Cloudflare Workers AI without usage field -> usage metrics marked unavailable, never 0
  const workersProvider = new CloudflareWorkersAIProvider(cfg, async () => {
    return new Response(
      JSON.stringify({
        model: '@cf/zai-org/glm-4.7-flash',
        choices: [{ message: { content: JSON.stringify({ message: 'Workers AI ok' }) } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  });
  const workersRes = await workersProvider.generateResponse(createSamplePayload());
  assert.equal(workersRes.usage?.inputTokens, null);
  assert.equal(workersRes.usage?.outputTokens, null);
  assert.equal(workersRes.usage?.totalTokens, null);
  assert.ok((workersRes.monitoringMeta?.reservedOutputTokens ?? 0) >= 1024);

  const workersSnapshot = buildContextMonitoringSnapshot({
    requestId: 'req-w-1',
    conversationId: 'conv-w-1',
    provider: 'cloudflare-workers-ai',
    providerMode: 'real',
    model: '@cf/zai-org/glm-4.7-flash',
    capabilities: resolveModelContextCapabilities(
      'cloudflare-workers-ai',
      '@cf/zai-org/glm-4.7-flash',
    ),
    contextComposition: collectPreparedContextComposition({
      systemPrompt: createSamplePayload().systemPrompt,
      messages: createSamplePayload().messages,
      userMessage: createSamplePayload().userMessage,
      additionalInstructionsText: workersRes.monitoringMeta?.additionalInstructionsText,
    }),
    providerUsage: null,
    reservedOutputTokens: workersRes.monitoringMeta?.reservedOutputTokens ?? null,
  });
  assert.deepEqual(workersSnapshot.usage.inputTokens, { value: null, source: 'unavailable' });
  assert.equal(workersSnapshot.capabilities.contextWindowTokens, 131_072);
  assert.equal(workersSnapshot.diagnostics.estimationMode, 'approximate');
});

test('7. Request validation accepts valid contextBreakdown and rejects invalid monitoring payloads', () => {
  const valid = validateCompanionRequest({
    ...createSamplePayload(),
    contextBreakdown: {
      characterIdentityTokens: 45,
      emotionalContextTokens: 28,
      currentConversationTokens: 64,
      userContextTokens: 22,
    },
  });
  assert.equal(valid.contextBreakdown?.characterIdentityTokens, 45);

  assert.throws(
    () =>
      validateCompanionRequest({
        ...createSamplePayload(),
        contextBreakdown: {
          characterIdentityTokens: -5,
        },
      }),
    (err: unknown) => err instanceof BackendApiError && err.code === 'INVALID_REQUEST',
  );

  assert.throws(
    () =>
      validateCompanionRequest({
        ...createSamplePayload(),
        contextBreakdown: {
          unknownLayer: 10,
        },
      }),
    (err: unknown) => err instanceof BackendApiError && err.code === 'INVALID_REQUEST',
  );
});

test('8. Orchestrator tracks per-conversation monitoring, excludes cancelled requests, and isolates concurrent chats', async () => {
  const conversations = useConversations();
  const chatA = conversations.createConversation();
  const chatB = conversations.createConversation();
  conversations.selectConversation(chatA.id);

  const harness = createCharacterHarness();

  let callIndex = 0;
  const provider: AIProvider = {
    id: 'monitored-mock',
    name: 'Monitored Mock',
    mode: 'mock',
    model: 'gemini-3.8-flash',
    connectionStatus: 'ready',
    supportsStreaming: false,
    generateResponse: async (req: CompanionAIRequest, opts?: GenerationOptions) => {
      callIndex += 1;
      if (callIndex === 2) {
        return await new Promise((_resolve, reject) => {
          opts?.signal?.addEventListener(
            'abort',
            () => reject(new CompanionAIError('CANCELLED', 'Cancelled', false)),
            { once: true },
          );
        });
      }
      return {
        message: `Reply for ${req.conversationId}`,
        conversationalIntent: { type: 'answering' },
      };
    },
  };

  const intelligence = useCompanionIntelligence({
    conversations,
    character: harness.controller,
    settings: TEST_SETTINGS,
    providers: { mock: provider },
  });

  const readLatestMonitoring = () => intelligence.diagnostics.value.latestRequestMonitoring;

  // Live overview available even before first request
  const initialOverview = intelligence.diagnostics.value.currentContextOverview;
  assert.ok(initialOverview);
  assert.equal(initialOverview.conversationId, chatA.id);
  assert.equal(readLatestMonitoring(), null);

  // Completed request #1 in Chat A populates latestRequestMonitoring & per-conversation snapshot
  await intelligence.sendMessage('First prompt in Chat A');
  const afterChatAReq = readLatestMonitoring();
  assert.ok(afterChatAReq);
  assert.equal(afterChatAReq.conversationId, chatA.id);
  assert.equal(afterChatAReq.providerMode, 'mock');
  assert.equal(afterChatAReq.usage.inputTokens.source, 'unavailable');

  // Switch to Chat B -> active conversation overview changes to Chat B (not overwritten by Chat A)
  conversations.selectConversation(chatB.id);
  const chatBOverview = intelligence.diagnostics.value.currentContextOverview;
  assert.equal(chatBOverview?.conversationId, chatB.id);
  assert.equal(intelligence.diagnostics.value.activeConversationMonitoring, null);

  // Cancel request #2 in Chat B -> latestRequestMonitoring does NOT update with cancelled request #2
  const cancelledRun = intelligence.sendMessage('Cancel this turn in Chat B');
  intelligence.cancelGeneration();
  await cancelledRun;

  assert.equal(intelligence.status.value, 'cancelled');
  assert.equal(readLatestMonitoring()?.conversationId, chatA.id);
  assert.equal(intelligence.diagnostics.value.activeConversationMonitoring, null);
});

test('9. Settings Assistant route view, SettingsAssistantSection, and CharacterPlayground expose required monitoring UI without violating separation rules', () => {
  const surfaceRouteSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/views/sidebar/SidebarSettingsSurfaceRouteView.vue'),
    'utf8',
  );
  assert.ok(
    surfaceRouteSource.includes(':context-overview="intelligence.diagnostics.value.currentContextOverview"'),
  );
  assert.ok(
    surfaceRouteSource.includes(
      ':latest-request-monitoring="intelligence.diagnostics.value.latestRequestMonitoring"',
    ),
  );

  const settingsSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/settings/SettingsAssistantSection.vue'),
    'utf8',
  );
  assert.ok(settingsSource.includes("t('settings.assistant.contextUsageTitle')"));
  assert.ok(settingsSource.includes("t('settings.assistant.contextOverview')"));
  assert.ok(settingsSource.includes("t('settings.assistant.contextComposition')"));
  assert.ok(settingsSource.includes("t('settings.assistant.latestRequestUsage')"));
  assert.ok(settingsSource.includes("t('settings.assistant.overBudget'"));
  assert.ok(settingsSource.includes("t('common.unavailable')"));

  const playgroundSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ui/CharacterPlayground.vue'),
    'utf8',
  );
  assert.ok(playgroundSource.includes("t('playground.contextMonitoring.title')"));
  assert.ok(playgroundSource.includes("t('playground.contextMonitoring.actVsEstIn')"));
  assert.ok(playgroundSource.includes("t('playground.contextMonitoring.overflow'"));
  // Preserve strict Settings vs Playground provider selection boundary
  assert.ok(!playgroundSource.includes('select-backend-provider'));
  assert.ok(!playgroundSource.includes('playground-provider-list'));
});
