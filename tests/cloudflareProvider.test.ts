import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { CompanionAIService } from '../server/aiService.ts';
import { DEFAULT_CLOUDFLARE_MODEL, loadServerConfig } from '../server/config.ts';
import { apiErrorMiddleware } from '../server/errors.ts';
import {
  CloudflareAIProvider,
  getCloudflareModelCapabilities,
  resolveEffectiveCloudflareThinkingLevel,
  validateCloudflareThinkingLevel,
  type CloudflareProviderConfig,
  type FetchLike,
} from '../server/providers/cloudflareProvider.ts';
import { ProviderRegistry } from '../server/providers/providerRegistry.ts';
import { createCompanionRouter } from '../server/routes/companionRoutes.ts';
import type { CompanionApiRequestPayload } from '../shared/companionApi.ts';

function buildValidPayload(
  overrides: Partial<CompanionApiRequestPayload> = {},
): CompanionApiRequestPayload {
  return {
    requestId: 'req-cf-1',
    conversationId: 'chat-cf-1',
    systemPrompt: 'You are Gramy, a gentle cloud companion.',
    userMessage: 'I had a wonderful day!',
    messages: [
      { role: 'user', content: 'Hello Gramy!' },
      { role: 'assistant', content: 'Hi! How is your day going?' },
      { role: 'user', content: 'I had a wonderful day!' },
    ],
    characterContext: {
      characterName: 'Gramy',
      personality: 'Friendly',
      mood: 'neutral',
      state: 'thinking',
    },
    options: { temperature: 0.7, maxOutputTokens: 280 },
    ...overrides,
  };
}

