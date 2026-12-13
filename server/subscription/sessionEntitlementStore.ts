import {
  DEFAULT_SUBSCRIPTION_PLAN_ID,
  type SessionProfile,
  type SubscriptionPlanId,
  type TokenUsageMetrics,
} from '../../shared/subscription/subscriptionTypes.ts';
import {
  createEmptyTokenUsageMetrics,
  DEFAULT_GUEST_DISPLAY_NAME,
} from '../../shared/subscription/subscriptionUtils.ts';

/**
 * Active quota reservation tracked per in-flight requestId so concurrent requests
 * cannot exceed remaining quota and retries of the same requestId never double-reserve.
 */
export interface ActiveQuotaReservation {
  requestId: string;
  reservedTokens: number;
  createdAt: string;
}

/**
 * Internal persistence record for a temporary development session.
 * Kept strictly behind the SessionEntitlementStore interface so a future D1
 * database repository can replace InMemorySessionEntitlementStore without
 * modifying EntitlementService business logic.
 */
export interface SessionEntitlementRecord {
  sessionId: string;
  profile: SessionProfile;
  planId: SubscriptionPlanId;
  usage: TokenUsageMetrics;
  activeReservations: Map<string, ActiveQuotaReservation>;
  committedRequestIds: Set<string>;
  updatedAt: string;
}

/**
 * Repository interface separating session storage mechanics from entitlement business logic.
 * Future D1 implementation can implement this contract (or an async equivalent) directly.
 */
export interface SessionEntitlementStore {
  get(sessionId: string): SessionEntitlementRecord | null;
  getOrCreate(sessionId: string): SessionEntitlementRecord;
  save(record: SessionEntitlementRecord): void;
  delete(sessionId: string): boolean;
  has(sessionId: string): boolean;
  size(): number;
}

export interface InMemorySessionStoreOptions {
  /** Maximum number of temporary sessions held in memory to prevent unbounded growth. */
  maxSessions?: number;
  /** Maximum number of committed requestIds remembered per session for retry deduplication. */
  maxCommittedRequestHistory?: number;
  now?: () => Date;
}

const DEFAULT_MAX_SESSIONS = 1_000;
const DEFAULT_MAX_COMMITTED_REQUEST_HISTORY = 250;

/**
 * Development-only in-memory session entitlement store backed by a Map.
 *
 * SECURITY & PERSISTENCE LIMITATION:
 * - State exists strictly in process memory and resets on server restart.
 * - Sessions are keyed by a client-supplied session identifier (`X-Gramy-Session-Id`),
 *   which is NOT secure authentication and MUST NOT be used for production billing.
 * - Contains zero subscription business logic; only CRUD storage and bounded eviction.
 */
export class InMemorySessionEntitlementStore implements SessionEntitlementStore {
  private readonly records = new Map<string, SessionEntitlementRecord>();
  private readonly maxSessions: number;
  private readonly maxCommittedRequestHistory: number;
  private readonly now: () => Date;

  constructor(options: InMemorySessionStoreOptions = {}) {
    this.maxSessions = Math.max(10, options.maxSessions ?? DEFAULT_MAX_SESSIONS);
    this.maxCommittedRequestHistory = Math.max(
      20,
      options.maxCommittedRequestHistory ?? DEFAULT_MAX_COMMITTED_REQUEST_HISTORY,
    );
    this.now = options.now ?? (() => new Date());
  }

  get(sessionId: string): SessionEntitlementRecord | null {
    const existing = this.records.get(sessionId);
    if (!existing) {
      return null;
    }
    // Touch insertion order for LRU eviction of idle sessions
    this.records.delete(sessionId);
    this.records.set(sessionId, existing);
    return existing;
  }

  getOrCreate(sessionId: string): SessionEntitlementRecord {
    const existing = this.get(sessionId);
    if (existing) {
      return existing;
    }

    this.evictIfAtCapacity();

    const nowIso = this.now().toISOString();
    const record: SessionEntitlementRecord = {
      sessionId,
      profile: {
        id: `session-user-${sessionId}`,
        displayName: DEFAULT_GUEST_DISPLAY_NAME,
        username: null,
        avatarUrl: null,
        createdAt: nowIso,
        subscriptionPlan: DEFAULT_SUBSCRIPTION_PLAN_ID,
        sessionId,
        accountStatus: 'guest-session',
      },
      planId: DEFAULT_SUBSCRIPTION_PLAN_ID,
      usage: createEmptyTokenUsageMetrics(nowIso),
      activeReservations: new Map<string, ActiveQuotaReservation>(),
      committedRequestIds: new Set<string>(),
      updatedAt: nowIso,
    };

    this.records.set(sessionId, record);
    return record;
  }

  save(record: SessionEntitlementRecord): void {
    // Cap committedRequestIds history per session to keep memory bounded
    if (record.committedRequestIds.size > this.maxCommittedRequestHistory) {
      const overflow = record.committedRequestIds.size - this.maxCommittedRequestHistory;
      let removed = 0;
      for (const id of record.committedRequestIds) {
        record.committedRequestIds.delete(id);
        removed += 1;
        if (removed >= overflow) {
          break;
        }
      }
    }

    record.updatedAt = this.now().toISOString();
    if (!this.records.has(record.sessionId)) {
      this.evictIfAtCapacity();
    } else {
      this.records.delete(record.sessionId);
    }
    this.records.set(record.sessionId, record);
  }

  delete(sessionId: string): boolean {
    return this.records.delete(sessionId);
  }

  has(sessionId: string): boolean {
    return this.records.has(sessionId);
  }

  size(): number {
    return this.records.size;
  }

  private evictIfAtCapacity(): void {
    if (this.records.size < this.maxSessions) {
      return;
    }
    // Prefer evicting the oldest idle session (no active in-flight reservations)
    for (const [key, candidate] of this.records.entries()) {
      if (candidate.activeReservations.size === 0) {
        this.records.delete(key);
        return;
      }
    }
    // Fallback: evict oldest entry if all sessions have reservations
    const oldestKey = this.records.keys().next().value;
    if (oldestKey !== undefined) {
      this.records.delete(oldestKey);
    }
  }
}
