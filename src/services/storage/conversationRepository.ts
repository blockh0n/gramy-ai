import type { ChatMessage, ChatSession } from '@/types/conversation';
import {
  estimateEntryMapBytes,
  GramyCacheManager,
} from './cacheManager';
import { createGramyIndexedDbBackend } from './indexedDb';
import {
  CACHE_METADATA_KEYS,
  CONVERSATION_SCHEMA_VERSION,
  GramyStorageError,
  LEGACY_SESSION_CONVERSATIONS_KEY,
  normalizeStorageError,
  type BrowserStorageManagerLike,
  type CacheClearResult,
  type CacheUsageReport,
  type ConversationIndexEntry,
  type ConversationListResult,
  type ConversationRepository,
  type GramyStorageBackend,
  type IndexStateRecord,
  type PersistedConversationRecord,
  type SessionMigrationResult,
  type SessionMigrationStateRecord,
  type SessionStorageLike,
} from './storageTypes';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Strips non-serializable or transient runtime fields while preserving exact multiline
 * content, whitespace, message IDs, roles, channels, and timestamps.
 */
function sanitizeMessage(raw: unknown): ChatMessage | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  if (
    typeof raw.id !== 'string' ||
    raw.id.trim().length === 0 ||
    (raw.role !== 'user' && raw.role !== 'assistant') ||
    typeof raw.content !== 'string' ||
    !isFiniteTimestamp(raw.createdAt)
  ) {
    return null;
  }

  const channel: 'text' | 'voice' = raw.channel === 'voice' ? 'voice' : 'text';

  return {
    id: raw.id,
    role: raw.role,
    // Preserve exact multiline content, line breaks, and whitespace untouched
    content: raw.content,
    channel,
    createdAt: raw.createdAt,
  };
}

export function computeLastMessageAt(messages: readonly ChatMessage[]): number | null {
  if (messages.length === 0) {
    return null;
  }
  let latest = messages[0].createdAt;
  for (let i = 1; i < messages.length; i += 1) {
    if (messages[i].createdAt > latest) {
      latest = messages[i].createdAt;
    }
  }
  return latest;
}

export function getLatestActivityTimestamp(entry: {
  createdAt: number;
  updatedAt: number;
  lastMessageAt?: number | null;
}): number {
  return Math.max(entry.createdAt, entry.updatedAt, entry.lastMessageAt ?? 0);
}

export function sortIndexEntriesByLatestActivity(
  entries: readonly ConversationIndexEntry[],
): ConversationIndexEntry[] {
  return [...entries].sort((a, b) => {
    const diff = getLatestActivityTimestamp(b) - getLatestActivityTimestamp(a);
    if (diff !== 0) {
      return diff;
    }
    return b.createdAt - a.createdAt;
  });
}

export function toPersistedConversationRecord(session: ChatSession): PersistedConversationRecord {
  const cleanMessages: ChatMessage[] = [];
  for (const msg of session.messages) {
    const sanitized = sanitizeMessage(msg);
    if (sanitized) {
      cleanMessages.push(sanitized);
    }
  }

  const lastMessageAt =
    cleanMessages.length > 0
      ? computeLastMessageAt(cleanMessages)
      : isFiniteTimestamp(session.lastMessageAt)
        ? session.lastMessageAt
        : null;

  const updatedAt = Math.max(session.createdAt, session.updatedAt, lastMessageAt ?? 0);

  return {
    id: String(session.id),
    title: String(session.title),
    createdAt: session.createdAt,
    updatedAt,
    lastMessageAt,
    messages: cleanMessages,
    isTitleManuallyEdited: Boolean(session.isTitleManuallyEdited),
    schemaVersion: CONVERSATION_SCHEMA_VERSION,
  };
}

export function toConversationIndexEntry(
  record: PersistedConversationRecord,
): ConversationIndexEntry {
  return {
    id: record.id,
    title: record.title,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastMessageAt: record.lastMessageAt,
    messageCount: record.messages.length,
    isTitleManuallyEdited: Boolean(record.isTitleManuallyEdited),
    schemaVersion: record.schemaVersion,
  };
}

