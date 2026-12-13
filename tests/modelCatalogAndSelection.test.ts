import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import {
  AI_MODEL_CATALOG,
  findCatalogModelByApiId,
  findCatalogModelById,
  getCatalogModelsForProvider,
  migrateLegacyProviderSelection,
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
import { ProviderRegistry } from '../server/providers/providerRegistry.ts';
import { createCompanionRouter } from '../server/routes/companionRoutes.ts';
import {
  loadAndMigratePersistedAISelection,
  RUNTIME_AI_SELECTION_STORAGE_KEY,
  type RuntimeSelectionStorageAdapter,
} from '../src/composables/useCompanionIntelligence.ts';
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
    AI_PROVIDER: 'cloudflare',
    CLOUDFLARE_ACCOUNT_ID: 'cf-account-001',
    CLOUDFLARE_GATEWAY_ID: 'cf-gateway-001',
    CLOUDFLARE_API_TOKEN: 'secret-cloudflare-token-test-value',
    CLOUDFLARE_MODEL: 'google/gemini-3.8-flash',
    ...overrides,
  });
}

function createMemoryStorage(initial: Record<string, string> = {}): RuntimeSelectionStorageAdapter & {
  dump: () => Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map.entries()),
  };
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

test('1. Centralized AI Model Catalog defines exact 7 scoped models (5 Cloudflare AI Gateway + 2 Workers AI) and preserves google/... Gateway IDs', () => {
  assert.equal(AI_MODEL_CATALOG.length, 7);
  assert.equal(
    new Set(AI_MODEL_CATALOG.map((m) => m.id)).size,
    AI_MODEL_CATALOG.length,
    'All internal catalog model IDs must be unique',
  );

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

  const workersModels = getCatalogModelsForProvider('cloudflare-workers-ai');
  assert.deepEqual(
    workersModels.map((m) => ({
      id: m.id,
      displayName: m.displayName,
      apiModelId: m.apiModelId,
    })),
    [
      {
        id: 'workers-ai-glm-4-7-flash',
        displayName: 'GLM-4.7-Flash',
        apiModelId: '@cf/zai-org/glm-4.7-flash',
      },
      {
        id: 'workers-ai-gemma-4-26b-a4b-it',
        displayName: 'Gemma 4 26B A4B Instruct',
        apiModelId: '@cf/google/gemma-4-26b-a4b-it',
      },
    ],
  );

  assert.deepEqual(getCatalogModelsForProvider('mock'), []);

  // Cross-provider scoping & legacy ID isolation
  assert.equal(findCatalogModelById('google-gemini-3-8-flash'), null);
  assert.equal(findCatalogModelById('google-gemma-4-26b-a4b-it'), null);
  assert.equal(resolveCatalogModelForProvider('cloudflare', '@cf/zai-org/glm-4.7-flash'), null);
  assert.equal(resolveCatalogModelForProvider('cloudflare', '@cf/google/gemma-4-26b-a4b-it'), null);
  assert.equal(
    resolveCatalogModelForProvider('cloudflare-workers-ai', 'google/gemini-3.8-flash'),
    null,
  );
  assert.equal(
    resolveCatalogModelForProvider('cloudflare-workers-ai', 'google/gemma-4-26b-a4b-it'),
    null,
  );
  assert.ok(findCatalogModelByApiId('cloudflare', 'google/gemma-4-26b-a4b-it'));
  assert.ok(findCatalogModelByApiId('cloudflare-workers-ai', '@cf/google/gemma-4-26b-a4b-it'));
});