function buildValidConfig(
  overrides: Partial<CloudflareProviderConfig> = {},
): CloudflareProviderConfig {
  return {
    cloudflareAccountId: 'acct-123456',
    cloudflareApiToken: 'cf-secret-token-never-expose',
    cloudflareGatewayId: 'gramy-gw',
    cloudflareModel: DEFAULT_CLOUDFLARE_MODEL,
    cloudflareConfigError: null,
    ...overrides,
  };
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

// --- Configuration Tests ---

test('loadServerConfig supports AI_PROVIDER=cloudflare, default/custom model, and validates missing/invalid fields', () => {
  const valid = loadServerConfig({
    AI_PROVIDER: 'cloudflare',
    CLOUDFLARE_ACCOUNT_ID: 'acct_99',
    CLOUDFLARE_API_TOKEN: 'cf-token-abc',
    CLOUDFLARE_GATEWAY_ID: 'my-gateway',
  });
  assert.equal(valid.aiProvider, 'cloudflare');
  assert.equal(valid.cloudflareAccountId, 'acct_99');
  assert.equal(valid.cloudflareApiToken, 'cf-token-abc');
  assert.equal(valid.cloudflareGatewayId, 'my-gateway');
  assert.equal(valid.cloudflareModel, 'google/gemini-3.8-flash');
  assert.equal(valid.cloudflareConfigError, null);

  const customModel = loadServerConfig({
    AI_PROVIDER: 'cloudflare',
    CLOUDFLARE_ACCOUNT_ID: 'acct_99',
    CLOUDFLARE_API_TOKEN: 'cf-token-abc',
    CLOUDFLARE_GATEWAY_ID: 'my-gateway',
    CLOUDFLARE_MODEL: 'google/gemini-2.5-flash',
  });
  assert.equal(customModel.cloudflareModel, 'google/gemini-2.5-flash');
  assert.equal(customModel.cloudflareConfigError, null);

  const badAccount = loadServerConfig({
    AI_PROVIDER: 'cloudflare',
    CLOUDFLARE_ACCOUNT_ID: '../evil/path',
    CLOUDFLARE_API_TOKEN: 'cf-token-abc',
    CLOUDFLARE_GATEWAY_ID: 'my-gateway',
  });
  assert.ok(badAccount.cloudflareConfigError?.includes('CLOUDFLARE_ACCOUNT_ID'));

  const registry = new ProviderRegistry(valid);
  assert.equal(registry.getActiveProviderId(), 'cloudflare');
  assert.equal(registry.getActiveProvider().id, 'cloudflare');
  assert.equal(registry.getActiveProviderStatus().configurationStatus, 'ready');
});

test('CloudflareAIProvider reports missing Account ID, API Token, or Gateway ID without silent fallback', async () => {
  const cases: Array<{ label: string; override: Partial<CloudflareProviderConfig>; envVar: string }> = [
    { label: 'missing Account ID', override: { cloudflareAccountId: null }, envVar: 'CLOUDFLARE_ACCOUNT_ID' },
    { label: 'missing API Token', override: { cloudflareApiToken: null }, envVar: 'CLOUDFLARE_API_TOKEN' },
    { label: 'missing Gateway ID', override: { cloudflareGatewayId: null }, envVar: 'CLOUDFLARE_GATEWAY_ID' },
  ];

  for (const item of cases) {
    let fetchCalled = false;
    const stubFetch: FetchLike = async () => {
      fetchCalled = true;
      return jsonResponse({});
    };

    const provider = new CloudflareAIProvider(buildValidConfig(item.override), stubFetch);
    const status = provider.getStatus();
    assert.equal(status.configured, false, item.label);
    assert.equal(status.configurationStatus, 'unconfigured', item.label);
    assert.ok(status.configurationNote.includes(item.envVar), item.label);

    await assert.rejects(
      () => provider.generateResponse(buildValidPayload()),
      (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
        err.code === 'INVALID_CONFIG' && err.statusCode === 503 && err.retryable === false,
    );
    assert.equal(fetchCalled, false, `Must not call network when ${item.label}`);
  }
});

// --- Provider Behavior Tests ---

test('CloudflareAIProvider sends exact Gateway URL, Bearer token, OpenAI messages, response_format, and parses usage', async () => {
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;

  const mockFetch: FetchLike = async (input, init) => {
    capturedUrl = String(input);
    capturedInit = init;
    return jsonResponse({
      id: 'chatcmpl-1',
      model: 'google/gemini-3.8-flash',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: JSON.stringify({
              message: 'That is wonderful to hear! What made today stand out?',
              emotionalIntent: {
                emotion: 'happy',
                intensity: 0.7,
                reason: 'The user shared something positive.',
              },
              conversationalIntent: 'support',
            }),
          },
        },
      ],
      usage: {
        prompt_tokens: 310,
        completion_tokens: 46,
        total_tokens: 356,
      },
    });
  };

  const provider = new CloudflareAIProvider(buildValidConfig(), mockFetch);
  const result = await provider.generateResponse(buildValidPayload());

  assert.equal(
    capturedUrl,
    'https://api.cloudflare.com/client/v4/accounts/acct-123456/ai/v1/chat/completions',
  );
  assert.equal(capturedInit?.method, 'POST');
  const headers = capturedInit?.headers as Record<string, string>;
  assert.equal(headers.Authorization, 'Bearer cf-secret-token-never-expose');
  assert.equal(headers['cf-aig-gateway-id'], 'gramy-gw');
  assert.equal(headers['Content-Type'], 'application/json');
  // Must NOT mix legacy gateway compat auth headers with the unified REST API
  assert.equal('cf-aig-authorization' in headers, false);

  const sentBody = JSON.parse(String(capturedInit?.body)) as Record<string, unknown>;
  assert.equal(sentBody.model, 'google/gemini-3.8-flash');
  assert.equal(sentBody.temperature, 0.7);
  assert.equal(sentBody.max_tokens, 280);
  assert.deepEqual(sentBody.response_format, { type: 'json_object' });
  // Must NOT pass Gemini-native SDK fields into OpenAI-compatible payload
  assert.equal('responseSchema' in sentBody, false);
  assert.equal('thinkingConfig' in sentBody, false);

  const sentMessages = sentBody.messages as Array<{ role: string; content: string }>;
  // System + 3 messages (did not duplicate trailing user message)
  assert.equal(sentMessages.length, 4);
  assert.equal(sentMessages[0].role, 'system');
  assert.ok(sentMessages[0].content.includes('You are Gramy, a gentle cloud companion.'));
  assert.equal(sentMessages[1].role, 'user');
  assert.equal(sentMessages[2].role, 'assistant');
  assert.equal(sentMessages[3].role, 'user');
  assert.equal(sentMessages[3].content, 'I had a wonderful day!');

  assert.equal(result.model, 'google/gemini-3.8-flash');
  assert.equal(result.response.message, 'That is wonderful to hear! What made today stand out?');
  assert.equal(result.response.emotionalIntent?.emotion, 'happy');
  assert.equal(result.response.emotionalIntent?.intensity, 0.7);
  // Shared contract maps legacy alias "support" -> "comforting"
  assert.equal(result.response.conversationalIntent?.type, 'comforting');
  assert.equal(result.validationStatus, 'sanitized');

  assert.equal(result.usage?.provider, 'cloudflare');
  assert.equal(result.usage?.model, 'google/gemini-3.8-flash');
  assert.equal(result.usage?.inputTokens, 310);
  assert.equal(result.usage?.outputTokens, 46);
  assert.equal(result.usage?.thinkingTokens, null);
  assert.equal(result.usage?.totalTokens, 356);
  assert.equal(result.usage?.providerStatus, 200);
});