export function toChatSessionFromRecord(record: PersistedConversationRecord): ChatSession {
  return {
    id: record.id,
    title: record.title,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    lastMessageAt: record.lastMessageAt,
    messageCount: record.messages.length,
    messagesLoaded: true,
    messages: record.messages.map((m) => ({ ...m })),
    isTitleManuallyEdited: Boolean(record.isTitleManuallyEdited),
  };
}

export interface RecordMigrationOutcome {
  ok: true;
  record: PersistedConversationRecord;
  migrated: boolean;
}

export interface RecordMigrationFailure {
  ok: false;
  error: GramyStorageError;
}

/**
 * Validates and migrates a raw persisted conversation record safely.
 * - Schema v0 (legacy unversioned object): safely upgraded to v1.
 * - Schema v1: validated cleanly.
 * - Future incompatible schemaVersion (> v1): fails safely with SCHEMA_INCOMPATIBLE
 *   without deleting or overwriting the record.
 * - Malformed/corrupted record: fails safely with CORRUPTED_RECORD without discarding data.
 */
export function validateAndMigrateConversationRecord(
  raw: unknown,
): RecordMigrationOutcome | RecordMigrationFailure {
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      error: new GramyStorageError(
        'CORRUPTED_RECORD',
        'A stored conversation record has an invalid format.',
        false,
      ),
    };
  }

  const rawVersion = raw.schemaVersion;
  if (rawVersion !== undefined) {
    if (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion) || rawVersion < 0) {
      return {
        ok: false,
        error: new GramyStorageError(
          'CORRUPTED_RECORD',
          'A stored conversation record has an invalid schema version.',
          false,
        ),
      };
    }
    if (rawVersion > CONVERSATION_SCHEMA_VERSION) {
      return {
        ok: false,
        error: new GramyStorageError(
          'SCHEMA_INCOMPATIBLE',
          `Stored conversation schema version ${rawVersion} is newer than supported version ${CONVERSATION_SCHEMA_VERSION}.`,
          false,
        ),
      };
    }
  }

  if (
    typeof raw.id !== 'string' ||
    raw.id.trim().length === 0 ||
    typeof raw.title !== 'string' ||
    !isFiniteTimestamp(raw.createdAt) ||
    !isFiniteTimestamp(raw.updatedAt) ||
    !Array.isArray(raw.messages)
  ) {
    return {
      ok: false,
      error: new GramyStorageError(
        'CORRUPTED_RECORD',
        'A stored conversation record is missing required fields.',
        false,
      ),
    };
  }

  const messages: ChatMessage[] = [];
  for (const rawMsg of raw.messages) {
    const clean = sanitizeMessage(rawMsg);
    if (!clean) {
      return {
        ok: false,
        error: new GramyStorageError(
          'CORRUPTED_RECORD',
          'A stored conversation contains an invalid message entry.',
          false,
        ),
      };
    }
    messages.push(clean);
  }

  const computedLastMsg = computeLastMessageAt(messages);
  const lastMessageAt =
    raw.lastMessageAt === null
      ? computedLastMsg
      : isFiniteTimestamp(raw.lastMessageAt)
        ? Math.max(raw.lastMessageAt, computedLastMsg ?? 0)
        : computedLastMsg;

  const migratedFromLegacy = rawVersion === undefined || rawVersion < CONVERSATION_SCHEMA_VERSION;

  return {
    ok: true,
    migrated: migratedFromLegacy,
    record: {
      id: raw.id,
      title: raw.title,
      createdAt: raw.createdAt,
      updatedAt: Math.max(raw.createdAt, raw.updatedAt, lastMessageAt ?? 0),
      lastMessageAt,
      messages,
      isTitleManuallyEdited: Boolean(raw.isTitleManuallyEdited),
      schemaVersion: CONVERSATION_SCHEMA_VERSION,
    },
  };
}

