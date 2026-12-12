import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import {
  DEV_CONTROLS_HEADER,
  type CompanionApiErrorResponse,
  type CompanionApiRequestPayload,
  type CompanionApiSuccessResponse,
  type CompanionHealthResponse,
  type ProvidersListResponse,
  type SetActiveProviderResponse,
} from '../shared/companionApi.ts';
import { CompanionAIService } from '../server/aiService.ts';
import { loadServerConfig, type ServerConfig } from '../server/config.ts';
import { apiErrorMiddleware } from '../server/errors.ts';
import { ProviderRegistry } from '../server/providers/providerRegistry.ts';
import type { ServerAIProvider, ServerProviderStatus } from '../server/providers/types.ts';
import { createCompanionRouter } from '../server/routes/companionRoutes.ts';

function createValidRespondPayload(
  overrides: Partial<CompanionApiRequestPayload> = {},
): CompanionApiRequestPayload {
  return {
    requestId: 'req-runtime-1',
    conversationId: 'conv-runtime-a',
    systemPrompt: 'You are Gramy, a calm companion. Respond in JSON.',
    userMessage: 'Hello Gramy!',
    messages: [{ role: 'user', content: 'Hello Gramy!', createdAt: Date.now() }],
    characterContext: {
      characterName: 'Gramy',
      personality: 'Gentle',
      mood: 'calm',
      state: 'idle',
    },
    ...overrides,
  };
}

