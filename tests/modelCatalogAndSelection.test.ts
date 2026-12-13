import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { ThinkingLevel } from '@google/genai';
import express from 'express';
import {
  AI_MODEL_CATALOG,
  findCatalogModelByApiId,
  findCatalogModelById,
  getCatalogModelsForProvider,
  resolveCatalogModelForProvider,
} from '../shared/aiModelCatalog.ts';
import {
  DEV_CONTROLS_HEADER,
  type CompanionApiErrorResponse,
  type CompanionApiRequestPayload,
  type CompanionHealthResponse,
  type ProvidersListResponse,
  type SetActiveModelResponse,
  type SetActiveProviderResponse,
} from '../shared/companionApi.ts';
import { CompanionAIService } from '../server/aiService.ts';
import { loadServerConfig, type ServerConfig } from '../server/config.ts';
import { apiErrorMiddleware, BackendApiError } from '../server/errors.ts';
import { CloudflareAIProvider } from '../server/providers/cloudflareProvider.ts';
import {
  COMPANION_RESPONSE_SCHEMA,
  GeminiServerProvider,
  type GeminiModelsClient,
} from '../server/providers/geminiProvider.ts';
import { ProviderRegistry } from '../server/providers/providerRegistry.ts';
import { createCompanionRouter } from '../server/routes/companionRoutes.ts';
import { BackendProxyAIProvider } from '../src/intelligence/providers/aiProvider.ts';

