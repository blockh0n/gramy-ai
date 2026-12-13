import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import {
  DEV_CONTROLS_HEADER,
  type CloudflareDiagnosticsSnapshot,
  type CloudflareDiagnosticTestResponse,
  type CompanionApiErrorResponse,
  type CompanionApiRequestPayload,
} from '../shared/companionApi.ts';
import { CompanionAIService } from '../server/aiService.ts';
import { loadServerConfig } from '../server/config.ts';
import { apiErrorMiddleware } from '../server/errors.ts';
import {
  classifyCloudflareHttpError,
  CloudflareAIProvider,
  parseCloudflareErrorBody,
  type CloudflareProviderConfig,
  type FetchLike,
} from '../server/providers/cloudflareProvider.ts';
import { ProviderRegistry } from '../server/providers/providerRegistry.ts';
import { createCompanionRouter } from '../server/routes/companionRoutes.ts';

function buildConfig(
  overrides: Partial<CloudflareProviderConfig> = {},
): CloudflareProviderConfig {
  return {
    cloudflareAccountId: 'acct-diag-999',
    cloudflareApiToken: 'cf-super-secret-token-xyz',
    cloudflareGatewayId: 'gramy-diag-gw',
    cloudflareModel: 'google/gemini-3.8-flash',
    cloudflareConfigError: null,
    ...overrides,
  };
}

function buildLiveRequest(userMessage = 'My private secret journal note 88412'): CompanionApiRequestPayload {
  return {
    requestId: 'req-diag-1',
    conversationId: 'conv-diag-1',
    systemPrompt: 'You are Gramy.',
    userMessage,
    messages: [{ role: 'user', content: userMessage }],
    characterContext: {
      characterName: 'Gramy',
      personality: 'Gentle',
      mood: 'calm',
      state: 'idle',
    },
    options: { temperature: 0.7, maxOutputTokens: 200 },
  };
}

function jsonResponse(body: unknown, status = 200, contentType = 'application/json'): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': contentType },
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

test('parseCloudflareErrorBody parses OpenAI, Cloudflare REST envelopes, nested JSON, and HTML/plain text', () => {
  const openai = parseCloudflareErrorBody(
    JSON.stringify({
      error: {
        message: 'Unsupported parameter: response_format',
        type: 'invalid_request_error',
        param: 'response_format',
        code: 'unsupported_parameter',
      },
    }),
  );
  assert.equal(openai.format, 'openai');
  assert.equal(openai.code, 'unsupported_parameter');
  assert.equal(openai.param, 'response_format');
  assert.equal(openai.message, 'Unsupported parameter: response_format');

  const cfEnvelope = parseCloudflareErrorBody(
    JSON.stringify({
      success: false,
      errors: [{ code: 2001, message: 'Gateway not found for account' }],
      messages: [],
    }),
  );
  assert.equal(cfEnvelope.format, 'cloudflare');
  assert.equal(cfEnvelope.code, '2001');
  assert.equal(cfEnvelope.message, 'Gateway not found for account');

  const nestedEnvelope = parseCloudflareErrorBody(
    JSON.stringify({
      success: false,
      errors: [
        {
          code: 2009,
          message: JSON.stringify({
            error: {
              code: 'model_not_found',
              message: 'The model google/gemini-3.8-flash does not exist',
              param: 'model',
            },
          }),
        },
      ],
    }),
  );
  assert.equal(nestedEnvelope.format, 'cloudflare');
  assert.equal(nestedEnvelope.code, '2009');
  assert.equal(nestedEnvelope.param, 'model');
  assert.equal(nestedEnvelope.message, 'The model google/gemini-3.8-flash does not exist');

  const html = parseCloudflareErrorBody('<html><body><h1>502 Bad Gateway</h1></body></html>');
  assert.equal(html.format, 'text');
  assert.equal(html.message, '502 Bad Gateway');
});

