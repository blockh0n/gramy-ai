import type { CompanionApiRequestPayload } from '../../shared/companionApi.ts';
import {
  getAllSubscriptionPlans,
  getSubscriptionPlanById,
  isValidSubscriptionPlanId,
} from '../../shared/subscription/subscriptionPlans.ts';
import type {
  EffectiveEntitlements,
  RequestTokenAccounting,
  SessionEntitlementsResponse,
  SessionProfile,
  SessionProfileResponse,
  SessionUsageResponse,
  SubscriptionPlanId,
  TokenUsageMetrics,
} from '../../shared/subscription/subscriptionTypes.ts';
import {
  computeEffectiveEntitlements,
  DISPLAY_NAME_MAX_LENGTH,
  isValidSessionId,
  safeAddNonNegativeIntegers,
  sanitizeProfileDisplayName,
  validateMessageLengthForLimit,
} from '../../shared/subscription/subscriptionUtils.ts';
import { BackendApiError } from '../errors.ts';
import type {
  SessionEntitlementRecord,
  SessionEntitlementStore,
} from './sessionEntitlementStore.ts';
import { UsageService } from './usageService.ts';

export interface QuotaReservationHandle {
  sessionId: string;
  requestId: string;
  planId: SubscriptionPlanId;
  reservedTokens: number;
  entitlementsBeforeRequest: EffectiveEntitlements;
}

export interface CommitUsageResult {
  committed: boolean;
  entitlements: EffectiveEntitlements;
  usage: TokenUsageMetrics;
}

/**
 * EntitlementService
 *
 * Authoritative server-side owner of:
 * - Session profile retrieval and allowed mutations (displayName only)
 * - Subscription plan selection (development session plans)
 * - Effective entitlement calculations
 * - Pre-generation validation (session, plan, message length, remaining quota)
 * - Concurrency-safe token reservation, reconciliation, and cancellation release
 *
 * Storage is abstracted behind SessionEntitlementStore so future database/D1
 * persistence can replace the in-memory Map without changing any domain logic.
 */
export class EntitlementService {
  private readonly store: SessionEntitlementStore;
  private readonly usageService: UsageService;
  private readonly now: () => Date;

  constructor(
    store: SessionEntitlementStore,
    usageService: UsageService = new UsageService(),
    now: () => Date = () => new Date(),
  ) {
    this.store = store;
    this.usageService = usageService;
    this.now = now;
  }

  getUsageService(): UsageService {
    return this.usageService;
  }

  validateSessionId(rawSessionId: unknown): string {
    if (!isValidSessionId(rawSessionId)) {
      throw new BackendApiError(
        'SESSION_REQUIRED',
        'A valid session identifier is required to access entitlements and send messages.',
        400,
        false,
      );
    }
    return rawSessionId.trim();
  }

  private getTotalReservedTokens(record: SessionEntitlementRecord): number {
    let total = 0;
    for (const reservation of record.activeReservations.values()) {
      total = safeAddNonNegativeIntegers(total, reservation.reservedTokens);
    }
    return total;
  }

  private cloneProfile(profile: SessionProfile): SessionProfile {
    return { ...profile };
  }

  private cloneUsage(usage: TokenUsageMetrics): TokenUsageMetrics {
    return { ...usage };
  }

  private buildEffectiveEntitlements(record: SessionEntitlementRecord): EffectiveEntitlements {
    const totalReserved = this.getTotalReservedTokens(record);
    return computeEffectiveEntitlements(record.planId, record.usage, totalReserved);
  }

  private getOrCreateRecord(rawSessionId: unknown): SessionEntitlementRecord {
    const sessionId = this.validateSessionId(rawSessionId);
    try {
      return this.store.getOrCreate(sessionId);
    } catch {
      throw new BackendApiError(
        'ENTITLEMENT_UNAVAILABLE',
        'Entitlement state is currently unavailable. Please retry.',
        503,
        true,
      );
    }
  }

  getProfile(rawSessionId: unknown): SessionProfileResponse {
    const record = this.getOrCreateRecord(rawSessionId);
    return {
      profile: this.cloneProfile(record.profile),
      entitlements: this.buildEffectiveEntitlements(record),
      usage: this.cloneUsage(record.usage),
    };
  }

  getEntitlements(rawSessionId: unknown): SessionEntitlementsResponse {
    const record = this.getOrCreateRecord(rawSessionId);
    return {
      entitlements: this.buildEffectiveEntitlements(record),
      availablePlans: getAllSubscriptionPlans(),
    };
  }

  getUsage(rawSessionId: unknown): SessionUsageResponse {
    const record = this.getOrCreateRecord(rawSessionId);
    return {
      usage: this.cloneUsage(record.usage),
      entitlements: this.buildEffectiveEntitlements(record),
    };
  }

  updateProfile(rawSessionId: unknown, rawDisplayName: unknown): SessionProfileResponse {
    const record = this.getOrCreateRecord(rawSessionId);
    const sanitized = sanitizeProfileDisplayName(rawDisplayName);
    if (!sanitized) {
      throw new BackendApiError(
        'INVALID_REQUEST',
        `Display name must be a non-empty string up to ${DISPLAY_NAME_MAX_LENGTH} characters.`,
        400,
        false,
      );
    }

    record.profile = {
      ...record.profile,
      displayName: sanitized,
    };
    this.store.save(record);

    return {
      profile: this.cloneProfile(record.profile),
      entitlements: this.buildEffectiveEntitlements(record),
      usage: this.cloneUsage(record.usage),
    };
  }

