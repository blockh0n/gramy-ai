import {
  CLOUDFLARE_DIAGNOSTIC_PROBE_MODES,
  REQUEST_LIMITS,
  SUPPORTED_BACKEND_PROVIDERS,
  type BackendProviderId,
  type CloudflareDiagnosticProbeMode,
  type CompanionApiCharacterContext,
  type CompanionApiContextBreakdown,
  type CompanionApiGenerationOptions,
  type CompanionApiMessage,
  type CompanionApiRequestPayload,
} from '../shared/companionApi.ts';
import { isValidSubscriptionPlanId } from '../shared/subscription/subscriptionPlans.ts';
import {
  SUBSCRIPTION_PLAN_IDS,
  type SubscriptionPlanId,
} from '../shared/subscription/subscriptionTypes.ts';
import {
  DISPLAY_NAME_MAX_LENGTH,
  sanitizeProfileDisplayName,
} from '../shared/subscription/subscriptionUtils.ts';
import { BackendApiError } from './errors.ts';
import { normalizeOutgoingMessage } from '../shared/messageText.ts';

const SAFE_ID_PATTERN = /^[a-zA-Z0-9._:-]+$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function reject(message: string): never {
  throw new BackendApiError('INVALID_REQUEST', message, 400, false);
}

function validateId(value: unknown, fieldName: string): string {
  if (typeof value !== 'string') {
    reject(`"${fieldName}" must be a non-empty string.`);
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > REQUEST_LIMITS.maxIdLength) {
    reject(`"${fieldName}" must be between 1 and ${REQUEST_LIMITS.maxIdLength} characters.`);
  }
  if (!SAFE_ID_PATTERN.test(trimmed)) {
    reject(`"${fieldName}" contains unsupported characters.`);
  }
  return trimmed;
}

function validateMessages(rawMessages: unknown): CompanionApiMessage[] {
  if (!Array.isArray(rawMessages)) {
    reject('"messages" must be an array.');
  }
  if (rawMessages.length > REQUEST_LIMITS.maxMessages) {
    reject(`"messages" cannot exceed ${REQUEST_LIMITS.maxMessages} entries.`);
  }

  const sanitized: CompanionApiMessage[] = [];
  for (let i = 0; i < rawMessages.length; i += 1) {
    const item = rawMessages[i];
    if (!isPlainObject(item)) {
      reject(`"messages[${i}]" must be an object.`);
    }
    const role = item.role;
    if (role !== 'user' && role !== 'assistant') {
      reject(`"messages[${i}].role" must be "user" or "assistant".`);
    }
    if (typeof item.content !== 'string') {
      reject(`"messages[${i}].content" must be a string.`);
    }
    const content = normalizeOutgoingMessage(item.content);
    if (!content) {
      reject(`"messages[${i}].content" cannot be empty.`);
    }
    if (content.length > REQUEST_LIMITS.maxMessageLength) {
      reject(
        `"messages[${i}].content" exceeds the ${REQUEST_LIMITS.maxMessageLength} character limit.`,
      );
    }

    let createdAt: number | undefined;
    if (item.createdAt !== undefined) {
      if (typeof item.createdAt !== 'number' || !Number.isFinite(item.createdAt)) {
        reject(`"messages[${i}].createdAt" must be a finite number when provided.`);
      }
      createdAt = item.createdAt;
    }

    sanitized.push({
      role,
      content,
      ...(createdAt !== undefined ? { createdAt } : {}),
    });
  }

  return sanitized;
}