test('CloudflareAIProvider does not assume JSON mode from provider prefix for unverified custom models and leaves unavailable usage null', async () => {
  let sentBody: Record<string, unknown> = {};

  const mockFetch: FetchLike = async (_input, init) => {
    sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return jsonResponse({
      model: 'google/custom-unverified-model',
      choices: [
        {
          message: {
            content: [{ type: 'text', text: '{"message":"Hello from a custom model!"}' }],
          },
        },
      ],
    });
  };

  const provider = new CloudflareAIProvider(
    buildValidConfig({ cloudflareModel: 'google/custom-unverified-model' }),
    mockFetch,
  );
  const result = await provider.generateResponse(buildValidPayload());

  assert.equal(sentBody.model, 'google/custom-unverified-model');
  // Even with a "google/" prefix, unverified models must NOT automatically send response_format
  assert.equal('response_format' in sentBody, false);
  assert.equal(result.response.message, 'Hello from a custom model!');
  assert.equal(result.response.emotionalIntent, undefined);
  assert.equal(result.validationStatus, 'valid');
  // Unavailable token metrics must stay null, never estimated
  assert.equal(result.usage?.inputTokens, null);
  assert.equal(result.usage?.outputTokens, null);
  assert.equal(result.usage?.totalTokens, null);
});

// --- Contract Validation Tests ---

test('CloudflareAIProvider validates contract: optional metadata, invalid emotion/intent, recoverable/unrecoverable JSON, and empty responses', async () => {
  const runWithContent = (content: unknown) => {
    const provider = new CloudflareAIProvider(buildValidConfig(), async () =>
      jsonResponse({
        choices: [{ message: { content } }],
      }),
    );
    return provider.generateResponse(buildValidPayload());
  };

  // 1. Valid JSON with no optional metadata
  const minimal = await runWithContent(JSON.stringify({ message: 'It is 4:00 PM.' }));
  assert.equal(minimal.validationStatus, 'valid');
  assert.equal(minimal.response.message, 'It is 4:00 PM.');
  assert.equal(minimal.response.emotionalIntent, undefined);

  // 2. Invalid optional emotional metadata + unauthorized key stripped while preserving message
  const badEmotion = await runWithContent(
    JSON.stringify({
      message: 'I hear you.',
      emotionalIntent: { emotion: 'nonexistent_mood', intensity: 2.5 },
      animation: 'jump',
    }),
  );
  assert.equal(badEmotion.validationStatus, 'sanitized');
  assert.equal(badEmotion.response.message, 'I hear you.');
  assert.equal(badEmotion.response.emotionalIntent, undefined);
  assert.equal('animation' in badEmotion.response, false);

  // 3. Invalid conversational intent mapped safely to "other"
  const badIntent = await runWithContent(
    JSON.stringify({
      message: 'Let us figure it out.',
      conversationalIntent: { type: 'totally_unknown_intent' },
    }),
  );
  assert.equal(badIntent.validationStatus, 'sanitized');
  assert.equal(badIntent.response.conversationalIntent?.type, 'other');

  // 4. Recoverable truncated JSON preserves valid message and drops malformed tail
  const recovered = await runWithContent(
    '{"message":"Still right here with you.","emotionalIntent":{"emotion":"hap',
  );
  assert.equal(recovered.validationStatus, 'sanitized');
  assert.equal(recovered.response.message, 'Still right here with you.');
  assert.equal(recovered.response.emotionalIntent, undefined);

  // 5. Unrecoverable malformed JSON rejected with INVALID_RESPONSE
  await assert.rejects(
    () => runWithContent('{"broken": [unterminated'),
    (err: { code?: string; statusCode?: number }) =>
      err.code === 'INVALID_RESPONSE' && err.statusCode === 502,
  );

  // 6. Empty content rejected with EMPTY_RESPONSE
  for (const empty of ['', '   ', null, undefined]) {
    await assert.rejects(
      () => runWithContent(empty),
      (err: { code?: string; statusCode?: number }) =>
        err.code === 'EMPTY_RESPONSE' && err.statusCode === 502,
    );
  }
});