test('2 & 3 & 5. Runtime model switching across all 5 Cloudflare AI Gateway models, Workers AI, Mock, and cross-provider error preservation', async () => {
  const config = createAllReadyConfig();
  const registry = new ProviderRegistry(config);
  const service = new CompanionAIService(registry, 10_000);
  const { baseUrl, close } = await startTestServer(service, { allowRuntimeProviderSwitch: true });

  try {
    // Initial state from startup env defaults to cloudflare / google/gemini-3.8-flash
    const initialProviders = (await (
      await fetch(`${baseUrl}/api/providers`)
    ).json()) as ProvidersListResponse;
    assert.equal(initialProviders.activeProvider, 'cloudflare');
    assert.equal(initialProviders.activeModelId, 'cloudflare-gemini-3-8-flash');
    assert.equal(initialProviders.activeApiModelId, 'google/gemini-3.8-flash');
    assert.equal(initialProviders.activeModelDisplayName, 'Gemini 3.8 Flash');
    assert.equal(initialProviders.startupModelId, 'cloudflare-gemini-3-8-flash');
    assert.equal(initialProviders.providers.length, 3);

    const cfProvider = initialProviders.providers.find((p) => p.id === 'cloudflare');
    const workersAiProvider = initialProviders.providers.find(
      (p) => p.id === 'cloudflare-workers-ai',
    );
    const mockProvider = initialProviders.providers.find((p) => p.id === 'mock');
    assert.equal(cfProvider?.models.length, 5);
    assert.equal(workersAiProvider?.models.length, 2);
    assert.equal(mockProvider?.models.length, 0);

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

    // Set Cloudflare to Gemma 4 31B IT before testing invalid rejections
    await fetch(`${baseUrl}/api/providers/model`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ modelId: 'cloudflare-gemma-4-31b-it', provider: 'cloudflare' }),
    });

    // Reject Workers AI model on Cloudflare AI Gateway -> preserves active model
    const crossProviderRes = await fetch(`${baseUrl}/api/providers/model`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ modelId: 'workers-ai-glm-4-7-flash', provider: 'cloudflare' }),
    });
    assert.equal(crossProviderRes.status, 400);
    const crossErr = (await crossProviderRes.json()) as CompanionApiErrorResponse;
    assert.equal(crossErr.error.code, 'INVALID_REQUEST');
    assert.match(crossErr.error.message, /belongs to Cloudflare Workers AI/i);
    assert.equal(registry.getActiveProviderDescriptor().activeModelId, 'cloudflare-gemma-4-31b-it');

    // Reject removed gemini provider -> preserves active provider & model
    const removedProviderRes = await fetch(`${baseUrl}/api/providers/model`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ modelId: 'google-gemini-3-8-flash', provider: 'gemini' }),
    });
    assert.equal(removedProviderRes.status, 400);
    assert.equal(registry.getActiveProviderId(), 'cloudflare');
    assert.equal(registry.getActiveProviderDescriptor().activeModelId, 'cloudflare-gemma-4-31b-it');

    // Reject unknown model -> preserves Gemma 4 31B IT
    const unknownRes = await fetch(`${baseUrl}/api/providers/model`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ modelId: 'non-existent-model-xyz' }),
    });
    assert.equal(unknownRes.status, 400);
    assert.equal(registry.getActiveProviderDescriptor().activeModelId, 'cloudflare-gemma-4-31b-it');

    // Switch to Workers AI and back to Cloudflare -> preserves Cloudflare's own selected model
    const toWorkersRes = await fetch(`${baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ provider: 'cloudflare-workers-ai' }),
    });
    assert.equal(toWorkersRes.status, 200);
    const toWorkers = (await toWorkersRes.json()) as SetActiveProviderResponse;
    assert.equal(toWorkers.activeProvider, 'cloudflare-workers-ai');
    assert.equal(toWorkers.activeModelId, 'workers-ai-glm-4-7-flash');

    const backToCfRes = await fetch(`${baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ provider: 'cloudflare' }),
    });
    assert.equal(backToCfRes.status, 200);
    const backToCf = (await backToCfRes.json()) as SetActiveProviderResponse;
    assert.equal(backToCf.activeProvider, 'cloudflare');
    assert.equal(backToCf.activeModelId, 'cloudflare-gemma-4-31b-it');
    assert.equal(backToCf.model, 'google/gemma-4-31b-it');

    // Switch to Mock Provider -> no external model, rejects model selection
    const toMockRes = await fetch(`${baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ provider: 'mock' }),
    });
    assert.equal(toMockRes.status, 200);
    const toMock = (await toMockRes.json()) as SetActiveProviderResponse;
    assert.equal(toMock.activeProvider, 'mock');
    assert.equal(toMock.activeModelId, null);

    const mockModelRes = await fetch(`${baseUrl}/api/providers/model`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ modelId: 'cloudflare-gemma-4-26b-a4b-it' }),
    });
    assert.equal(mockModelRes.status, 400);
    assert.equal(registry.getActiveProviderId(), 'mock');
  } finally {
    await close();
  }
});

test('4. Startup defaults respect AI_PROVIDER / CLOUDFLARE_MODEL and reset on restart', () => {
  const gemmaStartupCfg = createAllReadyConfig({
    AI_PROVIDER: 'cloudflare',
    CLOUDFLARE_MODEL: 'google/gemma-4-26b-a4b-it',
  });
  assert.equal(gemmaStartupCfg.cloudflareConfigError, null);
  assert.equal(gemmaStartupCfg.cloudflareModel, 'google/gemma-4-26b-a4b-it');

  const reg1 = new ProviderRegistry(gemmaStartupCfg);
  assert.equal(reg1.getStartupModelId(), 'cloudflare-gemma-4-26b-a4b-it');

  // Switch at runtime to Gemini 3.8 Flash
  reg1.setActiveModel('cloudflare-gemini-3-8-flash', 'cloudflare');
  assert.equal(reg1.getActiveProviderDescriptor().model, 'google/gemini-3.8-flash');

  // Simulated restart resets back to startup env default
  const reg2 = new ProviderRegistry(gemmaStartupCfg);
  assert.equal(reg2.getActiveProviderDescriptor().model, 'google/gemma-4-26b-a4b-it');
});

test('6. Legacy Google AI Studio runtime configuration & persisted storage migration is deterministic, idempotent, and preserves valid selections', () => {
  // A. Legacy provider 'gemini' with supported Google models -> migrates to cloudflare + matching Gateway model
  const modelMigrationCases: Array<[string, string, string]> = [
    ['google-gemini-3-8-flash', 'cloudflare-gemini-3-8-flash', 'google/gemini-3.8-flash'],
    ['gemini-3.8-flash', 'cloudflare-gemini-3-8-flash', 'google/gemini-3.8-flash'],
    ['google-gemini-3-1-flash-lite', 'cloudflare-gemini-3-1-flash-lite', 'google/gemini-3.1-flash-lite'],
    ['gemini-3.1-flash-lite', 'cloudflare-gemini-3-1-flash-lite', 'google/gemini-3.1-flash-lite'],
    ['google-gemini-3-5-flash-lite', 'cloudflare-gemini-3-5-flash-lite', 'google/gemini-3.5-flash-lite'],
    ['gemini-3.5-flash-lite', 'cloudflare-gemini-3-5-flash-lite', 'google/gemini-3.5-flash-lite'],
    ['google-gemma-4-26b-a4b-it', 'cloudflare-gemma-4-26b-a4b-it', 'google/gemma-4-26b-a4b-it'],
    ['gemma-4-26b-a4b-it', 'cloudflare-gemma-4-26b-a4b-it', 'google/gemma-4-26b-a4b-it'],
    ['google-gemma-4-31b-it', 'cloudflare-gemma-4-31b-it', 'google/gemma-4-31b-it'],
    ['models/gemma-4-31b-it', 'cloudflare-gemma-4-31b-it', 'google/gemma-4-31b-it'],
  ];

  for (const [legacyModel, expectedId, expectedApiId] of modelMigrationCases) {
    const first = migrateLegacyProviderSelection({ providerId: 'gemini', modelId: legacyModel });
    assert.equal(first.providerId, 'cloudflare');
    assert.equal(first.modelId, expectedId);
    assert.equal(first.apiModelId, expectedApiId);
    assert.equal(first.migrated, true);

    // Idempotency: migrating the already-migrated result yields identical values with migrated: false
    const second = migrateLegacyProviderSelection({
      providerId: first.providerId,
      modelId: first.modelId,
    });
    assert.equal(second.providerId, first.providerId);
    assert.equal(second.modelId, first.modelId);
    assert.equal(second.apiModelId, first.apiModelId);
    assert.equal(second.migrated, false);
  }

  // B. Legacy 'google-ai-studio' with unsupported or missing model -> defaults to google/gemini-3.8-flash
  const unsupportedLegacy = migrateLegacyProviderSelection({
    providerId: 'google-ai-studio',
    modelId: 'gemini-4-argon',
  });
  assert.equal(unsupportedLegacy.providerId, 'cloudflare');
  assert.equal(unsupportedLegacy.modelId, 'cloudflare-gemini-3-8-flash');
  assert.equal(unsupportedLegacy.apiModelId, 'google/gemini-3.8-flash');
  assert.equal(unsupportedLegacy.migrated, true);

  // C. Valid existing selections are NEVER overwritten
  const validCf = migrateLegacyProviderSelection({
    providerId: 'cloudflare',
    modelId: 'cloudflare-gemma-4-31b-it',
  });
  assert.equal(validCf.providerId, 'cloudflare');
  assert.equal(validCf.modelId, 'cloudflare-gemma-4-31b-it');
  assert.equal(validCf.migrated, false);

  const validWorkers = migrateLegacyProviderSelection({
    providerId: 'cloudflare-workers-ai',
    modelId: 'workers-ai-gemma-4-26b-a4b-it',
  });
  assert.equal(validWorkers.providerId, 'cloudflare-workers-ai');
  assert.equal(validWorkers.modelId, 'workers-ai-gemma-4-26b-a4b-it');
  assert.equal(validWorkers.migrated, false);

  const validMock = migrateLegacyProviderSelection({
    providerId: 'mock',
    modelId: null,
  });
  assert.equal(validMock.providerId, 'mock');
  assert.equal(validMock.modelId, null);
  assert.equal(validMock.migrated, false);

  // D. Persisted localStorage migration (runtime key + legacy settings key) & idempotency
  const storage = createMemoryStorage({
    [RUNTIME_AI_SELECTION_STORAGE_KEY]: JSON.stringify({
      providerId: 'gemini',
      modelId: 'google-gemini-3-1-flash-lite',
    }),
  });
  const migratedRun1 = loadAndMigratePersistedAISelection(storage);
  assert.equal(migratedRun1.migrated, true);
  assert.deepEqual(migratedRun1.selection, {
    providerId: 'cloudflare',
    modelId: 'cloudflare-gemini-3-1-flash-lite',
  });

  // Second run reads migrated storage -> identical selection, migrated: false
  const migratedRun2 = loadAndMigratePersistedAISelection(storage);
  assert.equal(migratedRun2.migrated, false);
  assert.deepEqual(migratedRun2.selection, migratedRun1.selection);

  // Legacy settings key migration cleans legacy fields while preserving normal settings
  const legacySettingsStorage = createMemoryStorage({
    'gramy.settings.v1': JSON.stringify({
      general: { characterName: 'Gramy' },
      assistant: {
        responseStyle: 'thoughtful',
        provider: 'google-ai-studio',
        model: 'gemma-4-26b-a4b-it',
      },
    }),
  });
  const fromSettings = loadAndMigratePersistedAISelection(legacySettingsStorage);
  assert.equal(fromSettings.migrated, true);
  assert.deepEqual(fromSettings.selection, {
    providerId: 'cloudflare',
    modelId: 'cloudflare-gemma-4-26b-a4b-it',
  });
  const cleanedSettings = JSON.parse(legacySettingsStorage.getItem('gramy.settings.v1') ?? '{}') as {
    assistant?: Record<string, unknown>;
  };
  assert.equal(cleanedSettings.assistant?.responseStyle, 'thoughtful');
  assert.equal('provider' in (cleanedSettings.assistant ?? {}), false);
  assert.equal('model' in (cleanedSettings.assistant ?? {}), false);
});

test('7. Switching model mid-flight on CloudflareAIProvider isolates in-flight requests from post-switch model and supports cancellation', async () => {
  let releaseFirst!: () => void;
  let firstStarted!: () => void;
  const firstStartedPromise = new Promise<void>((resolve) => {
    firstStarted = resolve;
  });
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });

  const config = createAllReadyConfig({ CLOUDFLARE_MODEL: 'google/gemini-3.8-flash' });
  const provider = new CloudflareAIProvider(config, async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { model: string };
    const signal = init?.signal;
    if (body.model === 'google/gemini-3.8-flash') {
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
    return new Response(
      JSON.stringify({
        model: body.model,
        choices: [
          {
            message: {
              content: JSON.stringify({
                message: `Reply from ${body.model}`,
                conversationalIntent: { type: 'answering' },
              }),
            },
          },
        ],
        usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  });

  // Start request #1 under google/gemini-3.8-flash
  const inflightPromise = provider.generateResponse(
    createValidPayload({ requestId: 'req-flight-1' }),
  );
  await firstStartedPromise;

  // Switch active model mid-flight to google/gemma-4-26b-a4b-it
  provider.setModel('google/gemma-4-26b-a4b-it');

  // Post-switch request #2 runs immediately on Gemma 4
  const gemmaResult = await provider.generateResponse(
    createValidPayload({ requestId: 'req-flight-2' }),
  );
  assert.equal(gemmaResult.model, 'google/gemma-4-26b-a4b-it');
  assert.equal(gemmaResult.usage?.thinkingLevel, 'MINIMAL');
  assert.equal(gemmaResult.response.message, 'Reply from google/gemma-4-26b-a4b-it');

  // Release in-flight request #1 -> completes under original google/gemini-3.8-flash snapshot
  releaseFirst();
  const flashResult = await inflightPromise;
  assert.equal(flashResult.model, 'google/gemini-3.8-flash');
  assert.equal(flashResult.usage?.thinkingLevel, null);
  assert.equal(flashResult.response.message, 'Reply from google/gemini-3.8-flash');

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

test('8. Security boundaries, BackendProxyAIProvider model sync, and Settings/Playground separation', async () => {
  const config = createAllReadyConfig();
  const registry = new ProviderRegistry(config);
  const service = new CompanionAIService(registry, 10_000);
  const { baseUrl, close } = await startTestServer(service, { allowRuntimeProviderSwitch: true });

  try {
    // Missing header on POST /api/providers/model -> 403 FORBIDDEN
    const noHeader = await fetch(`${baseUrl}/api/providers/model`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ modelId: 'cloudflare-gemma-4-26b-a4b-it' }),
    });
    assert.equal(noHeader.status, 403);

    // /api/companion/respond rejects client model override
    const modelOverride = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...createValidPayload(),
        model: 'google/gemma-4-26b-a4b-it',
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
    assert.equal(initialHealth.activeProvider, 'cloudflare');
    assert.equal(initialHealth.activeModelId, 'cloudflare-gemini-3-8-flash');

    const switched = await proxy.setActiveModel('cloudflare-gemma-4-26b-a4b-it', {
      provider: 'cloudflare',
    });
    assert.equal(switched.activeModelId, 'cloudflare-gemma-4-26b-a4b-it');
    assert.equal(switched.model, 'google/gemma-4-26b-a4b-it');
    assert.equal(proxy.model, 'google/gemma-4-26b-a4b-it');

    const healthAfter = await proxy.checkHealth();
    assert.equal(healthAfter.model, 'google/gemma-4-26b-a4b-it');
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
