import {
  computed,
  getCurrentInstance,
  onUnmounted,
  readonly,
  ref,
  type ComputedRef,
  type DeepReadonly,
  type Ref,
} from 'vue';
import type {
  ChatMessage,
  ChatSession,
  ConversationEventKind,
  ConversationWorkspaceDiagnostics,
  ConversationWorkspaceEvent,
} from '@/types/conversation';
import {
  formatLocalizedMessageTimestamp,
  formatLocalizedRelativeTimestamp,
  getActiveI18nLocale,
  type AppLocale,
} from '@/i18n';
import { normalizeOutgoingMessage } from '../../shared/messageText';
import {
  createConversationRepository,
  getLatestActivityTimestamp,
} from '@/services/storage/conversationRepository';
import {
  GramyStorageError,
  normalizeStorageError,
  type CacheClearResult,
  type CacheClearScope,
  type CacheUsageReport,
  type ConversationIndexEntry,
  type ConversationRepository,
  type PersistenceStatus,
  type SessionMigrationResult,
  type SessionStorageLike,
  type StorageInitState,
} from '@/services/storage/storageTypes';

export const DEFAULT_CONVERSATION_TITLE = 'New conversation';

const MAX_AUTO_TITLE_LENGTH = 38;
const MAX_RECENT_EVENTS = 16;
const UNDO_WINDOW_MS = 6500;
const DEFAULT_PERSIST_DEBOUNCE_MS = 350;

export interface DeletedConversationSnapshot {
  session: ChatSession;
  wasActive: boolean;
}

export interface ConversationWorkspaceController {
  sessions: DeepReadonly<Ref<ChatSession[]>>;
  sortedSessions: ComputedRef<readonly ChatSession[]>;
  activeConversationId: DeepReadonly<Ref<string | null>>;
  activeConversation: ComputedRef<ChatSession | null>;
  activeMessages: ComputedRef<readonly ChatMessage[]>;
  pendingUndo: DeepReadonly<Ref<DeletedConversationSnapshot | null>>;
  diagnostics: ComputedRef<ConversationWorkspaceDiagnostics>;

  // Persistence & storage status
  persistenceStatus: DeepReadonly<Ref<PersistenceStatus>>;
  storageInitState: DeepReadonly<Ref<StorageInitState>>;
  isInitialized: DeepReadonly<Ref<boolean>>;
  isStorageAvailable: ComputedRef<boolean>;
  loadingConversationId: DeepReadonly<Ref<string | null>>;
  isLoadingActiveConversation: ComputedRef<boolean>;
  lastPersistenceError: DeepReadonly<Ref<GramyStorageError | null>>;
  hasUnsavedChanges: ComputedRef<boolean>;
  lastSavedAt: DeepReadonly<Ref<number | null>>;
  corruptedRecordCount: DeepReadonly<Ref<number>>;
  lastMigrationResult: DeepReadonly<Ref<SessionMigrationResult | null>>;

  // Cache inspection & management state
  cacheUsageReport: DeepReadonly<Ref<CacheUsageReport | null>>;
  isInspectingCache: DeepReadonly<Ref<boolean>>;
  isClearingCache: DeepReadonly<Ref<boolean>>;

  // Core conversation operations
  initialize: () => Promise<boolean>;
  createConversation: (activate?: boolean) => ChatSession;
  ensureActiveConversationId: () => string;
  selectConversation: (conversationId: string) => boolean;
  ensureConversationLoaded: (conversationId: string) => Promise<ChatSession | null>;
  renameConversation: (conversationId: string, rawTitle: string) => boolean;
  deleteConversation: (conversationId: string) => boolean;
  deleteMessage: (conversationId: string, messageId: string) => boolean;
  undoDelete: () => boolean;
  dismissUndo: () => void;
  appendMessageToConversation: (
    conversationId: string,
    role: 'user' | 'assistant',
    content: string,
    channel?: 'text' | 'voice',
  ) => ChatMessage | null;
  getConversationById: (conversationId: string) => ChatSession | null;

  // Persistence lifecycle & cache management operations
  persistConversationNow: (conversationId: string) => Promise<boolean>;
  flushPendingWrites: (conversationId?: string) => Promise<boolean>;
  retryPendingWrites: () => Promise<boolean>;
  dismissPersistenceError: () => void;
  refreshCacheUsage: (forceRefresh?: boolean) => Promise<CacheUsageReport | null>;
  requestPersistentStorage: () => Promise<boolean | null>;
  clearCache: (scope: CacheClearScope) => Promise<CacheClearResult>;
}

/**
 * Generates a concise, readable conversation title from the first user message.
 */
