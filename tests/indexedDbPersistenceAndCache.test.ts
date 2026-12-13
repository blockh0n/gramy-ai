import assert from 'node:assert/strict';
import test from 'node:test';
import { readonly, ref } from 'vue';
import type { UseStore } from 'idb-keyval';
import type { ChatSession } from '@/types/conversation';
import type { AppSettings } from '@/types/settings';
import type { CharacterMood, CharacterState } from '@/types/character';
import type { CharacterController } from '@/composables/useCharacter';
import { useConversations } from '@/composables/useConversations';
import { useCompanionIntelligence } from '@/composables/useCompanionIntelligence';
import { getPersonalityProfileById } from '@/core/personalityEngine';
import type {
  AIProvider,
  CharacterCoordinationResult,
  CharacterEmotionalSnapshot,
  CompanionAIRequest,
  CoordinatedCharacterPayload,
} from '@/types/intelligence';
import {
  createGramyIndexedDbBackend,
  createIdbKeyvalStoreAdapter,
  createMemoryStorageBackend,
} from '@/services/storage/indexedDb';
import {
  createConversationRepository,
  reconcileConversationRecords,
  toPersistedConversationRecord,
  validateAndMigrateConversationRecord,
} from '@/services/storage/conversationRepository';
import {
  estimateSerializedBytes,
  formatByteSize,
  inspectBrowserStorage,
} from '@/services/storage/cacheManager';
import {
  CACHE_METADATA_KEYS,
  CONVERSATION_SCHEMA_VERSION,
  GRAMY_INDEXED_DB_NAME,
  GRAMY_STORE_NAMES,
  GramyStorageError,
  LEGACY_SESSION_CONVERSATIONS_KEY,
  type BrowserStorageManagerLike,
  type SessionStorageLike,
} from '@/services/storage/storageTypes';

class MockWebStorage implements SessionStorageLike {
  readonly store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) ?? null) : null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, String(value));
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }
}

/**
 * Minimal spec-faithful fake IDBObjectStore + UseStore to verify our real `idb-keyval`
 * integration path (get/set/setMany/del/clear/keys/values/entries + promisifyRequest) in Node.
 */
function createFakeIdbUseStore(): UseStore {
  const backing = new Map<string, unknown>();

  function makeRequest<T>(value: T): IDBRequest<T> {
    const req: {
      result: T;
      error: DOMException | null;
      onsuccess: ((ev: Event) => void) | null;
      onerror: ((ev: Event) => void) | null;
    } = {
      result: value,
      error: null,
      onsuccess: null,
      onerror: null,
    };
    queueMicrotask(() => {
      req.onsuccess?.({} as Event);
    });
    return req as unknown as IDBRequest<T>;
  }

  const fakeTransaction = {
    oncomplete: null as ((ev: Event) => void) | null,
    onerror: null as ((ev: Event) => void) | null,
    onabort: null as ((ev: Event) => void) | null,
    error: null as DOMException | null,
  };

  return async <T>(
    _txMode: IDBTransactionMode,
    callback: (store: IDBObjectStore) => T | PromiseLike<T>,
  ): Promise<T> => {
    const tx = { ...fakeTransaction };
    const store = {
      transaction: tx,
      get(key: IDBValidKey) {
        return makeRequest(backing.get(String(key)));
      },
      put(value: unknown, key: IDBValidKey) {
        backing.set(String(key), structuredClone(value));
        queueMicrotask(() => tx.oncomplete?.({} as Event));
        return makeRequest(key);
      },
      delete(key: IDBValidKey) {
        backing.delete(String(key));
        queueMicrotask(() => tx.oncomplete?.({} as Event));
        return makeRequest(undefined);
      },
      clear() {
        backing.clear();
        queueMicrotask(() => tx.oncomplete?.({} as Event));
        return makeRequest(undefined);
      },
      getAllKeys() {
        return makeRequest(Array.from(backing.keys()));
      },
      getAll() {
        return makeRequest(Array.from(backing.values()).map((v) => structuredClone(v)));
      },
    } as unknown as IDBObjectStore;

    return callback(store);
  };
}

function makeSampleSession(overrides: Partial<ChatSession> = {}): ChatSession {
  const createdAt = overrides.createdAt ?? 1_700_000_000_000;
  const updatedAt = overrides.updatedAt ?? createdAt + 5_000;
  return {
    id: overrides.id ?? 'conv-sample-1',
    title: overrides.title ?? 'Sample Conversation',
    createdAt,
    updatedAt,
    lastMessageAt: overrides.lastMessageAt ?? updatedAt,
    isTitleManuallyEdited: overrides.isTitleManuallyEdited ?? false,
    messagesLoaded: true,
    messages: overrides.messages ?? [
      {
        id: 'msg-1',
        role: 'user',
        content: 'Hello Gramy!\n\nLine two with  indent.',
        channel: 'text',
        createdAt: createdAt + 1_000,
      },
      {
        id: 'msg-2',
        role: 'assistant',
        content: 'Hi there!\n- Bullet 1\n- Bullet 2',
        channel: 'text',
        createdAt: updatedAt,
      },
    ],
  };
}

