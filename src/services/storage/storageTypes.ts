import type { ChatMessage, ChatSession } from '@/types/conversation';

export const GRAMY_INDEXED_DB_NAME = 'gramy-local';
export const GRAMY_INDEXED_DB_VERSION = 1;

export const GRAMY_STORE_NAMES = {
  conversations: 'conversations',
  conversationIndex: 'conversation-index',
  cacheMetadata: 'cache-metadata',
} as const;

export type GramyStoreName = (typeof GRAMY_STORE_NAMES)[keyof typeof GRAMY_STORE_NAMES];

export const CONVERSATION_SCHEMA_VERSION = 1;
export const LEGACY_SESSION_CONVERSATIONS_KEY = 'gramy.conversations.v1';

export const CACHE_METADATA_KEYS = {
  activeConversationId: 'active-conversation-id',
  sessionMigration: 'session-migration-v1',
  indexState: 'conversation-index-state-v1',
  usageSnapshot: 'cache-usage-snapshot-v1',
} as const;

export type PersistenceStatus = 'idle' | 'saving' | 'saved' | 'error';

export type StorageInitState = 'idle' | 'initializing' | 'ready' | 'unavailable' | 'error';

export type StorageErrorCode =
  | 'INDEXEDDB_UNAVAILABLE'
  | 'INITIALIZATION_FAILED'
  | 'QUOTA_EXCEEDED'
  | 'READ_FAILED'
  | 'WRITE_FAILED'
  | 'DELETE_FAILED'
  | 'CORRUPTED_RECORD'
  | 'MIGRATION_FAILED'
  | 'SCHEMA_INCOMPATIBLE'
  | 'CLEAR_FAILED'
  | 'UNKNOWN_STORAGE_ERROR';

export class GramyStorageError extends Error {
  readonly code: StorageErrorCode;
  readonly retryable: boolean;
  readonly userSafeMessage: string;
  readonly cause?: unknown;

  constructor(
    code: StorageErrorCode,
    userSafeMessage: string,
    retryable = false,
    cause?: unknown,
  ) {
    super(userSafeMessage);
    this.name = 'GramyStorageError';
    this.code = code;
    this.retryable = retryable;
    this.userSafeMessage = userSafeMessage;
    this.cause = cause;
  }
}

export function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const err = error as { name?: unknown; code?: unknown; message?: unknown };
  if (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
    return true;
  }
  if (err.code === 22 || err.code === 1014) {
    return true;
  }
  if (typeof err.message === 'string' && /quota/i.test(err.message)) {
    return true;
  }
  return false;
}

const DEFAULT_ERROR_MESSAGES: Record<StorageErrorCode, string> = {
  INDEXEDDB_UNAVAILABLE: 'Local browser storage is unavailable in this environment.',
  INITIALIZATION_FAILED: 'Unable to open local conversation storage.',
  QUOTA_EXCEEDED: 'Local browser storage quota has been exceeded.',
  READ_FAILED: 'Unable to read conversation data from local storage.',
  WRITE_FAILED: 'Unable to save conversation changes to local storage.',
  DELETE_FAILED: 'Unable to remove conversation data from local storage.',
  CORRUPTED_RECORD: 'One or more locally stored conversation records could not be read.',
  MIGRATION_FAILED: 'Unable to migrate existing session conversations into local storage.',
  SCHEMA_INCOMPATIBLE: 'A stored conversation uses an unsupported storage schema version.',
  CLEAR_FAILED: 'Unable to clear locally cached data.',
  UNKNOWN_STORAGE_ERROR: 'An unexpected local storage error occurred.',
};

const RETRYABLE_ERROR_CODES = new Set<StorageErrorCode>([
  'INITIALIZATION_FAILED',
  'READ_FAILED',
  'WRITE_FAILED',
  'DELETE_FAILED',
  'MIGRATION_FAILED',
  'CLEAR_FAILED',
  'QUOTA_EXCEEDED',
]);

export function normalizeStorageError(
  error: unknown,
  fallbackCode: StorageErrorCode = 'UNKNOWN_STORAGE_ERROR',
): GramyStorageError {
  if (error instanceof GramyStorageError) {
    return error;
  }
  if (isQuotaExceededError(error)) {
    return new GramyStorageError(
      'QUOTA_EXCEEDED',
      DEFAULT_ERROR_MESSAGES.QUOTA_EXCEEDED,
      true,
      error,
    );
  }
  return new GramyStorageError(
    fallbackCode,
    DEFAULT_ERROR_MESSAGES[fallbackCode],
    RETRYABLE_ERROR_CODES.has(fallbackCode),
    error,
  );
}