test('classifyCloudflareHttpError accurately distinguishes all failure categories without lumping HTTP 400s into invalid_model', () => {
  const cases: Array<{
    name: string;
    status: number;
    body: unknown;
    expectedCategory: string;
    expectedApiCode: string;
  }> = [
    {
      name: 'Invalid model identifier',
      status: 400,
      body: { error: { code: 'model_not_found', param: 'model', message: 'Unknown model google/bad-model' } },
      expectedCategory: 'invalid_model',
      expectedApiCode: 'INVALID_CONFIG',
    },
    {
      name: 'Unsupported request parameter (response_format)',
      status: 400,
      body: { error: { param: 'response_format', message: 'response_format json_object is not supported' } },
      expectedCategory: 'unsupported_parameter',
      expectedApiCode: 'INVALID_CONFIG',
    },
    {
      name: 'Unsupported request parameter (reasoning_effort)',
      status: 400,
      body: { error: { param: 'reasoning_effort', message: 'reasoning_effort is not supported for this model' } },
      expectedCategory: 'unsupported_parameter',
      expectedApiCode: 'INVALID_CONFIG',
    },
    {
      name: 'Missing upstream provider credentials (BYOK)',
      status: 400,
      body: { success: false, errors: [{ code: 2012, message: 'Missing provider API key for google (BYOK not configured)' }] },
      expectedCategory: 'missing_provider_credentials',
      expectedApiCode: 'INVALID_CONFIG',
    },
    {
      name: 'Insufficient billing or credits',
      status: 402,
      body: { success: false, errors: [{ code: 2015, message: 'Unified Billing credit balance exhausted' }] },
      expectedCategory: 'insufficient_billing',
      expectedApiCode: 'INVALID_CONFIG',
    },
    {
      name: 'Invalid API token or permissions',
      status: 403,
      body: { success: false, errors: [{ code: 10000, message: 'Authentication error: invalid token permissions' }] },
      expectedCategory: 'invalid_api_token',
      expectedApiCode: 'INVALID_CONFIG',
    },
    {
      name: 'Gateway authentication or configuration failure',
      status: 400,
      body: { success: false, errors: [{ code: 2001, message: 'Authenticated gateway requires valid cf-aig-gateway-id' }] },
      expectedCategory: 'gateway_auth_or_config',
      expectedApiCode: 'INVALID_CONFIG',
    },
    {
      name: 'Rate limit',
      status: 429,
      body: { error: { code: 'rate_limit_exceeded', message: 'Too many requests per minute' } },
      expectedCategory: 'rate_limit',
      expectedApiCode: 'RATE_LIMIT',
    },
    {
      name: 'Upstream provider 502 error',
      status: 502,
      body: { error: { message: 'Upstream Google backend returned error' } },
      expectedCategory: 'upstream_provider_error',
      expectedApiCode: 'PROVIDER_UNAVAILABLE',
    },
    {
      name: 'Unclassified HTTP 400 preserves status & upstream message instead of guessing invalid_model',
      status: 400,
      body: { error: { code: 'bad_schema_99', message: 'Unexpected field content_parts in turn 2' } },
      expectedCategory: 'unknown_http_error',
      expectedApiCode: 'INVALID_REQUEST',
    },
  ];

  for (const c of cases) {
    const classified = classifyCloudflareHttpError({
      status: c.status,
      rawBodyText: typeof c.body === 'string' ? c.body : JSON.stringify(c.body),
    });
    assert.equal(classified.category, c.expectedCategory, c.name);
    assert.equal(classified.apiError.code, c.expectedApiCode, c.name);
    assert.ok(classified.apiError.message.includes(`HTTP ${c.status}`), c.name);
  }
});

