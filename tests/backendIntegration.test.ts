import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { ThinkingLevel } from '@google/genai';
import { CompanionAIService } from '../server/aiService.ts';
import {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GEMINI_THINKING_LEVEL,
  loadServerConfig,
} from '../server/config.ts';
import { apiErrorMiddleware } from '../server/errors.ts';
import {
  COMPANION_RESPONSE_SCHEMA,
  GeminiServerProvider,
  type GeminiModelsClient,
} from '../server/providers/geminiProvider.ts';
import type { ProviderRegistry } from '../server/providers/providerRegistry.ts';
import type { ServerAIProvider } from '../server/providers/types.ts';
import { createCompanionRouter } from '../server/routes/companionRoutes.ts';
import type { CompanionApiRequestPayload } from '../shared/companionApi.ts';

function buildValidPayload(
  overrides: Partial<CompanionApiRequestPayload> = {},
): CompanionApiRequestPayload {
  return {
    requestId: 'req-test-1',
    conversationId: 'chat-test-1',
    systemPrompt: 'You are Gramy, a gentle cloud companion.',
    userMessage: 'I had an amazing morning!',
    messages: [{ role: 'user', content: 'I had an amazing morning!' }],
    characterContext: {
      characterName: 'Gramy',
      personality: 'Friendly',
      mood: 'neutral',
      state: 'thinking',
      emotionalContext: {
        comfort: 72,
        positiveExperience: 10,
        negativeExperience: 0,
        recoveryStatus: 'stable',
      },
    },
    options: { temperature: 0.7, maxOutputTokens: 256 },
    ...overrides,
  };
}

function createStubRegistry(provider: ServerAIProvider): ProviderRegistry {
  return {
    getActiveProviderId: () => provider.id,
    getActiveProvider: () => provider,
    getActiveProviderStatus: () => provider.getStatus(),
  } as unknown as ProviderRegistry;
}

async function withTestServer(
  aiService: CompanionAIService,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '64kb' }));
  app.use('/api', createCompanionRouter(aiService));
  app.use('/api', apiErrorMiddleware);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address() as AddressInfo;
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

test('loadServerConfig defaults to gemini-3.8-flash with LOW thinking and validates model/thinking settings', () => {
  const defaults = loadServerConfig({ GEMINI_API_KEY: 'valid-key-abc' });
  assert.equal(defaults.aiProvider, 'gemini');
  assert.equal(defaults.geminiModel, 'gemini-3.8-flash');
  assert.equal(defaults.geminiModel, DEFAULT_GEMINI_MODEL);
  assert.equal(defaults.geminiThinkingLevel, 'LOW');
  assert.equal(defaults.geminiThinkingLevel, DEFAULT_GEMINI_THINKING_LEVEL);
  assert.equal(defaults.modelConfigError, null);

  const lite = loadServerConfig({
    GEMINI_API_KEY: 'valid-key-abc',
    GEMINI_MODEL: 'gemini-3.5-flash-lite',
    GEMINI_THINKING_LEVEL: 'LOW',
  });
  assert.equal(lite.geminiModel, 'gemini-3.5-flash-lite');
  assert.equal(lite.geminiThinkingLevel, 'LOW');
  assert.equal(lite.modelConfigError, null);

  // MINIMAL thinking is not supported on gemini-3.8-flash and must fail config validation
  const minimalOn38 = loadServerConfig({
    GEMINI_API_KEY: 'valid-key-abc',
    GEMINI_MODEL: 'gemini-3.8-flash',
    GEMINI_THINKING_LEVEL: 'MINIMAL',
  });
  assert.ok(minimalOn38.modelConfigError?.includes('MINIMAL'));

  // Unsupported model produces clear config error without silently substituting another model at runtime
  const unsupportedModel = loadServerConfig({
    GEMINI_API_KEY: 'valid-key-abc',
    GEMINI_MODEL: 'gemini-nonexistent-99',
  });
  assert.ok(unsupportedModel.modelConfigError?.includes('gemini-nonexistent-99'));
});