function createValidPayload(
  overrides: Partial<CompanionApiRequestPayload> = {},
): CompanionApiRequestPayload {
  return {
    requestId: 'req-model-test-1',
    conversationId: 'conv-model-test-1',
    systemPrompt: 'You are Gramy, a calm and supportive companion. Reply in valid JSON.',
    userMessage: 'Hey Gramy, can you help me plan a quiet evening?',
    messages: [
      { role: 'user', content: 'Hi, my name is Alex.', createdAt: Date.now() - 20_000 },
      { role: 'assistant', content: 'Nice to meet you, Alex!', createdAt: Date.now() - 10_000 },
      {
        role: 'user',
        content: 'Hey Gramy, can you help me plan a quiet evening?',
        createdAt: Date.now(),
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

function createAllReadyConfig(overrides: Partial<NodeJS.ProcessEnv> = {}): ServerConfig {
  return loadServerConfig({
    NODE_ENV: 'development',
    AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'secret-gemini-key-test-value',
    GEMINI_MODEL: 'gemini-3.8-flash',
    GEMINI_THINKING_LEVEL: 'LOW',
    CLOUDFLARE_ACCOUNT_ID: 'cf-account-001',
    CLOUDFLARE_GATEWAY_ID: 'cf-gateway-001',
    CLOUDFLARE_API_TOKEN: 'secret-cloudflare-token-test-value',
    CLOUDFLARE_MODEL: 'google/gemini-3.8-flash',
    ...overrides,
  });
}

async function startTestServer(
  aiService: CompanionAIService,
  options: { allowRuntimeProviderSwitch?: boolean } = {},
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = express();
  app.use('/api', express.json());
  app.use('/api', createCompanionRouter(aiService, options));
  app.use('/api', apiErrorMiddleware);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

test('1. Centralized AI Model Catalog defines exact scoped models, IDs, and informational quota metadata', () => {
  assert.equal(AI_MODEL_CATALOG.length, 12);
  assert.equal(
    new Set(AI_MODEL_CATALOG.map((m) => m.id)).size,
    AI_MODEL_CATALOG.length,
    'All internal catalog model IDs must be unique',
  );

  const googleModels = getCatalogModelsForProvider('gemini');
  assert.deepEqual(
    googleModels.map((m) => ({
      id: m.id,
      displayName: m.displayName,
      apiModelId: m.apiModelId,
    })),
    [
      {
        id: 'google-gemini-3-8-flash',
        displayName: 'Gemini 3.8 Flash',
        apiModelId: 'gemini-3.8-flash',
      },
      {
        id: 'google-gemini-3-1-flash-lite',
        displayName: 'Gemini 3.1 Flash-Lite',
        apiModelId: 'gemini-3.1-flash-lite',
      },
      {
        id: 'google-gemini-3-5-flash-lite',
        displayName: 'Gemini 3.5 Flash-Lite',
        apiModelId: 'gemini-3.5-flash-lite',
      },
      {
        id: 'google-gemma-4-26b-a4b-it',
        displayName: 'Gemma 4 26B A4B Instruct',
        apiModelId: 'gemma-4-26b-a4b-it',
      },
      {
        id: 'google-gemma-4-31b-it',
        displayName: 'Gemma 4 31B IT',
        apiModelId: 'gemma-4-31b-it',
      },
    ],
  );

  const gemmaEntry = findCatalogModelById('google-gemma-4-26b-a4b-it');
  assert.ok(gemmaEntry);
  assert.equal(gemmaEntry.providerId, 'gemini');
  assert.equal(gemmaEntry.apiModelId, 'gemma-4-26b-a4b-it');
  assert.equal(gemmaEntry.capabilities.thinkingStrategy, 'gemma-minimal');
  assert.equal(gemmaEntry.quota?.isInformationalOnly, true);
  assert.match(gemmaEntry.quota?.observedLimitsNote ?? '', /14,400 requests\/day/i);
  assert.match(gemmaEntry.quota?.observedLimitsNote ?? '', /informational, not guaranteed/i);

  const cfModels = getCatalogModelsForProvider('cloudflare');
  assert.deepEqual(
    cfModels.map((m) => ({
      id: m.id,
      displayName: m.displayName,
      apiModelId: m.apiModelId,
      defaultThinkingLevel: m.capabilities.defaultThinkingLevel,
      supportedThinkingLevels: m.capabilities.supportedThinkingLevels ?? [],
    })),
    [
      {
        id: 'cloudflare-gemini-3-8-flash',
        displayName: 'Gemini 3.8 Flash',
        apiModelId: 'google/gemini-3.8-flash',
        defaultThinkingLevel: null,
        supportedThinkingLevels: [],
      },
      {
        id: 'cloudflare-gemini-3-1-flash-lite',
        displayName: 'Gemini 3.1 Flash-Lite',
        apiModelId: 'google/gemini-3.1-flash-lite',
        defaultThinkingLevel: 'LOW',
        supportedThinkingLevels: ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'],
      },
      {
        id: 'cloudflare-gemini-3-5-flash-lite',
        displayName: 'Gemini 3.5 Flash-Lite',
        apiModelId: 'google/gemini-3.5-flash-lite',
        defaultThinkingLevel: 'LOW',
        supportedThinkingLevels: ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'],
      },
      {
        id: 'cloudflare-gemma-4-26b-a4b-it',
        displayName: 'Gemma 4 26B A4B Instruct',
        apiModelId: 'google/gemma-4-26b-a4b-it',
        defaultThinkingLevel: 'MINIMAL',
        supportedThinkingLevels: ['MINIMAL', 'HIGH'],
      },
      {
        id: 'cloudflare-gemma-4-31b-it',
        displayName: 'Gemma 4 31B IT',
        apiModelId: 'google/gemma-4-31b-it',
        defaultThinkingLevel: 'MINIMAL',
        supportedThinkingLevels: ['MINIMAL', 'HIGH'],
      },
    ],
  );

  assert.deepEqual(getCatalogModelsForProvider('mock'), []);

  // Cross-provider scoping check
  assert.equal(resolveCatalogModelForProvider('gemini', 'google/gemini-3.8-flash'), null);
  assert.equal(
    resolveCatalogModelForProvider('gemini', 'google/gemini-3.1-flash-lite'),
    null,
  );
  assert.equal(resolveCatalogModelForProvider('cloudflare', 'gemma-4-26b-a4b-it'), null);
  assert.equal(resolveCatalogModelForProvider('cloudflare', 'google-gemma-4-26b-a4b-it'), null);
  assert.ok(findCatalogModelByApiId('gemini', 'gemma-4-26b-a4b-it'));
  assert.ok(findCatalogModelByApiId('cloudflare', 'google/gemma-4-26b-a4b-it'));
});

test('2 & 3 & 5. Runtime model switching, provider-model compatibility validation, and error preservation', async () => {
  const config = createAllReadyConfig();
  const registry = new ProviderRegistry(config);
  const service = new CompanionAIService(registry, 10_000);
  const { baseUrl, close } = await startTestServer(service, { allowRuntimeProviderSwitch: true });

  try {
    // Initial state from startup env
    const initialProviders = (await (
      await fetch(`${baseUrl}/api/providers`)
    ).json()) as ProvidersListResponse;
    assert.equal(initialProviders.activeProvider, 'gemini');
    assert.equal(initialProviders.activeModelId, 'google-gemini-3-8-flash');
    assert.equal(initialProviders.activeApiModelId, 'gemini-3.8-flash');
    assert.equal(initialProviders.activeModelDisplayName, 'Gemini 3.8 Flash');
    assert.equal(initialProviders.startupModelId, 'google-gemini-3-8-flash');

    const googleProvider = initialProviders.providers.find((p) => p.id === 'gemini');
    const cfProvider = initialProviders.providers.find((p) => p.id === 'cloudflare');
    const workersAiProvider = initialProviders.providers.find(
      (p) => p.id === 'cloudflare-workers-ai',
    );
    const mockProvider = initialProviders.providers.find((p) => p.id === 'mock');
    assert.equal(googleProvider?.models.length, 5);
    assert.equal(cfProvider?.models.length, 5);
    assert.equal(workersAiProvider?.models.length, 2);
    assert.equal(mockProvider?.models.length, 0);

    // Switch Google AI Studio model -> Gemma 4 26B A4B Instruct
    const toGemmaRes = await fetch(`${baseUrl}/api/providers/model`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [DEV_CONTROLS_HEADER]: '1',
      },
      body: JSON.stringify({ modelId: 'google-gemma-4-26b-a4b-it', provider: 'gemini' }),
    });
    assert.equal(toGemmaRes.status, 200);
    const toGemma = (await toGemmaRes.json()) as SetActiveModelResponse;
    assert.equal(toGemma.activeProvider, 'gemini');
    assert.equal(toGemma.activeModelId, 'google-gemma-4-26b-a4b-it');
    assert.equal(toGemma.model, 'gemma-4-26b-a4b-it');
    assert.equal(toGemma.modelDisplayName, 'Gemma 4 26B A4B Instruct');

    // Health endpoint immediately reflects Gemma 4 and its effective MINIMAL thinking level
    const healthGemma = (await (
      await fetch(`${baseUrl}/api/health`)
    ).json()) as CompanionHealthResponse;
    assert.equal(healthGemma.activeProvider, 'gemini');
    assert.equal(healthGemma.model, 'gemma-4-26b-a4b-it');
    assert.equal(healthGemma.activeModelId, 'google-gemma-4-26b-a4b-it');
    assert.equal(healthGemma.modelDisplayName, 'Gemma 4 26B A4B Instruct');
    assert.equal(healthGemma.thinkingLevel, 'MINIMAL');

    // Reject cross-provider model (Cloudflare model on Google AI Studio) -> preserves Gemma 4!
    const crossProviderRes = await fetch(`${baseUrl}/api/providers/model`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [DEV_CONTROLS_HEADER]: '1',
      },
      body: JSON.stringify({ modelId: 'cloudflare-gemini-3-8-flash', provider: 'gemini' }),
    });
    assert.equal(crossProviderRes.status, 400);
    const crossErr = (await crossProviderRes.json()) as CompanionApiErrorResponse;
    assert.equal(crossErr.error.code, 'INVALID_REQUEST');
    assert.match(crossErr.error.message, /belongs to Cloudflare AI/i);
    assert.equal(registry.getActiveProviderDescriptor().activeModelId, 'google-gemma-4-26b-a4b-it');

    // Reject unknown model -> preserves Gemma 4!
    const unknownRes = await fetch(`${baseUrl}/api/providers/model`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [DEV_CONTROLS_HEADER]: '1',
      },
      body: JSON.stringify({ modelId: 'non-existent-model-xyz' }),
    });
    assert.equal(unknownRes.status, 400);
    assert.equal(registry.getActiveProviderDescriptor().activeModelId, 'google-gemma-4-26b-a4b-it');

    // Reject Gemma 4 on Cloudflare AI -> preserves active provider & model!
    const gemmaOnCfRes = await fetch(`${baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [DEV_CONTROLS_HEADER]: '1',
      },
      body: JSON.stringify({ provider: 'cloudflare', modelId: 'google-gemma-4-26b-a4b-it' }),
    });
    assert.equal(gemmaOnCfRes.status, 400);
    assert.equal(registry.getActiveProviderId(), 'gemini');
    assert.equal(registry.getActiveProviderDescriptor().activeModelId, 'google-gemma-4-26b-a4b-it');

    // Switch provider to Cloudflare AI -> auto-keeps Cloudflare's valid model
    const toCfRes = await fetch(`${baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [DEV_CONTROLS_HEADER]: '1',
      },
      body: JSON.stringify({ provider: 'cloudflare' }),
    });
    assert.equal(toCfRes.status, 200);
    const toCf = (await toCfRes.json()) as SetActiveProviderResponse;
    assert.equal(toCf.activeProvider, 'cloudflare');
    assert.equal(toCf.activeModelId, 'cloudflare-gemini-3-8-flash');
    assert.equal(toCf.model, 'google/gemini-3.8-flash');

    // Runtime switching across all 5 Cloudflare AI Gateway models
    const expectedCfModels: Array<{
      id: string;
      apiModelId: string;
      displayName: string;
      thinkingLevel: string | null;
    }> = [
      {
        id: 'cloudflare-gemini-3-1-flash-lite',
        apiModelId: 'google/gemini-3.1-flash-lite',
        displayName: 'Gemini 3.1 Flash-Lite',
        thinkingLevel: 'LOW',
      },
      {
        id: 'cloudflare-gemini-3-5-flash-lite',
        apiModelId: 'google/gemini-3.5-flash-lite',
        displayName: 'Gemini 3.5 Flash-Lite',
        thinkingLevel: 'LOW',
      },
      {
        id: 'cloudflare-gemma-4-26b-a4b-it',
        apiModelId: 'google/gemma-4-26b-a4b-it',
        displayName: 'Gemma 4 26B A4B Instruct',
        thinkingLevel: 'MINIMAL',
      },
      {
        id: 'cloudflare-gemma-4-31b-it',
        apiModelId: 'google/gemma-4-31b-it',
        displayName: 'Gemma 4 31B IT',
        thinkingLevel: 'MINIMAL',
      },
      {
        id: 'cloudflare-gemini-3-8-flash',
        apiModelId: 'google/gemini-3.8-flash',
        displayName: 'Gemini 3.8 Flash',
        thinkingLevel: null,
      },
    ];

    for (const target of expectedCfModels) {
      const switchRes = await fetch(`${baseUrl}/api/providers/model`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [DEV_CONTROLS_HEADER]: '1',
        },
        body: JSON.stringify({ modelId: target.id, provider: 'cloudflare' }),
      });
      assert.equal(switchRes.status, 200, `Switching Cloudflare to ${target.id} should succeed`);
      const switched = (await switchRes.json()) as SetActiveModelResponse;
      assert.equal(switched.activeProvider, 'cloudflare');
      assert.equal(switched.activeModelId, target.id);
      assert.equal(switched.model, target.apiModelId);
      assert.equal(switched.modelDisplayName, target.displayName);

      const cfHealth = (await (
        await fetch(`${baseUrl}/api/health`)
      ).json()) as CompanionHealthResponse;
      assert.equal(cfHealth.activeProvider, 'cloudflare');
      assert.equal(cfHealth.activeModelId, target.id);
      assert.equal(cfHealth.model, target.apiModelId);
      assert.equal(cfHealth.thinkingLevel ?? null, target.thinkingLevel);
    }

    // Switch back from Cloudflare (on Gemma 4 31B) to Google AI Studio -> preserves Google's own selected model with no stale Cloudflare state
    await fetch(`${baseUrl}/api/providers/model`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [DEV_CONTROLS_HEADER]: '1',
      },
      body: JSON.stringify({ modelId: 'cloudflare-gemma-4-31b-it', provider: 'cloudflare' }),
    });
    const backToGoogleRes = await fetch(`${baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [DEV_CONTROLS_HEADER]: '1',
      },
      body: JSON.stringify({ provider: 'gemini' }),
    });
    assert.equal(backToGoogleRes.status, 200);
    const backToGoogle = (await backToGoogleRes.json()) as SetActiveProviderResponse;
    assert.equal(backToGoogle.activeProvider, 'gemini');
    assert.equal(backToGoogle.activeModelId, 'google-gemma-4-26b-a4b-it');
    assert.equal(backToGoogle.model, 'gemma-4-26b-a4b-it');

    // Switch to Mock Provider -> no external model, rejects model selection
    const toMockRes = await fetch(`${baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [DEV_CONTROLS_HEADER]: '1',
      },
      body: JSON.stringify({ provider: 'mock' }),
    });
    assert.equal(toMockRes.status, 200);
    const toMock = (await toMockRes.json()) as SetActiveProviderResponse;
    assert.equal(toMock.activeProvider, 'mock');
    assert.equal(toMock.activeModelId, null);

    const mockModelRes = await fetch(`${baseUrl}/api/providers/model`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [DEV_CONTROLS_HEADER]: '1',
      },
      body: JSON.stringify({ modelId: 'google-gemma-4-26b-a4b-it' }),
    });
    assert.equal(mockModelRes.status, 400);
    assert.equal(registry.getActiveProviderId(), 'mock');
  } finally {
    await close();
  }
});

