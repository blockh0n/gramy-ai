import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { ref, readonly } from 'vue';
import { CompanionAIService } from '../server/aiService.ts';
import { loadServerConfig } from '../server/config.ts';
import { apiErrorMiddleware, BackendApiError } from '../server/errors.ts';
import { ProviderRegistry } from '../server/providers/providerRegistry.ts';
import type { ServerAIProvider, ServerProviderGenerationResult } from '../server/providers/types.ts';
import { createCompanionRouter } from '../server/routes/companionRoutes.ts';
import type { CompanionApiRequestPayload } from '../shared/companionApi.ts';
import { validateAndNormalizeCompanionResponse } from '../shared/companionResponseContract.ts';
import {
  BackendProxyAIProvider,
  DEFAULT_FRONTEND_MIN_TIMEOUT_MS,
  inspectHtmlResponse,
  isJsonContentType,
} from '@/intelligence/providers/aiProvider';
import { useConversations } from '@/composables/useConversations';
import { useCompanionIntelligence } from '@/composables/useCompanionIntelligence';
import type { CharacterController } from '@/composables/useCharacter';
import { getPersonalityProfileById } from '@/core/personalityEngine';
import type { CharacterMood, CharacterState } from '@/types/character';
import type { AppSettings } from '@/types/settings';
import {
  CompanionAIError,
  type CharacterCoordinationResult,
  type CharacterEmotionalSnapshot,
  type CoordinatedCharacterPayload,
} from '@/types/intelligence';

const WARMUP_HTML_PAGE = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>Starting Server...</title>
  </head>
  <body>
    <h1>Please wait while your application starts...</h1>
  </body>