export function generateConversationTitle(rawMessage: string): string {
  const cleaned = rawMessage
    .replace(/\s+/g, ' ')
    .replace(/^["'“”‘’(\s]+|["'“”‘’)\s]+$/g, '')
    .trim();

  if (!cleaned) {
    return DEFAULT_CONVERSATION_TITLE;
  }

  const capitalized = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  if (capitalized.length <= MAX_AUTO_TITLE_LENGTH) {
    return capitalized;
  }

  const slice = capitalized.slice(0, MAX_AUTO_TITLE_LENGTH);
  const lastSpace = slice.lastIndexOf(' ');
  const trimmed = lastSpace >= 14 ? slice.slice(0, lastSpace) : slice.trimEnd();

  return `${trimmed.replace(/[,;:\-–—]+$/, '')}…`;
}

/**
 * Formats conversation activity timestamps into concise locale-aware relative labels.
 */
export function formatRelativeTimestamp(
  timestamp: number,
  nowMs = Date.now(),
  locale: AppLocale = getActiveI18nLocale(),
): string {
  return formatLocalizedRelativeTimestamp(timestamp, locale, undefined, nowMs);
}

/**
 * Subtle locale-aware clock timestamp for individual transcript entries.
 */
export function formatMessageTimestamp(
  timestamp: number,
  locale: AppLocale = getActiveI18nLocale(),
): string {
  return formatLocalizedMessageTimestamp(timestamp, locale);
}

export interface UseConversationsOptions {
  persist?: boolean;
  repository?: ConversationRepository;
  sessionStorage?: SessionStorageLike | null;
  debounceMs?: number;
  autoInitialize?: boolean;
}

function indexEntryToShellSession(entry: ConversationIndexEntry): ChatSession {
  return {
    id: entry.id,
    title: entry.title,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    lastMessageAt: entry.lastMessageAt,
    messageCount: entry.messageCount,
    messagesLoaded: entry.messageCount === 0,
    messages: [],
    isTitleManuallyEdited: Boolean(entry.isTitleManuallyEdited),
  };
}

function mergeMessagesWithoutDuplicates(
  persistedMessages: readonly ChatMessage[],
  inMemoryMessages: readonly ChatMessage[],
): ChatMessage[] {
  if (inMemoryMessages.length === 0) {
    return persistedMessages.map((m) => ({ ...m }));
  }
  const seen = new Set<string>();
  const merged: ChatMessage[] = [];
  for (const msg of persistedMessages) {
    if (!seen.has(msg.id)) {
      seen.add(msg.id);
      merged.push({ ...msg });
    }
  }
  for (const msg of inMemoryMessages) {
    if (!seen.has(msg.id)) {
      seen.add(msg.id);
      merged.push({ ...msg });
    }
  }
  return merged;
}

/**
 * Dedicated owner of multi-conversation state, completely decoupled from
 * Gramy's Mood, Personality, Interaction Tolerance, and Emotional Continuity.
 *
 * Uses IndexedDB (via ConversationRepository + idb-keyval) as the persistent local
 * store while keeping Vue reactive state responsible for active in-memory UI state.
 */
export function useConversations(
  options: UseConversationsOptions = {},
): ConversationWorkspaceController {
  const shouldPersist = options.persist ?? true;
  const debounceMs = Math.max(0, options.debounceMs ?? DEFAULT_PERSIST_DEBOUNCE_MS);
  const repository: ConversationRepository | null = shouldPersist
    ? (options.repository ??
      createConversationRepository({
        sessionStorage: options.sessionStorage,
      }))
    : null;

  const sessions = ref<ChatSession[]>([]);
  const activeConversationId = ref<string | null>(null);
  const pendingUndo = ref<DeletedConversationSnapshot | null>(null);
  const recentEvents = ref<ConversationWorkspaceEvent[]>([]);

  const persistenceStatus = ref<PersistenceStatus>('idle');
  const storageInitState = ref<StorageInitState>(shouldPersist ? 'idle' : 'ready');
  const isInitialized = ref<boolean>(!shouldPersist);
  const loadingConversationId = ref<string | null>(null);
  const lastPersistenceError = ref<GramyStorageError | null>(null);
  const lastSavedAt = ref<number | null>(null);
  const corruptedRecordCount = ref<number>(0);
  const lastMigrationResult = ref<SessionMigrationResult | null>(null);
  const unsavedConversationIds = ref<string[]>([]);

  const cacheUsageReport = ref<CacheUsageReport | null>(null);
  const isInspectingCache = ref<boolean>(false);
  const isClearingCache = ref<boolean>(false);

  let sessionCounter = 0;
  let messageCounter = 0;
  let eventCounter = 0;
  let undoTimer: ReturnType<typeof setTimeout> | null = null;
  let initPromise: Promise<boolean> | null = null;
  let activeWriteCount = 0;

  const debounceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const inflightSaves = new Map<string, Promise<boolean>>();
  const inflightLoads = new Map<string, Promise<ChatSession | null>>();
  const pendingDeletes = new Set<string>();

  const isStorageAvailable = computed<boolean>(
    () =>
      Boolean(repository) &&
      storageInitState.value !== 'unavailable' &&
      storageInitState.value !== 'error' &&
      (repository?.isAvailable() ?? false),
  );

  const isLoadingActiveConversation = computed<boolean>(
    () =>
      loadingConversationId.value !== null &&
      loadingConversationId.value === activeConversationId.value,
  );

  const hasUnsavedChanges = computed<boolean>(() => unsavedConversationIds.value.length > 0);

  function markUnsaved(conversationId: string): void {
    if (!unsavedConversationIds.value.includes(conversationId)) {
      unsavedConversationIds.value = [...unsavedConversationIds.value, conversationId];
    }
  }

  function clearUnsaved(conversationId: string): void {
    if (unsavedConversationIds.value.includes(conversationId)) {
      unsavedConversationIds.value = unsavedConversationIds.value.filter(
        (id) => id !== conversationId,
      );
    }
  }

  function clearDebounceTimer(conversationId: string): void {
    const timer = debounceTimers.get(conversationId);
    if (timer !== undefined) {
      clearTimeout(timer);
      debounceTimers.delete(conversationId);
    }
  }

  function clearAllDebounceTimers(): void {
    for (const timer of debounceTimers.values()) {
      clearTimeout(timer);
    }
    debounceTimers.clear();
  }

  function clearUndoTimer(): void {
    if (undoTimer !== null) {
      clearTimeout(undoTimer);
      undoTimer = null;
    }
  }

  function recordEvent(
    kind: ConversationEventKind,
    conversationId: string,
    detail: string,
  ): void {
    eventCounter += 1;
    const entry: ConversationWorkspaceEvent = {
      id: eventCounter,
      kind,
      conversationId,
      detail,
      timestamp: Date.now(),
    };
    recentEvents.value = [entry, ...recentEvents.value].slice(0, MAX_RECENT_EVENTS);
  }

  function nextSessionId(): string {
    sessionCounter += 1;
    const suffix = Math.random().toString(36).slice(2, 6);
    return `conv-${Date.now().toString(36)}-${sessionCounter}-${suffix}`;
  }

  function nextMessageId(): string {
    messageCounter += 1;
    return `msg-${Date.now().toString(36)}-${messageCounter}-${Math.random().toString(36).slice(2, 5)}`;
  }

  function getConversationById(conversationId: string): ChatSession | null {
    return sessions.value.find((s) => s.id === conversationId) ?? null;
  }

  function setErrorState(error: unknown, fallbackCode: GramyStorageError['code']): GramyStorageError {
    const normalized = normalizeStorageError(error, fallbackCode);
    lastPersistenceError.value = normalized;
    persistenceStatus.value = 'error';
    return normalized;
  }

  function beginWrite(): void {
    activeWriteCount += 1;
    persistenceStatus.value = 'saving';
  }

  function endWrite(succeeded: boolean): void {
    activeWriteCount = Math.max(0, activeWriteCount - 1);
    if (!succeeded) {
      persistenceStatus.value = 'error';
      return;
    }
    if (activeWriteCount === 0) {
      if (unsavedConversationIds.value.length > 0 || pendingDeletes.size > 0) {
        persistenceStatus.value = 'error';
      } else {
        persistenceStatus.value = 'saved';
        lastSavedAt.value = Date.now();
        if (lastPersistenceError.value && lastPersistenceError.value.code !== 'CORRUPTED_RECORD') {
          lastPersistenceError.value = null;
        }
      }
    }
  }

  async function loadConversationMessages(conversationId: string): Promise<ChatSession | null> {
    const existing = getConversationById(conversationId);
    if (!existing) {
      return null;
    }

    if (existing.messagesLoaded !== false) {
      return existing;
    }

    if (!repository || !isStorageAvailable.value) {
      return existing;
    }

    const inflight = inflightLoads.get(conversationId);
    if (inflight) {
      return inflight;
    }

    loadingConversationId.value = conversationId;

    const loadTask = (async (): Promise<ChatSession | null> => {
      try {
        const loaded = await repository.getConversation(conversationId);
        const currentIdx = sessions.value.findIndex((s) => s.id === conversationId);
        if (currentIdx === -1) {
          return null;
        }
        const current = sessions.value[currentIdx];

        if (!loaded) {
          const markedLoaded: ChatSession = {
            ...current,
            messagesLoaded: true,
            messageCount: current.messages.length,
          };
          const next = [...sessions.value];
          next[currentIdx] = markedLoaded;
          sessions.value = next;
          return markedLoaded;
        }

        const mergedMessages = mergeMessagesWithoutDuplicates(loaded.messages, current.messages);
        const latestMessageAt =
          mergedMessages.length > 0
            ? mergedMessages[mergedMessages.length - 1].createdAt
            : loaded.lastMessageAt ?? current.lastMessageAt ?? null;

        const hydratedSession: ChatSession = {
          ...loaded,
          title: current.isTitleManuallyEdited ? current.title : loaded.title,
          isTitleManuallyEdited: current.isTitleManuallyEdited || loaded.isTitleManuallyEdited,
          updatedAt: Math.max(loaded.updatedAt, current.updatedAt, latestMessageAt ?? 0),
          lastMessageAt: latestMessageAt,
          messages: mergedMessages,
          messageCount: mergedMessages.length,
          messagesLoaded: true,
        };

        const next = [...sessions.value];
        next[currentIdx] = hydratedSession;
        sessions.value = next;
        return hydratedSession;
      } catch (error) {
        setErrorState(error, 'READ_FAILED');
        return getConversationById(conversationId);
      } finally {
        inflightLoads.delete(conversationId);
        if (loadingConversationId.value === conversationId) {
          loadingConversationId.value = null;
        }
      }
    })();

    inflightLoads.set(conversationId, loadTask);
    return loadTask;
  }

  async function persistConversationNow(conversationId: string): Promise<boolean> {
    clearDebounceTimer(conversationId);

    if (!shouldPersist || !repository) {
      return true;
    }

    if (!repository.isAvailable() || storageInitState.value === 'unavailable') {
      markUnsaved(conversationId);
      if (!lastPersistenceError.value) {
        setErrorState(
          new GramyStorageError(
            'INDEXEDDB_UNAVAILABLE',
            'Local browser storage is unavailable in this environment.',
            false,
          ),
          'INDEXEDDB_UNAVAILABLE',
        );
      }
      return false;
    }

    if (storageInitState.value === 'error') {
      markUnsaved(conversationId);
      return false;
    }

    const existingInflight = inflightSaves.get(conversationId);
    if (existingInflight) {
      await existingInflight;
    }

    const target = getConversationById(conversationId);
    if (!target) {
      clearUnsaved(conversationId);
      return true;
    }

    const writeTask = (async (): Promise<boolean> => {
      beginWrite();
      try {
        // Guard against overwriting historical messages if a mutation happened before
        // that conversation's messages were hydrated from IndexedDB.
        let sessionToPersist = getConversationById(conversationId);
        if (!sessionToPersist) {
          clearUnsaved(conversationId);
          endWrite(true);
          return true;
        }
        if (sessionToPersist.messagesLoaded === false) {
          await loadConversationMessages(conversationId);
          sessionToPersist = getConversationById(conversationId);
          if (!sessionToPersist) {
            clearUnsaved(conversationId);
            endWrite(true);
            return true;
          }
        }

        await repository.saveConversation(sessionToPersist);
        clearUnsaved(conversationId);
        endWrite(true);
        return true;
      } catch (error) {
        markUnsaved(conversationId);
        setErrorState(error, 'WRITE_FAILED');
        endWrite(false);
        return false;
      } finally {
        inflightSaves.delete(conversationId);
      }
    })();

    inflightSaves.set(conversationId, writeTask);
    return writeTask;
  }

  function scheduleDebouncedSave(conversationId: string): void {
    if (!shouldPersist || !repository) {
      return;
    }
    markUnsaved(conversationId);
    if (!repository.isAvailable() || storageInitState.value === 'unavailable' || storageInitState.value === 'error') {
      return;
    }

    clearDebounceTimer(conversationId);
    if (debounceMs === 0) {
      void persistConversationNow(conversationId);
      return;
    }

    const timer = setTimeout(() => {
      debounceTimers.delete(conversationId);
      void persistConversationNow(conversationId);
    }, debounceMs);
    debounceTimers.set(conversationId, timer);
  }

  async function persistActiveConversationPointer(id: string | null): Promise<void> {
    if (!shouldPersist || !repository || !isStorageAvailable.value) {
      return;
    }
    try {
      await repository.setActiveConversationId(id);
    } catch (error) {
      setErrorState(error, 'WRITE_FAILED');
    }
  }

  async function persistDeletion(conversationId: string): Promise<boolean> {
    clearDebounceTimer(conversationId);
    clearUnsaved(conversationId);

    if (!shouldPersist || !repository) {
      return true;
    }
    if (!isStorageAvailable.value) {
      pendingDeletes.add(conversationId);
      return false;
    }

    beginWrite();
    try {
      await repository.deleteConversation(conversationId);
      pendingDeletes.delete(conversationId);
      endWrite(true);
      return true;
    } catch (error) {
      pendingDeletes.add(conversationId);
      setErrorState(error, 'DELETE_FAILED');
      endWrite(false);
      return false;
    }
  }

  async function flushPendingWrites(conversationId?: string): Promise<boolean> {
    if (!shouldPersist || !repository) {
      return true;
    }

    const targetIds = conversationId
      ? [conversationId].filter(
          (id) => debounceTimers.has(id) || unsavedConversationIds.value.includes(id),
        )
      : Array.from(new Set([...debounceTimers.keys(), ...unsavedConversationIds.value]));

    let allSucceeded = true;

    for (const id of targetIds) {
      const ok = await persistConversationNow(id);
      if (!ok) {
        allSucceeded = false;
      }
    }

    if (!conversationId && pendingDeletes.size > 0) {
      for (const delId of Array.from(pendingDeletes)) {
        const ok = await persistDeletion(delId);
        if (!ok) {
          allSucceeded = false;
        }
      }
    }

    return allSucceeded;
  }

  async function initialize(): Promise<boolean> {
    if (!shouldPersist || !repository) {
      storageInitState.value = 'ready';
      isInitialized.value = true;
      return true;
    }

    if (initPromise) {
      return initPromise;
    }

    storageInitState.value = 'initializing';

    initPromise = (async (): Promise<boolean> => {
      if (!repository.isAvailable()) {
        storageInitState.value = 'unavailable';
        isInitialized.value = true;
        setErrorState(
          new GramyStorageError(
            'INDEXEDDB_UNAVAILABLE',
            'Local browser storage is unavailable in this environment.',
            false,
          ),
          'INDEXEDDB_UNAVAILABLE',
        );
        return false;
      }

      try {
        // 1. Initialize IndexedDB database & stores
        await repository.initialize();

        // 2. One-time idempotent migration from legacy sessionStorage (non-fatal if migration fails)
        try {
          const migrationOutcome = await repository.migrateFromSessionStorage(options.sessionStorage);
          lastMigrationResult.value = migrationOutcome;
        } catch (migrationError) {
          setErrorState(migrationError, 'MIGRATION_FAILED');
        }

        // 3. Load lightweight conversation index (does NOT load all historical messages)
        const listResult = await repository.getConversationListDetailed();
        corruptedRecordCount.value = listResult.corruptedRecordCount;
        if (listResult.warnings.length > 0 && !lastPersistenceError.value) {
          lastPersistenceError.value = listResult.warnings[0];
        }

        // Merge index entries with any conversations created in memory before initialization finished
        const existingInMemory = new Map(sessions.value.map((s) => [s.id, s]));
        const restoredList: ChatSession[] = [];

        for (const entry of listResult.entries) {
          const inMem = existingInMemory.get(entry.id);
          if (inMem) {
            restoredList.push(inMem);
            existingInMemory.delete(entry.id);
          } else {
            restoredList.push(indexEntryToShellSession(entry));
          }
        }

        for (const inMemOnly of existingInMemory.values()) {
          restoredList.push(inMemOnly);
        }

        sessions.value = restoredList;
        sessionCounter = Math.max(sessionCounter, restoredList.length);

        // 4. Restore previously active conversation when possible
        let targetActiveId = activeConversationId.value;
        if (!targetActiveId || !restoredList.some((s) => s.id === targetActiveId)) {
          const persistedActiveId = await repository.getActiveConversationId();
          if (persistedActiveId && restoredList.some((s) => s.id === persistedActiveId)) {
            targetActiveId = persistedActiveId;
          } else if (
            lastMigrationResult.value?.restoredActiveConversationId &&
            restoredList.some((s) => s.id === lastMigrationResult.value?.restoredActiveConversationId)
          ) {
            targetActiveId = lastMigrationResult.value.restoredActiveConversationId;
          }
        }

        storageInitState.value = 'ready';
        isInitialized.value = true;

        // 5. Restore active conversation messages lazily
        if (targetActiveId && restoredList.some((s) => s.id === targetActiveId)) {
          activeConversationId.value = targetActiveId;
          await loadConversationMessages(targetActiveId);
        }

        // Flush any conversations created in memory prior to initialization completing
        if (unsavedConversationIds.value.length > 0) {
          await flushPendingWrites();
        }

        return true;
      } catch (error) {
        const normalized = setErrorState(error, 'INITIALIZATION_FAILED');
        storageInitState.value =
          normalized.code === 'INDEXEDDB_UNAVAILABLE' ? 'unavailable' : 'error';
        isInitialized.value = true;
        return false;
      } finally {
        if (storageInitState.value === 'error') {
          // Allow explicit retry via retryPendingWrites() / initialize()
          initPromise = null;
        }
      }
    })();

    return initPromise;
  }

  function createConversation(activate = true): ChatSession {
    const now = Date.now();
    const session: ChatSession = {
      id: nextSessionId(),
      title: DEFAULT_CONVERSATION_TITLE,
      createdAt: now,
      updatedAt: now,
      lastMessageAt: null,
      messageCount: 0,
      messagesLoaded: true,
      messages: [],
      isTitleManuallyEdited: false,
    };

    sessions.value = [session, ...sessions.value];
    if (activate) {
      const previousId = activeConversationId.value;
      if (previousId && previousId !== session.id) {
        void flushPendingWrites(previousId);
      }
      activeConversationId.value = session.id;
      void persistActiveConversationPointer(session.id);
    }

    recordEvent('created', session.id, session.title);
    scheduleDebouncedSave(session.id);
    return session;
  }

  function ensureActiveConversationId(): string {
    if (activeConversationId.value) {
      const existing = getConversationById(activeConversationId.value);
      if (existing) {
        return existing.id;
      }
    }
    const created = createConversation(true);
    return created.id;
  }

  function selectConversation(conversationId: string): boolean {
    const target = getConversationById(conversationId);
    if (!target) {
      return false;
    }

    const previousId = activeConversationId.value;
    if (previousId && previousId !== target.id) {
      void flushPendingWrites(previousId);
    }

    const changed = previousId !== target.id;
    if (changed) {
      activeConversationId.value = target.id;
      recordEvent('switched', target.id, target.title);
      void persistActiveConversationPointer(target.id);
    }

    if (target.messagesLoaded === false) {
      void loadConversationMessages(target.id);
    }

    return true;
  }

  async function ensureConversationLoaded(conversationId: string): Promise<ChatSession | null> {
    if (!isInitialized.value) {
      await initialize();
    }
    return loadConversationMessages(conversationId);
  }

  function renameConversation(conversationId: string, rawTitle: string): boolean {
    const trimmed = rawTitle.replace(/\s+/g, ' ').trim();
    if (!trimmed) {
      return false;
    }
    const idx = sessions.value.findIndex((s) => s.id === conversationId);
    if (idx === -1) {
      return false;
    }

    const existing = sessions.value[idx];
    const safeTitle = trimmed.slice(0, 64);
    if (existing.title === safeTitle && existing.isTitleManuallyEdited) {
      return true;
    }

    const updated: ChatSession = {
      ...existing,
      title: safeTitle,
      updatedAt: Date.now(),
      isTitleManuallyEdited: true,
    };

    const next = [...sessions.value];
    next[idx] = updated;
    sessions.value = next;

    recordEvent('renamed', updated.id, safeTitle);
    scheduleDebouncedSave(updated.id);
    return true;
  }

  function deleteConversation(conversationId: string): boolean {
    const idx = sessions.value.findIndex((s) => s.id === conversationId);
    if (idx === -1) {
      return false;
    }

    const target = sessions.value[idx];
    const wasActive = activeConversationId.value === target.id;
    const remaining = sessions.value.filter((s) => s.id !== conversationId);
    sessions.value = remaining;

    clearUndoTimer();
    pendingUndo.value = {
      session: {
        ...target,
        messages: [...target.messages],
      },
      wasActive,
    };
    undoTimer = setTimeout(() => {
      undoTimer = null;
      pendingUndo.value = null;
    }, UNDO_WINDOW_MS);

    recordEvent('deleted', target.id, target.title);
    void persistDeletion(target.id);

    if (wasActive) {
      if (remaining.length > 0) {
        const nextMostRecent = [...remaining].sort(
          (a, b) => getLatestActivityTimestamp(b) - getLatestActivityTimestamp(a),
        )[0];
        activeConversationId.value = nextMostRecent.id;
        recordEvent('switched', nextMostRecent.id, `fallback → ${nextMostRecent.title}`);
        void persistActiveConversationPointer(nextMostRecent.id);
        if (nextMostRecent.messagesLoaded === false) {
          void loadConversationMessages(nextMostRecent.id);
        }
      } else {
        // Create a fresh empty conversation when the active (and last) conversation is removed
        createConversation(true);
      }
    }

    return true;
  }

  function deleteMessage(conversationId: string, messageId: string): boolean {
    const idx = sessions.value.findIndex((s) => s.id === conversationId);
    if (idx === -1) {
      return false;
    }
    const existing = sessions.value[idx];
    const filtered = existing.messages.filter((m) => m.id !== messageId);
    if (filtered.length === existing.messages.length) {
      return false;
    }

    const now = Date.now();
    const lastMessageAt = filtered.length > 0 ? filtered[filtered.length - 1].createdAt : null;
    const updated: ChatSession = {
      ...existing,
      updatedAt: now,
      lastMessageAt,
      messageCount: filtered.length,
      messages: filtered,
    };

    const next = [...sessions.value];
    next[idx] = updated;
    sessions.value = next;

    void persistConversationNow(updated.id);
    return true;
  }

  function undoDelete(): boolean {
    const snapshot = pendingUndo.value;
    if (!snapshot) {
      return false;
    }
    clearUndoTimer();
    pendingUndo.value = null;

    if (getConversationById(snapshot.session.id)) {
      return false;
    }

    const isSingleEmptyPlaceholder =
      sessions.value.length === 1 &&
      sessions.value[0].messages.length === 0 &&
      (sessions.value[0].messageCount ?? 0) === 0 &&
      !sessions.value[0].isTitleManuallyEdited &&
      sessions.value[0].title === DEFAULT_CONVERSATION_TITLE;

    const replacedPlaceholderId = isSingleEmptyPlaceholder && snapshot.wasActive
      ? sessions.value[0].id
      : null;

    if (isSingleEmptyPlaceholder && snapshot.wasActive) {
      sessions.value = [snapshot.session];
    } else {
      sessions.value = [snapshot.session, ...sessions.value];
    }

    if (replacedPlaceholderId) {
      void persistDeletion(replacedPlaceholderId);
    }

    if (snapshot.wasActive) {
      activeConversationId.value = snapshot.session.id;
      void persistActiveConversationPointer(snapshot.session.id);
    }

    recordEvent('restored', snapshot.session.id, snapshot.session.title);
    void persistConversationNow(snapshot.session.id);
    return true;
  }

  function dismissUndo(): void {
    clearUndoTimer();
    pendingUndo.value = null;
  }

  /**
   * Appends a message strictly to the specified conversation ID and persists promptly.
   * If that conversation no longer exists (e.g., deleted while an async reply was in flight),
   * safely drops the orphaned message rather than leaking it into another conversation.
   */
  function appendMessageToConversation(
    conversationId: string,
    role: 'user' | 'assistant',
    content: string,
    channel: 'text' | 'voice' = 'text',
  ): ChatMessage | null {
    const trimmed = normalizeOutgoingMessage(content);
    if (!trimmed) {
      return null;
    }

    const idx = sessions.value.findIndex((s) => s.id === conversationId);
    if (idx === -1) {
      return null;
    }

    const existing = sessions.value[idx];
    const now = Date.now();
    const message: ChatMessage = {
      id: nextMessageId(),
      role,
      content: trimmed,
      channel,
      createdAt: now,
    };

    const hadUserMessage = existing.messages.some((m) => m.role === 'user');
    const shouldAutoTitle =
      role === 'user' &&
      !existing.isTitleManuallyEdited &&
      !hadUserMessage &&
      (existing.messageCount ?? existing.messages.length) === 0;

    const nextMessages = [...existing.messages, message];
    const nextMessageCount =
      existing.messagesLoaded === false
        ? (existing.messageCount ?? existing.messages.length) + 1
        : nextMessages.length;

    const updated: ChatSession = {
      ...existing,
      title: shouldAutoTitle ? generateConversationTitle(trimmed) : existing.title,
      updatedAt: now,
      lastMessageAt: now,
      messageCount: nextMessageCount,
      messages: nextMessages,
    };

    const next = [...sessions.value];
    next[idx] = updated;
    sessions.value = next;

    recordEvent(
      'message-added',
      updated.id,
      `${role} (${channel}) · ${nextMessageCount} msgs`,
    );

    // Completed messages are persisted promptly without waiting for debounce delay
    markUnsaved(updated.id);
    void persistConversationNow(updated.id);

    return message;
  }

  async function retryPendingWrites(): Promise<boolean> {
    if (!shouldPersist || !repository) {
      return true;
    }
    if (storageInitState.value === 'error') {
      const initOk = await initialize();
      if (!initOk) {
        return false;
      }
    }
    return flushPendingWrites();
  }

  function dismissPersistenceError(): void {
    lastPersistenceError.value = null;
    if (persistenceStatus.value === 'error' && unsavedConversationIds.value.length === 0) {
      persistenceStatus.value = 'idle';
    }
  }

  async function refreshCacheUsage(forceRefresh = false): Promise<CacheUsageReport | null> {
    if (!repository) {
      return null;
    }
    isInspectingCache.value = true;
    try {
      const report = await repository.getStorageUsage({ forceRefresh });
      cacheUsageReport.value = report;
      return report;
    } catch (error) {
      setErrorState(error, 'READ_FAILED');
      return null;
    } finally {
      isInspectingCache.value = false;
    }
  }

  async function requestPersistentStorage(): Promise<boolean | null> {
    if (!repository) {
      return null;
    }
    const granted = await repository.requestPersistentStorage();
    await refreshCacheUsage(true);
    return granted;
  }

  async function clearCache(scope: CacheClearScope): Promise<CacheClearResult> {
    if (!repository) {
      throw new GramyStorageError(
        'INDEXEDDB_UNAVAILABLE',
        'Local browser storage is unavailable in this environment.',
        false,
      );
    }

    isClearingCache.value = true;
    try {
      let result: CacheClearResult;

      if (scope === 'conversations') {
        clearAllDebounceTimers();
        clearUndoTimer();
        pendingUndo.value = null;
        result = await repository.clearConversationCache();
        sessions.value = [];
        activeConversationId.value = null;
        unsavedConversationIds.value = [];
        pendingDeletes.clear();
        corruptedRecordCount.value = 0;
        recordEvent('cleared', 'workspace', 'Cleared conversation cache');
      } else if (scope === 'application-cache') {
        result = await repository.clearApplicationCache();
      } else {
        clearAllDebounceTimers();
        clearUndoTimer();
        pendingUndo.value = null;
        result = await repository.clearAllManagedCache();
        sessions.value = [];
        activeConversationId.value = null;
        unsavedConversationIds.value = [];
        pendingDeletes.clear();
        corruptedRecordCount.value = 0;
        recordEvent('cleared', 'workspace', 'Cleared all managed local cache');
      }

      cacheUsageReport.value = result.updatedReport;
      if (lastPersistenceError.value?.code === 'QUOTA_EXCEEDED') {
        lastPersistenceError.value = null;
      }
      persistenceStatus.value = 'saved';
      lastSavedAt.value = Date.now();
      return result;
    } catch (error) {
      const normalized = setErrorState(error, 'CLEAR_FAILED');
      throw normalized;
    } finally {
      isClearingCache.value = false;
    }
  }

  const sortedSessions = computed<readonly ChatSession[]>(() =>
    [...sessions.value].sort(
      (a, b) => getLatestActivityTimestamp(b) - getLatestActivityTimestamp(a),
    ),
  );

  const activeConversation = computed<ChatSession | null>(() => {
    if (!activeConversationId.value) {
      return null;
    }
    return getConversationById(activeConversationId.value);
  });

  const activeMessages = computed<readonly ChatMessage[]>(
    () => activeConversation.value?.messages ?? [],
  );

  const diagnostics = computed<ConversationWorkspaceDiagnostics>(() => {
    const active = activeConversation.value;
    return {
      totalConversations: sessions.value.length,
      activeConversationId: active?.id ?? null,
      activeConversationTitle: active?.title ?? 'None',
      activeMessageCount: active?.messages.length ?? 0,
      lastEvent: recentEvents.value[0] ?? null,
      recentEvents: recentEvents.value,
    };
  });

  // Best-effort flush when tab is hidden or unloading
  function handleVisibilityChange(): void {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      void flushPendingWrites();
    }
  }

  function handlePageHide(): void {
    void flushPendingWrites();
  }

  if (shouldPersist && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
  if (shouldPersist && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', handlePageHide);
  }

  if (getCurrentInstance()) {
    onUnmounted(() => {
      clearUndoTimer();
      clearAllDebounceTimers();
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('pagehide', handlePageHide);
      }
    });
  }

  // Kick off async startup initialization automatically when persistence is enabled
  const autoInitialize = options.autoInitialize ?? shouldPersist;
  if (autoInitialize && shouldPersist && repository) {
    void initialize();
  }

  return {
    sessions: readonly(sessions),
    sortedSessions,
    activeConversationId: readonly(activeConversationId),
    activeConversation,
    activeMessages,
    pendingUndo: readonly(pendingUndo),
    diagnostics,
    persistenceStatus: readonly(persistenceStatus),
    storageInitState: readonly(storageInitState),
    isInitialized: readonly(isInitialized),
    isStorageAvailable,
    loadingConversationId: readonly(loadingConversationId),
    isLoadingActiveConversation,
    lastPersistenceError: readonly(lastPersistenceError),
    hasUnsavedChanges,
    lastSavedAt: readonly(lastSavedAt),
    corruptedRecordCount: readonly(corruptedRecordCount),
    lastMigrationResult: readonly(lastMigrationResult),
    cacheUsageReport: readonly(cacheUsageReport),
    isInspectingCache: readonly(isInspectingCache),
    isClearingCache: readonly(isClearingCache),
    initialize,
    createConversation,
    ensureActiveConversationId,
    selectConversation,
    ensureConversationLoaded,
    renameConversation,
    deleteConversation,
    deleteMessage,
    undoDelete,
    dismissUndo,
    appendMessageToConversation,
    getConversationById,
    persistConversationNow,
    flushPendingWrites,
    retryPendingWrites,
    dismissPersistenceError,
    refreshCacheUsage,
    requestPersistentStorage,
    clearCache,
  };
}