test('GeminiServerProvider requests gemini-3.8-flash with LOW thinking, structured JSON schema, and safe usage metadata', async () => {
  interface CapturedGenerateCall {
    model: string;
    contents: unknown[];
    config?: Record<string, unknown>;
  }
  const capturedCalls: CapturedGenerateCall[] = [];

  const mockClient: GeminiModelsClient = {
    models: {
      async generateContent(params) {
        capturedCalls.push(params);
        return {
          text: JSON.stringify({
            message: 'That makes me so happy to hear!',
            emotionalIntent: {
              emotion: 'happy',
              intensity: 0.72,
              reason: 'User shared a great morning',
            },
            conversationalIntent: {
              type: 'reacting',
              reason: 'Sharing user excitement',
            },
            // Unauthorized model field must be stripped cleanly
            animation: 'backflip',
          }),
          usageMetadata: {
            promptTokenCount: 214,
            candidatesTokenCount: 38,
            thoughtsTokenCount: 19,
            totalTokenCount: 271,
          },
        };
      },
    },
  };

  const provider = new GeminiServerProvider(
    {
      geminiApiKey: 'test-secret-key-never-exposed',
      geminiModel: 'gemini-3.8-flash',
      geminiThinkingLevel: 'LOW',
      modelConfigError: null,
    },
    mockClient,
  );

  const result = await provider.generateResponse(buildValidPayload());

  assert.equal(capturedCalls.length, 1);
  const capturedCall = capturedCalls[0];
  assert.equal(capturedCall.model, 'gemini-3.8-flash');
  assert.equal(capturedCall.contents.length, 1); // Did not duplicate trailing user message
  assert.equal(capturedCall.config?.responseMimeType, 'application/json');
  assert.deepEqual(capturedCall.config?.responseSchema, COMPANION_RESPONSE_SCHEMA);
  assert.deepEqual(capturedCall.config?.thinkingConfig, {
    thinkingLevel: ThinkingLevel.LOW,
  });

  assert.equal(result.model, 'gemini-3.8-flash');
  assert.equal(result.response.message, 'That makes me so happy to hear!');
  assert.equal(result.response.emotionalIntent?.emotion, 'happy');
  assert.equal(result.response.conversationalIntent?.type, 'reacting');
  assert.equal('animation' in result.response, false);
  assert.equal(result.validationStatus, 'sanitized');

  assert.equal(result.usage?.model, 'gemini-3.8-flash');
  assert.equal(result.usage?.thinkingLevel, 'LOW');
  assert.equal(result.usage?.inputTokens, 214);
  assert.equal(result.usage?.outputTokens, 38);
  assert.equal(result.usage?.thinkingTokens, 19);
  assert.equal(result.usage?.totalTokens, 271);
  assert.equal(result.usage?.providerStatus, 200);
});

