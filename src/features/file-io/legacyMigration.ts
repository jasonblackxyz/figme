/**
 * One-time rollback-safe migration from the pre-rename "figme" storage namespace to "figmii".
 * Runs at app startup. Safe to call on every load — a sentinel prevents re-runs.
 * Legacy keys and IndexedDB records are preserved read-only so rollback never loses data.
 *
 * Legacy namespaces covered (keys/DB names built at runtime to prevent future
 * find-and-replace passes from accidentally rewriting both sides of the map):
 *   - localStorage:   <legacy>_autosave, <legacy>_autosave_<tabId>,
 *                     <legacy>_heartbeat_<tabId>, <legacy>_v2_migrated
 *   - sessionStorage: <legacy>_tab_id
 *   - IndexedDB:      <legacy>-persistence (read-only copy of its 'saves' store)
 */

const LEGACY_PREFIX = 'fig' + 'me';
const NEW_PREFIX = 'figmii';

const SENTINEL_KEY = `${NEW_PREFIX}_migration_v1`;
const OLD_DB_NAME = `${LEGACY_PREFIX}-persistence`;
const NEW_DB_NAME = `${NEW_PREFIX}-persistence`;
const STORE_NAME = 'saves';
const DB_VERSION = 2;
const OPEN_TIMEOUT_MS = 3000;

interface LegacySaveRecord {
  id?: number;
  timestamp: number;
  tabId: string;
  document: unknown;
}

export async function migrateFigmeToFigmii(): Promise<void> {
  try {
    if (localStorage.getItem(SENTINEL_KEY) === 'true') return;
  } catch {
    return;
  }

  try {
    migrateLocalStorage();
    migrateSessionStorage();
    await migrateIndexedDB();
    localStorage.setItem(SENTINEL_KEY, 'true');
  } catch (err) {
    console.warn('[FIGMII] Legacy storage migration failed:', err);
  }
}

function renamedKey(oldKey: string): string | null {
  const oldAutosave = `${LEGACY_PREFIX}_autosave`;
  const oldV2 = `${LEGACY_PREFIX}_v2_migrated`;
  const oldAutosavePrefix = `${LEGACY_PREFIX}_autosave_`;
  const oldHeartbeatPrefix = `${LEGACY_PREFIX}_heartbeat_`;

  if (oldKey === oldAutosave) return `${NEW_PREFIX}_autosave`;
  if (oldKey === oldV2) return `${NEW_PREFIX}_v2_migrated`;
  if (oldKey.startsWith(oldAutosavePrefix)) {
    return `${NEW_PREFIX}_autosave_${oldKey.slice(oldAutosavePrefix.length)}`;
  }
  if (oldKey.startsWith(oldHeartbeatPrefix)) {
    return `${NEW_PREFIX}_heartbeat_${oldKey.slice(oldHeartbeatPrefix.length)}`;
  }
  return null;
}

function migrateLocalStorage(): void {
  const copies: Array<[string, string]> = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key) continue;
    const newKey = renamedKey(key);
    if (newKey) copies.push([key, newKey]);
  }
  for (const [oldKey, newKey] of copies) {
    const value = localStorage.getItem(oldKey);
    if (value !== null && localStorage.getItem(newKey) === null) {
      localStorage.setItem(newKey, value);
    }
    // Keep legacy key read-only for rollback safety
  }
}

function migrateSessionStorage(): void {
  try {
    const oldTabIdKey = `${LEGACY_PREFIX}_tab_id`;
    const newTabIdKey = `${NEW_PREFIX}_tab_id`;
    const tabId = sessionStorage.getItem(oldTabIdKey);
    if (tabId !== null && sessionStorage.getItem(newTabIdKey) === null) {
      sessionStorage.setItem(newTabIdKey, tabId);
    }
    // Keep legacy session key read-only for rollback safety
  } catch {
    // sessionStorage unavailable
  }
}

async function migrateIndexedDB(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  if (!(await databaseExists(OLD_DB_NAME))) return;

  const oldDb = await openExistingDbReadOnly(OLD_DB_NAME);
  if (!oldDb) return;

  let records: LegacySaveRecord[] = [];
  try {
    if (!oldDb.objectStoreNames.contains(STORE_NAME)) return;
    records = await new Promise<LegacySaveRecord[]>((resolve, reject) => {
      const tx = oldDb.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result as LegacySaveRecord[]);
      req.onerror = () => reject(req.error);
    });
  } finally {
    oldDb.close();
  }

  if (records.length > 0) {
    const newDb = await openTargetDb(NEW_DB_NAME);
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = newDb.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        for (const rec of records) {
          const { id: _id, ...rest } = rec;
          store.add(rest);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      newDb.close();
    }
  }
  // Keep legacy IndexedDB database intact and read-only for rollback safety
}

async function databaseExists(name: string): Promise<boolean> {
  if (typeof indexedDB.databases === 'function') {
    try {
      const dbs = await indexedDB.databases();
      return dbs.some((db) => db.name === name);
    } catch {
      // fall through to non-creating probe
    }
  }

  // Probe without creating an empty database if it does not exist:
  // aborting inside onupgradeneeded when oldVersion === 0 cancels DB creation.
  return new Promise((resolve) => {
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    }, OPEN_TIMEOUT_MS);

    const finish = (exists: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      resolve(exists);
    };

    let abortedNewDb = false;
    const req = indexedDB.open(name);
    req.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) {
        abortedNewDb = true;
        req.transaction?.abort();
      }
    };
    req.onblocked = () => finish(false);
    req.onsuccess = () => {
      const db = req.result;
      const hasStore = !abortedNewDb && db.objectStoreNames.contains(STORE_NAME);
      db.close();
      finish(hasStore);
    };
    req.onerror = () => finish(false);
  });
}

function openExistingDbReadOnly(name: string): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`Timed out opening legacy IndexedDB "${name}".`));
      }
    }, OPEN_TIMEOUT_MS);

    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      cb();
    };

    let abortedNewDb = false;
    const req = indexedDB.open(name);
    req.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) {
        abortedNewDb = true;
        req.transaction?.abort();
      }
    };
    req.onblocked = () => {
      finish(() => reject(new Error(`Opening legacy IndexedDB "${name}" was blocked.`)));
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      if (settled || abortedNewDb) {
        db.close();
        finish(() => resolve(null));
        return;
      }
      finish(() => resolve(db));
    };
    req.onerror = () => {
      if (abortedNewDb) {
        finish(() => resolve(null));
        return;
      }
      finish(() => reject(req.error ?? new Error(`Failed to open legacy IndexedDB "${name}".`)));
    };
  });
}

function openTargetDb(name: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`Timed out opening IndexedDB "${name}".`));
      }
    }, OPEN_TIMEOUT_MS);

    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      cb();
    };

    const req = indexedDB.open(name, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, {
          keyPath: 'id',
          autoIncrement: true,
        });
        store.createIndex('timestamp', 'timestamp', { unique: false });
        store.createIndex('tabId_timestamp', ['tabId', 'timestamp'], {
          unique: false,
        });
      }
    };
    req.onblocked = () => {
      finish(() => reject(new Error(`Opening IndexedDB "${name}" was blocked.`)));
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => db.close();
      if (settled) {
        db.close();
        return;
      }
      finish(() => resolve(db));
    };
    req.onerror = () => {
      finish(() => reject(req.error ?? new Error(`Failed to open IndexedDB "${name}".`)));
    };
  });
}
