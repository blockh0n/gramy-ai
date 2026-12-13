import {
  clear as idbClear,
  del as idbDel,
  entries as idbEntries,
  get as idbGet,
  keys as idbKeys,
  promisifyRequest,
  set as idbSet,
  setMany as idbSetMany,
  values as idbValues,
  type UseStore,
} from 'idb-keyval';
import {
  GRAMY_INDEXED_DB_NAME,
  GRAMY_INDEXED_DB_VERSION,
  GRAMY_STORE_NAMES,
  GramyStorageError,
  normalizeStorageError,
  type GramyStorageBackend,
  type GramyStoreName,
  type KeyValueStoreAdapter,
  type StorageErrorCode,
} from './storageTypes';

const ALL_STORE_NAMES: readonly GramyStoreName[] = [
  GRAMY_STORE_NAMES.conversations,
  GRAMY_STORE_NAMES.conversationIndex,
  GRAMY_STORE_NAMES.cacheMetadata,
];

export interface CreateIndexedDbBackendOptions {
  databaseName?: string;
  databaseVersion?: number;
  indexedDBFactory?: IDBFactory | null;
}

function resolveDefaultIndexedDB(): IDBFactory | null {
  try {
    if (typeof globalThis !== 'undefined' && 'indexedDB' in globalThis && globalThis.indexedDB) {
      return globalThis.indexedDB;
    }
    if (typeof window !== 'undefined' && window.indexedDB) {
      return window.indexedDB;
    }
  } catch {
    // Restricted browser context where accessing indexedDB throws SecurityError
  }
  return null;
}

/**
 * Wraps an `idb-keyval` UseStore with normalized error handling so Vue components and
 * repositories never call `idb-keyval` directly or leak raw DOMException details.
 */
export function createIdbKeyvalStoreAdapter(customStore: UseStore): KeyValueStoreAdapter {
  async function run<T>(fallbackCode: StorageErrorCode, operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      throw normalizeStorageError(error, fallbackCode);
    }
  }

  return {
    get<T = unknown>(key: string): Promise<T | undefined> {
      return run('READ_FAILED', () => idbGet<T>(key, customStore));
    },
    set(key: string, value: unknown): Promise<void> {
      return run('WRITE_FAILED', () => idbSet(key, value, customStore));
    },
    setMany(pairs: Array<[string, unknown]>): Promise<void> {
      return run('WRITE_FAILED', () => idbSetMany(pairs, customStore));
    },
    del(key: string): Promise<void> {
      return run('DELETE_FAILED', () => idbDel(key, customStore));
    },
    clear(): Promise<void> {
      return run('CLEAR_FAILED', () => idbClear(customStore));
    },
    keys(): Promise<string[]> {
      return run('READ_FAILED', async () => {
        const rawKeys = await idbKeys<IDBValidKey>(customStore);
        return rawKeys.map((k) => String(k));
      });
    },
    values<T = unknown>(): Promise<T[]> {
      return run('READ_FAILED', () => idbValues<T>(customStore));
    },
    entries<T = unknown>(): Promise<Array<[string, T]>> {
      return run('READ_FAILED', async () => {
        const rawEntries = await idbEntries<IDBValidKey, T>(customStore);
        return rawEntries.map(([k, v]) => [String(k), v]);
      });
    },
  };
}

/**
 * Creates Gramy AI's dedicated multi-store IndexedDB backend (`gramy-local`) backed by
 * `idb-keyval`'s typed `UseStore` and key-value operations.
 *
 * Opening a single dedicated database and creating all three object stores in
 * `onupgradeneeded` guarantees store isolation without hitting the single-store limitation
 * of `idb-keyval`'s default `createStore()` helper.
 */
