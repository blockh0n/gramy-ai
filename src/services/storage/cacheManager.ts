import {
  CACHE_METADATA_KEYS,
  CONVERSATION_SCHEMA_VERSION,
  normalizeStorageError,
  type BrowserStorageEstimate,
  type BrowserStorageManagerLike,
  type CacheClearResult,
  type CacheUsageReport,
  type CacheUsageSnapshotMetadata,
  type GramyStorageBackend,
} from './storageTypes';

const utf8Encoder = new TextEncoder();

/**
 * Estimates serialized UTF-8 byte size for application-managed records consistently.
 * Always treated as an approximation rather than exact IndexedDB on-disk allocation.
 */
export function estimateSerializedBytes(value: unknown): number {
  try {
    const serialized = JSON.stringify(value);
    if (serialized === undefined) {
      return 0;
    }
    return utf8Encoder.encode(serialized).byteLength;
  } catch {
    return 0;
  }
}

export function estimateEntryMapBytes(entries: Array<[string, unknown]>): number {
  let total = 0;
  for (const [key, value] of entries) {
    total += utf8Encoder.encode(key).byteLength;
    total += estimateSerializedBytes(value);
  }
  return total;
}

function resolveBrowserStorageManager(
  override?: BrowserStorageManagerLike | null,
): BrowserStorageManagerLike | null {
  if (override !== undefined) {
    return override;
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.storage) {
      return navigator.storage as BrowserStorageManagerLike;
    }
  } catch {
    // Ignore restricted environments
  }
  return null;
}

export async function inspectBrowserStorage(
  storageManagerOverride?: BrowserStorageManagerLike | null,
): Promise<BrowserStorageEstimate> {
  const manager = resolveBrowserStorageManager(storageManagerOverride);
  if (!manager) {
    return {
      supported: false,
      usageBytes: null,
      quotaBytes: null,
      usagePercent: null,
      persisted: null,
      persistSupported: false,
    };
  }

  let supported = false;
  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;
  let usagePercent: number | null = null;
  let persisted: boolean | null = null;
  const persistSupported = typeof manager.persist === 'function';

  if (typeof manager.estimate === 'function') {
    try {
      const estimate = await manager.estimate();
      const rawUsage = typeof estimate.usage === 'number' && Number.isFinite(estimate.usage)
        ? Math.max(0, estimate.usage)
        : null;
      const rawQuota = typeof estimate.quota === 'number' && Number.isFinite(estimate.quota)
        ? Math.max(0, estimate.quota)
        : null;

      if (rawUsage !== null || rawQuota !== null) {
        supported = true;
        usageBytes = rawUsage;
        quotaBytes = rawQuota;
        if (rawUsage !== null && rawQuota !== null && rawQuota > 0) {
          usagePercent = Math.min(100, Math.max(0, (rawUsage / rawQuota) * 100));
        }
      }
    } catch {
      // Storage estimate unavailable in this browser context
    }
  }

  if (typeof manager.persisted === 'function') {
    try {
      const result = await manager.persisted();
      if (typeof result === 'boolean') {
        persisted = result;
      }
    } catch {
      persisted = null;
    }
  }

  return {
    supported,
    usageBytes,
    quotaBytes,
    usagePercent,
    persisted,
    persistSupported,
  };
}

export async function requestBrowserPersistentStorage(
  storageManagerOverride?: BrowserStorageManagerLike | null,
): Promise<boolean | null> {
  const manager = resolveBrowserStorageManager(storageManagerOverride);
  if (!manager || typeof manager.persist !== 'function') {
    return null;
  }
  try {
    return await manager.persist();
  } catch {
    return null;
  }
}

export interface GramyCacheManagerOptions {
  backend: GramyStorageBackend;
  storageManager?: BrowserStorageManagerLike | null;
  inspectConversationRecords: () => Promise<{
    conversationCount: number;
    messageCount: number;
    corruptedRecordCount: number;
    conversationStoreBytes: number;
  }>;
}

/**
 * Manages approximate storage usage reporting and scoped cache clearing for Gramy AI's
 * dedicated IndexedDB stores (`gramy-local`).
 *
 * Non-overlapping category allocation:
 * - Conversations: `conversations` store + `conversation-index` store
 * - Application cache: `cache-metadata` store
 *
 * Never touches `localStorage` settings, language/theme preferences, user profile,
 * session entitlements, or unrelated IndexedDB databases.
 */