function createAllReadyConfig(overrides: Partial<NodeJS.ProcessEnv> = {}): ServerConfig {
  return loadServerConfig({
    NODE_ENV: 'development',
    AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'super-secret-gemini-key-do-not-leak',
    GEMINI_MODEL: 'gemini-3.8-flash',
    GEMINI_THINKING_LEVEL: 'LOW',
    CLOUDFLARE_ACCOUNT_ID: 'cf-acct-123',
    CLOUDFLARE_GATEWAY_ID: 'cf-gw-456',
    CLOUDFLARE_API_TOKEN: 'super-secret-cloudflare-token-do-not-leak',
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
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

test('ProviderRegistry resolves startup default from AI_PROVIDER and resets on restart', () => {
  const defaultCfg = loadServerConfig({
    GEMINI_API_KEY: 'test-key-default',
  });
  const defaultRegistry = new ProviderRegistry(defaultCfg);
  assert.equal(defaultRegistry.getStartupProviderId(), 'gemini');
  assert.equal(defaultRegistry.getActiveProviderId(), 'gemini');

  const cfCfg = createAllReadyConfig({ AI_PROVIDER: 'cloudflare' });
  const cfRegistry = new ProviderRegistry(cfCfg);
  assert.equal(cfRegistry.getStartupProviderId(), 'cloudflare');
  assert.equal(cfRegistry.getActiveProviderId(), 'cloudflare');

  // Switch at runtime to mock
  const switched = cfRegistry.setActiveProvider('mock');
  assert.equal(switched.success, true);
  assert.equal(switched.activeProvider, 'mock');
  assert.equal(cfRegistry.getActiveProviderId(), 'mock');

  // Simulating a backend restart creates a new registry from the same env config -> resets to AI_PROVIDER
  const restartedRegistry = new ProviderRegistry(cfCfg);
  assert.equal(restartedRegistry.getActiveProviderId(), 'cloudflare');
  assert.equal(restartedRegistry.getStartupProviderId(), 'cloudflare');
});

test('GET /api/providers and POST /api/providers/active switch between gemini, cloudflare, and mock without leaking secrets', async () => {
  const config = createAllReadyConfig();
  const registry = new ProviderRegistry(config);
  const service = new CompanionAIService(registry, 10_000);
  const { baseUrl, close } = await startTestServer(service, { allowRuntimeProviderSwitch: true });

  try {
    const listRes = await fetch(`${baseUrl}/api/providers`);
    assert.equal(listRes.status, 200);
    const listRaw = await listRes.text();
    assert.ok(!listRaw.includes('super-secret-gemini-key-do-not-leak'));
    assert.ok(!listRaw.includes('super-secret-cloudflare-token-do-not-leak'));

    const listBody = JSON.parse(listRaw) as ProvidersListResponse;
    assert.equal(listBody.activeProvider, 'gemini');
    assert.equal(listBody.startupProvider, 'gemini');
    assert.equal(listBody.runtimeSwitchingEnabled, true);
    assert.equal(listBody.providers.length, 4);

    const geminiEntry = listBody.providers.find((p) => p.id === 'gemini');
    const cfEntry = listBody.providers.find((p) => p.id === 'cloudflare');
    const workersEntry = listBody.providers.find((p) => p.id === 'cloudflare-workers-ai');
    const mockEntry = listBody.providers.find((p) => p.id === 'mock');
    assert.equal(geminiEntry?.name, 'Google AI Studio');
    assert.equal(geminiEntry?.model, 'gemini-3.8-flash');
    assert.equal(geminiEntry?.ready, true);
    assert.equal(cfEntry?.name, 'Cloudflare AI Gateway');
    assert.equal(cfEntry?.model, 'google/gemini-3.8-flash');
    assert.equal(cfEntry?.ready, true);
    assert.equal(workersEntry?.name, 'Cloudflare Workers AI');
    assert.equal(workersEntry?.model, '@cf/zai-org/glm-4.7-flash');
    assert.equal(workersEntry?.ready, true);
    assert.equal(mockEntry?.name, 'Mock Provider');
    assert.equal(mockEntry?.model, 'Mock');
    assert.equal(mockEntry?.ready, true);

    // Switch gemini -> cloudflare
    const toCfRes = await fetch(`${baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [DEV_CONTROLS_HEADER]: '1',
      },
      body: JSON.stringify({ provider: 'cloudflare' }),
    });
    assert.equal(toCfRes.status, 200);
    const toCfRaw = await toCfRes.text();
    assert.ok(!toCfRaw.includes('super-secret-cloudflare-token-do-not-leak'));
    const toCf = JSON.parse(toCfRaw) as SetActiveProviderResponse;
    assert.equal(toCf.success, true);
    assert.equal(toCf.activeProvider, 'cloudflare');
    assert.equal(toCf.model, 'google/gemini-3.8-flash');

    const healthAfterCf = (await (await fetch(`${baseUrl}/api/health`)).json()) as CompanionHealthResponse;
    assert.equal(healthAfterCf.activeProvider, 'cloudflare');
    assert.equal(healthAfterCf.model, 'google/gemini-3.8-flash');

    // Switch cloudflare -> gemini
    const toGeminiRes = await fetch(`${baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [DEV_CONTROLS_HEADER]: '1',
      },
      body: JSON.stringify({ provider: 'gemini' }),
    });
    assert.equal(toGeminiRes.status, 200);
    const toGemini = (await toGeminiRes.json()) as SetActiveProviderResponse;
    assert.equal(toGemini.activeProvider, 'gemini');
    assert.equal(toGemini.model, 'gemini-3.8-flash');

    // Switch gemini -> mock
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
    assert.equal(toMock.model, 'Mock');

    // Subsequent /api/companion/respond immediately uses the active mock provider
    const respondRes = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(createValidRespondPayload()),
    });
    assert.equal(respondRes.status, 200);
    const respondBody = (await respondRes.json()) as CompanionApiSuccessResponse;
    assert.equal(respondBody.provider, 'mock');
    assert.equal(respondBody.conversationId, 'conv-runtime-a');
    assert.match(respondBody.response.message, /backend mock provider/i);
  } finally {
    await close();
  }
});