export function createGramyIndexedDbBackend(
  options: CreateIndexedDbBackendOptions = {},
): GramyStorageBackend {
  const databaseName = options.databaseName ?? GRAMY_INDEXED_DB_NAME;
  const databaseVersion = options.databaseVersion ?? GRAMY_INDEXED_DB_VERSION;
  const getFactory = (): IDBFactory | null =>
    options.indexedDBFactory !== undefined ? options.indexedDBFactory : resolveDefaultIndexedDB();

  let dbPromise: Promise<IDBDatabase> | null = null;
  let openDbInstance: IDBDatabase | null = null;

  function openDatabase(): Promise<IDBDatabase> {
    if (dbPromise) {
      return dbPromise;
    }

    const factory = getFactory();
    if (!factory) {
      return Promise.reject(
        new GramyStorageError(
          'INDEXEDDB_UNAVAILABLE',
          'Local browser storage is unavailable in this environment.',
          false,
        ),
      );
    }

    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      try {
        const request = factory.open(databaseName, databaseVersion);

        request.onupgradeneeded = () => {
          const db = request.result;
          for (const storeName of ALL_STORE_NAMES) {
            if (!db.objectStoreNames.contains(storeName)) {
              db.createObjectStore(storeName);
            }
          }
        };

        request.onblocked = () => {
          dbPromise = null;
          reject(
            new GramyStorageError(
              'INITIALIZATION_FAILED',
              'Local storage initialization was blocked by another tab.',
              true,
            ),
          );
        };

        promisifyRequest(request)
          .then((db) => {
            openDbInstance = db;
            db.onversionchange = () => {
              db.close();
              openDbInstance = null;
              dbPromise = null;
            };
            resolve(db);
          })
          .catch((error) => {
            dbPromise = null;
            reject(normalizeStorageError(error, 'INITIALIZATION_FAILED'));
          });
      } catch (error) {
        dbPromise = null;
        reject(normalizeStorageError(error, 'INITIALIZATION_FAILED'));
      }
    });

    return dbPromise;
  }

  function createNamedUseStore(storeName: GramyStoreName): UseStore {
    return async <T>(
      txMode: IDBTransactionMode,
      callback: (store: IDBObjectStore) => T | PromiseLike<T>,
    ): Promise<T> => {
      const db = await openDatabase();
      const tx = db.transaction(storeName, txMode);
      return callback(tx.objectStore(storeName));
    };
  }

  return {
    databaseName,
    databaseVersion,
    conversations: createIdbKeyvalStoreAdapter(createNamedUseStore(GRAMY_STORE_NAMES.conversations)),
    conversationIndex: createIdbKeyvalStoreAdapter(
      createNamedUseStore(GRAMY_STORE_NAMES.conversationIndex),
    ),
    cacheMetadata: createIdbKeyvalStoreAdapter(createNamedUseStore(GRAMY_STORE_NAMES.cacheMetadata)),
    isAvailable(): boolean {
      return getFactory() !== null;
    },
    async initialize(): Promise<void> {
      await openDatabase();
    },
    close(): void {
      if (openDbInstance) {
        openDbInstance.close();
        openDbInstance = null;
      }
      dbPromise = null;
    },
  };
}

function cloneForStorage<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

export interface MemoryStoreHooks {
  onBeforeGet?: (storeName: GramyStoreName, key: string) => void;
  onBeforeSet?: (storeName: GramyStoreName, key: string, value: unknown) => void;
  onBeforeDel?: (storeName: GramyStoreName, key: string) => void;
  onBeforeClear?: (storeName: GramyStoreName) => void;
  onBeforeReadAll?: (storeName: GramyStoreName) => void;
  onInitialize?: () => void;
}

export interface MemoryStorageBackendOptions {
  available?: boolean;
  hooks?: MemoryStoreHooks;
}

/**
 * In-memory structured-clone backend implementing the exact same store contract as
 * `createGramyIndexedDbBackend`. Used for deterministic Node.js unit and fault-injection tests.
 */