export class GramyCacheManager {
  private readonly backend: GramyStorageBackend;
  private readonly storageManager?: BrowserStorageManagerLike | null;
  private readonly inspectConversationRecords: GramyCacheManagerOptions['inspectConversationRecords'];
  private cachedReport: CacheUsageReport | null = null;

  constructor(options: GramyCacheManagerOptions) {
    this.backend = options.backend;
    this.storageManager = options.storageManager;
    this.inspectConversationRecords = options.inspectConversationRecords;
  }

  invalidate(): void {
    this.cachedReport = null;
  }

  getCachedReport(): CacheUsageReport | null {
    return this.cachedReport;
  }

  async getStorageUsage(options: { forceRefresh?: boolean } = {}): Promise<CacheUsageReport> {
    if (!options.forceRefresh && this.cachedReport) {
      return this.cachedReport;
    }

    const browserStorage = await inspectBrowserStorage(this.storageManager);
    const inspectedAt = Date.now();

    if (!this.backend.isAvailable()) {
      const unavailableReport: CacheUsageReport = {
        inspectedAt,
        totalManagedEstimatedBytes: 0,
        conversationCount: 0,
        messageCount: 0,
        categories: {
          conversations: {
            id: 'conversations',
            estimatedBytes: 0,
            isEstimate: true,
            conversationCount: 0,
            messageCount: 0,
          },
          applicationCache: {
            id: 'application-cache',
            estimatedBytes: 0,
            isEstimate: true,
            entryCount: 0,
          },
        },
        browserStorage,
        storageAvailable: false,
        corruptedRecordCount: 0,
      };
      this.cachedReport = unavailableReport;
      return unavailableReport;
    }

    try {
      await this.backend.initialize();
      const [convInspection, indexEntries, metadataEntries] = await Promise.all([
        this.inspectConversationRecords(),
        this.backend.conversationIndex.entries<unknown>(),
        this.backend.cacheMetadata.entries<unknown>(),
      ]);

      const indexBytes = estimateEntryMapBytes(indexEntries);
      const conversationsEstimatedBytes = convInspection.conversationStoreBytes + indexBytes;
      const appCacheEstimatedBytes = estimateEntryMapBytes(metadataEntries);
      const totalManagedEstimatedBytes = conversationsEstimatedBytes + appCacheEstimatedBytes;

      const report: CacheUsageReport = {
        inspectedAt,
        totalManagedEstimatedBytes,
        conversationCount: convInspection.conversationCount,
        messageCount: convInspection.messageCount,
        categories: {
          conversations: {
            id: 'conversations',
            estimatedBytes: conversationsEstimatedBytes,
            isEstimate: true,
            conversationCount: convInspection.conversationCount,
            messageCount: convInspection.messageCount,
          },
          applicationCache: {
            id: 'application-cache',
            estimatedBytes: appCacheEstimatedBytes,
            isEstimate: true,
            entryCount: metadataEntries.length,
          },
        },
        browserStorage,
        storageAvailable: true,
        corruptedRecordCount: convInspection.corruptedRecordCount,
      };

      // Best-effort save of lightweight inspection metadata (never fails reporting)
      const snapshotMeta: CacheUsageSnapshotMetadata = {
        inspectedAt,
        totalManagedEstimatedBytes,
        conversationCount: convInspection.conversationCount,
        messageCount: convInspection.messageCount,
        schemaVersion: CONVERSATION_SCHEMA_VERSION,
      };
      try {
        await this.backend.cacheMetadata.set(CACHE_METADATA_KEYS.usageSnapshot, snapshotMeta);
      } catch {
        // Non-fatal if metadata write fails under quota pressure
      }

      this.cachedReport = report;
      return report;
    } catch (error) {
      throw normalizeStorageError(error, 'READ_FAILED');
    }
  }

  async requestPersistentStorage(): Promise<boolean | null> {
    const granted = await requestBrowserPersistentStorage(this.storageManager);
    this.invalidate();
    return granted;
  }