test('4. Startup defaults respect AI_PROVIDER / GEMINI_MODEL / CLOUDFLARE_MODEL and reset on restart', () => {
  const gemmaStartupCfg = createAllReadyConfig({
    AI_PROVIDER: 'gemini',
    GEMINI_MODEL: 'gemma-4-26b-a4b-it',
    GEMINI_THINKING_LEVEL: '',
  });
  assert.equal(gemmaStartupCfg.modelConfigError, null);
  assert.equal(gemmaStartupCfg.geminiModel, 'gemma-4-26b-a4b-it');
  assert.equal(gemmaStartupCfg.geminiThinkingLevel, 'MINIMAL');

  const reg1 = new ProviderRegistry(gemmaStartupCfg);
  assert.equal(reg1.getStartupModelId(), 'google-gemma-4-26b-a4b-it');

  // Switch at runtime to Gemini 3.8 Flash
  reg1.setActiveModel('google-gemini-3-8-flash', 'gemini');
  assert.equal(reg1.getActiveProviderDescriptor().model, 'gemini-3.8-flash');

  // Simulated restart resets back to startup env default
  const reg2 = new ProviderRegistry(gemmaStartupCfg);
  assert.equal(reg2.getActiveProviderDescriptor().model, 'gemma-4-26b-a4b-it');
});

