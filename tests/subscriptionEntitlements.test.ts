import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { defineComponent } from 'vue';
import { createMemoryHistory, createRouter, type RouteRecordRaw } from 'vue-router';
import { parse as parseSfc, compileScript, compileTemplate } from '@vue/compiler-sfc';
import {
  SUBSCRIPTION_PLAN_CATALOG,
  SUBSCRIPTION_PLANS_BY_ID,
  normalizeLegacySubscriptionPlanId,
} from '../shared/subscription/subscriptionPlans.ts';
import {
  SESSION_API_ROUTES,
  SESSION_ID_HEADER,
  type SessionProfileResponse,
} from '../shared/subscription/subscriptionTypes.ts';
import {
  calculateRemainingPercentage,
  calculateRemainingTokens,
  calculateUsagePercentage,
  computeEffectiveEntitlements,
} from '../shared/subscription/subscriptionUtils.ts';
import { REQUEST_LIMITS, type CompanionApiRequestPayload } from '../shared/companionApi.ts';
import { CompanionAIService } from '../server/aiService.ts';
import { apiErrorMiddleware, BackendApiError } from '../server/errors.ts';
import type { ProviderRegistry } from '../server/providers/providerRegistry.ts';
import type {
  ServerAIProvider,
  ServerProviderGenerationResult,
  ServerProviderStatus,
} from '../server/providers/types.ts';
import { createCompanionRouter } from '../server/routes/companionRoutes.ts';
import { EntitlementService } from '../server/subscription/entitlementService.ts';
import { InMemorySessionEntitlementStore } from '../server/subscription/sessionEntitlementStore.ts';
import { UsageService } from '../server/subscription/usageService.ts';
import {
  getOrCreateClientSessionId,
  resetClientSessionIdForTesting,
} from '@/services/sessionApi';
import { useSessionEntitlements } from '@/composables/useSessionEntitlements';
import { useConversations } from '@/composables/useConversations';
import { useSidebarState } from '@/composables/useSidebarState';
import { APP_ROUTES } from '@/router/routes';
import { ROUTE_NAMES } from '@/router/types';

class MemoryStorage {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) ?? null) : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

function makeValidPayload(
  overrides: Partial<CompanionApiRequestPayload> = {},
): CompanionApiRequestPayload {
  return {
    requestId: overrides.requestId ?? `req-${Math.random().toString(36).slice(2, 10)}`,
    conversationId: overrides.conversationId ?? 'conv-1',
    systemPrompt: overrides.systemPrompt ?? 'You are Gramy, a helpful interactive companion.',
    userMessage: overrides.userMessage ?? 'Hello Gramy!',
    messages: overrides.messages ?? [],
    characterContext: overrides.characterContext ?? {
      characterName: 'Gramy',
      personality: 'Balanced',
      mood: 'neutral',
      state: 'idle',
    },
    ...(overrides.options ? { options: overrides.options } : {}),
  };
}

class StubAIProvider implements ServerAIProvider {
  readonly id = 'cloudflare' as const;
  readonly mode: 'mock' | 'real';
  calls = 0;

  private handler: (
    payload: CompanionApiRequestPayload,
    signal?: AbortSignal,
  ) => Promise<ServerProviderGenerationResult>;

  constructor(
    handler: (
      payload: CompanionApiRequestPayload,
      signal?: AbortSignal,
    ) => Promise<ServerProviderGenerationResult>,
    mode: 'mock' | 'real' = 'real',
  ) {
    this.handler = handler;
    this.mode = mode;
  }

  getStatus(): ServerProviderStatus {
    return {
      id: this.id,
      mode: this.mode,
      model: 'stub-model',
      configured: true,
      configurationStatus: 'ready',
      configurationNote: 'Stub ready',
    };
  }

  generateResponse(
    payload: CompanionApiRequestPayload,
    signal?: AbortSignal,
  ): Promise<ServerProviderGenerationResult> {
    this.calls += 1;
    return this.handler(payload, signal);
  }
}

function createStubRegistry(provider: ServerAIProvider): ProviderRegistry {
  return {
    getActiveProviderId: () => provider.id,
    getActiveProvider: () => provider,
    getActiveProviderStatus: () => provider.getStatus(),
  } as unknown as ProviderRegistry;
}

