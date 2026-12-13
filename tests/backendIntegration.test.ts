import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { CompanionAIService } from '../server/aiService.ts';
import {
  DEFAULT_AI_PROVIDER,
  DEFAULT_CLOUDFLARE_MODEL,
  loadServerConfig,
} from '../server/config.ts';
import { apiErrorMiddleware } from '../server/errors.ts';
import {
  CloudflareAIProvider,
  type FetchLike,
} from '../server/providers/cloudflareProvider.ts';
import { ProviderRegistry } from '../server/providers/providerRegistry.ts';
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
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

test('loadServerConfig defaults to cloudflare (google/gemini-3.8-flash), migrates legacy AI_PROVIDER=gemini, and validates thinking config', () => {
  const freshDefaults = loadServerConfig({});
  assert.equal(freshDefaults.aiProvider, 'cloudflare');
  assert.equal(freshDefaults.aiProvider, DEFAULT_AI_PROVIDER);
  assert.equal(freshDefaults.cloudflareModel, 'google/gemini-3.8-flash');
  assert.equal(freshDefaults.cloudflareModel, DEFAULT_CLOUDFLARE_MODEL);
  assert.equal(freshDefaults.cloudflareThinkingLevel, null);
  assert.equal(freshDefaults.cloudflareConfigError, null);

  // Legacy AI_PROVIDER=gemini deterministically migrates to cloudflare
  const legacyEnv = loadServerConfig({
    AI_PROVIDER: 'gemini',
    CLOUDFLARE_ACCOUNT_ID: 'acct-1',
    CLOUDFLARE_GATEWAY_ID: 'gw-1',
    CLOUDFLARE_API_TOKEN: 'cf-token-1',
  });
  assert.equal(legacyEnv.aiProvider, 'cloudflare');
  assert.equal(legacyEnv.cloudflareModel, 'google/gemini-3.8-flash');

  // Flash-Lite supports LOW thinking level explicitly
  const lite = loadServerConfig({
    CLOUDFLARE_ACCOUNT_ID: 'acct-1',
    CLOUDFLARE_GATEWAY_ID: 'gw-1',
    CLOUDFLARE_API_TOKEN: 'cf-token-1',
    CLOUDFLARE_MODEL: 'google/gemini-3.5-flash-lite',
    CLOUDFLARE_THINKING_LEVEL: 'LOW',
  });
  assert.equal(lite.cloudflareModel, 'google/gemini-3.5-flash-lite');
  assert.equal(lite.cloudflareThinkingLevel, 'LOW');
  assert.equal(lite.cloudflareConfigError, null);

  // Unsupported thinking level on google/gemini-3.8-flash fails config validation
  const invalidThinking = loadServerConfig({
    CLOUDFLARE_ACCOUNT_ID: 'acct-1',
    CLOUDFLARE_GATEWAY_ID: 'gw-1',
    CLOUDFLARE_API_TOKEN: 'cf-token-1',
    CLOUDFLARE_MODEL: 'google/gemini-3.8-flash',
    CLOUDFLARE_THINKING_LEVEL: 'MINIMAL',
  });
  assert.ok(invalidThinking.cloudflareConfigError?.includes('CLOUDFLARE_THINKING_LEVEL'));
});