test('POST /api/providers/active rejects unconfigured, error, unsupported, and malformed requests while preserving active provider', async () => {
  // Gemini ready, Cloudflare unconfigured (missing credentials), Mock ready
  const config = loadServerConfig({
    NODE_ENV: 'development',
    AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'valid-gemini-key',
    GEMINI_MODEL: 'gemini-3.8-flash',
    CLOUDFLARE_ACCOUNT_ID: '',
    CLOUDFLARE_GATEWAY_ID: '',
    CLOUDFLARE_API_TOKEN: '',
  });
  const registry = new ProviderRegistry(config);
  const service = new CompanionAIService(registry, 10_000);
  const { baseUrl, close } = await startTestServer(service, { allowRuntimeProviderSwitch: true });

  try {
    // 1. Unconfigured provider -> 409 INVALID_CONFIG, active remains gemini
    const unconfRes = await fetch(`${baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ provider: 'cloudflare' }),
    });
    assert.equal(unconfRes.status, 409);
    const unconfErr = (await unconfRes.json()) as CompanionApiErrorResponse;
    assert.equal(unconfErr.error.code, 'INVALID_CONFIG');
    assert.equal(unconfErr.error.retryable, false);
    assert.equal(registry.getActiveProviderId(), 'gemini');

    // 2. Unsupported provider ID -> 400 INVALID_REQUEST
    const unsupportedRes = await fetch(`${baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ provider: 'openai' }),
    });
    assert.equal(unsupportedRes.status, 400);
    const unsupportedErr = (await unsupportedRes.json()) as CompanionApiErrorResponse;
    assert.equal(unsupportedErr.error.code, 'INVALID_REQUEST');
    assert.equal(registry.getActiveProviderId(), 'gemini');

    // 3. Extra override fields (model/apiKey) -> 400 INVALID_REQUEST
    const extraFieldsRes = await fetch(`${baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ provider: 'mock', model: 'evil-model' }),
    });
    assert.equal(extraFieldsRes.status, 400);
    assert.equal(registry.getActiveProviderId(), 'gemini');

    // 4. Malformed body -> 400 INVALID_REQUEST
    const badBodyRes = await fetch(`${baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({}),
    });
    assert.equal(badBodyRes.status, 400);
    assert.equal(registry.getActiveProviderId(), 'gemini');
  } finally {
    await close();
  }

  // Error-status provider (invalid Cloudflare account characters) -> rejected with 409
  const errorCfg = loadServerConfig({
    NODE_ENV: 'development',
    AI_PROVIDER: 'mock',
    CLOUDFLARE_ACCOUNT_ID: 'invalid/account id!',
    CLOUDFLARE_GATEWAY_ID: 'valid-gw',
    CLOUDFLARE_API_TOKEN: 'valid-token',
  });
  const errRegistry = new ProviderRegistry(errorCfg);
  assert.throws(
    () => errRegistry.setActiveProvider('cloudflare'),
    (err: unknown) =>
      err instanceof Error &&
      'code' in err &&
      (err as { code: string }).code === 'INVALID_CONFIG',
  );
  assert.equal(errRegistry.getActiveProviderId(), 'mock');
});