// --- Error Handling, Timeout, and Cancellation Tests ---

test('CloudflareAIProvider normalizes HTTP 400, 401/403, 404, 408, 429, 5xx, and network errors without leaking credentials', async () => {
  const makeStatusProvider = (status: number, bodyText: string) =>
    new CloudflareAIProvider(buildValidConfig(), async () => new Response(bodyText, { status }));

  await assert.rejects(
    () => makeStatusProvider(400, '{"error":{"message":"invalid messages array"}}').generateResponse(buildValidPayload()),
    (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
      err.code === 'INVALID_REQUEST' && err.statusCode === 400 && err.retryable === false,
  );

  await assert.rejects(
    () => makeStatusProvider(400, '{"error":{"message":"unsupported response_format for model"}}').generateResponse(buildValidPayload()),
    (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
      err.code === 'INVALID_CONFIG' && err.statusCode === 400 && err.retryable === false,
  );

  for (const authStatus of [401, 403]) {
    await assert.rejects(
      () =>
        makeStatusProvider(authStatus, 'Bearer cf-secret-token-never-expose unauthorized').generateResponse(
          buildValidPayload(),
        ),
      (err: { code?: string; statusCode?: number; retryable?: boolean; message?: string }) =>
        err.code === 'INVALID_CONFIG' &&
        err.statusCode === 503 &&
        err.retryable === false &&
        !String(err.message).includes('cf-secret-token-never-expose'),
    );
  }

  await assert.rejects(
    () => makeStatusProvider(404, '{"error":"gateway not found"}').generateResponse(buildValidPayload()),
    (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
      err.code === 'INVALID_CONFIG' && err.statusCode === 502 && err.retryable === false,
  );

  await assert.rejects(
    () => makeStatusProvider(408, 'Request Timeout').generateResponse(buildValidPayload()),
    (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
      err.code === 'TIMEOUT' && err.statusCode === 504 && err.retryable === true,
  );

  await assert.rejects(
    () => makeStatusProvider(429, 'Rate limit exceeded').generateResponse(buildValidPayload()),
    (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
      err.code === 'RATE_LIMIT' && err.statusCode === 429 && err.retryable === true,
  );

  await assert.rejects(
    () => makeStatusProvider(503, 'Upstream unavailable secret trace').generateResponse(buildValidPayload()),
    (err: { code?: string; statusCode?: number; retryable?: boolean; message?: string }) =>
      err.code === 'PROVIDER_UNAVAILABLE' &&
      err.statusCode === 503 &&
      err.retryable === true &&
      !String(err.message).includes('secret trace'),
  );

  await assert.rejects(
    () => makeStatusProvider(500, 'Internal gateway failure').generateResponse(buildValidPayload()),
    (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
      err.code === 'PROVIDER_ERROR' && err.statusCode === 502 && err.retryable === true,
  );

  // Network failure
  const networkFailProvider = new CloudflareAIProvider(buildValidConfig(), async () => {
    throw new TypeError('fetch failed: ECONNREFUSED');
  });
  await assert.rejects(
    () => networkFailProvider.generateResponse(buildValidPayload()),
    (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
      err.code === 'PROVIDER_UNAVAILABLE' && err.statusCode === 503 && err.retryable === true,
  );
});

test('CloudflareAIProvider respects AbortSignal cancellation and CompanionAIService timeout', async () => {
  // 1. Pre-aborted signal never invokes fetch
  let fetchCalled = false;
  const preAbortedController = new AbortController();
  preAbortedController.abort();
  const provider1 = new CloudflareAIProvider(buildValidConfig(), async () => {
    fetchCalled = true;
    return jsonResponse({});
  });

  await assert.rejects(
    () => provider1.generateResponse(buildValidPayload(), preAbortedController.signal),
    (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
      err.code === 'CANCELLED' && err.statusCode === 499 && err.retryable === false,
  );
  assert.equal(fetchCalled, false);

  // 2. In-flight abort cancels cleanly
  const inFlightController = new AbortController();
  const provider2 = new CloudflareAIProvider(
    buildValidConfig(),
    (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })),
          { once: true },
        );
      }),
  );

  const pending = provider2.generateResponse(buildValidPayload(), inFlightController.signal);
  setTimeout(() => inFlightController.abort(), 15);

  await assert.rejects(
    () => pending,
    (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
      err.code === 'CANCELLED' && err.statusCode === 499 && err.retryable === false,
  );

  // 3. CompanionAIService timeout maps hanging Cloudflare call to 504 TIMEOUT
  const hangingProvider = new CloudflareAIProvider(
    buildValidConfig(),
    (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener(
          'abort',
          () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })),
          { once: true },
        );
      }),
  );
  const stubRegistry = {
    getActiveProviderId: () => 'cloudflare' as const,
    getActiveProvider: () => hangingProvider,
    getActiveProviderStatus: () => hangingProvider.getStatus(),
  } as unknown as ProviderRegistry;
  const aiService = new CompanionAIService(stubRegistry, 35);

  await assert.rejects(
    () => aiService.respond(buildValidPayload()),
    (err: { code?: string; statusCode?: number; retryable?: boolean }) =>
      err.code === 'TIMEOUT' && err.statusCode === 504 && err.retryable === true,
  );
});