test('CloudflareAIProvider requests google/gemini-3.8-flash via Gateway BYOK, sanitizes unauthorized keys, and preserves safe usage metadata', async () => {
  const capturedBodies: Array<Record<string, unknown>> = [];

  const mockFetch: FetchLike = async (_url, init) => {
    capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
    return jsonResponse({
      model: 'google/gemini-3.8-flash',
      choices: [
        {
          message: {
            content: JSON.stringify({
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
          },
        },
      ],
      usage: {
        prompt_tokens: 214,
        completion_tokens: 38,
        total_tokens: 252,
      },
    });
  };

  const provider = new CloudflareAIProvider(
    {
      cloudflareAccountId: 'acct-test-1',
      cloudflareGatewayId: 'gw-test-1',
      cloudflareApiToken: 'test-secret-token-never-exposed',
      cloudflareModel: 'google/gemini-3.8-flash',
      cloudflareConfigError: null,
    },
    mockFetch,
  );

  const result = await provider.generateResponse(buildValidPayload());

  assert.equal(capturedBodies.length, 1);
  assert.equal(capturedBodies[0].model, 'google/gemini-3.8-flash');
  assert.equal((capturedBodies[0].messages as unknown[]).length, 2); // system + 1 user (no duplicate)
  assert.deepEqual(capturedBodies[0].response_format, { type: 'json_object' });

  assert.equal(result.model, 'google/gemini-3.8-flash');
  assert.equal(result.response.message, 'That makes me so happy to hear!');
  assert.equal(result.response.emotionalIntent?.emotion, 'happy');
  assert.equal(result.response.conversationalIntent?.type, 'reacting');
  assert.equal('animation' in result.response, false);
  assert.equal(result.validationStatus, 'sanitized');

  assert.equal(result.usage?.provider, 'cloudflare');
  assert.equal(result.usage?.model, 'google/gemini-3.8-flash');
  assert.equal(result.usage?.inputTokens, 214);
  assert.equal(result.usage?.outputTokens, 38);
  assert.equal(result.usage?.totalTokens, 252);
  assert.equal(result.usage?.providerStatus, 200);
});

test('Express API serves /api/health, normalizes /api/companion/respond with usage, and blocks invalid requests or overrides', async () => {
  const provider = new CloudflareAIProvider(
    {
      cloudflareAccountId: 'acct-route-test',
      cloudflareGatewayId: 'gw-route-test',
      cloudflareApiToken: 'super-secret-value-12345',
      cloudflareModel: 'google/gemini-3.8-flash',
      cloudflareConfigError: null,
    },
    async () =>
      jsonResponse({
        model: 'google/gemini-3.8-flash',
        choices: [
          {
            message: {
              content: JSON.stringify({
                message: 'Hello from mocked Cloudflare Gateway backend!',
                emotionalIntent: { emotion: 'curious', intensity: 0.4, reason: 'Greeting user' },
                conversationalIntent: { type: 'greeting', reason: 'Opening chat' },
              }),
            },
          },
        ],
        usage: {
          prompt_tokens: 180,
          completion_tokens: 24,
          total_tokens: 204,
        },
      }),
  );

  const aiService = new CompanionAIService(createStubRegistry(provider), 10_000);

  await withTestServer(aiService, async (baseUrl) => {
    // 1. Health endpoint exposes status/model without leaking API token
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthBody = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthBody.status, 'ok');
    assert.equal(healthBody.activeProvider, 'cloudflare');
    assert.equal(healthBody.model, 'google/gemini-3.8-flash');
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
        inputTokens?: number;
        outputTokens?: number;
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
    assert.equal(okJson.provider, 'cloudflare');
    assert.equal(okJson.model, 'google/gemini-3.8-flash');
    assert.equal(okJson.validationStatus, 'valid');
    assert.equal(okJson.response.message, 'Hello from mocked Cloudflare Gateway backend!');
    assert.equal(okJson.response.emotionalIntent?.emotion, 'curious');
    assert.equal(okJson.response.conversationalIntent?.type, 'greeting');
    assert.equal(okJson.usage?.model, 'google/gemini-3.8-flash');
    assert.equal(okJson.usage?.totalTokens, 204);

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

test('Fresh server startup defaults to Cloudflare AI Gateway and returns explicit 503 INVALID_CONFIG when unconfigured (no silent mock fallback)', async () => {
  const unconfiguredRegistry = new ProviderRegistry(loadServerConfig({}));
  assert.equal(unconfiguredRegistry.getStartupProviderId(), 'cloudflare');
  assert.equal(unconfiguredRegistry.getActiveProviderId(), 'cloudflare');
  assert.equal(unconfiguredRegistry.getActiveProviderStatus().configurationStatus, 'unconfigured');

  const aiService = new CompanionAIService(unconfiguredRegistry, 10_000);

  await withTestServer(aiService, async (baseUrl) => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(health.activeProvider, 'cloudflare');
    assert.equal(health.configured, false);
    assert.equal(health.configurationStatus, 'unconfigured');

    const res = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildValidPayload()),
    });
    assert.equal(res.status, 503);
    const json = (await res.json()) as { error: { code: string; retryable: boolean; message: string } };
    assert.equal(json.error.code, 'INVALID_CONFIG');
    assert.equal(json.error.retryable, false);
    assert.match(json.error.message, /Cloudflare AI Gateway/i);

    // Must never silently switch to mock after a config/inference failure
    assert.equal(unconfiguredRegistry.getActiveProviderId(), 'cloudflare');
  });
});
