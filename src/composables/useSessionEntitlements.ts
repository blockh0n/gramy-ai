import { computed, readonly, ref } from 'vue';
import { SUBSCRIPTION_PLAN_CATALOG } from '../../shared/subscription/subscriptionPlans';
import type {
  EffectiveEntitlements,
  SessionProfile,
  SubscriptionPlanDefinition,
  SubscriptionPlanId,
  TokenUsageMetrics,
} from '../../shared/subscription/subscriptionTypes';
import {
  fetchSessionEntitlements,
  fetchSessionProfile,
  getOrCreateClientSessionId,
  patchSessionProfile,
  postSessionSubscription,
  SessionApiError,
  type SessionApiClientOptions,
  type SessionStorageAdapter,
} from '@/services/sessionApi';
import type { AIErrorCode } from '@/types/intelligence';

export interface UseSessionEntitlementsOptions extends SessionApiClientOptions {
  storage?: SessionStorageAdapter | null;
  sessionId?: string;
  onPlanSynced?: (planId: SubscriptionPlanId) => void;
}

export interface EntitlementSnapshotUpdate {
  entitlements?: EffectiveEntitlements | null;
  sessionUsage?: TokenUsageMetrics | null;
}

/**
 * Single frontend state owner for session profile, active development subscription plan,
 * token usage metrics, and effective entitlements.
 *
 * Rules:
 * - Authoritative limits and consumed tokens always come from the backend.
 * - Never fabricates a Free entitlement or resets usage silently on network/server failure.
 * - Updates immediately after plan switches, profile edits, and successful AI responses.
 */