test('In-flight request completes under its original provider while concurrent post-switch request uses new provider and AbortSignal still cancels cleanly', async () => {
  const config = createAllReadyConfig({ AI_PROVIDER: 'gemini' });
  const registry = new ProviderRegistry(config);

  let releaseSlowGemini!: () => void;
  let slowGeminiStarted!: () => void;
  const slowStartedPromise = new Promise<void>((resolve) => {
    slowGeminiStarted = resolve;
  });
  const slowGate = new Promise<void>((resolve) => {
    releaseSlowGemini = resolve;
  });

  // Replace only the internal gemini provider with a controllable slow stub to deterministically test concurrency
  const slowGeminiStub: ServerAIProvider = {
    id: 'gemini',
    mode: 'real',
    getStatus: (): ServerProviderStatus => ({
      id: 'gemini',
      mode: 'real',
      model: 'gemini-3.8-flash',
      thinkingLevel: 'LOW',
      configured: true,
      configurationStatus: 'ready',
      configurationNote: 'Stub ready',
    }),
    generateResponse: async (req, signal) => {
      slowGeminiStarted();
      await new Promise<void>((resolve, reject) => {
        if (signal?.aborted) {
          reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          return;
        }
        const onAbort = () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
        signal?.addEventListener('abort', onAbort, { once: true });
        void slowGate.then(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        });
      });
      return {
        model: 'gemini-3.8-flash',
        response: {
          message: `Gemini reply for ${req.conversationId}`,
          conversationalIntent: { type: 'answering' },
        },
      };
    },
  };

  (registry as unknown as { providers: Map<string, ServerAIProvider> }).providers.set(
    'gemini',
    slowGeminiStub,
  );

  const service = new CompanionAIService(registry, 10_000);

  // Start request #1 under gemini in conversation A
  const inflightPromise = service.respond(
    createValidRespondPayload({ requestId: 'req-inflight-1', conversationId: 'conv-A' }),
  );
  await slowStartedPromise;

  // Mid-flight: switch active provider to mock
  const switched = service.setActiveProvider('mock');
  assert.equal(switched.activeProvider, 'mock');

  // Start request #2 in conversation B -> must execute immediately under mock
  const postSwitchRes = await service.respond(
    createValidRespondPayload({ requestId: 'req-post-2', conversationId: 'conv-B' }),
  );
  assert.equal(postSwitchRes.provider, 'mock');
  assert.equal(postSwitchRes.conversationId, 'conv-B');

  // Release request #1 -> must still complete cleanly under gemini for conversation A
  releaseSlowGemini();
  const inflightRes = await inflightPromise;
  assert.equal(inflightRes.provider, 'gemini');
  assert.equal(inflightRes.conversationId, 'conv-A');
  assert.equal(inflightRes.response.message, 'Gemini reply for conv-A');

  // Verify AbortSignal cancellation still works after switching back to gemini
  service.setActiveProvider('gemini');
  const abortController = new AbortController();
  abortController.abort();
  await assert.rejects(
    () =>
      service.respond(
        createValidRespondPayload({ requestId: 'req-abort-3', conversationId: 'conv-C' }),
        abortController.signal,
      ),
    (err: unknown) =>
      err instanceof Error && 'code' in err && (err as { code: string }).code === 'CANCELLED',
  );
});

test('Security boundaries: /api/companion/respond rejects client provider override; developer routes enforce environment gate and custom header', async () => {
  const config = createAllReadyConfig();
  const registry = new ProviderRegistry(config);
  const service = new CompanionAIService(registry, 10_000);

  // 1. Dev server: missing developer header on POST /api/providers/active -> 403 FORBIDDEN
  const devServer = await startTestServer(service, { allowRuntimeProviderSwitch: true });
  try {
    const noHeaderRes = await fetch(`${devServer.baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider: 'mock' }),
    });
    assert.equal(noHeaderRes.status, 403);
    const noHeaderErr = (await noHeaderRes.json()) as CompanionApiErrorResponse;
    assert.equal(noHeaderErr.error.code, 'FORBIDDEN');
    assert.equal(registry.getActiveProviderId(), 'gemini');

    // Normal conversation route must reject client-supplied provider override
    const overrideRes = await fetch(`${devServer.baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...createValidRespondPayload(),
        provider: 'cloudflare',
      }),
    });
    assert.equal(overrideRes.status, 400);
    const overrideErr = (await overrideRes.json()) as CompanionApiErrorResponse;
    assert.equal(overrideErr.error.code, 'INVALID_REQUEST');
  } finally {
    await devServer.close();
  }

  // 2. Production server: allowRuntimeProviderSwitch=false -> both GET and POST blocked with 403
  const prodServer = await startTestServer(service, { allowRuntimeProviderSwitch: false });
  try {
    const prodListRes = await fetch(`${prodServer.baseUrl}/api/providers`);
    assert.equal(prodListRes.status, 403);
    const prodListErr = (await prodListRes.json()) as CompanionApiErrorResponse;
    assert.equal(prodListErr.error.code, 'FORBIDDEN');

    const prodSwitchRes = await fetch(`${prodServer.baseUrl}/api/providers/active`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ provider: 'mock' }),
    });
    assert.equal(prodSwitchRes.status, 403);
    const prodSwitchErr = (await prodSwitchRes.json()) as CompanionApiErrorResponse;
    assert.equal(prodSwitchErr.error.code, 'FORBIDDEN');
    assert.equal(registry.getActiveProviderId(), 'gemini');
  } finally {
    await prodServer.close();
  }
});