function isValidIndexEntry(raw: unknown): raw is ConversationIndexEntry {
  if (!isPlainObject(raw)) {
    return false;
  }
  return (
    typeof raw.id === 'string' &&
    raw.id.trim().length > 0 &&
    typeof raw.title === 'string' &&
    isFiniteTimestamp(raw.createdAt) &&
    isFiniteTimestamp(raw.updatedAt) &&
    (raw.lastMessageAt === null || isFiniteTimestamp(raw.lastMessageAt)) &&
    typeof raw.messageCount === 'number' &&
    Number.isInteger(raw.messageCount) &&
    raw.messageCount >= 0 &&
    raw.schemaVersion === CONVERSATION_SCHEMA_VERSION
  );
}

/**
 * Deterministic reconciliation rule between an existing IndexedDB record and a legacy
 * sessionStorage snapshot sharing the same conversation ID.
 *
 * Prefers the more recent and more complete record without blindly overwriting newer
 * persisted messages with older session snapshots.
 */
export function reconcileConversationRecords(
  persisted: PersistedConversationRecord,
  sessionCandidate: PersistedConversationRecord,
): { winner: PersistedConversationRecord; changed: boolean } {
  const persistedActivity = getLatestActivityTimestamp(persisted);
  const sessionActivity = getLatestActivityTimestamp(sessionCandidate);

  // Never let an older session snapshot overwrite newer IndexedDB data
  if (persistedActivity > sessionActivity) {
    return { winner: persisted, changed: false };
  }

  // If session snapshot is strictly newer AND does not lose messages, accept it
  if (sessionActivity > persistedActivity) {
    if (sessionCandidate.messages.length >= persisted.messages.length) {
      return { winner: sessionCandidate, changed: true };
    }
    // Session has newer timestamp (e.g., rename) but fewer messages than persisted:
    // keep the fuller message set while preserving any missing messages deterministically.
    const mergedMessages = mergeMessagesById(persisted.messages, sessionCandidate.messages);
    const mergedLastMsg = computeLastMessageAt(mergedMessages);
    return {
      winner: {
        ...sessionCandidate,
        messages: mergedMessages,
        lastMessageAt: mergedLastMsg,
        updatedAt: Math.max(persisted.updatedAt, sessionCandidate.updatedAt, mergedLastMsg ?? 0),
        schemaVersion: CONVERSATION_SCHEMA_VERSION,
      },
      changed: true,
    };
  }

  // Equal activity timestamp: prefer the more complete message history
  if (sessionCandidate.messages.length > persisted.messages.length) {
    return { winner: sessionCandidate, changed: true };
  }

  return { winner: persisted, changed: false };
}

function mergeMessagesById(
  primary: readonly ChatMessage[],
  secondary: readonly ChatMessage[],
): ChatMessage[] {
  const seen = new Set<string>();
  const combined: ChatMessage[] = [];
  for (const msg of primary) {
    if (!seen.has(msg.id)) {
      seen.add(msg.id);
      combined.push({ ...msg });
    }
  }
  for (const msg of secondary) {
    if (!seen.has(msg.id)) {
      seen.add(msg.id);
      combined.push({ ...msg });
    }
  }
  return combined.sort((a, b) => a.createdAt - b.createdAt);
}

function resolveDefaultSessionStorage(): SessionStorageLike | null {
  try {
    if (typeof window !== 'undefined' && typeof window.sessionStorage !== 'undefined') {
      return window.sessionStorage;
    }
  } catch {
    // Restricted storage environment
  }
  return null;
}

export interface IndexedDbRepositoryOptions {
  backend?: GramyStorageBackend;
  storageManager?: BrowserStorageManagerLike | null;
  sessionStorage?: SessionStorageLike | null;
}