function validateCharacterContext(rawContext: unknown): CompanionApiCharacterContext {
  if (!isPlainObject(rawContext)) {
    reject('"characterContext" must be an object.');
  }

  const serializedSize = Buffer.byteLength(JSON.stringify(rawContext), 'utf8');
  if (serializedSize > REQUEST_LIMITS.maxCharacterContextBytes) {
    reject(
      `"characterContext" exceeds the ${REQUEST_LIMITS.maxCharacterContextBytes} byte limit.`,
    );
  }

  if (typeof rawContext.personality !== 'string' || !rawContext.personality.trim()) {
    reject('"characterContext.personality" must be a non-empty string.');
  }
  if (typeof rawContext.mood !== 'string' || !rawContext.mood.trim()) {
    reject('"characterContext.mood" must be a non-empty string.');
  }

  let state: string | undefined;
  if (rawContext.state !== undefined) {
    if (typeof rawContext.state !== 'string' || rawContext.state.trim().length > 64) {
      reject('"characterContext.state" must be a short string when provided.');
    }
    state = rawContext.state.trim();
  }

  let characterName: string | undefined;
  if (rawContext.characterName !== undefined) {
    if (
      typeof rawContext.characterName !== 'string' ||
      rawContext.characterName.trim().length > 64
    ) {
      reject('"characterContext.characterName" must be a short string when provided.');
    }
    characterName = rawContext.characterName.trim();
  }

  let emotionalContext: Record<string, unknown> | undefined;
  if (rawContext.emotionalContext !== undefined) {
    if (!isPlainObject(rawContext.emotionalContext)) {
      reject('"characterContext.emotionalContext" must be an object when provided.');
    }
    emotionalContext = rawContext.emotionalContext;
  }

  return {
    ...(characterName ? { characterName } : {}),
    personality: rawContext.personality.trim().slice(0, 64),
    mood: rawContext.mood.trim().slice(0, 64),
    ...(state ? { state } : {}),
    ...(emotionalContext ? { emotionalContext } : {}),
  };
}

function validateOptions(rawOptions: unknown): CompanionApiGenerationOptions | undefined {
  if (rawOptions === undefined) {
    return undefined;
  }
  if (!isPlainObject(rawOptions)) {
    reject('"options" must be an object when provided.');
  }

  const validated: CompanionApiGenerationOptions = {};

  if (rawOptions.temperature !== undefined) {
    if (
      typeof rawOptions.temperature !== 'number' ||
      !Number.isFinite(rawOptions.temperature) ||
      rawOptions.temperature < 0 ||
      rawOptions.temperature > 2
    ) {
      reject('"options.temperature" must be a number between 0 and 2.');
    }
    validated.temperature = rawOptions.temperature;
  }

  if (rawOptions.maxOutputTokens !== undefined) {
    if (
      typeof rawOptions.maxOutputTokens !== 'number' ||
      !Number.isFinite(rawOptions.maxOutputTokens) ||
      rawOptions.maxOutputTokens < REQUEST_LIMITS.minOutputTokens ||
      rawOptions.maxOutputTokens > REQUEST_LIMITS.maxOutputTokens
    ) {
      reject(
        `"options.maxOutputTokens" must be between ${REQUEST_LIMITS.minOutputTokens} and ${REQUEST_LIMITS.maxOutputTokens}.`,
      );
    }
    validated.maxOutputTokens = Math.round(rawOptions.maxOutputTokens);
  }

  return validated;
}

function validateContextBreakdown(
  rawBreakdown: unknown,
): CompanionApiContextBreakdown | undefined {
  if (rawBreakdown === undefined) {
    return undefined;
  }
  if (!isPlainObject(rawBreakdown)) {
    reject('"contextBreakdown" must be an object when provided.');
  }

  const fields = [
    'characterIdentityTokens',
    'emotionalContextTokens',
    'currentConversationTokens',
    'userContextTokens',
  ] as const;

  const allowedKeys = new Set<string>(fields);
  for (const key of Object.keys(rawBreakdown)) {
    if (!allowedKeys.has(key)) {
      reject(`Unknown field "${key}" in "contextBreakdown".`);
    }
  }

  const validated: CompanionApiContextBreakdown = {};
  for (const field of fields) {
    const val = rawBreakdown[field];
    if (val === undefined) {
      continue;
    }
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > 2_000_000) {
      reject(`"contextBreakdown.${field}" must be a non-negative finite number.`);
    }
    validated[field] = Math.round(val);
  }

  return validated;
}

/**
 * Validates all incoming Companion API requests as untrusted input.
 * Rejects client-controlled provider/model overrides and enforces strict size & schema limits.
 */