test('6 & 8 & 9. Gemini 3.8 Flash regression and Gemma 4 isolated request config + shared contract validation', async () => {
  const capturedCalls: Array<{
    model: string;
    contents: unknown[];
    config?: Record<string, unknown>;
  }> = [];

  let nextResponseText = JSON.stringify({
    message: 'Let us wind down with some tea and soft music tonight, Alex.',
    emotionalIntent: {
      emotion: 'happy',
      intensity: 0.65,
      reason: 'Matching a warm, cozy evening mood.',
    },
    conversationalIntent: {
      type: 'answering',
      reason: 'Helping plan a restful evening.',
    },
  });

  const mockClient: GeminiModelsClient = {
    models: {
      generateContent: async (params) => {
        capturedCalls.push({
          model: params.model,
          contents: params.contents,
          config: params.config,
        });
        return {
          text: nextResponseText,
          usageMetadata: {
            promptTokenCount: 120,
            candidatesTokenCount: 38,
            thoughtsTokenCount: params.model === 'gemma-4-26b-a4b-it' ? 0 : 12,
            totalTokenCount: params.model === 'gemma-4-26b-a4b-it' ? 158 : 170,
          },
        };
      },
    },
  };

  const config = createAllReadyConfig({
    GEMINI_MODEL: 'gemini-3.8-flash',
    GEMINI_THINKING_LEVEL: 'LOW',
  });
  const provider = new GeminiServerProvider(config, mockClient);

  // A. Gemini 3.8 Flash preserves LOW thinking and untouched systemInstruction
  const geminiRes = await provider.generateResponse(createValidPayload());
  assert.equal(geminiRes.model, 'gemini-3.8-flash');
  assert.equal(geminiRes.usage?.thinkingLevel, 'LOW');
  assert.equal(capturedCalls[0]?.model, 'gemini-3.8-flash');
  assert.deepEqual(capturedCalls[0]?.config?.thinkingConfig, {
    thinkingLevel: ThinkingLevel.LOW,
  });
  assert.equal(capturedCalls[0]?.config?.responseMimeType, 'application/json');
  assert.equal(capturedCalls[0]?.config?.responseSchema, COMPANION_RESPONSE_SCHEMA);
  assert.equal(
    capturedCalls[0]?.config?.systemInstruction,
    'You are Gramy, a calm and supportive companion. Reply in valid JSON.',
  );

  // B. Switch to Gemma 4 26B A4B Instruct -> uses MINIMAL thinking + JSON reminder + multi-turn roles
  provider.setModel('gemma-4-26b-a4b-it');
  const gemmaRes = await provider.generateResponse(createValidPayload());
  assert.equal(gemmaRes.model, 'gemma-4-26b-a4b-it');
  assert.equal(gemmaRes.usage?.thinkingLevel, 'MINIMAL');
  assert.equal(gemmaRes.usage?.thinkingTokens, 0);
  assert.equal(gemmaRes.response.message, 'Let us wind down with some tea and soft music tonight, Alex.');
  assert.equal(gemmaRes.response.emotionalIntent?.emotion, 'happy');
  assert.equal(gemmaRes.response.conversationalIntent?.type, 'answering');
  assert.equal(gemmaRes.validationStatus, 'valid');

  assert.equal(capturedCalls[1]?.model, 'gemma-4-26b-a4b-it');
  assert.deepEqual(capturedCalls[1]?.config?.thinkingConfig, {
    thinkingLevel: ThinkingLevel.MINIMAL,
  });
  assert.equal(capturedCalls[1]?.config?.responseMimeType, 'application/json');
  assert.equal(capturedCalls[1]?.config?.responseSchema, COMPANION_RESPONSE_SCHEMA);
  assert.match(String(capturedCalls[1]?.config?.systemInstruction ?? ''), /Output format requirement:/i);
  assert.deepEqual(
    (capturedCalls[1]?.contents as Array<{ role: string }>).map((c) => c.role),
    ['user', 'model', 'user'],
  );

  // C. Gemma 4 omitting optional metadata still validates cleanly
  nextResponseText = JSON.stringify({ message: 'How about reading a book with chamomile tea?' });
  const minimalGemmaRes = await provider.generateResponse(createValidPayload());
  assert.equal(minimalGemmaRes.validationStatus, 'valid');
  assert.equal(minimalGemmaRes.response.emotionalIntent, undefined);

  // D. Gemma 4 malformed emotionalIntent is sanitized by shared contract (never crashes)
  nextResponseText = JSON.stringify({
    message: 'A quiet night sounds lovely.',
    emotionalIntent: { emotion: 'nonexistent-mood', intensity: 99 },
  });
  const sanitizedRes = await provider.generateResponse(createValidPayload());
  assert.equal(sanitizedRes.validationStatus, 'sanitized');
  assert.equal(sanitizedRes.response.emotionalIntent, undefined);

  // E. Gemma 4 unrecoverable malformed JSON is rejected cleanly with INVALID_RESPONSE (no silent fallback)
  nextResponseText = '{ "broken": true, "emotionalIntent": ';
  await assert.rejects(
    () => provider.generateResponse(createValidPayload()),
    (err: unknown) => err instanceof BackendApiError && err.code === 'INVALID_RESPONSE',
  );
});