test('GeminiServerProvider maps upstream 400, 401/403, 404, 429, 500, and 503 errors cleanly without leaking internals', async () => {
  const makeProviderWithError = (err: unknown) =>
    new GeminiServerProvider(
      {
        geminiApiKey: 'test-secret-key',
        geminiModel: 'gemini-3.8-flash',
        geminiThinkingLevel: 'LOW',
        modelConfigError: null,
      },
      {
        models: {
          async generateContent() {
            throw err;
          },
        },
      },
    );

  await assert.rejects(
    () =>
      makeProviderWithError({
        status: 400,
        message: 'INVALID_ARGUMENT: thinkingLevel MINIMAL unsupported',
      }).generateResponse(buildValidPayload()),
    (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
      err.code === 'INVALID_CONFIG' && err.statusCode === 400 && err.retryable === false,
  );

  await assert.rejects(
    () =>
      makeProviderWithError({
        status: 403,
        message: 'PERMISSION_DENIED: secret key detail',
      }).generateResponse(buildValidPayload()),
    (err: { code?: string; statusCode?: number; retryable?: boolean; message?: string }) =>
      err.code === 'INVALID_CONFIG' &&
      err.statusCode === 503 &&
      err.retryable === false &&
      !String(err.message).includes('secret key detail'),
  );

  await assert.rejects(
    () =>
      makeProviderWithError({
        status: 404,
        message: 'NOT_FOUND: model not available',
      }).generateResponse(buildValidPayload()),
    (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
      err.code === 'INVALID_CONFIG' && err.statusCode === 502 && err.retryable === false,
  );

  await assert.rejects(
    () =>
      makeProviderWithError({
        status: 503,
        message: 'UNAVAILABLE: secret internal trace',
      }).generateResponse(buildValidPayload()),
    (err: { code?: string; statusCode?: number; retryable?: boolean; message?: string }) =>
      err.code === 'PROVIDER_UNAVAILABLE' &&
      err.statusCode === 503 &&
      err.retryable === true &&
      !String(err.message).includes('secret internal trace'),
  );

  await assert.rejects(
    () =>
      makeProviderWithError({
        status: 500,
        message: 'INTERNAL: upstream error',
      }).generateResponse(buildValidPayload()),
    (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
      err.code === 'PROVIDER_ERROR' && err.statusCode === 502 && err.retryable === true,
  );

  await assert.rejects(
    () =>
      makeProviderWithError({ status: 429, message: 'RESOURCE_EXHAUSTED' }).generateResponse(
        buildValidPayload(),
      ),
    (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
      err.code === 'RATE_LIMIT' && err.statusCode === 429 && err.retryable === true,
  );
});

test('Express API serves /api/health, normalizes /api/companion/respond with usage, and blocks invalid requests or overrides', async () => {
  const mockGeminiClient: GeminiModelsClient = {
    models: {
      async generateContent() {
        return {
          text: JSON.stringify({
            message: 'Hello from mocked Gemini backend!',
            emotionalIntent: { emotion: 'curious', intensity: 0.4, reason: 'Greeting user' },
            conversationalIntent: { type: 'greeting', reason: 'Opening chat' },
          }),
          usageMetadata: {
            promptTokenCount: 180,
            candidatesTokenCount: 24,
            thoughtsTokenCount: 12,
            totalTokenCount: 216,
          },
        };
      },
    },
  };

  const provider = new GeminiServerProvider(
    {
      geminiApiKey: 'super-secret-value-12345',
      geminiModel: 'gemini-3.8-flash',
      geminiThinkingLevel: 'LOW',
      modelConfigError: null,
    },
    mockGeminiClient,
  );

  const aiService = new CompanionAIService(createStubRegistry(provider), 10_000);

  await withTestServer(aiService, async (baseUrl) => {
    // 1. Health endpoint exposes status/model/thinkingLevel without leaking API key
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthBody.status, 'ok');
    assert.equal(healthBody.activeProvider, 'gemini');
    assert.equal(healthBody.model, 'gemini-3.8-flash');
    assert.equal(healthBody.thinkingLevel, 'LOW');
    assert.equal(JSON.stringify(healthBody).includes('super-secret-value-12345'), false);

    // 2. Valid structured respond call with usage diagnostics
    const okRes = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildValidPayload()),
    });
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as {
      requestId: string;
      conversationId: string;
      provider: string;
      model: string;
      validationStatus: string;
      usage?: {
        model: string;
        thinkingLevel?: string;
        inputTokens?: number;
        outputTokens?: number;
        thinkingTokens?: number;
        totalTokens?: number;
      };
      response: {
        message: string;
        emotionalIntent?: { emotion?: string };
        conversationalIntent?: { type?: string };
      };
    };
    assert.equal(okJson.requestId, 'req-test-1');
    assert.equal(okJson.conversationId, 'chat-test-1');
    assert.equal(okJson.provider, 'gemini');
    assert.equal(okJson.model, 'gemini-3.8-flash');
    assert.equal(okJson.validationStatus, 'valid');
    assert.equal(okJson.response.message, 'Hello from mocked Gemini backend!');
    assert.equal(okJson.response.emotionalIntent?.emotion, 'curious');
    assert.equal(okJson.response.conversationalIntent?.type, 'greeting');
    assert.equal(okJson.usage?.model, 'gemini-3.8-flash');
    assert.equal(okJson.usage?.thinkingLevel, 'LOW');
    assert.equal(okJson.usage?.totalTokens, 216);

    // 3. Reject client-side model/provider override attempt
    const overrideRes = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...buildValidPayload(), model: 'evil-override-model' }),
    });
    assert.equal(overrideRes.status, 400);
    const overrideJson = (await overrideRes.json()) as { error: { code: string } };
    assert.equal(overrideJson.error.code, 'INVALID_REQUEST');

    // 4. Reject missing userMessage
    const badRes = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...buildValidPayload(), userMessage: '   ' }),
    });
    assert.equal(badRes.status, 400);
    const badJson = (await badRes.json()) as { error: { code: string } };
    assert.equal(badJson.error.code, 'INVALID_REQUEST');
  });
});

test('Express API returns clean 503 INVALID_CONFIG when Gemini API key is unconfigured', async () => {
  const unconfiguredProvider = new GeminiServerProvider({
    geminiApiKey: null,
    geminiModel: 'gemini-3.8-flash',
    geminiThinkingLevel: 'LOW',
    modelConfigError: null,
  });
  const aiService = new CompanionAIService(createStubRegistry(unconfiguredProvider), 10_000);

  await withTestServer(aiService, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildValidPayload()),
    });
    assert.equal(res.status, 503);
    const json = (await res.json()) as { error: { code: string; retryable: boolean } };
    assert.equal(json.error.code, 'INVALID_CONFIG');
    assert.equal(json.error.retryable, false);
  });
});
