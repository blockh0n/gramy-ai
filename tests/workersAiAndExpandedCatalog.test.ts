import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import {
  findCatalogModelById,
  getCatalogModelsForProvider,
  resolveCatalogModelForProvider,
} from '../shared/aiModelCatalog.ts';
import {
  DEV_CONTROLS_HEADER,
  type CompanionApiErrorResponse,
  type CompanionApiRequestPayload,
  type CompanionApiSuccessResponse,
  type ProvidersListResponse,
  type SetActiveModelResponse,
  type SetActiveProviderResponse,
} from '../shared/companionApi.ts';
import { CompanionAIService } from '../server/aiService.ts';
import { loadServerConfig, type ServerConfig } from '../server/config.ts';
import { apiErrorMiddleware, BackendApiError } from '../server/errors.ts';
import {
  CloudflareAIProvider,
  resolveEffectiveCloudflareThinkingLevel,
} from '../server/providers/cloudflareProvider.ts';
import {
  CloudflareWorkersAIProvider,
  classifyWorkersAiHttpError,
} from '../server/providers/cloudflareWorkersAiProvider.ts';
import { ProviderRegistry } from '../server/providers/providerRegistry.ts';
import { createCompanionRouter } from '../server/routes/companionRoutes.ts';

function createValidPayload(
  overrides: Partial<CompanionApiRequestPayload> = {},
): CompanionApiRequestPayload {
  return {
    requestId: 'req-workers-test-1',
    conversationId: 'conv-workers-test-1',
    systemPrompt: 'You are Gramy, a gentle companion. Reply in JSON.',
    userMessage: 'How is the evening looking?',
    messages: [
      { role: 'user', content: 'My favorite color is lavender.', createdAt: Date.now() - 20_000 },
      { role: 'assistant', content: 'Lavender is so peaceful!', createdAt: Date.now() - 10_000 },
      { role: 'user', content: 'How is the evening looking?', createdAt: Date.now() },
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

function createWorkersConfig(overrides: Partial<NodeJS.ProcessEnv> = {}): ServerConfig {
  return loadServerConfig({
    NODE_ENV: 'development',
    AI_PROVIDER: 'cloudflare-workers-ai',
    CLOUDFLARE_ACCOUNT_ID: 'cf-workers-acct-999',
    CLOUDFLARE_API_TOKEN: 'secret-workers-token-do-not-leak',
    CLOUDFLARE_GATEWAY_ID: '',
    ...overrides,
  });
}

async function startTestServer(
  aiService: CompanionAIService,
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = express();
  app.use('/api', express.json());
  app.use('/api', createCompanionRouter(aiService, { allowRuntimeProviderSwitch: true }));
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

test('Cloudflare AI Gateway expanded Google catalog validates per-model thinking config and preserves exact google/... identifiers', async () => {
  const cfGoogleModels = getCatalogModelsForProvider('cloudflare');
  assert.equal(cfGoogleModels.length, 5);
  assert.ok(findCatalogModelById('cloudflare-gemini-3-1-flash-lite'));
  assert.ok(findCatalogModelById('cloudflare-gemini-3-5-flash-lite'));
  assert.ok(findCatalogModelById('cloudflare-gemini-3-8-flash'));
  assert.ok(findCatalogModelById('cloudflare-gemma-4-26b-a4b-it'));
  assert.ok(findCatalogModelById('cloudflare-gemma-4-31b-it'));

  // Thinking level resolution isolates per-model capabilities
  assert.equal(resolveEffectiveCloudflareThinkingLevel('google/gemini-3.8-flash', 'MINIMAL'), null);
  assert.equal(
    resolveEffectiveCloudflareThinkingLevel('google/gemini-3.1-flash-lite', 'MINIMAL'),
    'MINIMAL',
  );
  assert.equal(
    resolveEffectiveCloudflareThinkingLevel('google/gemini-3.5-flash-lite', 'LOW'),
    'LOW',
  );
  assert.equal(
    resolveEffectiveCloudflareThinkingLevel('google/gemma-4-31b-it', 'LOW'),
    'MINIMAL',
  );

  // Config rejects LOW thinking level when google/gemma-4-31b-it is explicitly configured
  const invalidGemma31bCfg = loadServerConfig({
    CLOUDFLARE_ACCOUNT_ID: 'cf-acct-1',
    CLOUDFLARE_GATEWAY_ID: 'cf-gw-1',
    CLOUDFLARE_API_TOKEN: 'cf-token-1',
    CLOUDFLARE_MODEL: 'google/gemma-4-31b-it',
    CLOUDFLARE_THINKING_LEVEL: 'LOW',
  });
  assert.match(invalidGemma31bCfg.cloudflareConfigError ?? '', /not supported/i);

  // Runtime calls across Gemini 3.1 Flash-Lite, Gemini 3.5 Flash-Lite, and Gemma 4 31B IT via Gateway
  const calls: Array<{ model: string; reasoningEffort: unknown }> = [];
  const cfg = loadServerConfig({
    CLOUDFLARE_ACCOUNT_ID: 'cf-acct-1',
    CLOUDFLARE_GATEWAY_ID: 'cf-gw-1',
    CLOUDFLARE_API_TOKEN: 'cf-token-1',
    CLOUDFLARE_MODEL: 'google/gemini-3.1-flash-lite',
    CLOUDFLARE_THINKING_LEVEL: 'LOW',
  });
  const provider = new CloudflareAIProvider(cfg, async (_url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    calls.push({ model: String(body.model), reasoningEffort: body.reasoning_effort });
    return new Response(
      JSON.stringify({
        model: String(body.model),
        choices: [
          {
            message: {
              content: JSON.stringify({
                message: `Verified response from ${String(body.model)}`,
                emotionalIntent: { emotion: 'happy', intensity: 0.6 },
                conversationalIntent: { type: 'answering' },
              }),
            },
          },
        ],
        usage: {
          prompt_tokens: 42,
          completion_tokens: 18,
          total_tokens: 60,
          completion_tokens_details: {
            reasoning_tokens: body.model === 'google/gemini-3.1-flash-lite' ? 12 : 0,
          },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  });

  const lite31 = await provider.generateResponse(createValidPayload());
  assert.equal(lite31.model, 'google/gemini-3.1-flash-lite');
  assert.equal(lite31.usage?.thinkingLevel, 'LOW');
  assert.equal(lite31.usage?.thinkingTokens, 12);

  provider.setModel('google/gemini-3.5-flash-lite');
  const lite35 = await provider.generateResponse(createValidPayload());
  assert.equal(lite35.model, 'google/gemini-3.5-flash-lite');
  assert.equal(lite35.usage?.thinkingLevel, 'LOW');

  provider.setModel('google/gemma-4-31b-it');
  const gemma31 = await provider.generateResponse(createValidPayload());
  assert.equal(gemma31.model, 'google/gemma-4-31b-it');
  assert.equal(gemma31.usage?.thinkingLevel, 'MINIMAL');
  assert.equal(calls[2]?.reasoningEffort, 'minimal');
});

test('Cloudflare Workers AI readiness is completely independent from AI Gateway ID and Unified Billing', () => {
  // Gateway unconfigured (no CLOUDFLARE_GATEWAY_ID), Workers AI READY!
  const cfg = createWorkersConfig({ CLOUDFLARE_GATEWAY_ID: '' });
  const registry = new ProviderRegistry(cfg);

  assert.equal(registry.getStartupProviderId(), 'cloudflare-workers-ai');
  assert.equal(registry.getActiveProviderId(), 'cloudflare-workers-ai');
  assert.equal(registry.getStartupModelId(), 'workers-ai-glm-4-7-flash');

  const providers = registry.listProviders();
  const gateway = providers.find((p) => p.id === 'cloudflare');
  const workersAi = providers.find((p) => p.id === 'cloudflare-workers-ai');

  assert.equal(gateway?.name, 'Cloudflare AI Gateway');
  assert.equal(gateway?.ready, false);
  assert.equal(gateway?.configurationStatus, 'unconfigured');

  assert.equal(workersAi?.name, 'Cloudflare Workers AI');
  assert.equal(workersAi?.ready, true);
  assert.equal(workersAi?.model, '@cf/zai-org/glm-4.7-flash');
  assert.equal(workersAi?.activeModelId, 'workers-ai-glm-4-7-flash');
  assert.equal(workersAi?.models.length, 2);
  assert.equal(workersAi?.models[0]?.quota?.isInformationalOnly, true);
  assert.match(workersAi?.models[0]?.quota?.freeTierNote ?? '', /10,000 Neurons\/day/i);

  // Catalog cross-provider isolation
  assert.equal(resolveCatalogModelForProvider('cloudflare', '@cf/zai-org/glm-4.7-flash'), null);
  assert.equal(resolveCatalogModelForProvider('cloudflare-workers-ai', 'google/gemini-3.8-flash'), null);
});

test('CloudflareWorkersAIProvider sends direct Workers AI REST requests without cf-aig-gateway-id, strips reasoning tags, extracts usage, and validates JSON', async () => {
  let capturedUrl = '';
  let capturedHeaders: Record<string, string> = {};
  let capturedBody: Record<string, unknown> = {};

  const provider = new CloudflareWorkersAIProvider(createWorkersConfig(), async (input, init) => {
    capturedUrl = String(input);
    capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
    capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        model: '@cf/zai-org/glm-4.7-flash',
        choices: [
          {
            message: {
              content:
                '<think>Internal reasoning should never appear to users.</think>\n```json\n{"message":"Lavender is a lovely favorite color!","emotionalIntent":{"emotion":"happy","intensity":0.7},"conversationalIntent":{"type":"answering"}}\n```',
            },
          },
        ],
        usage: {
          prompt_tokens: 55,
          completion_tokens: 29,
          total_tokens: 84,
          completion_tokens_details: { reasoning_tokens: 14 },
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  });

  const res1 = await provider.generateResponse(createValidPayload());
  assert.equal(
    capturedUrl,
    'https://api.cloudflare.com/client/v4/accounts/cf-workers-acct-999/ai/v1/chat/completions',
  );
  assert.equal(capturedHeaders.Authorization, 'Bearer secret-workers-token-do-not-leak');
  assert.equal('cf-aig-gateway-id' in capturedHeaders, false);
  assert.equal(capturedBody.model, '@cf/zai-org/glm-4.7-flash');
  assert.equal(capturedBody.max_tokens, 1024);
  assert.deepEqual(capturedBody.response_format, { type: 'json_object' });
  assert.deepEqual(
    (capturedBody.messages as Array<{ role: string }>).map((m) => m.role),
    ['system', 'user', 'assistant', 'user'],
  );
  assert.equal(res1.model, '@cf/zai-org/glm-4.7-flash');
  assert.equal(res1.response.message, 'Lavender is a lovely favorite color!');
  assert.ok(!res1.response.message.includes('Internal reasoning'));
  assert.equal(res1.response.emotionalIntent?.emotion, 'happy');
  assert.equal(res1.usage?.provider, 'cloudflare-workers-ai');
  assert.equal(res1.usage?.inputTokens, 55);
  assert.equal(res1.usage?.outputTokens, 29);
  assert.equal(res1.usage?.thinkingTokens, 14);
  assert.equal(res1.usage?.totalTokens, 84);

  // Switch model to @cf/google/gemma-4-26b-a4b-it
  provider.setModel('@cf/google/gemma-4-26b-a4b-it');
  const res2 = await provider.generateResponse(createValidPayload());
  assert.equal(capturedBody.model, '@cf/google/gemma-4-26b-a4b-it');
  assert.equal(res2.model, '@cf/google/gemma-4-26b-a4b-it');
});

test('CloudflareWorkersAIProvider normalizes quota exhaustion, billing, auth, malformed output, and cancellation cleanly without fallback or secret leaks', async () => {
  const redactions = ['secret-workers-token-do-not-leak', 'cf-workers-acct-999', 'My secret chat line'];

  const quotaErr = classifyWorkersAiHttpError({
    status: 429,
    rawBodyText: JSON.stringify({
      success: false,
      errors: [{ code: 4006, message: 'Daily free tier limit of 10000 neurons reached for token secret-workers-token-do-not-leak' }],
    }),
    model: '@cf/zai-org/glm-4.7-flash',
    redactions,
  });
  assert.equal(quotaErr.code, 'RATE_LIMIT');
  assert.equal(quotaErr.statusCode, 429);
  assert.equal(quotaErr.retryable, true);
  assert.ok(!quotaErr.message.includes('secret-workers-token-do-not-leak'));
  assert.match(quotaErr.message, /Cloudflare Workers AI quota or rate limit reached/i);

  const billingErr = classifyWorkersAiHttpError({
    status: 402,
    rawBodyText: JSON.stringify({ error: { message: 'Account billing limit exceeded' } }),
    model: '@cf/zai-org/glm-4.7-flash',
    redactions,
  });
  assert.equal(billingErr.code, 'INVALID_CONFIG');
  assert.equal(billingErr.statusCode, 402);
  assert.equal(billingErr.retryable, false);
  assert.match(billingErr.message, /billing or plan limits/i);

  const authErr = classifyWorkersAiHttpError({
    status: 401,
    rawBodyText: JSON.stringify({
      success: false,
      errors: [{ code: 10000, message: 'Authentication error' }],
    }),
    model: '@cf/google/gemma-4-26b-a4b-it',
    redactions,
  });
  assert.equal(authErr.code, 'INVALID_CONFIG');
  assert.equal(authErr.statusCode, 503);
  assert.match(authErr.message, /Workers AI/i);

  // Malformed JSON response rejected cleanly (no silent fallback)
  const brokenJsonProvider = new CloudflareWorkersAIProvider(createWorkersConfig(), async () => {
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: '{ "message": "unterminated' } }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  });
  await assert.rejects(
    () => brokenJsonProvider.generateResponse(createValidPayload()),
    (err: unknown) => err instanceof BackendApiError && err.code === 'INVALID_RESPONSE',
  );

  // AbortSignal cancellation
  const abortController = new AbortController();
  abortController.abort();
  await assert.rejects(
    () => brokenJsonProvider.generateResponse(createValidPayload(), abortController.signal),
    (err: unknown) => err instanceof BackendApiError && err.code === 'CANCELLED',
  );
});

test('End-to-end provider/model switching across Cloudflare AI Gateway, Cloudflare Workers AI, and Mock', async () => {
  const config = loadServerConfig({
    NODE_ENV: 'development',
    AI_PROVIDER: 'cloudflare',
    CLOUDFLARE_ACCOUNT_ID: 'cf-acct-end2end',
    CLOUDFLARE_API_TOKEN: 'secret-cf-token',
    CLOUDFLARE_GATEWAY_ID: 'cf-gw-end2end',
  });
  const registry = new ProviderRegistry(config);
  const service = new CompanionAIService(registry, 10_000);
  const { baseUrl, close } = await startTestServer(service);

  try {
    const providersRes = (await (await fetch(`${baseUrl}/api/providers`)).json()) as ProvidersListResponse;
    assert.deepEqual(
      providersRes.providers.map((p) => ({ id: p.id, name: p.name })),
      [
        { id: 'cloudflare', name: 'Cloudflare AI Gateway' },
        { id: 'cloudflare-workers-ai', name: 'Cloudflare Workers AI' },
        { id: 'mock', name: 'Mock Provider' },
      ],
    );

    // Switch to Cloudflare Workers AI -> selects GLM-4.7-Flash by default
    const toWorkersRes = await fetch(`${baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ provider: 'cloudflare-workers-ai' }),
    });
    assert.equal(toWorkersRes.status, 200);
    const toWorkers = (await toWorkersRes.json()) as SetActiveProviderResponse;
    assert.equal(toWorkers.activeProvider, 'cloudflare-workers-ai');
    assert.equal(toWorkers.activeModelId, 'workers-ai-glm-4-7-flash');
    assert.equal(toWorkers.model, '@cf/zai-org/glm-4.7-flash');

    // Switch model within Workers AI to Gemma 4 26B A4B Instruct
    const toWorkersGemmaRes = await fetch(`${baseUrl}/api/providers/model`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({
        provider: 'cloudflare-workers-ai',
        modelId: 'workers-ai-gemma-4-26b-a4b-it',
      }),
    });
    assert.equal(toWorkersGemmaRes.status, 200);
    const toWorkersGemma = (await toWorkersGemmaRes.json()) as SetActiveModelResponse;
    assert.equal(toWorkersGemma.activeProvider, 'cloudflare-workers-ai');
    assert.equal(toWorkersGemma.model, '@cf/google/gemma-4-26b-a4b-it');
    assert.equal(toWorkersGemma.modelDisplayName, 'Gemma 4 26B A4B Instruct');

    // Reject Workers AI model on Cloudflare AI Gateway -> preserves active provider & model
    const invalidCrossRes = await fetch(`${baseUrl}/api/providers/model`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ provider: 'cloudflare', modelId: 'workers-ai-glm-4-7-flash' }),
    });
    assert.equal(invalidCrossRes.status, 400);
    const crossErr = (await invalidCrossRes.json()) as CompanionApiErrorResponse;
    assert.equal(crossErr.error.code, 'INVALID_REQUEST');
    assert.equal(registry.getActiveProviderId(), 'cloudflare-workers-ai');
    assert.equal(registry.getActiveProviderDescriptor().model, '@cf/google/gemma-4-26b-a4b-it');

    // Switch to Mock and verify /api/companion/respond succeeds cleanly
    const toMockRes = await fetch(`${baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ provider: 'mock' }),
    });
    assert.equal(toMockRes.status, 200);
    const respondRes = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(createValidPayload()),
    });
    assert.equal(respondRes.status, 200);
    const respondJson = (await respondRes.json()) as CompanionApiSuccessResponse;
    assert.equal(respondJson.provider, 'mock');
  } finally {
    await close();
  }
});