test('7. Cloudflare Gemini 3.8 Flash regression remains intact', async () => {
  let capturedUrl = '';
  let capturedBody: Record<string, unknown> = {};
  let capturedHeaders: Record<string, string> = {};

  const provider = new CloudflareAIProvider(createAllReadyConfig(), async (input, init) => {
    capturedUrl = String(input);
    capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
    capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        model: 'google/gemini-3.8-flash',
        choices: [
          {
            message: {
              content: JSON.stringify({
                message: 'Cloudflare route is working smoothly.',
                conversationalIntent: { type: 'answering' },
              }),
            },
          },
        ],
        usage: { prompt_tokens: 40, completion_tokens: 15, total_tokens: 55 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  });

  const result = await provider.generateResponse(createValidPayload());
  assert.equal(
    capturedUrl,
    'https://api.cloudflare.com/client/v4/accounts/cf-account-001/ai/v1/chat/completions',
  );
  assert.equal(capturedHeaders['cf-aig-gateway-id'], 'cf-gateway-001');
  assert.equal(capturedBody.model, 'google/gemini-3.8-flash');
  assert.deepEqual(capturedBody.response_format, { type: 'json_object' });
  assert.equal(result.model, 'google/gemini-3.8-flash');
  assert.equal(result.response.message, 'Cloudflare route is working smoothly.');
});

test('10. Switching model mid-flight isolates in-flight Gemini request from post-switch Gemma request and supports cancellation', async () => {
  let releaseFirst!: () => void;
  let firstStarted!: () => void;
  const firstStartedPromise = new Promise<void>((resolve) => {
    firstStarted = resolve;
  });
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });

  const mockClient: GeminiModelsClient = {
    models: {
      generateContent: async (params) => {
        const signal = params.config?.abortSignal as AbortSignal | undefined;
        if (params.model === 'gemini-3.8-flash') {
          firstStarted();
          await new Promise<void>((resolve, reject) => {
            if (signal?.aborted) {
              reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
              return;
            }
            const onAbort = () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
            signal?.addEventListener('abort', onAbort, { once: true });
            void firstGate.then(() => {
              signal?.removeEventListener('abort', onAbort);
              resolve();
            });
          });
        }
        return {
          text: JSON.stringify({
            message: `Reply from ${params.model}`,
            conversationalIntent: { type: 'answering' },
          }),
          usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10, totalTokenCount: 30 },
        };
      },
    },
  };

  const config = createAllReadyConfig({ GEMINI_MODEL: 'gemini-3.8-flash' });
  const provider = new GeminiServerProvider(config, mockClient);

  // Start request #1 under gemini-3.8-flash
  const inflightPromise = provider.generateResponse(
    createValidPayload({ requestId: 'req-flight-1' }),
  );
  await firstStartedPromise;

  // Switch active model mid-flight to Gemma 4
  provider.setModel('gemma-4-26b-a4b-it');

  // Post-switch request #2 runs immediately on Gemma 4
  const gemmaResult = await provider.generateResponse(
    createValidPayload({ requestId: 'req-flight-2' }),
  );
  assert.equal(gemmaResult.model, 'gemma-4-26b-a4b-it');
  assert.equal(gemmaResult.usage?.thinkingLevel, 'MINIMAL');
  assert.equal(gemmaResult.response.message, 'Reply from gemma-4-26b-a4b-it');

  // Release in-flight request #1 -> completes under original gemini-3.8-flash snapshot
  releaseFirst();
  const geminiResult = await inflightPromise;
  assert.equal(geminiResult.model, 'gemini-3.8-flash');
  assert.equal(geminiResult.usage?.thinkingLevel, 'LOW');
  assert.equal(geminiResult.response.message, 'Reply from gemini-3.8-flash');

  // Verify AbortSignal cancels cleanly under Gemma 4
  const abortController = new AbortController();
  abortController.abort();
  await assert.rejects(
    () =>
      provider.generateResponse(
        createValidPayload({ requestId: 'req-flight-3' }),
        abortController.signal,
      ),
    (err: unknown) => err instanceof BackendApiError && err.code === 'CANCELLED',
  );
});

