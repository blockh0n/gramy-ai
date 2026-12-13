import type { CompanionApiErrorResponse } from '../../shared/companionApi';
import {
  SESSION_API_ROUTES,
  SESSION_ID_HEADER,
  type SessionEntitlementsResponse,
  type SessionProfileResponse,
  type SessionUsageResponse,
  type SubscriptionPlanId,
} from '../../shared/subscription/subscriptionTypes';
import { isValidSessionId } from '../../shared/subscription/subscriptionUtils';
import type { AIErrorCode } from '@/types/intelligence';

export const SESSION_ID_STORAGE_KEY = 'gramy.session.id.v1';

export type SessionStorageAdapter = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export class SessionApiError extends Error {
  readonly code: AIErrorCode;
  readonly status: number;
  readonly retryable: boolean;

  constructor(code: AIErrorCode, message: string, status: number, retryable = false) {
    super(message);
    this.name = 'SessionApiError';
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

let memoryFallbackSessionId: string | null = null;

function resolveDefaultSessionStorage(): SessionStorageAdapter | null {
  try {
    if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
      return window.sessionStorage;
    }
  } catch {
    // Ignore restricted storage contexts (e.g., private mode / non-browser test runners)
  }
  return null;
}

function generateSessionId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `sess_${crypto.randomUUID()}`;
    }
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      return `sess_${hex}`;
    }
  } catch {
    // Fall through to deterministic-safe random fallback below
  }
  const partA = Math.random().toString(36).slice(2, 12);
  const partB = Date.now().toString(36);
  return `sess_${partB}_${partA}`;
}

/**
 * Retrieves or generates the browser-tab session identifier stored in `sessionStorage`.
 *
 * SECURITY LIMITATION (DEVELOPMENT STAGE):
 * A client-generated session ID is NOT authentication and provides no cryptographic
 * identity guarantee. It is strictly used to scope temporary session entitlements
 * prior to real user authentication and database-backed accounts.
 */
export function getOrCreateClientSessionId(
  storage: SessionStorageAdapter | null = resolveDefaultSessionStorage(),
): string {
  if (storage) {
    try {
      const existing = storage.getItem(SESSION_ID_STORAGE_KEY);
      if (isValidSessionId(existing)) {
        memoryFallbackSessionId = existing.trim();
        return existing.trim();
      }
      const created = generateSessionId();
      storage.setItem(SESSION_ID_STORAGE_KEY, created);
      memoryFallbackSessionId = created;
      return created;
    } catch {
      // Fall back to in-memory tab lifetime ID when storage throws
    }
  }

  if (!memoryFallbackSessionId || !isValidSessionId(memoryFallbackSessionId)) {
    memoryFallbackSessionId = generateSessionId();
  }
  return memoryFallbackSessionId;
}

export function resetClientSessionIdForTesting(): void {
  memoryFallbackSessionId = null;
}

function isJsonResponseContentType(contentType: string | null | undefined): boolean {
  if (!contentType) {
    return false;
  }
  const normalized = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  return normalized === 'application/json' || normalized.endsWith('+json');
}

function isApiErrorEnvelope(value: unknown): value is CompanionApiErrorResponse {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const err = (value as { error?: unknown }).error;
  return (
    typeof err === 'object' &&
    err !== null &&
    typeof (err as { code?: unknown }).code === 'string' &&
    typeof (err as { message?: unknown }).message === 'string'
  );
}

function mapSessionErrorCode(code: string | undefined): AIErrorCode {
  switch (code) {
    case 'SESSION_REQUIRED':
      return 'SESSION_REQUIRED';
    case 'MESSAGE_LENGTH_EXCEEDED':
      return 'MESSAGE_LENGTH_EXCEEDED';
    case 'TOKEN_QUOTA_EXCEEDED':
      return 'TOKEN_QUOTA_EXCEEDED';
    case 'ENTITLEMENT_UNAVAILABLE':
      return 'ENTITLEMENT_UNAVAILABLE';
    case 'INVALID_REQUEST':
      return 'INVALID_REQUEST';
    case 'TIMEOUT':
      return 'TIMEOUT';
    case 'CANCELLED':
      return 'CANCELLED';
    default:
      return 'ENTITLEMENT_UNAVAILABLE';
  }
}