export function validateCompanionRequest(body: unknown): CompanionApiRequestPayload {
  if (!isPlainObject(body)) {
    reject('Request body must be a JSON object.');
  }

  // Never allow callers to pass arbitrary provider/model overrides, credentials, or entitlement claims
  if (
    'provider' in body ||
    'model' in body ||
    'apiKey' in body ||
    'subscriptionPlan' in body ||
    'entitlements' in body ||
    'usage' in body ||
    'tokenQuota' in body
  ) {
    reject(
      'Provider selection, model overrides, credentials, and entitlements are managed exclusively by the server.',
    );
  }

  const requestId = validateId(body.requestId, 'requestId');
  const conversationId = validateId(body.conversationId, 'conversationId');

  if (typeof body.systemPrompt !== 'string' || !body.systemPrompt.trim()) {
    reject('"systemPrompt" must be a non-empty string.');
  }
  const systemPrompt = body.systemPrompt.trim();
  if (systemPrompt.length > REQUEST_LIMITS.maxSystemPromptLength) {
    reject(
      `"systemPrompt" exceeds the ${REQUEST_LIMITS.maxSystemPromptLength} character limit.`,
    );
  }

  if (typeof body.userMessage !== 'string') {
    reject('"userMessage" must be a non-empty string.');
  }
  const userMessage = normalizeOutgoingMessage(body.userMessage);
  if (!userMessage) {
    reject('"userMessage" must be a non-empty string.');
  }
  if (userMessage.length > REQUEST_LIMITS.maxMessageLength) {
    throw new BackendApiError(
      'MESSAGE_LENGTH_EXCEEDED',
      `Message length (${userMessage.length.toLocaleString()} characters) exceeds the maximum allowed message length of ${REQUEST_LIMITS.maxMessageLength.toLocaleString()} characters.`,
      400,
      false,
    );
  }

  const messages = validateMessages(body.messages);
  const characterContext = validateCharacterContext(body.characterContext);
  const options = validateOptions(body.options);
  const contextBreakdown = validateContextBreakdown(body.contextBreakdown);

  return {
    requestId,
    conversationId,
    systemPrompt,
    userMessage,
    messages,
    characterContext,
    ...(options ? { options } : {}),
    ...(contextBreakdown ? { contextBreakdown } : {}),
  };
}

/**
 * Validates POST /api/providers/active payloads.
 * Strictly allows { provider: 'cloudflare' | 'cloudflare-workers-ai' | 'mock', modelId?: string } with no extra fields.
 */
export function validateSetActiveProviderRequest(body: unknown): {
  provider: BackendProviderId;
  modelId?: string;
} {
  if (!isPlainObject(body)) {
    reject('Request body must be a JSON object with a "provider" field.');
  }

  const keys = Object.keys(body);
  const allowedKeys = new Set(['provider', 'modelId']);
  if (!keys.includes('provider') || keys.some((k) => !allowedKeys.has(k))) {
    reject('Request body must contain only "provider" (and optional "modelId").');
  }

  if (typeof body.provider !== 'string') {
    reject('"provider" must be a non-empty string.');
  }

  const normalized = body.provider.trim().toLowerCase();
  if (!(SUPPORTED_BACKEND_PROVIDERS as readonly string[]).includes(normalized)) {
    reject(
      `Unsupported AI provider "${body.provider}". Supported providers: ${SUPPORTED_BACKEND_PROVIDERS.join(', ')}.`,
    );
  }

  let modelId: string | undefined;
  if (body.modelId !== undefined) {
    if (typeof body.modelId !== 'string' || !body.modelId.trim() || body.modelId.trim().length > 160) {
      reject('"modelId" must be a valid non-empty string when provided.');
    }
    modelId = body.modelId.trim();
  }

  return {
    provider: normalized as BackendProviderId,
    ...(modelId ? { modelId } : {}),
  };
}

/**
 * Validates POST /api/providers/model payloads.
 * Strictly allows { modelId: string, provider?: BackendProviderId } with no extra fields.
 */