// --- Express End-to-End Integration with AI_PROVIDER=cloudflare ---

test('Express API serves /api/health and /api/companion/respond with CloudflareAIProvider without leaking credentials', async () => {
  const provider = new CloudflareAIProvider(buildValidConfig(), async () =>
    jsonResponse({
      model: 'google/gemini-3.8-flash',
      choices: [
        {
          message: {
            content: JSON.stringify({
              message: 'Привет! Рад тебя видеть сегодня.',
              emotionalIntent: { emotion: 'happy', intensity: 0.6, reason: 'Warm greeting' },
              conversationalIntent: { type: 'greeting', reason: 'Welcoming user' },
            }),
          },
        },
      ],
      usage: {
        prompt_tokens: 240,
        completion_tokens: 34,
        total_tokens: 274,
      },
    }),
  );

  const stubRegistry = {
    getActiveProviderId: () => 'cloudflare' as const,
    getActiveProvider: () => provider,
    getActiveProviderStatus: () => provider.getStatus(),
  } as unknown as ProviderRegistry;
  const aiService = new CompanionAIService(stubRegistry, 10_000);

  await withTestServer(aiService, async (baseUrl) => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthText = await healthRes.text();
    assert.equal(healthText.includes('cf-secret-token-never-expose'), false);
    const health = JSON.parse(healthText) as Record<string, unknown>;
    assert.equal(health.status, 'ok');
    assert.equal(health.activeProvider, 'cloudflare');
    assert.equal(health.providerMode, 'real');
    assert.equal(health.model, 'google/gemini-3.8-flash');
    assert.equal(health.configured, true);
    assert.equal(health.configurationStatus, 'ready');

    const respondRes = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildValidPayload({ userMessage: 'Привет!' })),
    });
    assert.equal(respondRes.status, 200);
    const bodyText = await respondRes.text();
    assert.equal(bodyText.includes('cf-secret-token-never-expose'), false);

    const json = JSON.parse(bodyText) as {
      provider: string;
      model: string;
      validationStatus: string;
      response: {
        message: string;
        emotionalIntent?: { emotion?: string };
        conversationalIntent?: { type?: string };
      };
      usage?: {
        provider?: string;
        model: string;
        inputTokens?: number | null;
        outputTokens?: number | null;
        totalTokens?: number | null;
      };
    };
    assert.equal(json.provider, 'cloudflare');
    assert.equal(json.model, 'google/gemini-3.8-flash');
    assert.equal(json.validationStatus, 'valid');
    assert.equal(json.response.message, 'Привет! Рад тебя видеть сегодня.');
    assert.equal(json.response.emotionalIntent?.emotion, 'happy');
    assert.equal(json.response.conversationalIntent?.type, 'greeting');
    assert.equal(json.usage?.provider, 'cloudflare');
    assert.equal(json.usage?.inputTokens, 240);
    assert.equal(json.usage?.outputTokens, 34);
    assert.equal(json.usage?.totalTokens, 274);
  });
});