async function performSessionRequest<T>(
  url: string,
  options: {
    method: 'GET' | 'POST' | 'PATCH';
    sessionId: string;
    body?: unknown;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  },
): Promise<T> {
  const fetchFn = options.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    [SESSION_ID_HEADER]: options.sessionId,
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  let response: Response;
  try {
    response = await fetchFn(url, {
      method: options.method,
      headers,
      cache: 'no-store',
      signal: options.signal,
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch {
    throw new SessionApiError(
      'NETWORK_ERROR',
      'Unable to reach the session entitlement service. Please retry.',
      0,
      true,
    );
  }

  const contentType = response.headers.get('content-type') ?? '';
  const rawText = await response.text().catch(() => '');

  if (!isJsonResponseContentType(contentType) || !rawText.trim()) {
    throw new SessionApiError(
      'ENTITLEMENT_UNAVAILABLE',
      `Session API returned an invalid response (HTTP ${response.status}).`,
      response.status,
      true,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText) as unknown;
  } catch {
    throw new SessionApiError(
      'ENTITLEMENT_UNAVAILABLE',
      `Session API returned malformed JSON (HTTP ${response.status}).`,
      response.status,
      true,
    );
  }

  if (!response.ok) {
    if (isApiErrorEnvelope(parsed)) {
      throw new SessionApiError(
        mapSessionErrorCode(parsed.error.code),
        parsed.error.message,
        response.status,
        Boolean(parsed.error.retryable),
      );
    }
    throw new SessionApiError(
      'ENTITLEMENT_UNAVAILABLE',
      `Session API request failed (HTTP ${response.status}).`,
      response.status,
      response.status >= 500,
    );
  }

  return parsed as T;
}

export interface SessionApiClientOptions {
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

function buildUrl(route: string, baseUrl?: string): string {
  if (!baseUrl) {
    return route;
  }
  return `${baseUrl.replace(/\/+$/, '')}${route}`;
}

export async function fetchSessionProfile(
  sessionId: string,
  options: SessionApiClientOptions & { signal?: AbortSignal } = {},
): Promise<SessionProfileResponse> {
  return performSessionRequest<SessionProfileResponse>(
    buildUrl(SESSION_API_ROUTES.profile, options.baseUrl),
    {
      method: 'GET',
      sessionId,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
    },
  );
}

export async function fetchSessionEntitlements(
  sessionId: string,
  options: SessionApiClientOptions & { signal?: AbortSignal } = {},
): Promise<SessionEntitlementsResponse> {
  return performSessionRequest<SessionEntitlementsResponse>(
    buildUrl(SESSION_API_ROUTES.entitlements, options.baseUrl),
    {
      method: 'GET',
      sessionId,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
    },
  );
}

export async function fetchSessionUsage(
  sessionId: string,
  options: SessionApiClientOptions & { signal?: AbortSignal } = {},
): Promise<SessionUsageResponse> {
  return performSessionRequest<SessionUsageResponse>(
    buildUrl(SESSION_API_ROUTES.usage, options.baseUrl),
    {
      method: 'GET',
      sessionId,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
    },
  );
}

export async function patchSessionProfile(
  sessionId: string,
  displayName: string,
  options: SessionApiClientOptions & { signal?: AbortSignal } = {},
): Promise<SessionProfileResponse> {
  return performSessionRequest<SessionProfileResponse>(
    buildUrl(SESSION_API_ROUTES.profile, options.baseUrl),
    {
      method: 'PATCH',
      sessionId,
      body: { displayName },
      signal: options.signal,
      fetchImpl: options.fetchImpl,
    },
  );
}

export async function postSessionSubscription(
  sessionId: string,
  planId: SubscriptionPlanId,
  options: SessionApiClientOptions & { signal?: AbortSignal } = {},
): Promise<SessionProfileResponse> {
  return performSessionRequest<SessionProfileResponse>(
    buildUrl(SESSION_API_ROUTES.subscription, options.baseUrl),
    {
      method: 'POST',
      sessionId,
      body: { planId },
      signal: options.signal,
      fetchImpl: options.fetchImpl,
    },
  );
}