test('CloudflareAIProvider redacts secrets, Authorization headers, account IDs, and user conversation content from diagnostics', async () => {
  const provider = new CloudflareAIProvider(buildConfig(), async () =>
    jsonResponse(
      {
        success: false,
        errors: [
          {
            code: 2099,
            message:
              'Rejected Authorization: Bearer cf-super-secret-token-xyz on account acct-diag-999 while processing "My private secret journal note 88412"',
          },
        ],
      },
      400,
      'application/json; charset=utf-8',
    ),
  );

  await assert.rejects(
    () => provider.generateResponse(buildLiveRequest('My private secret journal note 88412')),
    (err: { message?: string }) => {
      const msg = String(err.message);
      assert.equal(msg.includes('cf-super-secret-token-xyz'), false);
      assert.equal(msg.includes('acct-diag-999'), false);
      assert.equal(msg.includes('My private secret journal note 88412'), false);
      assert.ok(msg.includes('HTTP 400'));
      assert.ok(msg.includes('2099'));
      return true;
    },
  );

  const diag = provider.getDiagnostics();
  assert.ok(diag.lastRequest);
  assert.equal(diag.lastRequest.ok, false);
  assert.equal(diag.lastRequest.httpStatus, 400);
  assert.equal(diag.lastRequest.cloudflareErrorCode, '2099');
  assert.equal(diag.lastRequest.responseContentType, 'application/json; charset=utf-8');
  assert.equal(diag.lastRequest.model, 'google/gemini-3.8-flash');
  assert.equal(typeof diag.lastRequest.durationMs, 'number');

  const serialized = JSON.stringify(diag);
  assert.equal(serialized.includes('cf-super-secret-token-xyz'), false);
  assert.equal(serialized.includes('acct-diag-999'), false);
  assert.equal(serialized.includes('My private secret journal note 88412'), false);
});

test('Minimal diagnostic probe omits optional params and parameter compatibility probes isolate response_format failure', async () => {
  const capturedBodies: Array<Record<string, unknown>> = [];

  const mockFetch: FetchLike = async (_input, init) => {
    const parsed = JSON.parse(String(init?.body)) as Record<string, unknown>;
    capturedBodies.push(parsed);

    // Simulate a model that supports minimal, temperature, and max_tokens, but rejects response_format
    if ('response_format' in parsed) {
      return jsonResponse(
        {
          error: {
            code: 'unsupported_parameter',
            param: 'response_format',
            message: 'response_format json_object is not supported on this gateway route',
          },
        },
        400,
      );
    }

    return jsonResponse({
      model: 'google/gemini-3.8-flash',
      choices: [{ message: { content: 'OK' } }],
    });
  };

  const provider = new CloudflareAIProvider(buildConfig(), mockFetch);

  // 1. Minimal probe: only model + single user message, ZERO optional generation params
  const minimalRes = await provider.runDiagnosticTest('minimal');
  assert.equal(minimalRes.ok, true);
  assert.equal(minimalRes.result?.httpStatus, 200);
  assert.equal(minimalRes.diagnostics.minimalProbe?.ok, true);
  assert.equal(capturedBodies.length, 1);
  assert.deepEqual(Object.keys(capturedBodies[0]).sort(), ['messages', 'model']);
  assert.equal((capturedBodies[0].messages as unknown[]).length, 1);

  // 2. Isolate all parameters independently
  const paramsRes = await provider.runDiagnosticTest('parameters');
  assert.equal(paramsRes.ok, false);
  assert.equal(paramsRes.parameterResults?.length, 3);

  // Verify each parameter probe only adds its own parameter
  assert.deepEqual(Object.keys(capturedBodies[1]).sort(), ['messages', 'model', 'temperature']);
  assert.deepEqual(Object.keys(capturedBodies[2]).sort(), ['max_tokens', 'messages', 'model']);
  assert.deepEqual(Object.keys(capturedBodies[3]).sort(), ['messages', 'model', 'response_format']);

  const compat = paramsRes.diagnostics.parameterCompatibility;
  assert.equal(compat.temperature.supported, true);
  assert.equal(compat.max_tokens.supported, true);
  assert.equal(compat.response_format.supported, false);
  assert.equal(compat.response_format.httpStatus, 400);
  assert.equal(compat.response_format.cloudflareErrorCode, 'unsupported_parameter');
  assert.equal(compat.response_format.category, 'unsupported_parameter');
  assert.equal(minimalRes.diagnostics.minimalProbe?.requestedModel, 'google/gemini-3.8-flash');
  assert.equal(minimalRes.diagnostics.minimalProbe?.reportedModel, 'google/gemini-3.8-flash');

  // 3. Switching active Cloudflare model resets model-specific probe diagnostics to avoid stale results
  provider.setModel('google-ai-studio/gemma-4-26b-a4b-it');
  const afterSwitchDiag = provider.getDiagnostics();
  assert.equal(afterSwitchDiag.configuredModel, 'google-ai-studio/gemma-4-26b-a4b-it');
  assert.equal(afterSwitchDiag.configuredModelId, 'cloudflare-gemma-4-26b-a4b-it');
  assert.equal(afterSwitchDiag.configuredThinkingLevel, 'MINIMAL');
  assert.equal(afterSwitchDiag.minimalProbe, null);
  assert.equal(afterSwitchDiag.parameterCompatibility.response_format.tested, false);
});