// --- Expanded Cloudflare AI Gateway Model Catalog & Thinking Level Tests ---

test('loadServerConfig and catalog helpers validate Cloudflare model-specific thinking levels without silent invalid fallback', () => {
  // Gemini 3.1 Flash-Lite supports MINIMAL, LOW (default), MEDIUM, HIGH
  assert.equal(resolveEffectiveCloudflareThinkingLevel('google/gemini-3.1-flash-lite'), 'LOW');
  for (const level of ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'] as const) {
    const res = validateCloudflareThinkingLevel('google/gemini-3.1-flash-lite', level);
    assert.equal(res.ok, true, `3.1 Flash-Lite should accept ${level}`);
    assert.equal(res.thinkingLevel, level);
  }
  assert.equal(
    validateCloudflareThinkingLevel('google/gemini-3.1-flash-lite', 'EXTREME').ok,
    false,
  );

  // Gemini 3.5 Flash-Lite supports MINIMAL, LOW (default), MEDIUM, HIGH
  assert.equal(resolveEffectiveCloudflareThinkingLevel('google/gemini-3.5-flash-lite'), 'LOW');
  assert.equal(
    validateCloudflareThinkingLevel('google/gemini-3.5-flash-lite', 'MEDIUM').ok,
    true,
  );

  // Gemini 3.8 Flash preserves existing Cloudflare configuration (no thinking level)
  assert.equal(resolveEffectiveCloudflareThinkingLevel('google/gemini-3.8-flash'), null);
  assert.equal(resolveEffectiveCloudflareThinkingLevel('google/gemini-3.8-flash', 'LOW'), null);
  const flash38Reject = validateCloudflareThinkingLevel('google/gemini-3.8-flash', 'LOW');
  assert.equal(flash38Reject.ok, false);
  assert.ok(flash38Reject.error);

  // Gemma 4 26B & 31B support only MINIMAL (default) and HIGH
  for (const gemmaModel of [
    'google/gemma-4-26b-a4b-it',
    'google/gemma-4-31b-it',
  ]) {
    assert.equal(resolveEffectiveCloudflareThinkingLevel(gemmaModel), 'MINIMAL');
    assert.equal(validateCloudflareThinkingLevel(gemmaModel, 'MINIMAL').ok, true);
    assert.equal(validateCloudflareThinkingLevel(gemmaModel, 'HIGH').ok, true);
    assert.equal(validateCloudflareThinkingLevel(gemmaModel, 'LOW').ok, false);
    assert.equal(validateCloudflareThinkingLevel(gemmaModel, 'MEDIUM').ok, false);
    assert.equal(getCloudflareModelCapabilities(gemmaModel).supportsJsonObjectMode, true);
  }

  // Startup env validation rejects unsupported CLOUDFLARE_THINKING_LEVEL explicitly
  const validGemmaCfg = loadServerConfig({
    AI_PROVIDER: 'cloudflare',
    CLOUDFLARE_ACCOUNT_ID: 'acct_99',
    CLOUDFLARE_API_TOKEN: 'cf-token-abc',
    CLOUDFLARE_GATEWAY_ID: 'my-gateway',
    CLOUDFLARE_MODEL: 'google/gemma-4-26b-a4b-it',
    CLOUDFLARE_THINKING_LEVEL: 'HIGH',
  });
  assert.equal(validGemmaCfg.cloudflareConfigError, null);
  assert.equal(validGemmaCfg.cloudflareThinkingLevel, 'HIGH');

  const invalidGemmaCfg = loadServerConfig({
    AI_PROVIDER: 'cloudflare',
    CLOUDFLARE_ACCOUNT_ID: 'acct_99',
    CLOUDFLARE_API_TOKEN: 'cf-token-abc',
    CLOUDFLARE_GATEWAY_ID: 'my-gateway',
    CLOUDFLARE_MODEL: 'google/gemma-4-26b-a4b-it',
    CLOUDFLARE_THINKING_LEVEL: 'LOW',
  });
  assert.ok(invalidGemmaCfg.cloudflareConfigError?.includes('CLOUDFLARE_THINKING_LEVEL'));
  assert.equal(invalidGemmaCfg.cloudflareThinkingLevel, null);

  const invalidFlash38Cfg = loadServerConfig({
    AI_PROVIDER: 'cloudflare',
    CLOUDFLARE_ACCOUNT_ID: 'acct_99',
    CLOUDFLARE_API_TOKEN: 'cf-token-abc',
    CLOUDFLARE_GATEWAY_ID: 'my-gateway',
    CLOUDFLARE_MODEL: 'google/gemini-3.8-flash',
    CLOUDFLARE_THINKING_LEVEL: 'LOW',
  });
  assert.ok(invalidFlash38Cfg.cloudflareConfigError?.includes('CLOUDFLARE_THINKING_LEVEL'));
});