test('11. Gemma 4 error mapping reports rate limits, context limits, unsupported params, and 503 cleanly without fallback', async () => {
  const createFailingProvider = (errToThrow: unknown): GeminiServerProvider => {
    const client: GeminiModelsClient = {
      models: {
        generateContent: async () => {
          throw errToThrow;
        },
      },
    };
    const p = new GeminiServerProvider(
      createAllReadyConfig({
        GEMINI_MODEL: 'gemma-4-26b-a4b-it',
        GEMINI_THINKING_LEVEL: 'MINIMAL',
      }),
      client,
    );
    return p;
  };

  // Input token TPM limit -> 429 RATE_LIMIT
  await assert.rejects(
    () =>
      createFailingProvider({
        status: 429,
        message: 'RESOURCE_EXHAUSTED: Exceeded input tokens per minute limit.',
      }).generateResponse(createValidPayload()),
    (err: unknown) =>
      err instanceof BackendApiError &&
      err.code === 'RATE_LIMIT' &&
      err.statusCode === 429 &&
      /input token rate limit/i.test(err.message),
  );

  // Context window exceeded -> 400 INVALID_REQUEST
  await assert.rejects(
    () =>
      createFailingProvider({
        status: 400,
        message: 'INVALID_ARGUMENT: The input token count exceeds the maximum number of tokens.',
      }).generateResponse(createValidPayload()),
    (err: unknown) =>
      err instanceof BackendApiError &&
      err.code === 'INVALID_REQUEST' &&
      err.statusCode === 400 &&
      /input token limit/i.test(err.message),
  );

  // Unsupported parameter -> 400 INVALID_CONFIG
  await assert.rejects(
    () =>
      createFailingProvider({
        status: 400,
        message: 'INVALID_ARGUMENT: Thinking level is not supported for this model.',
      }).generateResponse(createValidPayload()),
    (err: unknown) =>
      err instanceof BackendApiError &&
      err.code === 'INVALID_CONFIG' &&
      err.statusCode === 400,
  );

  // High demand 503 -> 503 PROVIDER_UNAVAILABLE (retryable)
  await assert.rejects(
    () =>
      createFailingProvider({
        status: 503,
        message: 'UNAVAILABLE: This model is currently experiencing high demand.',
      }).generateResponse(createValidPayload()),
    (err: unknown) =>
      err instanceof BackendApiError &&
      err.code === 'PROVIDER_UNAVAILABLE' &&
      err.statusCode === 503 &&
      err.retryable === true,
  );
});