const TEST_SETTINGS: AppSettings = {
  general: {
    characterName: 'Gramy',
    language: 'en',
    appearance: 'dark',
    soundEffects: true,
  },
  character: {
    characterSize: 'md',
    idleAnimationsEnabled: true,
    animationIntensity: 1,
    interactionSensitivity: 1,
    autoMoodEnabled: true,
  },
  voice: {
    voiceResponsesEnabled: true,
    volume: 0.8,
    speed: 1,
    selectedVoice: 'soft-cloud',
  },
  assistant: {
    responseStyle: 'friendly',
    responseLength: 'balanced',
    webSearchEnabled: false,
  },
  subscription: {
    currentPlan: 'free',
  },
};

function createCharacterHarness(): CharacterController {
  const mood = ref<CharacterMood>('neutral');
  const state = ref<CharacterState>('idle');
  const personality = ref(getPersonalityProfileById('balanced'));

  return {
    mood: readonly(mood),
    state: readonly(state),
    personality: readonly(personality),
    getEmotionalSnapshot: (): CharacterEmotionalSnapshot => ({
      currentMood: mood.value,
      currentState: state.value,
      comfort: 75,
      positiveExperience: 5,
      negativeExperience: 0,
      emotionalIntensity: 0.1,
      recoveryStatus: 'stable',
      recentInteractions: [],
    }),
    beginConversationTurn: () => {
      state.value = 'thinking';
    },
    applyOrchestratedResponse: (
      payload: CoordinatedCharacterPayload,
    ): CharacterCoordinationResult => {
      const moodBefore = mood.value;
      if (payload.proposedMood) {
        mood.value = payload.proposedMood;
      }
      state.value = 'speaking';
      return {
        moodBefore,
        proposedMood: payload.proposedMood ?? null,
        proposedIntensity: payload.proposedIntensity ?? null,
        decision: payload.proposedMood ? 'accepted' : 'preserved',
        finalMood: mood.value,
        finalState: state.value,
        triggeredEvent: 'ASSISTANT_RESPONSE',
        emittedEvents: ['ASSISTANT_RESPONSE'],
        note: 'ok',
      };
    },
    handleConversationInterrupted: () => {
      state.value = 'idle';
    },
  } as unknown as CharacterController;
}

// ============================================================================
// 1. Storage Layer & idb-keyval Tests
// ============================================================================

test('Storage: idb-keyval store adapter executes get, set, setMany, del, clear, keys, values, and entries cleanly', async () => {
  const adapter = createIdbKeyvalStoreAdapter(createFakeIdbUseStore());

  await adapter.set('conv-1', { id: 'conv-1', title: 'First' });
  await adapter.setMany([
    ['conv-2', { id: 'conv-2', title: 'Second' }],
    ['conv-3', { id: 'conv-3', title: 'Third' }],
  ]);

  assert.deepEqual(await adapter.get('conv-1'), { id: 'conv-1', title: 'First' });
  assert.deepEqual((await adapter.keys()).sort(), ['conv-1', 'conv-2', 'conv-3']);
  assert.equal((await adapter.values()).length, 3);
  assert.equal((await adapter.entries()).length, 3);

  await adapter.del('conv-2');
  assert.equal(await adapter.get('conv-2'), undefined);
  assert.deepEqual((await adapter.keys()).sort(), ['conv-1', 'conv-3']);

  await adapter.clear();
  assert.deepEqual(await adapter.keys(), []);
});