export function useSessionEntitlements(options: UseSessionEntitlementsOptions = {}) {
  const resolvedSessionId =
    options.sessionId ?? getOrCreateClientSessionId(options.storage);
  const sessionId = ref<string>(resolvedSessionId);

  const profile = ref<SessionProfile | null>(null);
  const entitlements = ref<EffectiveEntitlements | null>(null);
  const usage = ref<TokenUsageMetrics | null>(null);
  const availablePlans = ref<readonly SubscriptionPlanDefinition[]>(SUBSCRIPTION_PLAN_CATALOG);

  const isInitialized = ref<boolean>(false);
  const isLoading = ref<boolean>(false);
  const isUpdatingPlan = ref<boolean>(false);
  const isUpdatingProfile = ref<boolean>(false);
  const loadError = ref<string | null>(null);
  const loadErrorCode = ref<AIErrorCode | null>(null);
  const mutationError = ref<string | null>(null);
  const mutationErrorCode = ref<AIErrorCode | null>(null);

  const apiOptions: SessionApiClientOptions = {
    baseUrl: options.baseUrl,
    fetchImpl: options.fetchImpl,
  };

  const activePlanId = computed<SubscriptionPlanId | null>(
    () => entitlements.value?.planId ?? profile.value?.subscriptionPlan ?? null,
  );

  const activePlanName = computed<string | null>(() => entitlements.value?.planName ?? null);

  const activePlanDefinition = computed<SubscriptionPlanDefinition | null>(() => {
    const id = activePlanId.value;
    if (!id) {
      return null;
    }
    return availablePlans.value.find((plan) => plan.id === id) ?? null;
  });

  const tokenQuota = computed<number>(() => entitlements.value?.tokenQuota ?? 0);
  const consumedTokens = computed<number>(() => entitlements.value?.consumedTokens ?? 0);
  const remainingTokens = computed<number>(() => entitlements.value?.remainingTokens ?? 0);
  const effectiveRemainingTokens = computed<number>(
    () => entitlements.value?.effectiveRemainingTokens ?? 0,
  );
  const usagePercentage = computed<number>(() => entitlements.value?.usagePercentage ?? 0);
  const remainingPercentage = computed<number>(() => entitlements.value?.remainingPercentage ?? 0);
  const maxMessageLength = computed<number | null>(
    () => entitlements.value?.maxMessageLength ?? null,
  );
  const isQuotaExceeded = computed<boolean>(() => Boolean(entitlements.value?.isQuotaExceeded));
  const canSendMessage = computed<boolean>(() =>
    entitlements.value ? entitlements.value.canSendMessage : false,
  );
  const isEntitlementUnavailable = computed<boolean>(
    () => !isLoading.value && entitlements.value === null && loadError.value !== null,
  );

  function syncPlanCallback(nextEntitlements: EffectiveEntitlements | null): void {
    if (nextEntitlements) {
      options.onPlanSynced?.(nextEntitlements.planId);
    }
  }

  async function refresh(): Promise<boolean> {
    isLoading.value = true;
    loadError.value = null;
    loadErrorCode.value = null;

    try {
      const [profileResponse, entitlementsResponse] = await Promise.all([
        fetchSessionProfile(sessionId.value, apiOptions),
        fetchSessionEntitlements(sessionId.value, apiOptions),
      ]);

      profile.value = profileResponse.profile;
      entitlements.value = entitlementsResponse.entitlements;
      usage.value = profileResponse.usage;
      if (
        Array.isArray(entitlementsResponse.availablePlans) &&
        entitlementsResponse.availablePlans.length > 0
      ) {
        availablePlans.value = entitlementsResponse.availablePlans;
      }
      isInitialized.value = true;
      syncPlanCallback(entitlements.value);
      return true;
    } catch (error) {
      // Never silently fabricate Free plan or reset existing usage on network/API failure
      if (error instanceof SessionApiError) {
        loadError.value = error.message;
        loadErrorCode.value = error.code;
      } else {
        loadError.value = 'Unable to load session entitlements from the server.';
        loadErrorCode.value = 'ENTITLEMENT_UNAVAILABLE';
      }
      return false;
    } finally {
      isLoading.value = false;
    }
  }

  async function initialize(): Promise<boolean> {
    if (isLoading.value) {
      return isInitialized.value;
    }
    return refresh();
  }

  async function switchPlan(planId: SubscriptionPlanId): Promise<boolean> {
    if (isUpdatingPlan.value) {
      return false;
    }
    isUpdatingPlan.value = true;
    mutationError.value = null;
    mutationErrorCode.value = null;

    try {
      const response = await postSessionSubscription(sessionId.value, planId, apiOptions);
      profile.value = response.profile;
      entitlements.value = response.entitlements;
      usage.value = response.usage;
      loadError.value = null;
      loadErrorCode.value = null;
      isInitialized.value = true;
      syncPlanCallback(response.entitlements);
      return true;
    } catch (error) {
      if (error instanceof SessionApiError) {
        mutationError.value = error.message;
        mutationErrorCode.value = error.code;
      } else {
        mutationError.value = 'Unable to update the development subscription plan.';
        mutationErrorCode.value = 'ENTITLEMENT_UNAVAILABLE';
      }
      return false;
    } finally {
      isUpdatingPlan.value = false;
    }
  }

  async function updateDisplayName(displayName: string): Promise<boolean> {
    if (isUpdatingProfile.value) {
      return false;
    }
    isUpdatingProfile.value = true;
    mutationError.value = null;
    mutationErrorCode.value = null;

    try {
      const response = await patchSessionProfile(sessionId.value, displayName, apiOptions);
      profile.value = response.profile;
      entitlements.value = response.entitlements;
      usage.value = response.usage;
      loadError.value = null;
      loadErrorCode.value = null;
      isInitialized.value = true;
      syncPlanCallback(response.entitlements);
      return true;
    } catch (error) {
      if (error instanceof SessionApiError) {
        mutationError.value = error.message;
        mutationErrorCode.value = error.code;
      } else {
        mutationError.value = 'Unable to update your display name.';
        mutationErrorCode.value = 'INVALID_REQUEST';
      }
      return false;
    } finally {
      isUpdatingProfile.value = false;
    }
  }

  function applyServerSnapshot(snapshot: EntitlementSnapshotUpdate): void {
    if (snapshot.entitlements) {
      entitlements.value = snapshot.entitlements;
      if (profile.value && profile.value.subscriptionPlan !== snapshot.entitlements.planId) {
        profile.value = {
          ...profile.value,
          subscriptionPlan: snapshot.entitlements.planId,
        };
      }
      loadError.value = null;
      loadErrorCode.value = null;
      isInitialized.value = true;
      syncPlanCallback(snapshot.entitlements);
    }
    if (snapshot.sessionUsage) {
      usage.value = snapshot.sessionUsage;
    }
  }

  function clearMutationError(): void {
    mutationError.value = null;
    mutationErrorCode.value = null;
  }

  return {
    sessionId: readonly(sessionId),
    profile: readonly(profile),
    entitlements: readonly(entitlements),
    usage: readonly(usage),
    availablePlans: readonly(availablePlans),
    activePlanId,
    activePlanName,
    activePlanDefinition,
    tokenQuota,
    consumedTokens,
    remainingTokens,
    effectiveRemainingTokens,
    usagePercentage,
    remainingPercentage,
    maxMessageLength,
    isQuotaExceeded,
    canSendMessage,
    isEntitlementUnavailable,
    isInitialized: readonly(isInitialized),
    isLoading: readonly(isLoading),
    isUpdatingPlan: readonly(isUpdatingPlan),
    isUpdatingProfile: readonly(isUpdatingProfile),
    loadError: readonly(loadError),
    loadErrorCode: readonly(loadErrorCode),
    mutationError: readonly(mutationError),
    mutationErrorCode: readonly(mutationErrorCode),
    initialize,
    refresh,
    switchPlan,
    updateDisplayName,
    applyServerSnapshot,
    clearMutationError,
  };
}

export type SessionEntitlementsController = ReturnType<typeof useSessionEntitlements>;