export function createMemoryStorageBackend(
  options: MemoryStorageBackendOptions = {},
): GramyStorageBackend & {
  readonly rawStores: Record<GramyStoreName, Map<string, unknown>>;
} {
  const available = options.available ?? true;
  const hooks = options.hooks;

  const rawStores: Record<GramyStoreName, Map<string, unknown>> = {
    [GRAMY_STORE_NAMES.conversations]: new Map<string, unknown>(),
    [GRAMY_STORE_NAMES.conversationIndex]: new Map<string, unknown>(),
    [GRAMY_STORE_NAMES.cacheMetadata]: new Map<string, unknown>(),
  };

  function assertAvailable(): void {
    if (!available) {
      throw new GramyStorageError(
        'INDEXEDDB_UNAVAILABLE',
        'Local browser storage is unavailable in this environment.',
        false,
      );
    }
  }

  function buildAdapter(storeName: GramyStoreName): KeyValueStoreAdapter {
    const map = rawStores[storeName];
    return {
      async get<T = unknown>(key: string): Promise<T | undefined> {
        assertAvailable();
        try {
          hooks?.onBeforeGet?.(storeName, key);
          if (!map.has(key)) {
            return undefined;
          }
          return cloneForStorage(map.get(key) as T);
        } catch (error) {
          throw normalizeStorageError(error, 'READ_FAILED');
        }
      },
      async set(key: string, value: unknown): Promise<void> {
        assertAvailable();
        try {
          hooks?.onBeforeSet?.(storeName, key, value);
          map.set(key, cloneForStorage(value));
        } catch (error) {
          throw normalizeStorageError(error, 'WRITE_FAILED');
        }
      },
      async setMany(pairs: Array<[string, unknown]>): Promise<void> {
        assertAvailable();
        const staged: Array<[string, unknown]> = [];
        try {
          for (const [k, v] of pairs) {
            hooks?.onBeforeSet?.(storeName, k, v);
            staged.push([k, cloneForStorage(v)]);
          }
          for (const [k, v] of staged) {
            map.set(k, v);
          }
        } catch (error) {
          throw normalizeStorageError(error, 'WRITE_FAILED');
        }
      },
      async del(key: string): Promise<void> {
        assertAvailable();
        try {
          hooks?.onBeforeDel?.(storeName, key);
          map.delete(key);
        } catch (error) {
          throw normalizeStorageError(error, 'DELETE_FAILED');
        }
      },
      async clear(): Promise<void> {
        assertAvailable();
        try {
          hooks?.onBeforeClear?.(storeName);
          map.clear();
        } catch (error) {
          throw normalizeStorageError(error, 'CLEAR_FAILED');
        }
      },
      async keys(): Promise<string[]> {
        assertAvailable();
        try {
          hooks?.onBeforeReadAll?.(storeName);
          return Array.from(map.keys());
        } catch (error) {
          throw normalizeStorageError(error, 'READ_FAILED');
        }
      },
      async values<T = unknown>(): Promise<T[]> {
        assertAvailable();
        try {
          hooks?.onBeforeReadAll?.(storeName);
          return Array.from(map.values()).map((v) => cloneForStorage(v as T));
        } catch (error) {
          throw normalizeStorageError(error, 'READ_FAILED');
        }
      },
      async entries<T = unknown>(): Promise<Array<[string, T]>> {
        assertAvailable();
        try {
          hooks?.onBeforeReadAll?.(storeName);
          return Array.from(map.entries()).map(([k, v]) => [k, cloneForStorage(v as T)]);
        } catch (error) {
          throw normalizeStorageError(error, 'READ_FAILED');
        }
      },
    };
  }

  return {
    databaseName: GRAMY_INDEXED_DB_NAME,
    databaseVersion: GRAMY_INDEXED_DB_VERSION,
    conversations: buildAdapter(GRAMY_STORE_NAMES.conversations),
    conversationIndex: buildAdapter(GRAMY_STORE_NAMES.conversationIndex),
    cacheMetadata: buildAdapter(GRAMY_STORE_NAMES.cacheMetadata),
    rawStores,
    isAvailable(): boolean {
      return available;
    },
    async initialize(): Promise<void> {
      assertAvailable();
      try {
        hooks?.onInitialize?.();
      } catch (error) {
        throw normalizeStorageError(error, 'INITIALIZATION_FAILED');
      }
    },
    close(): void {
      // No-op for memory backend
    },
  };
}