  /**
   * Clears only Gramy AI's conversation records and conversation index, plus the stale
   * active-conversation pointer, without deleting unrelated cache metadata or settings.
   */
  async clearConversationCache(): Promise<CacheClearResult> {
    try {
      await this.backend.initialize();
      const existingConversationKeys = await this.backend.conversations.keys();
      await this.backend.conversations.clear();
      await this.backend.conversationIndex.clear();
      await this.backend.cacheMetadata.del(CACHE_METADATA_KEYS.activeConversationId);
      await this.backend.cacheMetadata.set(CACHE_METADATA_KEYS.indexState, {
        initialized: true,
        updatedAt: Date.now(),
        schemaVersion: CONVERSATION_SCHEMA_VERSION,
      });

      this.invalidate();
      const updatedReport = await this.getStorageUsage({ forceRefresh: true });
      return {
        scope: 'conversations',
        clearedConversations: existingConversationKeys.length,
        clearedCacheEntries: 0,
        updatedReport,
      };
    } catch (error) {
      throw normalizeStorageError(error, 'CLEAR_FAILED');
    }
  }

  /**
   * Clears Gramy AI's managed temporary application cache metadata without removing
   * stored conversations or unrelated application preferences.
   */
  async clearApplicationCache(): Promise<CacheClearResult> {
    try {
      await this.backend.initialize();
      const existingMetaEntries = await this.backend.cacheMetadata.entries<unknown>();
      // Preserve active conversation pointer & session migration completion marker so clearing
      // temporary app cache does not re-trigger legacy session import or lose active chat link.
      const protectedKeys = new Set<string>([
        CACHE_METADATA_KEYS.activeConversationId,
        CACHE_METADATA_KEYS.sessionMigration,
        CACHE_METADATA_KEYS.indexState,
      ]);

      let clearedCount = 0;
      for (const [key] of existingMetaEntries) {
        if (!protectedKeys.has(key)) {
          await this.backend.cacheMetadata.del(key);
          clearedCount += 1;
        }
      }

      this.invalidate();
      const updatedReport = await this.getStorageUsage({ forceRefresh: true });
      return {
        scope: 'application-cache',
        clearedConversations: 0,
        clearedCacheEntries: clearedCount,
        updatedReport,
      };
    } catch (error) {
      throw normalizeStorageError(error, 'CLEAR_FAILED');
    }
  }

  /**
   * Clears all Gramy AI managed IndexedDB stores (`conversations`, `conversation-index`,
   * `cache-metadata`) while leaving localStorage settings, profile, language, appearance,
   * and subscription state completely untouched.
   */
  async clearAllManagedCache(): Promise<CacheClearResult> {
    try {
      await this.backend.initialize();
      const [convKeys, metaKeys] = await Promise.all([
        this.backend.conversations.keys(),
        this.backend.cacheMetadata.keys(),
      ]);

      await this.backend.conversations.clear();
      await this.backend.conversationIndex.clear();
      await this.backend.cacheMetadata.clear();

      // Re-record migration completed marker if needed? Keep clean empty index state so
      // empty DB is recognized cleanly without unnecessary index rebuilds.
      await this.backend.cacheMetadata.set(CACHE_METADATA_KEYS.indexState, {
        initialized: true,
        updatedAt: Date.now(),
        schemaVersion: CONVERSATION_SCHEMA_VERSION,
      });

      this.invalidate();
      const updatedReport = await this.getStorageUsage({ forceRefresh: true });
      return {
        scope: 'all',
        clearedConversations: convKeys.length,
        clearedCacheEntries: metaKeys.length,
        updatedReport,
      };
    } catch (error) {
      throw normalizeStorageError(error, 'CLEAR_FAILED');
    }
  }
}

/**
 * Formats byte quantities cleanly for EN and RU interfaces.
 */
export function formatByteSize(bytes: number | null | undefined, locale: 'en' | 'ru' = 'en'): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return '—';
  }

  const units = locale === 'ru'
    ? (['Б', 'КБ', 'МБ', 'ГБ'] as const)
    : (['B', 'KB', 'MB', 'GB'] as const);

  if (bytes < 1024) {
    return `${Math.round(bytes)} ${units[0]}`;
  }

  let value = bytes;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  const fractionDigits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  try {
    const formatted = new Intl.NumberFormat(locale === 'ru' ? 'ru-RU' : 'en-US', {
      maximumFractionDigits: fractionDigits,
      minimumFractionDigits: unitIndex > 0 && value < 10 ? 1 : 0,
    }).format(value);
    return `${formatted} ${units[unitIndex]}`;
  } catch {
    return `${value.toFixed(fractionDigits)} ${units[unitIndex]}`;
  }
}