export class IndexedDbConversationRepository implements ConversationRepository {
  private readonly backend: GramyStorageBackend;
  private readonly defaultSessionStorage?: SessionStorageLike | null;
  private readonly cacheManager: GramyCacheManager;
  private initialized = false;

  constructor(options: IndexedDbRepositoryOptions = {}) {
    this.backend = options.backend ?? createGramyIndexedDbBackend();
    this.defaultSessionStorage = options.sessionStorage;
    this.cacheManager = new GramyCacheManager({
      backend: this.backend,
      storageManager: options.storageManager,
      inspectConversationRecords: () => this.inspectConversationRecordsForUsage(),
    });
  }

  isAvailable(): boolean {
    return this.backend.isAvailable();
  }

  async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }
    await this.backend.initialize();
    this.initialized = true;
  }

  invalidateUsageCache(): void {
    this.cacheManager.invalidate();
  }

  close(): void {
    this.backend.close();
    this.initialized = false;
  }

  /**
   * Lists conversations using the lightweight `conversation-index` store without reading
   * full message histories. Automatically rebuilds the index if it is missing, empty while
   * conversation records exist, or contains corrupted entries.
   */
  async getConversationListDetailed(): Promise<ConversationListResult> {
    await this.initialize();

    try {
      const [indexState, rawIndexEntries] = await Promise.all([
        this.backend.cacheMetadata.get<IndexStateRecord>(CACHE_METADATA_KEYS.indexState),
        this.backend.conversationIndex.entries<unknown>(),
      ]);

      const validEntries: ConversationIndexEntry[] = [];
      let needsRebuild = !indexState?.initialized || indexState.schemaVersion !== CONVERSATION_SCHEMA_VERSION;

      for (const [key, value] of rawIndexEntries) {
        if (!isValidIndexEntry(value) || value.id !== key) {
          needsRebuild = true;
          break;
        }
        validEntries.push(value);
      }

      // If index appears empty, quickly check whether conversation keys exist so a missing
      // or cleared index is automatically recovered without loading all messages unnecessarily.
      if (!needsRebuild && validEntries.length === 0) {
        const conversationKeys = await this.backend.conversations.keys();
        if (conversationKeys.length > 0) {
          needsRebuild = true;
        }
      }

      if (needsRebuild) {
        return this.rebuildIndex();
      }

      return {
        entries: sortIndexEntriesByLatestActivity(validEntries),
        rebuiltIndex: false,
        corruptedRecordCount: 0,
        warnings: [],
      };
    } catch (error) {
      throw normalizeStorageError(error, 'READ_FAILED');
    }
  }

  async getConversationList(): Promise<ConversationIndexEntry[]> {
    const result = await this.getConversationListDetailed();
    return result.entries;
  }

  /**
   * Rebuilds the lightweight `conversation-index` store deterministically from persisted
   * conversation records. Corrupted or incompatible records are preserved in place and
   * reported cleanly without corrupting valid conversations.
   */
  async rebuildIndex(): Promise<ConversationListResult> {
    await this.initialize();

    try {
      const rawEntries = await this.backend.conversations.entries<unknown>();
      const validIndexPairs: Array<[string, ConversationIndexEntry]> = [];
      const warnings: GramyStorageError[] = [];
      let corruptedRecordCount = 0;

      for (const [key, rawRecord] of rawEntries) {
        const outcome = validateAndMigrateConversationRecord(rawRecord);
        if (!outcome.ok) {
          corruptedRecordCount += 1;
          warnings.push(outcome.error);
          // Preserve original record untouched in IndexedDB
          continue;
        }

        const record = outcome.record;
        if (record.id !== key) {
          corruptedRecordCount += 1;
          warnings.push(
            new GramyStorageError(
              'CORRUPTED_RECORD',
              'Stored conversation key did not match its record identifier.',
              false,
            ),
          );
          continue;
        }

        if (outcome.migrated) {
          try {
            await this.backend.conversations.set(record.id, record);
          } catch {
            // Keep rebuild proceeding even if upgrading a legacy record in place fails
          }
        }

        validIndexPairs.push([record.id, toConversationIndexEntry(record)]);
      }

      await this.backend.conversationIndex.clear();
      if (validIndexPairs.length > 0) {
        await this.backend.conversationIndex.setMany(validIndexPairs);
      }

      await this.backend.cacheMetadata.set(CACHE_METADATA_KEYS.indexState, {
        initialized: true,
        updatedAt: Date.now(),
        schemaVersion: CONVERSATION_SCHEMA_VERSION,
      } satisfies IndexStateRecord);

      this.cacheManager.invalidate();

      return {
        entries: sortIndexEntriesByLatestActivity(validIndexPairs.map(([, entry]) => entry)),
        rebuiltIndex: true,
        corruptedRecordCount,
        warnings,
      };
    } catch (error) {
      throw normalizeStorageError(error, 'READ_FAILED');
    }
  }

  async getConversation(id: string): Promise<ChatSession | null> {
    await this.initialize();

    try {
      const raw = await this.backend.conversations.get<unknown>(id);
      if (raw === undefined) {
        return null;
      }

      const outcome = validateAndMigrateConversationRecord(raw);
      if (!outcome.ok) {
        // Preserve corrupted or future-schema record untouched and report controlled error
        throw outcome.error;
      }

      if (outcome.migrated) {
        try {
          await this.backend.conversations.set(outcome.record.id, outcome.record);
          await this.backend.conversationIndex.set(
            outcome.record.id,
            toConversationIndexEntry(outcome.record),
          );
        } catch {
          // Return migrated record in memory even if opportunistic upgrade write fails
        }
      }

      return toChatSessionFromRecord(outcome.record);
    } catch (error) {
      throw normalizeStorageError(error, 'READ_FAILED');
    }
  }

  async saveConversation(session: ChatSession): Promise<PersistedConversationRecord> {
    await this.initialize();

    const record = toPersistedConversationRecord(session);
    const indexEntry = toConversationIndexEntry(record);

    try {
      await this.backend.conversations.set(record.id, record);
      await this.backend.conversationIndex.set(record.id, indexEntry);
      await this.backend.cacheMetadata.set(CACHE_METADATA_KEYS.indexState, {
        initialized: true,
        updatedAt: Date.now(),
        schemaVersion: CONVERSATION_SCHEMA_VERSION,
      } satisfies IndexStateRecord);
      this.cacheManager.invalidate();
      return record;
    } catch (error) {
      throw normalizeStorageError(error, 'WRITE_FAILED');
    }
  }

  async deleteConversation(id: string): Promise<void> {
    await this.initialize();

    try {
      await this.backend.conversations.del(id);
      await this.backend.conversationIndex.del(id);
      const activeId = await this.backend.cacheMetadata.get<string>(
        CACHE_METADATA_KEYS.activeConversationId,
      );
      if (activeId === id) {
        await this.backend.cacheMetadata.del(CACHE_METADATA_KEYS.activeConversationId);
      }
      this.cacheManager.invalidate();
    } catch (error) {
      throw normalizeStorageError(error, 'DELETE_FAILED');
    }
  }

  async getActiveConversationId(): Promise<string | null> {
    await this.initialize();

    try {
      const value = await this.backend.cacheMetadata.get<unknown>(
        CACHE_METADATA_KEYS.activeConversationId,
      );
      return typeof value === 'string' && value.trim().length > 0 ? value : null;
    } catch (error) {
      throw normalizeStorageError(error, 'READ_FAILED');
    }
  }

  async setActiveConversationId(id: string | null): Promise<void> {
    await this.initialize();

    try {
      if (!id) {
        await this.backend.cacheMetadata.del(CACHE_METADATA_KEYS.activeConversationId);
      } else {
        await this.backend.cacheMetadata.set(CACHE_METADATA_KEYS.activeConversationId, id);
      }
    } catch (error) {
      throw normalizeStorageError(error, 'WRITE_FAILED');
    }
  }

  /**
   * One-time idempotent migration from legacy `sessionStorage['gramy.conversations.v1']`
   * into IndexedDB.
   *
   * Safety guarantees:
   * - Preserves conversation IDs, titles, timestamps, message IDs, order, and multiline content.
   * - Deterministically reconciles conflicts without overwriting newer IndexedDB records with
   *   older session snapshots.
   * - Removes `gramy.conversations.v1` from sessionStorage ONLY AFTER IndexedDB writes and
   *   completion marker succeed.
   * - Leaves unrelated sessionStorage/localStorage keys (subscription, session ID, settings) untouched.
   */
  async migrateFromSessionStorage(
    storageOverride?: SessionStorageLike | null,
  ): Promise<SessionMigrationResult> {
    await this.initialize();

    const storage =
      storageOverride !== undefined
        ? storageOverride
        : this.defaultSessionStorage !== undefined
          ? this.defaultSessionStorage
          : resolveDefaultSessionStorage();

    if (!storage) {
      return {
        status: 'no-data',
        importedCount: 0,
        mergedCount: 0,
        skippedCount: 0,
        restoredActiveConversationId: null,
      };
    }

    let rawSessionPayload: string | null = null;
    try {
      rawSessionPayload = storage.getItem(LEGACY_SESSION_CONVERSATIONS_KEY);
    } catch {
      rawSessionPayload = null;
    }

    const existingMigration = await this.backend.cacheMetadata.get<SessionMigrationStateRecord>(
      CACHE_METADATA_KEYS.sessionMigration,
    );

    if (!rawSessionPayload) {
      return {
        status: existingMigration?.completed ? 'already-completed' : 'no-data',
        importedCount: 0,
        mergedCount: 0,
        skippedCount: 0,
        restoredActiveConversationId: null,
      };
    }

    let parsedPayload: unknown;
    try {
      parsedPayload = JSON.parse(rawSessionPayload);
    } catch {
      // Unparseable legacy payload: mark safely skipped without throwing fatal error
      return {
        status: 'no-data',
        importedCount: 0,
        mergedCount: 0,
        skippedCount: 0,
        restoredActiveConversationId: null,
      };
    }

    if (!isPlainObject(parsedPayload) || !Array.isArray(parsedPayload.sessions)) {
      return {
        status: 'no-data',
        importedCount: 0,
        mergedCount: 0,
        skippedCount: 0,
        restoredActiveConversationId: null,
      };
    }

    const validatedCandidates: PersistedConversationRecord[] = [];
    let skippedCount = 0;

    for (const rawSession of parsedPayload.sessions) {
      const outcome = validateAndMigrateConversationRecord(rawSession);
      if (outcome.ok) {
        validatedCandidates.push(outcome.record);
      } else {
        skippedCount += 1;
      }
    }

    let importedCount = 0;
    let mergedCount = 0;
    let restoredActiveConversationId: string | null = null;

    try {
      for (const candidate of validatedCandidates) {
        const existingRaw = await this.backend.conversations.get<unknown>(candidate.id);
        if (existingRaw === undefined) {
          await this.backend.conversations.set(candidate.id, candidate);
          await this.backend.conversationIndex.set(
            candidate.id,
            toConversationIndexEntry(candidate),
          );
          importedCount += 1;
          continue;
        }

        const existingOutcome = validateAndMigrateConversationRecord(existingRaw);
        if (!existingOutcome.ok) {
          // Do not overwrite an incompatible or preserved corrupted record blindly
          skippedCount += 1;
          continue;
        }

        const reconciled = reconcileConversationRecords(existingOutcome.record, candidate);
        if (reconciled.changed) {
          await this.backend.conversations.set(reconciled.winner.id, reconciled.winner);
          await this.backend.conversationIndex.set(
            reconciled.winner.id,
            toConversationIndexEntry(reconciled.winner),
          );
          mergedCount += 1;
        } else {
          skippedCount += 1;
        }
      }

      // Restore active conversation ID only if IndexedDB does not already have one
      const currentActiveId = await this.getActiveConversationId();
      const rawSessionActiveId =
        typeof parsedPayload.activeConversationId === 'string'
          ? parsedPayload.activeConversationId
          : null;
      if (
        !currentActiveId &&
        rawSessionActiveId &&
        validatedCandidates.some((c) => c.id === rawSessionActiveId)
      ) {
        await this.setActiveConversationId(rawSessionActiveId);
        restoredActiveConversationId = rawSessionActiveId;
      }

      if (importedCount > 0 || mergedCount > 0) {
        await this.backend.cacheMetadata.set(CACHE_METADATA_KEYS.indexState, {
          initialized: true,
          updatedAt: Date.now(),
          schemaVersion: CONVERSATION_SCHEMA_VERSION,
        } satisfies IndexStateRecord);
      }

      const completionRecord: SessionMigrationStateRecord = {
        completed: true,
        migratedAt: Date.now(),
        importedCount,
        mergedCount,
        skippedCount,
        sourceKey: LEGACY_SESSION_CONVERSATIONS_KEY,
        schemaVersion: CONVERSATION_SCHEMA_VERSION,
      };
      await this.backend.cacheMetadata.set(CACHE_METADATA_KEYS.sessionMigration, completionRecord);
      this.cacheManager.invalidate();
    } catch (error) {
      // Do NOT remove original sessionStorage data on failure so migration can be retried
      const normalized = normalizeStorageError(error, 'MIGRATION_FAILED');
      if (normalized.code === 'QUOTA_EXCEEDED' || normalized.code === 'MIGRATION_FAILED') {
        throw normalized;
      }
      throw new GramyStorageError(
        'MIGRATION_FAILED',
        'Unable to migrate existing session conversations into local storage.',
        true,
        error,
      );
    }

    // Remove legacy sessionStorage conversations ONLY after IndexedDB persistence succeeded
    try {
      storage.removeItem(LEGACY_SESSION_CONVERSATIONS_KEY);
    } catch {
      // Non-fatal if sessionStorage is read-only; migration remains idempotent on retry
    }

    return {
      status: 'migrated',
      importedCount,
      mergedCount,
      skippedCount,
      restoredActiveConversationId,
    };
  }

  getStorageUsage(options?: { forceRefresh?: boolean }): Promise<CacheUsageReport> {
    return this.cacheManager.getStorageUsage(options);
  }

  requestPersistentStorage(): Promise<boolean | null> {
    return this.cacheManager.requestPersistentStorage();
  }

  clearConversationCache(): Promise<CacheClearResult> {
    return this.cacheManager.clearConversationCache();
  }

  clearApplicationCache(): Promise<CacheClearResult> {
    return this.cacheManager.clearApplicationCache();
  }

  clearAllManagedCache(): Promise<CacheClearResult> {
    return this.cacheManager.clearAllManagedCache();
  }

  private async inspectConversationRecordsForUsage(): Promise<{
    conversationCount: number;
    messageCount: number;
    corruptedRecordCount: number;
    conversationStoreBytes: number;
  }> {
    const rawEntries = await this.backend.conversations.entries<unknown>();
    const conversationStoreBytes = estimateEntryMapBytes(rawEntries);
    let conversationCount = 0;
    let messageCount = 0;
    let corruptedRecordCount = 0;

    for (const [, value] of rawEntries) {
      const outcome = validateAndMigrateConversationRecord(value);
      if (outcome.ok) {
        conversationCount += 1;
        messageCount += outcome.record.messages.length;
      } else {
        corruptedRecordCount += 1;
      }
    }

    return {
      conversationCount,
      messageCount,
      corruptedRecordCount,
      conversationStoreBytes,
    };
  }
}

export function createConversationRepository(
  options?: IndexedDbRepositoryOptions,
): ConversationRepository {
  return new IndexedDbConversationRepository(options);
}
