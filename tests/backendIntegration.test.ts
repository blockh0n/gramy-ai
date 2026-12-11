import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { ThinkingLevel } from '@google/genai';
import { CompanionAIService } from '../server/aiService.ts';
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

test('GeminiServerProvider requests structured JSON schema, deduplicates tail user message, and normalizes output', async () => {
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
        };
      },
    },
  };

  const provider = new GeminiServerProvider(
    {
      geminiApiKey: 'test-secret-key-never-exposed',
      geminiModel: 'gemini-4-hydrogen',
      modelConfigError: null,
    },
    mockClient,
  );

  const result = await provider.generateResponse(buildValidPayload());

  assert.equal(capturedCalls.length, 1);
  const capturedCall = capturedCalls[0];
  assert.equal(capturedCall.model, 'gemini-4-hydrogen');
  assert.equal(capturedCall.contents.length, 1); // Did not duplicate trailing user message
  assert.equal(capturedCall.config?.responseMimeType, 'application/json');
  assert.deepEqual(capturedCall.config?.responseSchema, COMPANION_RESPONSE_SCHEMA);
  assert.deepEqual(capturedCall.config?.thinkingConfig, {
    thinkingLevel: ThinkingLevel.LOW,
  });

  assert.equal(result.response.message, 'That makes me so happy to hear!');
  assert.equal(result.response.emotionalIntent?.emotion, 'happy');
  assert.equal(result.response.conversationalIntent?.type, 'reacting');
  assert.equal('animation' in result.response, false);
  assert.equal(result.validationStatus, 'sanitized');
});

test('GeminiServerProvider maps upstream 503 and 429 errors cleanly without leaking internals', async () => {
  const makeProviderWithError = (err: unknown) =>
    new GeminiServerProvider(
      {
        geminiApiKey: 'test-secret-key',
        geminiModel: 'gemini-4-hydrogen',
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
      makeProviderWithError({ status: 429, message: 'RESOURCE_EXHAUSTED' }).generateResponse(
        buildValidPayload(),
      ),
    (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
      err.code === 'RATE_LIMIT' && err.statusCode === 429 && err.retryable === true,
  );
});

test('Express API serves /api/health, normalizes /api/companion/respond, and blocks invalid requests or overrides', async () => {
  const mockGeminiClient: GeminiModelsClient = {
    models: {
      async generateContent() {
        return {
          text: JSON.stringify({
            message: 'Hello from mocked Gemini backend!',
            emotionalIntent: { emotion: 'curious', intensity: 0.4, reason: 'Greeting user' },
            conversationalIntent: { type: 'greeting', reason: 'Opening chat' },
          }),
        };
      },
    },
  };

  const provider = new GeminiServerProvider(
    {
      geminiApiKey: 'super-secret-value-12345',
      geminiModel: 'gemini-4-hydrogen',
      modelConfigError: null,
    },
    mockGeminiClient,
  );

  const aiService = new CompanionAIService(createStubRegistry(provider), 10_000);

  await withTestServer(aiService, async (baseUrl) => {
    // 1. Health endpoint exposes status/model without leaking API key
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthBody.status, 'ok');
    assert.equal(healthBody.activeProvider, 'gemini');
    assert.equal(healthBody.model, 'gemini-4-hydrogen');
    assert.equal(JSON.stringify(healthBody).includes('super-secret-value-12345'), false);

    // 2. Valid structured respond call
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
      response: {
        message: string;
        emotionalIntent?: { emotion?: string };
        conversationalIntent?: { type?: string };
      };
    };
    assert.equal(okJson.requestId, 'req-test-1');
    assert.equal(okJson.conversationId, 'chat-test-1');
    assert.equal(okJson.provider, 'gemini');
    assert.equal(okJson.model, 'gemini-4-hydrogen');
    assert.equal(okJson.validationStatus, 'valid');
    assert.equal(okJson.response.message, 'Hello from mocked Gemini backend!');
    assert.equal(okJson.response.emotionalIntent?.emotion, 'curious');
    assert.equal(okJson.response.conversationalIntent?.type, 'greeting');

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
    geminiModel: 'gemini-4-hydrogen',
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