async function createTestServer(provider: ServerAIProvider): Promise<{
  baseUrl: string;
  entitlementService: EntitlementService;
  close: () => Promise<void>;
}> {
  const aiService = new CompanionAIService(createStubRegistry(provider), 15_000);
  const store = new InMemorySessionEntitlementStore();
  const usageService = new UsageService();
  const entitlementService = new EntitlementService(store, usageService);

  const app = express();
  app.use('/api', express.json({ limit: REQUEST_LIMITS.maxBodyBytes, strict: true }));
  app.use('/api', createCompanionRouter(aiService, { entitlementService }));
  app.use('/api', apiErrorMiddleware);

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    entitlementService,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

// --- Stage 1 & 2: Plan Configuration & Integer Entitlement Math ---

test('Subscription plan catalog exposes exact Free, Lite, Pro, Max quotas and message lengths', () => {
  assert.deepEqual(
    SUBSCRIPTION_PLAN_CATALOG.map((p) => p.id),
    ['free', 'lite', 'pro', 'max'],
  );

  assert.equal(SUBSCRIPTION_PLANS_BY_ID.free.multiplier, 1);
  assert.equal(SUBSCRIPTION_PLANS_BY_ID.free.tokenQuota, 25_000);
  assert.equal(SUBSCRIPTION_PLANS_BY_ID.free.maxMessageLength, 1_024);

  assert.equal(SUBSCRIPTION_PLANS_BY_ID.lite.multiplier, 15);
  assert.equal(SUBSCRIPTION_PLANS_BY_ID.lite.tokenQuota, 375_000);
  assert.equal(SUBSCRIPTION_PLANS_BY_ID.lite.maxMessageLength, 15_360);

  assert.equal(SUBSCRIPTION_PLANS_BY_ID.pro.multiplier, 25);
  assert.equal(SUBSCRIPTION_PLANS_BY_ID.pro.tokenQuota, 625_000);
  assert.equal(SUBSCRIPTION_PLANS_BY_ID.pro.maxMessageLength, 25_600);

  assert.equal(SUBSCRIPTION_PLANS_BY_ID.max.multiplier, 50);
  assert.equal(SUBSCRIPTION_PLANS_BY_ID.max.tokenQuota, 1_250_000);
  assert.equal(SUBSCRIPTION_PLANS_BY_ID.max.maxMessageLength, 51_200);

  assert.equal(normalizeLegacySubscriptionPlanId('ultra'), 'max');
  assert.equal(normalizeLegacySubscriptionPlanId('unknown-plan'), 'free');
});

test('Entitlement integer arithmetic clamps percentages to 0-100 and never produces negative remaining quota', () => {
  assert.equal(calculateRemainingTokens(25_000, 0), 25_000);
  assert.equal(calculateRemainingTokens(25_000, 30_000), 0);
  assert.equal(calculateUsagePercentage(0, 25_000), 0);
  assert.equal(calculateUsagePercentage(12_500, 25_000), 50);
  assert.equal(calculateUsagePercentage(50_000, 25_000), 100);
  assert.equal(calculateRemainingPercentage(0, 25_000), 100);
  assert.equal(calculateRemainingPercentage(12_500, 25_000), 50);
  assert.equal(calculateRemainingPercentage(50_000, 25_000), 0);

  const overQuota = computeEffectiveEntitlements('free', { totalTokens: 35_000 }, 0);
  assert.equal(overQuota.remainingTokens, 0);
  assert.equal(overQuota.usagePercentage, 100);
  assert.equal(overQuota.remainingPercentage, 0);
  assert.equal(overQuota.isQuotaExceeded, true);
  assert.equal(overQuota.canSendMessage, false);
});

// --- Stage 3: Usage Accounting, Retries, Plan Switching & Concurrency ---

test('UsageService prefers provider-reported tokens and transparently flags estimated fallbacks', () => {
  const usageService = new UsageService();

  const exact = usageService.normalizeRequestTokenUsage({
    providerMode: 'real',
    providerUsage: {
      provider: 'cloudflare',
      model: 'gemini',
      inputTokens: 120,
      outputTokens: 45,
      totalTokens: 165,
    },
    systemPrompt: 'sys',
    messages: [],
    userMessage: 'hi',
    responseText: 'hello',
  });
  assert.equal(exact.source, 'provider');
  assert.equal(exact.inputTokens, 120);
  assert.equal(exact.outputTokens, 45);
  assert.equal(exact.totalTokens, 165);
  assert.equal(exact.estimatedFallbackReason, null);

  const fallback = usageService.normalizeRequestTokenUsage({
    providerMode: 'real',
    providerUsage: null,
    systemPrompt: 'You are Gramy.',
    messages: [],
    userMessage: 'Hello there!',
    responseText: 'Hi! Good to see you.',
  });
  assert.equal(fallback.source, 'estimated');
  assert.ok(fallback.inputTokens > 0);
  assert.ok(fallback.outputTokens > 0);
  assert.equal(fallback.totalTokens, fallback.inputTokens + fallback.outputTokens);
  assert.ok(fallback.estimatedFallbackReason && fallback.estimatedFallbackReason.length > 0);
});

test('EntitlementService preserves usage across plan switches, prevents double-counting retries, and prevents concurrent quota bypass', () => {
  const store = new InMemorySessionEntitlementStore();
  const usageService = new UsageService();
  const service = new EntitlementService(store, usageService);
  const sessionId = 'sess_unit_entitlement_001';

  // Starts on Free
  const initial = service.getProfile(sessionId);
  assert.equal(initial.profile.displayName, 'Guest');
  assert.equal(initial.profile.subscriptionPlan, 'free');
  assert.equal(initial.entitlements.tokenQuota, 25_000);
  assert.equal(initial.entitlements.maxMessageLength, 1_024);

  // Rejects message exceeding Free limit (1,024 chars)
  assert.throws(
    () =>
      service.authorizeAndReserveRequest(
        sessionId,
        makeValidPayload({ userMessage: 'a'.repeat(1_025) }),
      ),
    (err: unknown) => err instanceof BackendApiError && err.code === 'MESSAGE_LENGTH_EXCEEDED',
  );

  // Switch to Lite -> allows 2,000 char message without altering usage
  const liteState = service.switchPlan(sessionId, 'lite');
  assert.equal(liteState.entitlements.planId, 'lite');
  assert.equal(liteState.entitlements.maxMessageLength, 15_360);
  assert.equal(liteState.usage.totalTokens, 0);

  const res1 = service.authorizeAndReserveRequest(
    sessionId,
    makeValidPayload({ requestId: 'req-commit-1', userMessage: 'b'.repeat(2_000) }),
  );
  // Duplicate reservation for same requestId does not double-reserve
  const res1Dup = service.authorizeAndReserveRequest(
    sessionId,
    makeValidPayload({ requestId: 'req-commit-1', userMessage: 'b'.repeat(2_000) }),
  );
  assert.equal(res1Dup.reservedTokens, res1.reservedTokens);

  // Commit 30,000 tokens (more than Free's 25,000 quota, well under Lite's 375,000)
  const commit1 = service.commitReservation(sessionId, 'req-commit-1', {
    inputTokens: 20_000,
    outputTokens: 10_000,
    totalTokens: 30_000,
    source: 'provider',
    estimatedFallbackReason: null,
  });
  assert.equal(commit1.committed, true);
  assert.equal(commit1.usage.totalTokens, 30_000);
  assert.equal(commit1.entitlements.remainingTokens, 345_000);

  // Duplicate commit with same requestId is safely ignored (no double counting)
  const commit1Dup = service.commitReservation(sessionId, 'req-commit-1', {
    inputTokens: 20_000,
    outputTokens: 10_000,
    totalTokens: 30_000,
    source: 'provider',
    estimatedFallbackReason: null,
  });
  assert.equal(commit1Dup.committed, false);
  assert.equal(commit1Dup.usage.totalTokens, 30_000);

  // Downgrade back to Free: usage is preserved (30,000 > 25,000), requests are blocked
  const downgraded = service.switchPlan(sessionId, 'free');
  assert.equal(downgraded.usage.totalTokens, 30_000);
  assert.equal(downgraded.entitlements.remainingTokens, 0);
  assert.equal(downgraded.entitlements.isQuotaExceeded, true);
  assert.equal(downgraded.entitlements.canSendMessage, false);

  assert.throws(
    () => service.authorizeAndReserveRequest(sessionId, makeValidPayload({ requestId: 'req-blocked' })),
    (err: unknown) => err instanceof BackendApiError && err.code === 'TOKEN_QUOTA_EXCEEDED',
  );

  // Switching up to Pro restores access immediately while preserving 30,000 consumed tokens
  const upgraded = service.switchPlan(sessionId, 'pro');
  assert.equal(upgraded.usage.totalTokens, 30_000);
  assert.equal(upgraded.entitlements.remainingTokens, 595_000);
  assert.equal(upgraded.entitlements.canSendMessage, true);

  // Concurrent quota reservation check: consume almost all of Free on a fresh session
  const concurrentSession = 'sess_concurrent_002';
  const rInit = service.authorizeAndReserveRequest(
    concurrentSession,
    makeValidPayload({ requestId: 'req-fill' }),
  );
  assert.ok(rInit.reservedTokens > 0);
  service.commitReservation(concurrentSession, 'req-fill', {
    inputTokens: 20_000,
    outputTokens: 4_500,
    totalTokens: 24_500,
    source: 'provider',
    estimatedFallbackReason: null,
  });
  // Only 500 tokens remain. First concurrent request reserves up to 500 tokens.
  const firstConcurrent = service.authorizeAndReserveRequest(
    concurrentSession,
    makeValidPayload({
      requestId: 'req-conc-a',
      userMessage: 'Hello',
      options: { maxOutputTokens: 500 },
    }),
  );
  assert.equal(firstConcurrent.reservedTokens, 500);

  // Second simultaneous request MUST be rejected because active reservations leave 0 effective tokens
  assert.throws(
    () =>
      service.authorizeAndReserveRequest(
        concurrentSession,
        makeValidPayload({ requestId: 'req-conc-b', userMessage: 'Hello again' }),
      ),
    (err: unknown) => err instanceof BackendApiError && err.code === 'TOKEN_QUOTA_EXCEEDED',
  );

  // Releasing the first reservation (e.g. failure/cancellation) restores the 500 remaining tokens
  service.releaseReservation(concurrentSession, 'req-conc-a');
  const afterRelease = service.getEntitlements(concurrentSession);
  assert.equal(afterRelease.entitlements.effectiveRemainingTokens, 500);
  assert.equal(afterRelease.entitlements.canSendMessage, true);
});

// --- Stage 3, 7, 8: End-to-End HTTP API & Frontend Session Composable ---

test('Session API endpoints and /api/companion/respond enforce entitlements, reject untrusted mutations, and sync useSessionEntitlements', async () => {
  let providerShouldFail = false;
  let providerReturnUsage = true;

  const stubProvider = new StubAIProvider(async () => {
    if (providerShouldFail) {
      throw new BackendApiError('PROVIDER_ERROR', 'Simulated upstream failure', 502, true);
    }
    return {
      model: 'stub-model',
      response: {
        message: 'Hello from stub!',
        conversationalIntent: { type: 'greeting' },
      },
      usage: providerReturnUsage
        ? {
            provider: 'cloudflare',
            model: 'stub-model',
            inputTokens: 300,
            outputTokens: 100,
            totalTokens: 400,
          }
        : undefined,
    };
  });

  const { baseUrl, close } = await createTestServer(stubProvider);
  const sessionId = 'sess_http_e2e_12345';

  try {
    // 1. Missing session header -> 400 SESSION_REQUIRED
    const missingRes = await fetch(`${baseUrl}${SESSION_API_ROUTES.profile}`);
    assert.equal(missingRes.status, 400);
    const missingBody = (await missingRes.json()) as { error: { code: string } };
    assert.equal(missingBody.error.code, 'SESSION_REQUIRED');

    const missingChatRes = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(makeValidPayload()),
    });
    assert.equal(missingChatRes.status, 400);
    const missingChatBody = (await missingChatRes.json()) as { error: { code: string } };
    assert.equal(missingChatBody.error.code, 'SESSION_REQUIRED');
    assert.equal(stubProvider.calls, 0);

    // 2. Reject client-supplied entitlement fields on PATCH /api/session/profile & POST /api/companion/respond
    const badPatch = await fetch(`${baseUrl}${SESSION_API_ROUTES.profile}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        [SESSION_ID_HEADER]: sessionId,
      },
      body: JSON.stringify({ displayName: 'Alex', subscriptionPlan: 'max' }),
    });
    assert.equal(badPatch.status, 400);

    const badChatOverride = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [SESSION_ID_HEADER]: sessionId,
      },
      body: JSON.stringify({ ...makeValidPayload(), tokenQuota: 9_999_999 }),
    });
    assert.equal(badChatOverride.status, 400);
    assert.equal(stubProvider.calls, 0);

    // 3. Frontend composable initializes against backend
    const storage = new MemoryStorage();
    resetClientSessionIdForTesting();
    const generatedId = getOrCreateClientSessionId(storage);
    assert.equal(getOrCreateClientSessionId(storage), generatedId);

    const sessionState = useSessionEntitlements({
      baseUrl,
      sessionId,
      storage,
    });
    const initialized = await sessionState.initialize();
    assert.equal(initialized, true);
    assert.equal(sessionState.profile.value?.displayName, 'Guest');
    assert.equal(sessionState.activePlanId.value, 'free');
    assert.equal(sessionState.maxMessageLength.value, 1_024);
    assert.equal(sessionState.remainingPercentage.value, 100);

    // 4. Update display name via composable -> PATCH /api/session/profile
    const updatedName = await sessionState.updateDisplayName('Alex Mercer');
    assert.equal(updatedName, true);
    assert.equal(sessionState.profile.value?.displayName, 'Alex Mercer');

    // 5. Reject message exceeding Free length BEFORE calling provider
    const longMsgRes = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [SESSION_ID_HEADER]: sessionId,
      },
      body: JSON.stringify(makeValidPayload({ userMessage: 'x'.repeat(1_500) })),
    });
    assert.equal(longMsgRes.status, 400);
    const longMsgBody = (await longMsgRes.json()) as { error: { code: string } };
    assert.equal(longMsgBody.error.code, 'MESSAGE_LENGTH_EXCEEDED');
    assert.equal(stubProvider.calls, 0);

    // 6. Successful AI request accounts exact provider tokens and returns updated entitlements
    const okChatRes = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [SESSION_ID_HEADER]: sessionId,
      },
      body: JSON.stringify(makeValidPayload({ requestId: 'req-e2e-1', conversationId: 'conv-a' })),
    });
    assert.equal(okChatRes.status, 200);
    const okChatBody = (await okChatRes.json()) as {
      entitlements: SessionProfileResponse['entitlements'];
      sessionUsage: SessionProfileResponse['usage'];
      requestTokenAccounting: { source: string; totalTokens: number };
    };
    assert.equal(okChatBody.requestTokenAccounting.source, 'provider');
    assert.equal(okChatBody.requestTokenAccounting.totalTokens, 400);
    assert.equal(okChatBody.sessionUsage.totalTokens, 400);
    assert.equal(okChatBody.entitlements.remainingTokens, 24_600);

    // Apply server snapshot immediately on composable
    sessionState.applyServerSnapshot({
      entitlements: okChatBody.entitlements,
      sessionUsage: okChatBody.sessionUsage,
    });
    assert.equal(sessionState.consumedTokens.value, 400);
    assert.equal(sessionState.remainingTokens.value, 24_600);

    // 7. Failed provider request releases reservation and does NOT increment usage
    providerShouldFail = true;
    const failChatRes = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [SESSION_ID_HEADER]: sessionId,
      },
      body: JSON.stringify(makeValidPayload({ requestId: 'req-e2e-fail', conversationId: 'conv-b' })),
    });
    assert.equal(failChatRes.status, 502);
    providerShouldFail = false;

    const usageAfterFailure = await fetch(`${baseUrl}${SESSION_API_ROUTES.usage}`, {
      headers: { [SESSION_ID_HEADER]: sessionId },
    });
    const usageAfterFailureBody = (await usageAfterFailure.json()) as {
      usage: { totalTokens: number; completedRequestsCount: number };
      entitlements: { reservedTokens: number };
    };
    assert.equal(usageAfterFailureBody.usage.totalTokens, 400);
    assert.equal(usageAfterFailureBody.usage.completedRequestsCount, 1);
    assert.equal(usageAfterFailureBody.entitlements.reservedTokens, 0);

    // 8. Missing provider usage metadata uses clearly flagged estimated fallback across another conversation
    providerReturnUsage = false;
    const estChatRes = await fetch(`${baseUrl}/api/companion/respond`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [SESSION_ID_HEADER]: sessionId,
      },
      body: JSON.stringify(makeValidPayload({ requestId: 'req-e2e-est', conversationId: 'conv-b' })),
    });
    assert.equal(estChatRes.status, 200);
    const estChatBody = (await estChatRes.json()) as {
      sessionUsage: { usageSource: string; totalTokens: number; estimatedTokens: number };
      requestTokenAccounting: { source: string; estimatedFallbackReason: string | null };
    };
    assert.equal(estChatBody.requestTokenAccounting.source, 'estimated');
    assert.ok(estChatBody.requestTokenAccounting.estimatedFallbackReason);
    assert.equal(estChatBody.sessionUsage.usageSource, 'mixed');
    assert.ok(estChatBody.sessionUsage.totalTokens > 400);
    assert.ok(estChatBody.sessionUsage.estimatedTokens > 0);

    // 9. Switch plan via composable -> POST /api/session/subscription preserves accumulated usage
    const switched = await sessionState.switchPlan('pro');
    assert.equal(switched, true);
    assert.equal(sessionState.activePlanId.value, 'pro');
    assert.equal(sessionState.maxMessageLength.value, 25_600);
    assert.equal(sessionState.consumedTokens.value, estChatBody.sessionUsage.totalTokens);

    // 10. Network failure never silently falls back to Free or resets usage
    const offlineState = useSessionEntitlements({
      baseUrl: 'http://127.0.0.1:1',
      sessionId: 'sess_offline_check',
      fetchImpl: async () => {
        throw new Error('ECONNREFUSED');
      },
    });
    const okOffline = await offlineState.initialize();
    assert.equal(okOffline, false);
    assert.equal(offlineState.entitlements.value, null);
    assert.equal(offlineState.activePlanId.value, null);
    assert.equal(offlineState.canSendMessage.value, false);
    assert.equal(offlineState.isEntitlementUnavailable.value, true);
  } finally {
    await close();
  }
});

// --- Stage 6 & UI SFC Compilation Verification ---

function stubRouteComponents(routes: RouteRecordRaw[]): RouteRecordRaw[] {
  const EmptyView = defineComponent({ name: 'TestStubView', render: () => null });
  return routes.map((route) => {
    const cloned = { ...route } as RouteRecordRaw;
    if ('component' in cloned && cloned.component) {
      cloned.component = EmptyView;
    }
    if ('children' in cloned && Array.isArray(cloned.children)) {
      cloned.children = stubRouteComponents(cloned.children);
    }
    return cloned;
  });
}

test('Router supports /app/profile navigation and preserves session state across routes', async () => {
  const conversations = useConversations({ persist: false });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: stubRouteComponents(APP_ROUTES),
  });
  await router.push('/app');
  await router.isReady();

  const sidebarState = useSidebarState({ conversations, router });
  await sidebarState.openProfile();
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.profile);
  assert.equal(router.currentRoute.value.fullPath, '/app/profile');
  assert.equal(router.currentRoute.value.meta.layer, 'secondary');
  assert.equal(sidebarState.isProfileRoute.value, true);

  await sidebarState.navigateBack();
  assert.equal(router.currentRoute.value.name, ROUTE_NAMES.navigation);
});

test('All new and updated Vue SFCs compile cleanly with @vue/compiler-sfc', () => {
  const sfcPaths = [
    'src/components/chat/GramyChatInput.vue',
    'src/components/sidebar/SidebarUserProfile.vue',
    'src/components/settings/SubscriptionPlans.vue',
    'src/components/profile/UserProfilePanel.vue',
    'src/views/sidebar/SidebarProfileRouteView.vue',
    'src/components/sidebar/SidebarWorkspace.vue',
    'src/views/sidebar/SidebarSettingsRouteView.vue',
    'src/views/sidebar/SidebarSettingsSurfaceRouteView.vue',
    'src/views/HomeView.vue',
  ];

  for (const relPath of sfcPaths) {
    const absPath = path.resolve(process.cwd(), relPath);
    const source = fs.readFileSync(absPath, 'utf8');
    const { descriptor, errors } = parseSfc(source, { filename: relPath });
    assert.equal(errors.length, 0, `Parse errors in ${relPath}: ${errors.join(', ')}`);

    const compiledScript = compileScript(descriptor, { id: relPath });
    if (descriptor.template) {
      const compiledTemplate = compileTemplate({
        id: relPath,
        filename: relPath,
        source: descriptor.template.content,
        compilerOptions: {
          bindingMetadata: compiledScript.bindings,
        },
      });
      assert.equal(
        compiledTemplate.errors.length,
        0,
        `Template errors in ${relPath}: ${compiledTemplate.errors.join(', ')}`,
      );
    }
  }
});