test('12. Security boundaries, BackendProxyAIProvider model sync, and Settings/Playground separation', async () => {
  const config = createAllReadyConfig();
  const registry = new ProviderRegistry(config);
  const service = new CompanionAIService(registry, 10_000);
  const { baseUrl, close } = await startTestServer(service, { allowRuntimeProviderSwitch: true });

  try {
    // Missing header on POST /api/providers/model -> 403 FORBIDDEN
    const noHeader = await fetch(`${baseUrl}/api/providers/model`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelId: 'google-gemma-4-26b-a4b-it' }),
    });
    assert.equal(noHeader.status, 403);

    // /api/companion/respond rejects client model override
    const modelOverride = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...createValidPayload(),
        model: 'gemma-4-26b-a4b-it',
      }),
    });
    assert.equal(modelOverride.status, 400);

    // BackendProxyAIProvider syncs active provider & model through real backend endpoints
    const proxy = new BackendProxyAIProvider({
      endpointUrl: `${baseUrl}/api/companion/respond`,
      healthUrl: `${baseUrl}/api/health`,
      providersUrl: `${baseUrl}/api/providers`,
      activeProviderUrl: `${baseUrl}/api/providers/active`,
      activeModelUrl: `${baseUrl}/api/providers/model`,
    });

    const initialHealth = await proxy.checkHealth();
    assert.equal(initialHealth.activeModelId, 'google-gemini-3-8-flash');

    const switched = await proxy.setActiveModel('google-gemma-4-26b-a4b-it', {
      provider: 'gemini',
    });
    assert.equal(switched.activeModelId, 'google-gemma-4-26b-a4b-it');
    assert.equal(switched.model, 'gemma-4-26b-a4b-it');
    assert.equal(proxy.model, 'gemma-4-26b-a4b-it');

    const healthAfter = await proxy.checkHealth();
    assert.equal(healthAfter.model, 'gemma-4-26b-a4b-it');
    assert.equal(healthAfter.modelDisplayName, 'Gemma 4 26B A4B Instruct');
  } finally {
    await close();
  }

  // Structural verification: Provider selection lives in SettingsAssistantSection and remains absent from CharacterPlayground
  const playgroundSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/ui/CharacterPlayground.vue'),
    'utf8',
  );
  assert.ok(!playgroundSource.includes('select-backend-provider'));
  assert.ok(!playgroundSource.includes('playground-provider-list'));
  assert.ok(playgroundSource.includes("t('playground.providerDiag.managedInSettingsPath')"));
  assert.ok(playgroundSource.includes("t('playground.cloudflare.title')"));

  const settingsSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/settings/SettingsAssistantSection.vue'),
    'utf8',
  );
  assert.ok(settingsSource.includes('select-backend-provider'));
  assert.ok(settingsSource.includes('select-backend-model'));
  assert.ok(settingsSource.includes("t('settings.assistant.aiProvider')"));
  assert.ok(settingsSource.includes("t('settings.assistant.aiModel')"));
});