test('Express Cloudflare diagnostics endpoints enforce developer guards, body validation, and secret isolation', async () => {
  const config = loadServerConfig({
    NODE_ENV: 'development',
    AI_PROVIDER: 'gemini',
    GEMINI_API_KEY: 'secret-gemini-key',
    CLOUDFLARE_ACCOUNT_ID: 'acct-route-1',
    CLOUDFLARE_GATEWAY_ID: 'gw-route-1',
    CLOUDFLARE_API_TOKEN: 'cf-route-secret-token',
    CLOUDFLARE_MODEL: 'google/gemini-3.8-flash',
  });
  const registry = new ProviderRegistry(config);

  // Stub fetch on the existing CloudflareAIProvider instance inside registry
  const stubProvider = new CloudflareAIProvider(
    {
      cloudflareAccountId: config.cloudflareAccountId,
      cloudflareApiToken: config.cloudflareApiToken,
      cloudflareGatewayId: config.cloudflareGatewayId,
      cloudflareModel: config.cloudflareModel,
      cloudflareConfigError: config.cloudflareConfigError,
    },
    async () =>
      jsonResponse({
        model: 'google/gemini-3.8-flash',
        choices: [{ message: { content: 'OK' } }],
      }),
  );
  (registry as unknown as { providers: Map<string, unknown> }).providers.set(
    'cloudflare',
    stubProvider,
  );

  const service = new CompanionAIService(registry, 10_000);

  // 1. Development server
  const devServer = await startTestServer(service, { allowRuntimeProviderSwitch: true });
  try {
    const getRes = await fetch(`${devServer.baseUrl}/api/providers/cloudflare/diagnostics`);
    assert.equal(getRes.status, 200);
    const getText = await getRes.text();
    assert.equal(getText.includes('cf-route-secret-token'), false);
    const snap = JSON.parse(getText) as CloudflareDiagnosticsSnapshot;
    assert.equal(snap.configuredModel, 'google/gemini-3.8-flash');
    assert.equal(snap.gatewayReadiness.readinessScope, 'local-config');
    assert.equal(snap.minimalProbe, null);

    // Missing dev header -> 403
    const noHeader = await fetch(`${devServer.baseUrl}/api/providers/cloudflare/diagnostics/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'minimal' }),
    });
    assert.equal(noHeader.status, 403);

    // Invalid mode or extra keys -> 400
    const badMode = await fetch(`${devServer.baseUrl}/api/providers/cloudflare/diagnostics/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ mode: 'minimal', model: 'override' }),
    });
    assert.equal(badMode.status, 400);

    // Valid minimal test -> 200
    const testRes = await fetch(`${devServer.baseUrl}/api/providers/cloudflare/diagnostics/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ mode: 'minimal' }),
    });
    assert.equal(testRes.status, 200);
    const testText = await testRes.text();
    assert.equal(testText.includes('cf-route-secret-token'), false);
    const testBody = JSON.parse(testText) as CloudflareDiagnosticTestResponse;
    assert.equal(testBody.ok, true);
    assert.equal(testBody.diagnostics.minimalProbe?.ok, true);
  } finally {
    await devServer.close();
  }

  // 2. Production server disables developer diagnostics routes -> 403 FORBIDDEN
  const prodServer = await startTestServer(service, { allowRuntimeProviderSwitch: false });
  try {
    const prodGet = await fetch(`${prodServer.baseUrl}/api/providers/cloudflare/diagnostics`);
    assert.equal(prodGet.status, 403);
    const prodGetErr = (await prodGet.json()) as CompanionApiErrorResponse;
    assert.equal(prodGetErr.error.code, 'FORBIDDEN');

    const prodPost = await fetch(`${prodServer.baseUrl}/api/providers/cloudflare/diagnostics/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [DEV_CONTROLS_HEADER]: '1' },
      body: JSON.stringify({ mode: 'minimal' }),
    });
    assert.equal(prodPost.status, 403);
  } finally {
    await prodServer.close();
  }
});