test('Storage: dedicated gramy-local database initializes all 3 isolated object stores on upgrade', async () => {
  const createdStores: string[] = [];
  let openedName = '';
  let openedVersion = 0;

  const fakeFactory = {
    open(name: string, version?: number) {
      openedName = name;
      openedVersion = version ?? 0;
      const storeNames = new Set<string>();
      const fakeDb = {
        objectStoreNames: {
          contains: (storeName: string) => storeNames.has(storeName),
        },
        createObjectStore: (storeName: string) => {
          storeNames.add(storeName);
          createdStores.push(storeName);
          return {};
        },
        close: () => {},
        onversionchange: null,
      };
      const req = {
        result: fakeDb,
        error: null,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onblocked: null as (() => void) | null,
      };
      queueMicrotask(() => {
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;

  const backend = createGramyIndexedDbBackend({ indexedDBFactory: fakeFactory });
  assert.equal(backend.isAvailable(), true);
  await backend.initialize();

  assert.equal(openedName, GRAMY_INDEXED_DB_NAME);
  assert.equal(openedVersion, 1);
  assert.deepEqual(createdStores, [
    GRAMY_STORE_NAMES.conversations,
    GRAMY_STORE_NAMES.conversationIndex,
    GRAMY_STORE_NAMES.cacheMetadata,
  ]);
  backend.close();
});

test('Storage: conversations save independently, index lists without loading full transcripts, and transient runtime objects are stripped', async () => {
  let conversationStoreReads = 0;
  const backend = createMemoryStorageBackend({
    hooks: {
      onBeforeGet: (storeName) => {
        if (storeName === GRAMY_STORE_NAMES.conversations) {
          conversationStoreReads += 1;
        }
      },
      onBeforeReadAll: (storeName) => {
        if (storeName === GRAMY_STORE_NAMES.conversations) {
          conversationStoreReads += 1;
        }
      },
    },
  });

  const repo = createConversationRepository({ backend });

  const sessionA = makeSampleSession({
    id: 'conv-a',
    title: 'Older chat',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_010_000,
    lastMessageAt: 1_700_000_010_000,
  });
  // Attach transient non-serializable fields to simulate dirty runtime objects
  const dirtySessionA = {
    ...sessionA,
    abortController: new AbortController(),
    pendingPromise: Promise.resolve('ignore'),
    transientFn: () => 'ignore',
  } as unknown as ChatSession;

  const sessionB = makeSampleSession({
    id: 'conv-b',
    title: 'Newer chat',
    createdAt: 1_700_000_050_000,
    updatedAt: 1_700_000_090_000,
    lastMessageAt: 1_700_000_090_000,
  });

  await repo.saveConversation(dirtySessionA);
  await repo.saveConversation(sessionB);

  // Each conversation is stored under its own key, never as a single global blob
  assert.equal(backend.rawStores[GRAMY_STORE_NAMES.conversations].size, 2);
  assert.ok(backend.rawStores[GRAMY_STORE_NAMES.conversations].has('conv-a'));
  assert.ok(backend.rawStores[GRAMY_STORE_NAMES.conversations].has('conv-b'));

  const rawSavedA = backend.rawStores[GRAMY_STORE_NAMES.conversations].get('conv-a') as Record<
    string,
    unknown
  >;
  assert.equal('abortController' in rawSavedA, false);
  assert.equal('pendingPromise' in rawSavedA, false);
  assert.equal('transientFn' in rawSavedA, false);
  assert.equal(rawSavedA.schemaVersion, CONVERSATION_SCHEMA_VERSION);

  // Listing conversations reads ONLY from conversation-index, NOT conversations store
  conversationStoreReads = 0;
  const list = await repo.getConversationList();
  assert.equal(conversationStoreReads, 0);
  assert.deepEqual(
    list.map((e) => e.id),
    ['conv-b', 'conv-a'],
  );
  assert.equal(list[0].messageCount, 2);

  // Retrieve by ID works cleanly
  const loadedA = await repo.getConversation('conv-a');
  assert.ok(loadedA);
  assert.equal(loadedA.messages.length, 2);
  assert.equal(loadedA.messages[0].content, sessionA.messages[0].content);

  // Deleting removes both conversation record and index entry
  await repo.deleteConversation('conv-a');
  assert.equal(await repo.getConversation('conv-a'), null);
  const afterDeleteList = await repo.getConversationList();
  assert.deepEqual(
    afterDeleteList.map((e) => e.id),
    ['conv-b'],
  );
});

test('Storage: missing or corrupted index rebuilds automatically and preserves corrupted or future-schema records untouched', async () => {
  const backend = createMemoryStorageBackend();
  const repo = createConversationRepository({ backend });

  const validSession = makeSampleSession({ id: 'conv-valid', title: 'Valid chat' });
  await repo.saveConversation(validSession);

  // Inject a v0 legacy unversioned record, a corrupted record, and a future v99 record
  backend.rawStores[GRAMY_STORE_NAMES.conversations].set('conv-legacy-v0', {
    id: 'conv-legacy-v0',
    title: 'Legacy V0 Chat',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_002_000,
    messages: [
      { id: 'm-leg', role: 'user', content: 'Old format message', channel: 'text', createdAt: 1_700_000_002_000 },
    ],
  });
  backend.rawStores[GRAMY_STORE_NAMES.conversations].set('conv-corrupted', {
    id: 'conv-corrupted',
    broken: true,
    messages: 'not-an-array',
  });
  backend.rawStores[GRAMY_STORE_NAMES.conversations].set('conv-future-v99', {
    id: 'conv-future-v99',
    title: 'Future Chat',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_003_000,
    lastMessageAt: null,
    messages: [],
    schemaVersion: 99,
  });

  // Wipe index to simulate missing/stale index
  backend.rawStores[GRAMY_STORE_NAMES.conversationIndex].clear();
  backend.rawStores[GRAMY_STORE_NAMES.cacheMetadata].delete(CACHE_METADATA_KEYS.indexState);

  const rebuilt = await repo.getConversationListDetailed();
  assert.equal(rebuilt.rebuiltIndex, true);
  assert.equal(rebuilt.corruptedRecordCount, 2);
  assert.deepEqual(
    rebuilt.entries.map((e) => e.id).sort(),
    ['conv-legacy-v0', 'conv-valid'],
  );

  // Legacy v0 record was safely migrated to schema v1
  const migratedLegacy = await repo.getConversation('conv-legacy-v0');
  assert.ok(migratedLegacy);
  assert.equal(migratedLegacy.messages[0].content, 'Old format message');
  const storedLegacy = backend.rawStores[GRAMY_STORE_NAMES.conversations].get(
    'conv-legacy-v0',
  ) as { schemaVersion?: number };
  assert.equal(storedLegacy.schemaVersion, CONVERSATION_SCHEMA_VERSION);

  // Corrupted and future-schema records were NOT silently deleted
  assert.ok(backend.rawStores[GRAMY_STORE_NAMES.conversations].has('conv-corrupted'));
  assert.ok(backend.rawStores[GRAMY_STORE_NAMES.conversations].has('conv-future-v99'));

  // Reading incompatible future record reports controlled SCHEMA_INCOMPATIBLE error
  const futureCheck = validateAndMigrateConversationRecord(
    backend.rawStores[GRAMY_STORE_NAMES.conversations].get('conv-future-v99'),
  );
  assert.equal(futureCheck.ok, false);
  if (!futureCheck.ok) {
    assert.equal(futureCheck.error.code, 'SCHEMA_INCOMPATIBLE');
  }
  await assert.rejects(
    () => repo.getConversation('conv-future-v99'),
    (err: unknown) => err instanceof GramyStorageError && err.code === 'SCHEMA_INCOMPATIBLE',
  );
});

// ============================================================================
// 2. Persistence, Reload, Lazy Loading & Companion Intelligence Tests
// ============================================================================

test('Persistence: conversations, multiline messages, renames, deletions, and lazy historical access work across reload', async () => {
  let getConversationCount = 0;
  const backend = createMemoryStorageBackend({
    hooks: {
      onBeforeGet: (storeName) => {
        if (storeName === GRAMY_STORE_NAMES.conversations) {
          getConversationCount += 1;
        }
      },
    },
  });

  // Session 1: Create 3 conversations, add multiline messages, rename one, delete one
  const repo1 = createConversationRepository({ backend });
  const conv1 = useConversations({
    persist: true,
    repository: repo1,
    debounceMs: 20,
    autoInitialize: false,
  });
  await conv1.initialize();

  const chatOld = conv1.createConversation(true);
  const multilineUser = 'Line 1\n\n  Indented line 2\nLine 3';
  const multilineAssistant = 'Answer:\n1. First point\n2. Second point';
  conv1.appendMessageToConversation(chatOld.id, 'user', multilineUser, 'text');
  conv1.appendMessageToConversation(chatOld.id, 'assistant', multilineAssistant, 'text');
  conv1.renameConversation(chatOld.id, 'Historical Architecture Notes');

  const chatToDelete = conv1.createConversation(true);
  conv1.appendMessageToConversation(chatToDelete.id, 'user', 'Temporary scratch chat');

  const chatRecent = conv1.createConversation(true);
  conv1.appendMessageToConversation(chatRecent.id, 'user', 'Latest active topic');
  conv1.appendMessageToConversation(chatRecent.id, 'assistant', 'Ready to continue!');

  conv1.deleteConversation(chatToDelete.id);
  await conv1.flushPendingWrites();

  assert.equal(conv1.persistenceStatus.value, 'saved');
  assert.equal(conv1.hasUnsavedChanges.value, false);

  // Session 2: Simulate full browser reload
  getConversationCount = 0;
  const repo2 = createConversationRepository({ backend });
  const conv2 = useConversations({
    persist: true,
    repository: repo2,
    debounceMs: 20,
    autoInitialize: false,
  });
  await conv2.initialize();

  // Deleted conversation does not reappear
  assert.equal(conv2.sessions.value.length, 2);
  assert.equal(conv2.getConversationById(chatToDelete.id), null);

  // Active conversation (chatRecent) was hydrated; historical chat (chatOld) was NOT eagerly loaded
  assert.equal(conv2.activeConversationId.value, chatRecent.id);
  assert.equal(conv2.activeMessages.value.length, 2);
  assert.equal(getConversationCount, 1);
  assert.equal(conv2.getConversationById(chatOld.id)?.messagesLoaded, false);
  assert.equal(conv2.getConversationById(chatOld.id)?.title, 'Historical Architecture Notes');

  // Switch to historical conversation -> loads from IndexedDB once, preserves multiline exactness
  conv2.selectConversation(chatOld.id);
  await conv2.ensureConversationLoaded(chatOld.id);
  assert.equal(getConversationCount, 2);
  assert.equal(conv2.activeMessages.value.length, 2);
  assert.equal(conv2.activeMessages.value[0].content, multilineUser);
  assert.equal(conv2.activeMessages.value[1].content, multilineAssistant);

  // Switching back and forth uses in-memory cache (0 additional IndexedDB reads, 0 duplicates)
  conv2.selectConversation(chatRecent.id);
  conv2.selectConversation(chatOld.id);
  assert.equal(getConversationCount, 2);
  assert.equal(conv2.activeMessages.value.length, 2);
});

test('Persistence: Companion Intelligence hydrates historical conversation before context build and persists completed reply', async () => {
  const backend = createMemoryStorageBackend();
  const seedRepo = createConversationRepository({ backend });
  const oldChat = makeSampleSession({
    id: 'conv-yesterday',
    title: 'Yesterday chat',
    createdAt: Date.now() - 86_400_000,
    updatedAt: Date.now() - 86_000_000,
    messages: [
      {
        id: 'old-m1',
        role: 'user',
        content: 'Remember my project codename: Cloudberry.',
        channel: 'text',
        createdAt: Date.now() - 86_400_000,
      },
      {
        id: 'old-m2',
        role: 'assistant',
        content: 'Got it, Cloudberry!',
        channel: 'text',
        createdAt: Date.now() - 86_000_000,
      },
    ],
  });
  await seedRepo.saveConversation(oldChat);

  const conversations = useConversations({
    persist: true,
    repository: createConversationRepository({ backend }),
    debounceMs: 10,
    autoInitialize: false,
  });
  await conversations.initialize();

  // Historical chat starts unloaded in the index
  assert.equal(conversations.getConversationById('conv-yesterday')?.messagesLoaded, false);

  const seenRequests: CompanionAIRequest[] = [];
  const mockProvider: AIProvider = {
    id: 'test-mock',
    name: 'Test Mock',
    mode: 'mock',
    model: 'mock-v1',
    connectionStatus: 'ready',
    supportsStreaming: false,
    generateResponse: async (req) => {
      seenRequests.push(req);
      return {
        message: 'Yes, Cloudberry is still right here!',
        emotionalIntent: { emotion: 'happy', intensity: 0.4 },
        conversationalIntent: { type: 'answering' },
      };
    },
  };

  const intelligence = useCompanionIntelligence({
    conversations,
    character: createCharacterHarness(),
    settings: TEST_SETTINGS,
    providers: { mock: mockProvider },
  });

  await intelligence.sendMessage('What was my codename?', { conversationId: 'conv-yesterday' });

  // Context included the historical messages loaded from IndexedDB
  assert.equal(seenRequests.length, 1);
  assert.ok(
    seenRequests[0].conversationContext.messages.some((m) =>
      m.content.includes('Cloudberry'),
    ),
  );

  // Completed conversation with all 4 messages is immediately persisted in IndexedDB
  const stored = await seedRepo.getConversation('conv-yesterday');
  assert.ok(stored);
  assert.equal(stored.messages.length, 4);
  assert.equal(stored.messages[3].content, 'Yes, Cloudberry is still right here!');
});

// ============================================================================
// 3. Migration from Session Storage Tests
// ============================================================================

test('Migration: imports legacy sessionStorage conversations once, preserves IDs/timestamps/content, and ignores unrelated keys', async () => {
  const backend = createMemoryStorageBackend();
  const sessionStorage = new MockWebStorage();

  const legacySession: ChatSession = {
    id: 'conv-legacy-1',
    title: 'Legacy Session Chat',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_005_000,
    isTitleManuallyEdited: true,
    messages: [
      {
        id: 'legacy-m1',
        role: 'user',
        content: 'First line\nSecond line',
        channel: 'text',
        createdAt: 1_700_000_001_000,
      },
      {
        id: 'legacy-m2',
        role: 'assistant',
        content: 'Legacy reply',
        channel: 'voice',
        createdAt: 1_700_000_005_000,
      },
    ],
  };

  sessionStorage.setItem(
    LEGACY_SESSION_CONVERSATIONS_KEY,
    JSON.stringify({
      sessions: [legacySession],
      activeConversationId: legacySession.id,
    }),
  );
  // Unrelated session key (subscription session ID) must never be touched
  sessionStorage.setItem('gramy.session.id.v1', 'sess-keep-intact');

  const repo = createConversationRepository({ backend, sessionStorage });
  const firstRun = await repo.migrateFromSessionStorage();

  assert.equal(firstRun.status, 'migrated');
  assert.equal(firstRun.importedCount, 1);
  assert.equal(firstRun.restoredActiveConversationId, 'conv-legacy-1');

  // Legacy conversation key removed ONLY after successful import; unrelated key preserved
  assert.equal(sessionStorage.getItem(LEGACY_SESSION_CONVERSATIONS_KEY), null);
  assert.equal(sessionStorage.getItem('gramy.session.id.v1'), 'sess-keep-intact');

  const imported = await repo.getConversation('conv-legacy-1');
  assert.ok(imported);
  assert.equal(imported.title, 'Legacy Session Chat');
  assert.equal(imported.createdAt, 1_700_000_000_000);
  assert.equal(imported.updatedAt, 1_700_000_005_000);
  assert.equal(imported.messages[0].id, 'legacy-m1');
  assert.equal(imported.messages[0].content, 'First line\nSecond line');
  assert.equal(imported.messages[1].channel, 'voice');

  // Second migration run is idempotent and does not duplicate
  const secondRun = await repo.migrateFromSessionStorage();
  assert.equal(secondRun.status, 'already-completed');
  assert.equal((await repo.getConversationList()).length, 1);
});

test('Migration: failed migration preserves original sessionStorage data and newer IndexedDB data is never overwritten by stale session snapshots', async () => {
  // Part A: Failed migration preserves original session data
  let failWrite = true;
  const flakyBackend = createMemoryStorageBackend({
    hooks: {
      onBeforeSet: (storeName) => {
        if (failWrite && storeName === GRAMY_STORE_NAMES.conversations) {
          throw new Error('Disk write error');
        }
      },
    },
  });

  const sessionStorage = new MockWebStorage();
  const payloadStr = JSON.stringify({
    sessions: [makeSampleSession({ id: 'conv-retry-me', title: 'Retry Chat' })],
    activeConversationId: 'conv-retry-me',
  });
  sessionStorage.setItem(LEGACY_SESSION_CONVERSATIONS_KEY, payloadStr);

  const flakyRepo = createConversationRepository({ backend: flakyBackend, sessionStorage });
  await assert.rejects(
    () => flakyRepo.migrateFromSessionStorage(),
    (err: unknown) => err instanceof GramyStorageError && err.code === 'MIGRATION_FAILED',
  );
  // Original session data preserved intact for retry
  assert.equal(sessionStorage.getItem(LEGACY_SESSION_CONVERSATIONS_KEY), payloadStr);

  // Retry succeeds once storage recovers
  failWrite = false;
  const retryOutcome = await flakyRepo.migrateFromSessionStorage();
  assert.equal(retryOutcome.status, 'migrated');
  assert.equal(retryOutcome.importedCount, 1);
  assert.equal(sessionStorage.getItem(LEGACY_SESSION_CONVERSATIONS_KEY), null);

  // Part B: Newer persisted record is not overwritten by stale session snapshot
  const newerPersisted = toPersistedConversationRecord(
    makeSampleSession({
      id: 'conv-conflict',
      title: 'Newer Persisted Title',
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_200_000,
      messages: [
        { id: 'm1', role: 'user', content: 'Turn 1', channel: 'text', createdAt: 1_700_000_010_000 },
        { id: 'm2', role: 'assistant', content: 'Reply 1', channel: 'text', createdAt: 1_700_000_020_000 },
        { id: 'm3', role: 'user', content: 'Newer turn 2', channel: 'text', createdAt: 1_700_000_200_000 },
      ],
    }),
  );
  const olderSessionSnapshot = toPersistedConversationRecord(
    makeSampleSession({
      id: 'conv-conflict',
      title: 'Stale Session Title',
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_020_000,
      messages: [
        { id: 'm1', role: 'user', content: 'Turn 1', channel: 'text', createdAt: 1_700_000_010_000 },
        { id: 'm2', role: 'assistant', content: 'Reply 1', channel: 'text', createdAt: 1_700_000_020_000 },
      ],
    }),
  );

  const reconciled = reconcileConversationRecords(newerPersisted, olderSessionSnapshot);
  assert.equal(reconciled.changed, false);
  assert.equal(reconciled.winner.title, 'Newer Persisted Title');
  assert.equal(reconciled.winner.messages.length, 3);
});

// ============================================================================
// 4. Cache Management & Scoped Clearing Tests
// ============================================================================

test('Cache management: accurately estimates categories, respects Storage API availability, caches report, and protects unrelated settings', async () => {
  let conversationScanCount = 0;
  const backend = createMemoryStorageBackend({
    hooks: {
      onBeforeReadAll: (storeName) => {
        if (storeName === GRAMY_STORE_NAMES.conversations) {
          conversationScanCount += 1;
        }
      },
    },
  });

  // Mock browser localStorage & sessionStorage with unrelated protected app state
  const localSettings = new MockWebStorage();
  localSettings.setItem('gramy.settings.v1', JSON.stringify({ general: { language: 'ru' } }));
  localSettings.setItem('gramy.ai.runtime.v1', JSON.stringify({ providerId: 'cloudflare' }));
  const sessionState = new MockWebStorage();
  sessionState.setItem('gramy.session.id.v1', 'sess-protected-123');

  const mockBrowserStorage: BrowserStorageManagerLike = {
    estimate: async () => ({ usage: 524_288, quota: 104_857_600 }),
    persisted: async () => false,
    persist: async () => true,
  };

  const repo = createConversationRepository({
    backend,
    storageManager: mockBrowserStorage,
    sessionStorage: sessionState,
  });

  const conv = useConversations({
    persist: true,
    repository: repo,
    debounceMs: 0,
    autoInitialize: false,
  });
  await conv.initialize();

  const c1 = conv.createConversation(true);
  conv.appendMessageToConversation(c1.id, 'user', 'Hello cache metrics');
  conv.appendMessageToConversation(c1.id, 'assistant', 'Measuring UTF-8 bytes');

  const c2 = conv.createConversation(false);
  conv.appendMessageToConversation(c2.id, 'user', 'Second conversation');
  await conv.flushPendingWrites();

  // Inspect usage once
  conversationScanCount = 0;
  const report1 = await conv.refreshCacheUsage(false);
  assert.ok(report1);
  assert.equal(report1.storageAvailable, true);
  assert.equal(report1.conversationCount, 2);
  assert.equal(report1.messageCount, 3);
  assert.equal(report1.categories.conversations.isEstimate, true);
  assert.ok(report1.categories.conversations.estimatedBytes > 0);
  assert.equal(
    report1.totalManagedEstimatedBytes,
    report1.categories.conversations.estimatedBytes +
      report1.categories.applicationCache.estimatedBytes,
  );
  assert.equal(report1.browserStorage.supported, true);
  assert.equal(report1.browserStorage.usageBytes, 524_288);
  assert.equal(report1.browserStorage.quotaBytes, 104_857_600);
  assert.equal(report1.browserStorage.persisted, false);
  assert.equal(conversationScanCount, 1);

  // Calling without forceRefresh reuses cached report without re-serializing all conversations
  const reportCached = await conv.refreshCacheUsage(false);
  assert.equal(conversationScanCount, 1);
  assert.equal(reportCached?.inspectedAt, report1.inspectedAt);

  // Explicit forceRefresh recalculates
  await conv.refreshCacheUsage(true);
  assert.equal(conversationScanCount, 2);

  // Unavailable Storage API never fabricates browser quota values
  const unsupportedEstimate = await inspectBrowserStorage(null);
  assert.equal(unsupportedEstimate.supported, false);
  assert.equal(unsupportedEstimate.usageBytes, null);
  assert.equal(unsupportedEstimate.quotaBytes, null);
  assert.equal(unsupportedEstimate.usagePercent, null);

  // Clear ONLY conversation cache -> removes conversations, updates usage report, keeps unrelated storage
  const clearConvResult = await conv.clearCache('conversations');
  assert.equal(clearConvResult.clearedConversations, 2);
  assert.equal(conv.sessions.value.length, 0);
  assert.equal(conv.activeConversationId.value, null);
  assert.equal(clearConvResult.updatedReport.conversationCount, 0);
  assert.equal(clearConvResult.updatedReport.messageCount, 0);

  // Add one conversation back and test clearAllManagedCache
  const c3 = conv.createConversation(true);
  conv.appendMessageToConversation(c3.id, 'user', 'Before clearing all');
  await conv.flushPendingWrites();

  const clearAllResult = await conv.clearCache('all');
  assert.equal(clearAllResult.clearedConversations, 1);
  assert.equal(conv.sessions.value.length, 0);
  assert.equal(clearAllResult.updatedReport.conversationCount, 0);

  // Protected settings & session state are completely untouched
  assert.equal(
    localSettings.getItem('gramy.settings.v1'),
    JSON.stringify({ general: { language: 'ru' } }),
  );
  assert.equal(
    localSettings.getItem('gramy.ai.runtime.v1'),
    JSON.stringify({ providerId: 'cloudflare' }),
  );
  assert.equal(sessionState.getItem('gramy.session.id.v1'), 'sess-protected-123');

  // Verify UTF-8 byte estimation & locale byte formatting
  assert.ok(estimateSerializedBytes({ text: 'Привет' }) > estimateSerializedBytes({ text: 'Hello' }));
  assert.equal(formatByteSize(512, 'en'), '512 B');
  assert.equal(formatByteSize(512, 'ru'), '512 Б');
});

// ============================================================================
// 5. Error Handling & Recovery Tests
// ============================================================================

test('Error handling: handles IndexedDB unavailable, init failure, QuotaExceededError, read/write/clear failures without dropping in-memory messages', async () => {
  // A. IndexedDB unavailable
  const unavailableBackend = createMemoryStorageBackend({ available: false });
  const unavailableConv = useConversations({
    persist: true,
    repository: createConversationRepository({ backend: unavailableBackend }),
    autoInitialize: false,
  });
  const initOk = await unavailableConv.initialize();
  assert.equal(initOk, false);
  assert.equal(unavailableConv.storageInitState.value, 'unavailable');
  assert.equal(unavailableConv.isStorageAvailable.value, false);
  assert.equal(unavailableConv.lastPersistenceError.value?.code, 'INDEXEDDB_UNAVAILABLE');

  // App remains usable in memory even without IndexedDB
  const memChat = unavailableConv.createConversation(true);
  unavailableConv.appendMessageToConversation(memChat.id, 'user', 'Still works in memory');
  assert.equal(unavailableConv.activeMessages.value.length, 1);

  // B. Init failure + explicit retry recovery
  let failInit = true;
  const initFailBackend = createMemoryStorageBackend({
    hooks: {
      onInitialize: () => {
        if (failInit) {
          throw new Error('IndexedDB open failed');
        }
      },
    },
  });
  const initFailConv = useConversations({
    persist: true,
    repository: createConversationRepository({ backend: initFailBackend }),
    debounceMs: 0,
    autoInitialize: false,
  });
  assert.equal(await initFailConv.initialize(), false);
  assert.equal(initFailConv.storageInitState.value, 'error');
  assert.equal(initFailConv.lastPersistenceError.value?.code, 'INITIALIZATION_FAILED');

  failInit = false;
  assert.equal(await initFailConv.retryPendingWrites(), true);
  assert.equal(initFailConv.storageInitState.value, 'ready');

  // C. QuotaExceededError on write -> preserves message in memory, reports error, no infinite retries, recovers on retry
  let failWithQuota = true;
  let writeAttempts = 0;
  const quotaBackend = createMemoryStorageBackend({
    hooks: {
      onBeforeSet: (storeName) => {
        if (storeName === GRAMY_STORE_NAMES.conversations) {
          writeAttempts += 1;
          if (failWithQuota) {
            const quotaErr = new Error('Storage quota exceeded');
            quotaErr.name = 'QuotaExceededError';
            throw quotaErr;
          }
        }
      },
    },
  });
  const quotaRepo = createConversationRepository({ backend: quotaBackend });
  const quotaConv = useConversations({
    persist: true,
    repository: quotaRepo,
    debounceMs: 0,
    autoInitialize: false,
  });
  await quotaConv.initialize();

  const chat = quotaConv.createConversation(true);
  quotaConv.appendMessageToConversation(chat.id, 'user', 'Do not drop me on quota error');
  await quotaConv.flushPendingWrites();

  assert.equal(quotaConv.persistenceStatus.value, 'error');
  assert.equal(quotaConv.lastPersistenceError.value?.code, 'QUOTA_EXCEEDED');
  assert.equal(quotaConv.hasUnsavedChanges.value, true);
  // Message remains intact in memory
  assert.equal(quotaConv.activeMessages.value.length, 1);
  assert.equal(quotaConv.activeMessages.value[0].content, 'Do not drop me on quota error');

  const attemptsBeforeWait = writeAttempts;
  await new Promise((resolve) => setTimeout(resolve, 40));
  // No infinite automatic retry loop
  assert.equal(writeAttempts, attemptsBeforeWait);

  // Explicit retry succeeds once quota pressure is resolved
  failWithQuota = false;
  const retried = await quotaConv.retryPendingWrites();
  assert.equal(retried, true);
  assert.equal(quotaConv.persistenceStatus.value, 'saved');
  assert.equal(quotaConv.hasUnsavedChanges.value, false);
  assert.equal((await quotaRepo.getConversation(chat.id))?.messages.length, 1);

  // D. Read failure & Clear failure
  let failRead = true;
  let failClear = true;
  const faultBackend = createMemoryStorageBackend({
    hooks: {
      onBeforeGet: (storeName) => {
        if (failRead && storeName === GRAMY_STORE_NAMES.conversations) {
          throw new Error('Read I/O failure');
        }
      },
      onBeforeClear: (storeName) => {
        if (failClear && storeName === GRAMY_STORE_NAMES.conversations) {
          throw new Error('Clear I/O failure');
        }
      },
    },
  });
  const faultRepo = createConversationRepository({ backend: faultBackend });
  const faultConv = useConversations({
    persist: true,
    repository: faultRepo,
    debounceMs: 0,
    autoInitialize: false,
  });
  await faultConv.initialize();
  const fc = faultConv.createConversation(true);
  faultConv.appendMessageToConversation(fc.id, 'user', 'Keep safe if clear fails');
  await faultConv.flushPendingWrites();

  await assert.rejects(
    () => faultRepo.getConversation(fc.id),
    (err: unknown) => err instanceof GramyStorageError && err.code === 'READ_FAILED',
  );

  await assert.rejects(
    () => faultConv.clearCache('conversations'),
    (err: unknown) => err instanceof GramyStorageError && err.code === 'CLEAR_FAILED',
  );
  // Failed clear must NOT falsely wipe in-memory conversations
  assert.equal(faultConv.sessions.value.length, 1);
  assert.equal(faultConv.lastPersistenceError.value?.code, 'CLEAR_FAILED');

  failRead = false;
  failClear = false;
  await faultConv.clearCache('conversations');
  assert.equal(faultConv.sessions.value.length, 0);
});