export interface PersistedConversationRecord {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  lastMessageAt: number | null;
  messages: ChatMessage[];
  isTitleManuallyEdited?: boolean;
  schemaVersion: number;
}

export interface ConversationIndexEntry {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  lastMessageAt: number | null;
  messageCount: number;
  isTitleManuallyEdited?: boolean;
  schemaVersion: number;
}

export interface SessionMigrationStateRecord {
  completed: boolean;
  migratedAt: number;
  importedCount: number;
  mergedCount: number;
  skippedCount: number;
  sourceKey: string;
  schemaVersion: number;
}

export interface SessionMigrationResult {
  status: 'migrated' | 'already-completed' | 'no-data';
  importedCount: number;
  mergedCount: number;
  skippedCount: number;
  restoredActiveConversationId: string | null;
}

export interface IndexStateRecord {
  initialized: boolean;
  updatedAt: number;
  schemaVersion: number;
}

export interface CacheUsageSnapshotMetadata {
  inspectedAt: number;
  totalManagedEstimatedBytes: number;
  conversationCount: number;
  messageCount: number;
  schemaVersion: number;
}

export interface CacheUsageCategorySummary {
  id: 'conversations' | 'application-cache';
  estimatedBytes: number;
  isEstimate: true;
  conversationCount?: number;
  messageCount?: number;
  entryCount?: number;
}

export interface BrowserStorageEstimate {
  supported: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
  usagePercent: number | null;
  persisted: boolean | null;
  persistSupported: boolean;
}

export interface CacheUsageReport {
  inspectedAt: number;
  totalManagedEstimatedBytes: number;
  conversationCount: number;
  messageCount: number;
  categories: {
    conversations: CacheUsageCategorySummary;
    applicationCache: CacheUsageCategorySummary;
  };
  browserStorage: BrowserStorageEstimate;
  storageAvailable: boolean;
  corruptedRecordCount: number;
}

export type CacheClearScope = 'conversations' | 'application-cache' | 'all';

export interface CacheClearResult {
  scope: CacheClearScope;
  clearedConversations: number;
  clearedCacheEntries: number;
  updatedReport: CacheUsageReport;
}

export interface ConversationListResult {
  entries: ConversationIndexEntry[];
  rebuiltIndex: boolean;
  corruptedRecordCount: number;
  warnings: GramyStorageError[];
}

export interface SessionStorageLike {
  getItem: (key: string) => string | null;
  setItem?: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

export interface BrowserStorageManagerLike {
  estimate?: () => Promise<{ usage?: number; quota?: number }>;
  persisted?: () => Promise<boolean>;
  persist?: () => Promise<boolean>;
}

export interface KeyValueStoreAdapter {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  setMany(entries: Array<[string, unknown]>): Promise<void>;
  del(key: string): Promise<void>;
  clear(): Promise<void>;
  keys(): Promise<string[]>;
  values<T = unknown>(): Promise<T[]>;
  entries<T = unknown>(): Promise<Array<[string, T]>>;
}

export interface GramyStorageBackend {
  readonly databaseName: string;
  readonly databaseVersion: number;
  readonly conversations: KeyValueStoreAdapter;
  readonly conversationIndex: KeyValueStoreAdapter;
  readonly cacheMetadata: KeyValueStoreAdapter;
  isAvailable(): boolean;
  initialize(): Promise<void>;
  close(): void;
}

/**
 * Storage-agnostic conversation repository contract.
 * Keeps domain state and Vue composables decoupled from IndexedDB/idb-keyval so a
 * future remote/D1 repository and sync orchestrator can be introduced cleanly.
 */
export interface ConversationRepository {
  initialize(): Promise<void>;
  isAvailable(): boolean;
  getConversationList(): Promise<ConversationIndexEntry[]>;
  getConversationListDetailed(): Promise<ConversationListResult>;
  getConversation(id: string): Promise<ChatSession | null>;
  saveConversation(session: ChatSession): Promise<PersistedConversationRecord>;
  deleteConversation(id: string): Promise<void>;
  getActiveConversationId(): Promise<string | null>;
  setActiveConversationId(id: string | null): Promise<void>;
  rebuildIndex(): Promise<ConversationListResult>;
  migrateFromSessionStorage(storage?: SessionStorageLike | null): Promise<SessionMigrationResult>;
  getStorageUsage(options?: { forceRefresh?: boolean }): Promise<CacheUsageReport>;
  requestPersistentStorage(): Promise<boolean | null>;
  clearConversationCache(): Promise<CacheClearResult>;
  clearApplicationCache(): Promise<CacheClearResult>;
  clearAllManagedCache(): Promise<CacheClearResult>;
  invalidateUsageCache(): void;
  close(): void;
}