</html>`;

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

function createTestCharacter(): CharacterController {
  const mood = ref<CharacterMood>('neutral');
  const state = ref<CharacterState>('idle');
  const personality = ref(getPersonalityProfileById('friendly'));

  const snapshot = (): CharacterEmotionalSnapshot => ({
    currentMood: mood.value,
    currentState: state.value,
    comfort: 72,
    positiveExperience: 10,
    negativeExperience: 0,
    emotionalIntensity: 0.2,
    recoveryStatus: 'stable',
    recentInteractions: [],
  });

  return {
    mood: readonly(mood),
    state: readonly(state),
    personality: readonly(personality),
    getEmotionalSnapshot: snapshot,
    beginConversationTurn: () => {
      state.value = 'thinking';
    },
    applyOrchestratedResponse: (payload: CoordinatedCharacterPayload): CharacterCoordinationResult => {
      const before = mood.value;
      if (payload.proposedMood) {
        mood.value = payload.proposedMood;
      }
      state.value = 'idle';
      return {
        moodBefore: before,
        proposedMood: payload.proposedMood ?? null,
        proposedIntensity: payload.proposedIntensity ?? null,
        decision: 'accepted',
        finalMood: mood.value,
        finalState: state.value,
        triggeredEvent: 'CONVERSATION_REPLY',
        emittedEvents: ['CONVERSATION_REPLY'],
        note: 'applied',
      };
    },
    handleConversationInterrupted: () => {
      state.value = 'idle';
    },
  } as unknown as CharacterController;
}

async function withExpressApp(
  app: express.Express,
  run: (baseUrl: string) => Promise<void>,
): Promise<void> {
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

test('1. HTML startup page (HTTP 200 text/html) and HTTP 503 HTML are detected before JSON parsing and never saved as messages', async () => {
  assert.equal(isJsonContentType('application/json; charset=utf-8'), true);
  assert.equal(isJsonContentType('application/problem+json'), true);
  assert.equal(isJsonContentType('text/html; charset=utf-8'), false);
  assert.equal(isJsonContentType('text/plain'), false);

  const inspected = inspectHtmlResponse('text/html', WARMUP_HTML_PAGE);
  assert.equal(inspected.isHtml, true);
  assert.equal(inspected.title, 'Starting Server...');
  assert.equal(inspected.isStartupPage, true);

  // Defense-in-depth: shared contract validator also refuses raw HTML strings directly.
  const directContract = validateAndNormalizeCompanionResponse(WARMUP_HTML_PAGE);
  assert.equal(directContract.ok, false);
  if (!directContract.ok) {
    assert.equal(directContract.errorCode, 'INVALID_RESPONSE');
  }

  // Simulate nginx proxy_intercept_errors returning HTTP 200 text/html warmup page on Turn 2,
  // and HTTP 503 text/html on Turn 3.
  let callCount = 0;
  const app = express();
  app.use(express.json());
  app.get('/api/health', (_req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.status(200).send(WARMUP_HTML_PAGE);
  });
  app.post('/api/companion/respond', (req, res) => {
    callCount += 1;
    const body = req.body as CompanionApiRequestPayload;
    if (callCount === 1) {
      res.status(200).json({
        requestId: body.requestId,
        conversationId: body.conversationId,
        provider: 'cloudflare',
        model: 'google/gemini-3.8-flash',
        response: { message: 'Turn 1 JSON succeeded.' },
      });
      return;
    }
    if (callCount === 2) {
      // Exact nginx behavior: error_page 502 503 504 = /warmup.html returns HTTP 200 text/html!
      res.setHeader('Content-Type', 'text/html');
      res.status(200).send(WARMUP_HTML_PAGE);
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(503).send('<html><head><title>503 Service Unavailable</title></head><body>Busy</body></html>');
  });

  await withExpressApp(app, async (baseUrl) => {
    const proxy = new BackendProxyAIProvider({
      endpointUrl: `${baseUrl}/api/companion/respond`,
      healthUrl: `${baseUrl}/api/health`,
      minTimeoutMs: 5_000,
    });

    // Health check receiving HTML warmup page reports unreachable cleanly
    const health = await proxy.checkHealth();
    assert.equal(health.reachable, false);
    assert.match(health.configurationNote, /Starting Server\.\.\./);
    assert.doesNotMatch(health.configurationNote, /<!doctype html>/i);

    const conversations = useConversations();
    const character = createTestCharacter();
    const intelligence = useCompanionIntelligence({
      conversations,
      character,
      settings: TEST_SETTINGS,
      providers: { real: proxy },
    });
    intelligence.setProviderMode('real');

    // Turn 1 succeeds with JSON
    await intelligence.sendMessage('Hello Gramy');
    const convId = conversations.activeConversation.value?.id;
    assert.ok(convId);
    assert.equal(conversations.getConversationById(convId)?.messages.length, 2);
    assert.equal(conversations.getConversationById(convId)?.messages[1].content, 'Turn 1 JSON succeeded.');

    // Turn 2 receives HTTP 200 text/html "Starting Server..." -> rejected cleanly, NEVER saved!
    await intelligence.sendMessage('Second turn message');
    const convAfterTurn2 = conversations.getConversationById(convId);
    assert.ok(convAfterTurn2);
    assert.equal(convAfterTurn2.messages.length, 3); // 2 prior + 1 user message, NO HTML assistant message!
    assert.equal(
      convAfterTurn2.messages.some((m) => /<!doctype|<html|Starting Server/i.test(m.content)),
      false,
    );
    assert.equal(intelligence.status.value, 'error');
    assert.equal(intelligence.activeFailedRequest.value?.errorCode, 'PROVIDER_ERROR');
    assert.equal(intelligence.activeFailedRequest.value?.retryable, true);
    assert.match(intelligence.activeFailedRequest.value?.errorMessage ?? '', /Starting Server\.\.\./);
    assert.doesNotMatch(intelligence.activeFailedRequest.value?.errorMessage ?? '', /<!doctype/i);
    assert.match(
      intelligence.diagnostics.value.lastRequestDiagnostics?.responseContentType ?? '',
      /^text\/html/i,
    );
    assert.equal(intelligence.diagnostics.value.lastRequestDiagnostics?.httpStatus, 200);

    // Turn 3 (retry without duplicating user message) receives HTTP 503 text/html -> rejected cleanly
    await intelligence.retryFailedMessage(convId);
    assert.equal(conversations.getConversationById(convId)?.messages.length, 3); // User message NOT duplicated on retry
    assert.equal(intelligence.activeFailedRequest.value?.errorCode, 'PROVIDER_ERROR');
    assert.equal(intelligence.diagnostics.value.lastRequestDiagnostics?.httpStatus, 503);
  });
});

test('2. Non-JSON text/plain and malformed JSON responses on /api/companion/respond are strictly rejected', async () => {
  let mode: 'plain' | 'malformed' | 'wrong-envelope' = 'plain';
  const app = express();
  app.use(express.json());
  app.post('/api/companion/respond', (_req, res) => {
    if (mode === 'plain') {
      res.setHeader('Content-Type', 'text/plain');
      res.status(200).send('Plain text gateway error');
      return;
    }
    if (mode === 'malformed') {
      res.setHeader('Content-Type', 'application/json');
      res.status(200).send('{"requestId":"broken"');
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.status(200).json({ ok: true, unexpected: 'shape' });
  });

  await withExpressApp(app, async (baseUrl) => {
    const proxy = new BackendProxyAIProvider({
      endpointUrl: `${baseUrl}/api/companion/respond`,
      minTimeoutMs: 5_000,
    });

    const conversations = useConversations();
    const character = createTestCharacter();
    const intelligence = useCompanionIntelligence({
      conversations,
      character,
      settings: TEST_SETTINGS,
      providers: { real: proxy },
    });
    intelligence.setProviderMode('real');

    mode = 'plain';
    await intelligence.sendMessage('Check plain text');
    assert.equal(intelligence.activeFailedRequest.value?.errorCode, 'INVALID_RESPONSE');
    assert.equal(conversations.activeConversation.value?.messages.length, 1);

    mode = 'malformed';
    await intelligence.retryFailedMessage();
    assert.equal(intelligence.activeFailedRequest.value?.errorCode, 'INVALID_RESPONSE');
    assert.equal(conversations.activeConversation.value?.messages.length, 1);

    mode = 'wrong-envelope';
    await intelligence.retryFailedMessage();
    assert.equal(intelligence.activeFailedRequest.value?.errorCode, 'INVALID_RESPONSE');
    assert.equal(conversations.activeConversation.value?.messages.length, 1);
  });
});

test('3. All 8 sequential, multi-conversation, failure-recovery, provider-switch, and abort scenarios succeed with clean diagnostics', async () => {
  let failNextOnce = false;
  let delayNextMs = 0;

  const controllableProvider: ServerAIProvider = {
    id: 'cloudflare',
    mode: 'real',
    getStatus: () => ({
      id: 'cloudflare',
      mode: 'real',
      model: 'google/gemini-3.8-flash',
      thinkingLevel: null,
      configured: true,
      configurationStatus: 'ready',
      configurationNote: 'Test controllable Cloudflare AI Gateway provider',
    }),
    async generateResponse(
      request: CompanionApiRequestPayload,
      signal?: AbortSignal,
    ): Promise<ServerProviderGenerationResult> {
      const waitMs = delayNextMs;
      delayNextMs = 0;

      if (waitMs > 0) {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, waitMs);
          signal?.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              const abortErr = new Error('Aborted');
              abortErr.name = 'AbortError';
              reject(abortErr);
            },
            { once: true },
          );
        });
      }

      if (failNextOnce) {
        failNextOnce = false;
        throw new BackendApiError(
          'PROVIDER_UNAVAILABLE',
          'Simulated upstream 503 high demand.',
          503,
          true,
        );
      }

      return {
        model: 'google/gemini-3.8-flash',
        response: {
          message: `Reply(${request.conversationId}#${request.messages.length}): ${request.userMessage}`,
        },
        validationStatus: 'valid',
        validationNotes: [],
        usage: {
          provider: 'cloudflare',
          model: 'google/gemini-3.8-flash',
          thinkingLevel: null,
          inputTokens: 40 + request.messages.length * 10,
          outputTokens: 20,
          thinkingTokens: null,
          totalTokens: 60 + request.messages.length * 10,
          durationMs: 12,
          providerStatus: 200,
        },
      };
    },
  };

  const config = loadServerConfig({
    AI_PROVIDER: 'cloudflare',
    CLOUDFLARE_ACCOUNT_ID: 'cf-acct-seq',
    CLOUDFLARE_GATEWAY_ID: 'cf-gw-seq',
    CLOUDFLARE_API_TOKEN: 'test-secret-key-999',
  });
  const registry = new ProviderRegistry(config);
  (registry as unknown as { providers: Map<string, ServerAIProvider> }).providers.set(
    'cloudflare',
    Object.assign(controllableProvider, {
      getModel: () => 'google/gemini-3.8-flash',
      setModel: () => {},
      getDiagnostics: () => ({
        configuredModel: 'google/gemini-3.8-flash',
        configuredModelId: 'cloudflare-gemini-3-8-flash',
        configuredThinkingLevel: null,
        gatewayReadiness: {
          configured: true,
          status: 'ready',
          note: 'Stub ready',
          readinessScope: 'local-config',
        },
        lastRequest: null,
        minimalProbe: null,
        parameterCompatibility: {
          temperature: { parameter: 'temperature', tested: false, supported: null, httpStatus: null, cloudflareErrorCode: null, category: null, sanitizedMessage: null, durationMs: null, testedAt: null },
          max_tokens: { parameter: 'max_tokens', tested: false, supported: null, httpStatus: null, cloudflareErrorCode: null, category: null, sanitizedMessage: null, durationMs: null, testedAt: null },
          response_format: { parameter: 'response_format', tested: false, supported: null, httpStatus: null, cloudflareErrorCode: null, category: null, sanitizedMessage: null, durationMs: null, testedAt: null },
        },
      }),
    }),
  );
  const aiService = new CompanionAIService(registry, 5_000);

  const app = express();
  app.use(express.json({ limit: '64kb' }));
  app.use('/api', createCompanionRouter(aiService, { allowRuntimeProviderSwitch: true }));
  app.use('/api', apiErrorMiddleware);

  await withExpressApp(app, async (baseUrl) => {
    const proxy = new BackendProxyAIProvider({
      endpointUrl: `${baseUrl}/api/companion/respond`,
      healthUrl: `${baseUrl}/api/health`,
      providersUrl: `${baseUrl}/api/providers`,
      activeProviderUrl: `${baseUrl}/api/providers/active`,
      activeModelUrl: `${baseUrl}/api/providers/model`,
      cloudflareDiagnosticsUrl: `${baseUrl}/api/providers/cloudflare/diagnostics`,
      cloudflareDiagnosticTestUrl: `${baseUrl}/api/providers/cloudflare/diagnostics/test`,
      minTimeoutMs: 5_000,
    });

    const conversations = useConversations();
    const character = createTestCharacter();
    const intelligence = useCompanionIntelligence({
      conversations,
      character,
      settings: TEST_SETTINGS,
      providers: { real: proxy },
    });
    intelligence.setProviderMode('real');

    // Scenario 1 & 2 & 3 & 5: Five consecutive sequential messages in the same conversation
    const conv1 = conversations.createConversation();
    const turns = ['Turn one', 'Turn two', 'Turn three', 'Turn four', 'Turn five'];
    for (let i = 0; i < turns.length; i++) {
      await intelligence.sendMessage(turns[i], { conversationId: conv1.id });
      assert.equal(intelligence.status.value, 'completed');
      const diag = intelligence.diagnostics.value.lastRequestDiagnostics;
      assert.ok(diag);
      assert.equal(diag.conversationId, conv1.id);
      assert.equal(diag.provider, 'cloudflare');
      assert.equal(diag.model, 'google/gemini-3.8-flash');
      assert.equal(diag.httpStatus, 200);
      assert.equal(diag.errorCode, null);
      assert.equal(diag.cancellationReason, null);
      assert.ok(diag.requestStartedAt && diag.providerStartedAt && diag.providerCompletedAt && diag.backendCompletedAt);
      assert.ok(diag.usage && diag.usage.totalTokens && diag.usage.totalTokens > 0);
      // Verify sanitized diagnostics never leak secret keys or raw user conversation text
      const serialized = JSON.stringify(diag);
      assert.equal(serialized.includes('test-secret-key-999'), false);
      assert.equal(serialized.includes(turns[i]), false);
    }
    assert.equal(conversations.getConversationById(conv1.id)?.messages.length, 10);

    // Scenario 4: Multiple conversations with independent concurrent requests
    const convA = conversations.createConversation();
    const convB = conversations.createConversation();
    delayNextMs = 60;
    const pA = intelligence.sendMessage('Alpha message', { conversationId: convA.id });
    const pB = intelligence.sendMessage('Beta message', { conversationId: convB.id });
    await Promise.all([pA, pB]);
    const convAFinal = conversations.getConversationById(convA.id);
    const convBFinal = conversations.getConversationById(convB.id);
    assert.equal(convAFinal?.messages.length, 2);
    assert.equal(convBFinal?.messages.length, 2);
    assert.match(convAFinal?.messages[1].content ?? '', /Alpha message/);
    assert.match(convBFinal?.messages[1].content ?? '', /Beta message/);

    // Scenario 6: Send another message after a failed response (plus clean retry)
    failNextOnce = true;
    await intelligence.sendMessage('Will fail first', { conversationId: convA.id });
    assert.equal(intelligence.status.value, 'error');
    assert.equal(intelligence.diagnostics.value.lastRequestDiagnostics?.httpStatus, 503);
    assert.equal(intelligence.diagnostics.value.lastRequestDiagnostics?.errorCode, 'PROVIDER_ERROR');
    assert.equal(conversations.getConversationById(convA.id)?.messages.length, 3);
    await intelligence.sendMessage('Follow-up after failure', { conversationId: convA.id });
    assert.equal(intelligence.status.value, 'completed');
    const convAAfter = conversations.getConversationById(convA.id);
    assert.equal(convAAfter?.messages.length, 5);
    assert.match(convAAfter?.messages[4].content ?? '', /Follow-up after failure/);

    // Scenario 7: Switch provider to mock and send another message, then back to cloudflare
    await intelligence.selectBackendProvider('mock');
    await intelligence.sendMessage('Message after provider switch', { conversationId: convB.id });
    assert.equal(intelligence.status.value, 'completed');
    assert.equal(intelligence.diagnostics.value.lastRequestDiagnostics?.provider, 'mock');

    await intelligence.selectBackendProvider('cloudflare', 'cloudflare-gemini-3-8-flash');
    await intelligence.sendMessage('Back on Cloudflare AI Gateway', { conversationId: convB.id });
    assert.equal(intelligence.status.value, 'completed');
    assert.equal(intelligence.diagnostics.value.lastRequestDiagnostics?.provider, 'cloudflare');

    // Scenario 8: Abort a request mid-flight and immediately send another message
    conversations.selectConversation(convB.id);
    delayNextMs = 250;
    const inflight = intelligence.sendMessage('Cancel me mid-flight', { conversationId: convB.id });
    await new Promise((r) => setTimeout(r, 30));
    intelligence.cancelGeneration();
    await inflight;
    assert.equal(intelligence.status.value, 'cancelled');
    assert.equal(
      intelligence.diagnostics.value.lastRequestDiagnostics?.cancellationReason,
      'user-cancelled',
    );

    // Immediate follow-up after abort must succeed cleanly with zero stale lock
    await intelligence.sendMessage('Immediate follow-up after abort', { conversationId: convB.id });
    assert.equal(intelligence.status.value, 'completed');
    const convBAfterAbort = conversations.getConversationById(convB.id);
    assert.ok(convBAfterAbort);
    assert.match(
      convBAfterAbort.messages[convBAfterAbort.messages.length - 1].content,
      /Immediate follow-up after abort/,
    );
  });
});