test('CloudflareAIProvider routes all 5 Google models with exact Gateway IDs, BYOK headers, and model-specific reasoning_effort', async () => {
  const captured: Array<{
    url: string;
    headers: Record<string, string>;
    body: Record<string, unknown>;
  }> = [];

  const mockFetch: FetchLike = async (input, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    captured.push({
      url: String(input),
      headers: (init?.headers ?? {}) as Record<string, string>,
      body,
    });
    return jsonResponse({
      model: String(body.model),
      choices: [
        {
          message: {
            content: JSON.stringify({
              message: `Reply from ${String(body.model)}`,
              conversationalIntent: { type: 'answering' },
            }),
          },
        },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    });
  };

  const provider = new CloudflareAIProvider(buildValidConfig(), mockFetch);

  const cases: Array<{
    gatewayModelId: string;
    expectedReasoningEffort: string | undefined;
    expectedThinkingLevel: string | null;
  }> = [
    {
      gatewayModelId: 'google/gemini-3.8-flash',
      expectedReasoningEffort: undefined,
      expectedThinkingLevel: null,
    },
    {
      gatewayModelId: 'google/gemini-3.1-flash-lite',
      expectedReasoningEffort: 'low',
      expectedThinkingLevel: 'LOW',
    },
    {
      gatewayModelId: 'google/gemini-3.5-flash-lite',
      expectedReasoningEffort: 'low',
      expectedThinkingLevel: 'LOW',
    },
    {
      gatewayModelId: 'google/gemma-4-26b-a4b-it',
      expectedReasoningEffort: 'minimal',
      expectedThinkingLevel: 'MINIMAL',
    },
    {
      gatewayModelId: 'google/gemma-4-31b-it',
      expectedReasoningEffort: 'minimal',
      expectedThinkingLevel: 'MINIMAL',
    },
  ];

  for (let i = 0; i < cases.length; i += 1) {
    const item = cases[i];
    provider.setModel(item.gatewayModelId);
    const result = await provider.generateResponse(buildValidPayload({ requestId: `req-cf-all-${i}` }));

    const req = captured[i];
    assert.equal(
      req.url,
      'https://api.cloudflare.com/client/v4/accounts/acct-123456/ai/v1/chat/completions',
    );
    assert.equal(req.headers.Authorization, 'Bearer cf-secret-token-never-expose');
    assert.equal(req.headers['cf-aig-gateway-id'], 'gramy-gw');
    // Must never send standalone Google API key headers to Cloudflare AI Gateway
    assert.equal('x-goog-api-key' in req.headers, false);
    assert.equal(req.body.model, item.gatewayModelId);
    assert.deepEqual(req.body.response_format, { type: 'json_object' });
    if (item.expectedReasoningEffort === undefined) {
      assert.equal('reasoning_effort' in req.body, false, `${item.gatewayModelId} must omit reasoning_effort`);
    } else {
      assert.equal(req.body.reasoning_effort, item.expectedReasoningEffort);
    }

    assert.equal(result.model, item.gatewayModelId);
    assert.equal(result.requestedModel, item.gatewayModelId);
    assert.equal(result.reportedModel, item.gatewayModelId);
    assert.equal(result.usage?.thinkingLevel, item.expectedThinkingLevel);
    assert.equal(result.usage?.requestedModel, item.gatewayModelId);
    assert.equal(result.usage?.reportedModel, item.gatewayModelId);
  }
});

test('CloudflareAIProvider and CompanionAIService distinguish requestedModel from reportedModel on Gateway rerouting or omission', async () => {
  // 1. Gateway routes/falls back to a different model than requested
  const reroutedProvider = new CloudflareAIProvider(
    buildValidConfig({ cloudflareModel: 'google/gemini-3.1-flash-lite' }),
    async () =>
      jsonResponse({
        model: 'google/gemini-3.5-flash-lite',
        choices: [
          {
            message: {
              content: JSON.stringify({
                message: 'Handled by another upstream destination.',
                conversationalIntent: { type: 'answering' },
              }),
            },
          },
        ],
        usage: { prompt_tokens: 50, completion_tokens: 12, total_tokens: 62 },
      }),
  );

  const stubRegistry = {
    getActiveProviderId: () => 'cloudflare' as const,
    getActiveProvider: () => reroutedProvider,
    getActiveProviderStatus: () => reroutedProvider.getStatus(),
  } as unknown as ProviderRegistry;
  const aiService = new CompanionAIService(stubRegistry, 10_000);

  const response = await aiService.respond(buildValidPayload(), undefined, { logDiagnostics: false });
  assert.equal(response.requestedModel, 'google/gemini-3.1-flash-lite');
  assert.equal(response.reportedModel, 'google/gemini-3.5-flash-lite');
  assert.equal(response.model, 'google/gemini-3.5-flash-lite');
  assert.equal(response.diagnostics?.requestedModel, 'google/gemini-3.1-flash-lite');
  assert.equal(response.diagnostics?.reportedModel, 'google/gemini-3.5-flash-lite');
  assert.equal(response.usage?.requestedModel, 'google/gemini-3.1-flash-lite');
  assert.equal(response.usage?.reportedModel, 'google/gemini-3.5-flash-lite');

  const diag = reroutedProvider.getDiagnostics();
  assert.equal(diag.configuredModel, 'google/gemini-3.1-flash-lite');
  assert.equal(diag.configuredModelId, 'cloudflare-gemini-3-1-flash-lite');
  assert.equal(diag.configuredThinkingLevel, 'LOW');
  assert.equal(diag.lastRequest?.requestedModel, 'google/gemini-3.1-flash-lite');
  assert.equal(diag.lastRequest?.reportedModel, 'google/gemini-3.5-flash-lite');

  // 2. Gateway omits `model` in response -> reportedModel stays null (never fabricated as requestedModel)
  const omittedModelProvider = new CloudflareAIProvider(
    buildValidConfig({ cloudflareModel: 'google/gemma-4-31b-it' }),
    async () =>
      jsonResponse({
        choices: [
          {
            message: {
              content: JSON.stringify({ message: 'Response without model field.' }),
            },
          },
        ],
      }),
  );
  const omittedResult = await omittedModelProvider.generateResponse(buildValidPayload());
  assert.equal(omittedResult.requestedModel, 'google/gemma-4-31b-it');
  assert.equal(omittedResult.reportedModel, null);
  assert.equal(omittedResult.model, 'google/gemma-4-31b-it');
  assert.equal(omittedModelProvider.getDiagnostics().lastRequest?.reportedModel, null);
});