export function validateSetActiveModelRequest(body: unknown): {
  provider?: BackendProviderId;
  modelId: string;
} {
  if (!isPlainObject(body)) {
    reject('Request body must be a JSON object with a "modelId" field.');
  }

  const keys = Object.keys(body);
  const allowedKeys = new Set(['provider', 'modelId']);
  if (!keys.includes('modelId') || keys.some((k) => !allowedKeys.has(k))) {
    reject('Request body must contain only "modelId" (and optional "provider").');
  }

  if (typeof body.modelId !== 'string' || !body.modelId.trim() || body.modelId.trim().length > 160) {
    reject('"modelId" must be a non-empty string.');
  }

  let provider: BackendProviderId | undefined;
  if (body.provider !== undefined) {
    if (typeof body.provider !== 'string') {
      reject('"provider" must be a valid provider string when provided.');
    }
    const normalizedProvider = body.provider.trim().toLowerCase();
    if (!(SUPPORTED_BACKEND_PROVIDERS as readonly string[]).includes(normalizedProvider)) {
      reject(
        `Unsupported AI provider "${body.provider}". Supported providers: ${SUPPORTED_BACKEND_PROVIDERS.join(', ')}.`,
      );
    }
    provider = normalizedProvider as BackendProviderId;
  }

  return {
    ...(provider ? { provider } : {}),
    modelId: body.modelId.trim(),
  };
}

/**
 * Validates POST /api/providers/cloudflare/diagnostics/test payloads.
 * Strictly allows only { mode: 'minimal' | 'temperature' | 'max_tokens' | 'response_format' | 'parameters' }.
 */
export function validateCloudflareDiagnosticTestRequest(
  body: unknown,
): CloudflareDiagnosticProbeMode {
  if (!isPlainObject(body)) {
    reject('Request body must be a JSON object with a "mode" field.');
  }

  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'mode') {
    reject('Request body must contain only the "mode" field.');
  }

  if (typeof body.mode !== 'string') {
    reject('"mode" must be a non-empty string.');
  }

  const normalized = body.mode.trim().toLowerCase();
  if (!(CLOUDFLARE_DIAGNOSTIC_PROBE_MODES as readonly string[]).includes(normalized)) {
    reject(
      `Unsupported diagnostic mode "${body.mode}". Supported modes: ${CLOUDFLARE_DIAGNOSTIC_PROBE_MODES.join(', ')}.`,
    );
  }

  return normalized as CloudflareDiagnosticProbeMode;
}

/**
 * Validates PATCH /api/session/profile payloads.
 * Strictly allows only { displayName: string } so callers cannot mutate
 * quota, usage, subscriptionPlan, sessionId, or accountStatus.
 */
export function validateUpdateProfileRequest(body: unknown): { displayName: string } {
  if (!isPlainObject(body)) {
    reject('Request body must be a JSON object with a "displayName" field.');
  }

  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'displayName') {
    reject('Request body must contain only the "displayName" field.');
  }

  const sanitized = sanitizeProfileDisplayName(body.displayName);
  if (!sanitized) {
    reject(
      `"displayName" must be a non-empty string up to ${DISPLAY_NAME_MAX_LENGTH} characters.`,
    );
  }

  return { displayName: sanitized };
}

/**
 * Validates POST /api/session/subscription payloads.
 * Strictly allows only { planId: 'free' | 'lite' | 'pro' | 'max' }.
 */
export function validateSwitchSubscriptionRequest(body: unknown): { planId: SubscriptionPlanId } {
  if (!isPlainObject(body)) {
    reject('Request body must be a JSON object with a "planId" field.');
  }

  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'planId') {
    reject('Request body must contain only the "planId" field.');
  }

  if (typeof body.planId !== 'string') {
    reject('"planId" must be a non-empty string.');
  }

  const normalized = body.planId.trim().toLowerCase();
  if (!isValidSubscriptionPlanId(normalized)) {
    reject(
      `Unsupported subscription plan "${body.planId}". Supported plans: ${SUBSCRIPTION_PLAN_IDS.join(', ')}.`,
    );
  }

  return { planId: normalized };
}