test('4. Timeout coordination ensures frontend min timeout exceeds backend timeout and attributes backend vs frontend timeouts accurately', async () => {
  const defaultConfig = loadServerConfig({
    CLOUDFLARE_ACCOUNT_ID: 'cf-acct-timeout',
    CLOUDFLARE_GATEWAY_ID: 'cf-gw-timeout',
    CLOUDFLARE_API_TOKEN: 'key-for-timeout-check',
  });
  assert.ok(
    DEFAULT_FRONTEND_MIN_TIMEOUT_MS > defaultConfig.requestTimeoutMs,
    `Expected frontend min timeout (${DEFAULT_FRONTEND_MIN_TIMEOUT_MS}ms) to exceed backend timeout (${defaultConfig.requestTimeoutMs}ms) to avoid exact-tie races`,
  );

  const slowProvider: ServerAIProvider = {
    id: 'cloudflare',
    mode: 'real',
    getStatus: () => ({
      id: 'cloudflare',
      mode: 'real',
      model: 'google/gemini-3.8-flash',
      configured: true,
      configurationStatus: 'ready',
      configurationNote: 'Slow provider for timeout tests',
    }),
    async generateResponse(_req, signal) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 400);
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true },
        );
      });
      return { model: 'google/gemini-3.8-flash', response: { message: 'too late' } };
    },
  };

  // Case A: Backend timeout (60ms) fires before frontend timeout (300ms) -> backend-timeout attribution
  const registryA = new ProviderRegistry(defaultConfig);
  (registryA as unknown as { providers: Map<string, ServerAIProvider> }).providers.set(
    'cloudflare',
    slowProvider,
  );
  const serviceA = new CompanionAIService(registryA, 60);
  const appA = express();
  appA.use(express.json());
  appA.use('/api', createCompanionRouter(serviceA));
  appA.use('/api', apiErrorMiddleware);

  await withExpressApp(appA, async (baseUrl) => {
    const proxy = new BackendProxyAIProvider({
      endpointUrl: `${baseUrl}/api/companion/respond`,
      minTimeoutMs: 300,
    });
    const conversations = useConversations();
    const intelligence = useCompanionIntelligence({
      conversations,
      character: createTestCharacter(),
      settings: TEST_SETTINGS,
      providers: { real: proxy },
    });
    intelligence.setProviderMode('real');

    await intelligence.sendMessage('Trigger backend timeout');
    assert.equal(intelligence.activeFailedRequest.value?.errorCode, 'TIMEOUT');
    assert.equal(intelligence.diagnostics.value.lastRequestDiagnostics?.httpStatus, 504);
    assert.equal(
      intelligence.diagnostics.value.lastRequestDiagnostics?.cancellationReason,
      'backend-timeout',
    );
  });

  // Case B: Frontend timeout (50ms) fires before backend timeout (500ms) -> frontend-timeout attribution
  const registryB = new ProviderRegistry(defaultConfig);
  (registryB as unknown as { providers: Map<string, ServerAIProvider> }).providers.set(
    'cloudflare',
    slowProvider,
  );
  const serviceB = new CompanionAIService(registryB, 500);
  const appB = express();
  appB.use(express.json());
  appB.use('/api', createCompanionRouter(serviceB));
  appB.use('/api', apiErrorMiddleware);

  await withExpressApp(appB, async (baseUrl) => {
    const proxy = new BackendProxyAIProvider({
      endpointUrl: `${baseUrl}/api/companion/respond`,
      minTimeoutMs: 50,
    });

    await assert.rejects(
      () =>
        proxy.generateResponse(
          {
            requestId: 'req-fe-timeout',
            conversationId: 'conv-fe-timeout',
            userMessage: 'Hello',
            systemPrompt: 'System',
            identity: {
              characterName: 'Gramy',
              personality: getPersonalityProfileById('friendly'),
              dominantTrait: 'friendly',
              responseStyle: 'friendly',
              responseLength: 'balanced',
            },
            emotionalSnapshot: {
              currentMood: 'neutral',
              currentState: 'idle',
              comfort: 70,
              positiveExperience: 0,
              negativeExperience: 0,
              emotionalIntensity: 0.1,
              recoveryStatus: 'stable',
              recentInteractions: [],
            },
            conversationContext: {
              conversationId: 'conv-fe-timeout',
              totalMessageCount: 1,
              windowLimit: 10,
              messages: [{ role: 'user', content: 'Hello', createdAt: Date.now() }],
            },
            userContext: {
              language: 'English',
              responseStyle: 'friendly',
              responseLength: 'balanced',
              channel: 'text',
            },
            contextMetrics: {
              identityChars: 10,
              emotionalContextChars: 10,
              conversationChars: 10,
              userContextChars: 10,
              totalPromptChars: 40,
              includedMessageCount: 1,
              totalConversationMessages: 1,
              windowLimit: 10,
            },
            model: 'google/gemini-3.8-flash',
            generationConfig: {
              maxHistoryMessages: 10,
              temperature: 0.7,
              maxTokens: 256,
              timeoutMs: 50,
            },
          },
          { timeoutMs: 50 },
        ),
      (err: unknown) => err instanceof CompanionAIError && err.code === 'TIMEOUT',
    );

    const diag = proxy.getRequestDiagnostics('req-fe-timeout');
    assert.ok(diag);
    assert.equal(diag.diagnostics.cancellationReason, 'frontend-timeout');
    assert.equal(diag.diagnostics.errorCode, 'TIMEOUT');
  });
});