  /**
   * Switches the active development session plan immediately without resetting or
   * altering consumed usage. If existing usage exceeds the newly selected plan's quota,
   * further requests are blocked until a higher plan is selected.
   */
  switchPlan(rawSessionId: unknown, rawPlanId: unknown): SessionProfileResponse {
    const record = this.getOrCreateRecord(rawSessionId);
    if (!isValidSubscriptionPlanId(rawPlanId)) {
      throw new BackendApiError(
        'INVALID_REQUEST',
        'Unsupported subscription plan identifier.',
        400,
        false,
      );
    }

    record.planId = rawPlanId;
    record.profile = {
      ...record.profile,
      subscriptionPlan: rawPlanId,
    };
    this.store.save(record);

    return {
      profile: this.cloneProfile(record.profile),
      entitlements: this.buildEffectiveEntitlements(record),
      usage: this.cloneUsage(record.usage),
    };
  }

  /**
   * Authorizes a companion generation request and atomically reserves a conservative
   * token budget before any AI provider is invoked.
   *
   * Validation order:
   * 1. Valid session identifier (`SESSION_REQUIRED`)
   * 2. Existing or initialized entitlement record (`ENTITLEMENT_UNAVAILABLE` on store failure)
   * 3. Active plan lookup
   * 4. Message length vs plan maxMessageLength (`MESSAGE_LENGTH_EXCEEDED`)
   * 5. Remaining token quota accounting for active in-flight reservations (`TOKEN_QUOTA_EXCEEDED`)
   * 6. Atomic reservation deduplicated per requestId
   */
  authorizeAndReserveRequest(
    rawSessionId: unknown,
    payload: CompanionApiRequestPayload,
  ): QuotaReservationHandle {
    const record = this.getOrCreateRecord(rawSessionId);
    const plan = getSubscriptionPlanById(record.planId);

    // Enforce plan-based maximum message length before invoking any provider
    const lengthCheck = validateMessageLengthForLimit(
      payload.userMessage,
      plan.maxMessageLength,
    );
    if (!lengthCheck.valid) {
      throw new BackendApiError(
        'MESSAGE_LENGTH_EXCEEDED',
        `Message length (${lengthCheck.length.toLocaleString()} characters) exceeds the ${plan.name} plan limit of ${lengthCheck.maxLength.toLocaleString()} characters.`,
        400,
        false,
      );
    }

    // Deduplicate reservation if the exact same requestId is already reserved
    const existingReservation = record.activeReservations.get(payload.requestId);
    if (existingReservation) {
      return {
        sessionId: record.sessionId,
        requestId: payload.requestId,
        planId: record.planId,
        reservedTokens: existingReservation.reservedTokens,
        entitlementsBeforeRequest: this.buildEffectiveEntitlements(record),
      };
    }

    const entitlements = this.buildEffectiveEntitlements(record);
    if (entitlements.isQuotaExceeded || entitlements.effectiveRemainingTokens <= 0) {
      throw new BackendApiError(
        'TOKEN_QUOTA_EXCEEDED',
        `The ${plan.name} plan session token quota has been reached. Switch to a higher development plan to continue.`,
        429,
        false,
      );
    }

    const estimate = this.usageService.estimateReservation(payload);

    // Reject if even the estimated prompt input cannot fit inside the remaining available quota
    if (estimate.estimatedInputTokens > entitlements.effectiveRemainingTokens) {
      throw new BackendApiError(
        'TOKEN_QUOTA_EXCEEDED',
        `Insufficient remaining token quota on the ${plan.name} plan for this request.`,
        429,
        false,
      );
    }

    // Reserve conservative input + bounded output capped to remaining available tokens so
    // concurrent requests cannot bypass remaining quota while avoiding unfair rejection near the limit.
    const tokensToReserve = Math.min(
      entitlements.effectiveRemainingTokens,
      estimate.recommendedReservationTokens,
    );

    record.activeReservations.set(payload.requestId, {
      requestId: payload.requestId,
      reservedTokens: tokensToReserve,
      createdAt: this.now().toISOString(),
    });
    this.store.save(record);

    return {
      sessionId: record.sessionId,
      requestId: payload.requestId,
      planId: record.planId,
      reservedTokens: tokensToReserve,
      entitlementsBeforeRequest: entitlements,
    };
  }

  /**
   * Releases an active reservation and commits final normalized usage exactly once
   * per completed requestId. Duplicate commits for the same requestId are ignored safely.
   */
  commitReservation(
    sessionId: string,
    requestId: string,
    accounting: RequestTokenAccounting,
  ): CommitUsageResult {
    const record = this.getOrCreateRecord(sessionId);
    record.activeReservations.delete(requestId);

    if (record.committedRequestIds.has(requestId)) {
      this.store.save(record);
      return {
        committed: false,
        entitlements: this.buildEffectiveEntitlements(record),
        usage: this.cloneUsage(record.usage),
      };
    }

    const nowIso = this.now().toISOString();
    record.usage = this.usageService.applyCompletedRequestUsage(record.usage, accounting, nowIso);
    record.committedRequestIds.add(requestId);
    this.store.save(record);

    return {
      committed: true,
      entitlements: this.buildEffectiveEntitlements(record),
      usage: this.cloneUsage(record.usage),
    };
  }

  /**
   * Releases an active reservation without committing usage (used on failure,
   * timeout, rejection, or cancellation).
   */
  releaseReservation(sessionId: string, requestId: string): void {
    const record = this.store.get(sessionId);
    if (!record) {
      return;
    }
    if (record.activeReservations.delete(requestId)) {
      this.store.save(record);
    }
  }
}
