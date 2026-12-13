import {
  DEFAULT_CLOUDFLARE_API_MODEL_ID,
  findCatalogModelByApiId,
  migrateLegacyProviderSelection,
  validateModelThinkingLevel,
  type ModelThinkingLevel,
} from '../shared/aiModelCatalog.ts';
import {
  DEFAULT_BACKEND_PROVIDER,
  type BackendProviderId,
} from '../shared/companionApi.ts';

export const DEFAULT_AI_PROVIDER: BackendProviderId = DEFAULT_BACKEND_PROVIDER;
export const DEFAULT_CLOUDFLARE_MODEL = DEFAULT_CLOUDFLARE_API_MODEL_ID;
export const DEFAULT_CLOUDFLARE_WORKERS_AI_MODEL = '@cf/zai-org/glm-4.7-flash';

const SAFE_CLOUDFLARE_SEGMENT_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_CLOUDFLARE_MODEL_PATTERN = /^[a-zA-Z0-9@._:/-]{1,160}$/;

const PLACEHOLDER_SECRETS = new Set([
  '',
  'MY_CLOUDFLARE_API_TOKEN',
  'YOUR_CLOUDFLARE_API_TOKEN',
  'YOUR_CLOUDFLARE_ACCOUNT_ID',
  'YOUR_CLOUDFLARE_GATEWAY_ID',
  'REPLACE_ME',
  'CHANGE_ME',
]);

export interface ServerConfig {
  port: number;
  nodeEnv: string;
  appUrl: string | null;
  aiProvider: BackendProviderId;
  cloudflareAccountId: string | null;
  cloudflareApiToken: string | null;
  cloudflareGatewayId: string | null;
  cloudflareModel: string;
  cloudflareThinkingLevel: ModelThinkingLevel | null;
  cloudflareConfigError: string | null;
  cloudflareWorkersAiModel: string;
  cloudflareWorkersAiConfigError: string | null;
  allowRuntimeProviderSwitch: boolean;
  requestTimeoutMs: number;
}

function normalizeProvider(raw: string | undefined): BackendProviderId {
  return migrateLegacyProviderSelection({ providerId: raw }).providerId;
}

function sanitizeSecret(raw: string | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || PLACEHOLDER_SECRETS.has(trimmed)) {
    return null;
  }
  return trimmed;
}

function isSafeCloudflareModelId(model: string): boolean {
  return (
    SAFE_CLOUDFLARE_MODEL_PATTERN.test(model) &&
    !model.includes('..') &&
    !model.startsWith('/') &&
    !model.endsWith('/')
  );
}

function resolveCloudflareConfig(env: NodeJS.ProcessEnv): {
  accountId: string | null;
  apiToken: string | null;
  gatewayId: string | null;
  model: string;
  thinkingLevel: ModelThinkingLevel | null;
  error: string | null;
  workersAiModel: string;
  workersAiError: string | null;
} {
  const accountId = sanitizeSecret(env.CLOUDFLARE_ACCOUNT_ID);
  const apiToken = sanitizeSecret(env.CLOUDFLARE_API_TOKEN);
  const gatewayId = sanitizeSecret(env.CLOUDFLARE_GATEWAY_ID);

  const rawModel = (env.CLOUDFLARE_MODEL ?? '').trim();
  const migratedModel = rawModel
    ? migrateLegacyProviderSelection({ providerId: 'cloudflare', modelId: rawModel }).apiModelId
    : null;
  const model = migratedModel || rawModel || DEFAULT_CLOUDFLARE_MODEL;
  const rawThinkingLevel = (env.CLOUDFLARE_THINKING_LEVEL ?? '').trim();

  const rawWorkersAiModel = (env.CLOUDFLARE_WORKERS_AI_MODEL ?? '').trim();
  const workersAiModel = rawWorkersAiModel || DEFAULT_CLOUDFLARE_WORKERS_AI_MODEL;

  const gatewayErrors: string[] = [];
  const workersAiErrors: string[] = [];

  if (accountId && !SAFE_CLOUDFLARE_SEGMENT_PATTERN.test(accountId)) {
    const accountErr = 'CLOUDFLARE_ACCOUNT_ID contains unsupported characters.';
    gatewayErrors.push(accountErr);
    workersAiErrors.push(accountErr);
  }
  if (gatewayId && !SAFE_CLOUDFLARE_SEGMENT_PATTERN.test(gatewayId)) {
    gatewayErrors.push('CLOUDFLARE_GATEWAY_ID contains unsupported characters.');
  }
  if (!isSafeCloudflareModelId(model)) {
    gatewayErrors.push(`Configured CLOUDFLARE_MODEL "${rawModel}" contains unsupported characters.`);
  }

  let thinkingLevel: ModelThinkingLevel | null = null;
  if (rawThinkingLevel) {
    const catalogEntry = findCatalogModelByApiId('cloudflare', model);
    if (catalogEntry) {
      const validation = validateModelThinkingLevel(
        catalogEntry.capabilities,
        rawThinkingLevel,
        catalogEntry.apiModelId,
      );
      if (!validation.ok) {
        gatewayErrors.push(`Configured CLOUDFLARE_THINKING_LEVEL: ${validation.error}`);
      } else {
        thinkingLevel = validation.thinkingLevel;
      }
    } else {
      gatewayErrors.push(
        `Configured CLOUDFLARE_THINKING_LEVEL "${rawThinkingLevel}" is not supported for uncatalogued Cloudflare model "${model}".`,
      );
    }
  }

  if (!isSafeCloudflareModelId(workersAiModel)) {
    workersAiErrors.push(
      `Configured CLOUDFLARE_WORKERS_AI_MODEL "${rawWorkersAiModel}" contains unsupported characters.`,
    );
  }

  return {
    accountId,
    apiToken,
    gatewayId,
    model,
    thinkingLevel,
    error: gatewayErrors.length > 0 ? gatewayErrors.join(' ') : null,
    workersAiModel,
    workersAiError: workersAiErrors.length > 0 ? workersAiErrors.join(' ') : null,
  };
}

/**
 * Reads server-side runtime configuration strictly from process.env.
 * Defaults to Cloudflare AI Gateway (`cloudflare`) and never silently falls back to Mock.
 * Never logs or exports private credentials to client bundles or HTTP responses.
 */
export function loadServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const parsedPort = Number(env.PORT ?? 3000);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3000;
  const cloudflare = resolveCloudflareConfig(env);

  const nodeEnv = (env.NODE_ENV ?? 'development').trim();
  const allowRuntimeProviderSwitch =
    nodeEnv !== 'production' || env.ALLOW_RUNTIME_PROVIDER_SWITCH === 'true';

  return {
    port,
    nodeEnv,
    appUrl: env.APP_URL?.trim() || null,
    aiProvider: normalizeProvider(env.AI_PROVIDER),
    cloudflareAccountId: cloudflare.accountId,
    cloudflareApiToken: cloudflare.apiToken,
    cloudflareGatewayId: cloudflare.gatewayId,
    cloudflareModel: cloudflare.model,
    cloudflareThinkingLevel: cloudflare.thinkingLevel,
    cloudflareConfigError: cloudflare.error,
    cloudflareWorkersAiModel: cloudflare.workersAiModel,
    cloudflareWorkersAiConfigError: cloudflare.workersAiError,
    allowRuntimeProviderSwitch,
    requestTimeoutMs: 65_000,
  };
}