test('5. Proxy-safe error transport avoids reverse-proxy 502/503/504 HTML interception while preserving standard status codes for direct callers', async () => {
  const unavailableProvider: ServerAIProvider = {
    id: 'cloudflare',
    mode: 'real',
    getStatus: () => ({
      id: 'cloudflare',
      mode: 'real',
      model: 'google/gemma-4-26b-a4b-it',
      configured: true,
      configurationStatus: 'ready',
      configurationNote: 'Test unavailable provider',
    }),
    async generateResponse() {
      throw new BackendApiError(
        'PROVIDER_UNAVAILABLE',
        'AI provider (google/gemma-4-26b-a4b-it) is temporarily unavailable due to high demand. Please retry shortly.',
        503,
        true,
      );
    },
  };

  const config = loadServerConfig({
    CLOUDFLARE_ACCOUNT_ID: 'cf-acct-proxy',
    CLOUDFLARE_GATEWAY_ID: 'cf-gw-proxy',
    CLOUDFLARE_API_TOKEN: 'test-key',
  });
  const registry = new ProviderRegistry(config);
  (registry as unknown as { providers: Map<string, ServerAIProvider> }).providers.set(
    'cloudflare',
    unavailableProvider,
  );
  const service = new CompanionAIService(registry, 5_000);
  const app = express();
  app.use(express.json());
  app.use('/api', createCompanionRouter(service));
  app.use('/api', apiErrorMiddleware);

  await withExpressApp(app, async (baseUrl) => {
    const body = JSON.stringify({
      requestId: 'req-proxy-safe-1',
      conversationId: 'conv-proxy-safe',
      systemPrompt: 'System',
      userMessage: 'Hello',
      messages: [{ role: 'user', content: 'Hello' }],
      characterContext: { characterName: 'Gramy', personality: 'Friendly', mood: 'neutral' },
    });

    // Direct caller (without X-Gramy-Proxy-Safe-Errors) still receives standard HTTP 503
    const directRes = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body,
    });
    assert.equal(directRes.status, 503);

    // Browser client (with X-Gramy-Proxy-Safe-Errors: 1) receives HTTP 424 + X-Gramy-Upstream-Status: 503
    const proxySafeRes = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Gramy-Proxy-Safe-Errors': '1',
      },
      body,
    });
    assert.equal(proxySafeRes.status, 424);
    assert.equal(proxySafeRes.headers.get('x-gramy-upstream-status'), '503');
    const json = (await proxySafeRes.json()) as {
      error: { code: string; message: string; retryable: boolean };
      diagnostics?: { httpStatus: number | null };
    };
    assert.equal(json.error.code, 'PROVIDER_UNAVAILABLE');
    assert.equal(json.diagnostics?.httpStatus, 503);
  });
});
