import {
  deserializeDocument,
  migrateDocument,
  safeJsonParse,
  validateDocumentStructure,
} from '@primitives/document-model/serialization.ts';
import type { FIGMIIDocument } from '@primitives/document-model/types.ts';

const DB_NAME = 'figmii-persistence';
const DB_VERSION = 2;
const STORE_NAME = 'saves';
const MAX_SAVES = 5;
const OPEN_DB_TIMEOUT_MS = 3000;

export const LEGACY_LOCAL_STORAGE_KEY = 'figmii_autosave';
export const HEARTBEAT_PREFIX = 'figmii_heartbeat_';
export const AUTOSAVE_PREFIX = 'figmii_autosave_';
export const STALE_THRESHOLD_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface PersistenceSaveResult {
  ok: boolean;
  error?: string;
}

function localStorageKey(tabId: string): string {
  return `${AUTOSAVE_PREFIX}${tabId}`;
}

interface SaveRecord {
  id?: number;
  timestamp: number;
  tabId: string;
  document: FIGMIIDocument;
}

interface PersistedSnapshot {
  document: FIGMIIDocument;
  savedAt: number;
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable.'));
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Timed out waiting to open IndexedDB.'));
      }
    }, OPEN_DB_TIMEOUT_MS);

    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      cb();
    };

    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (event) => {
      const db = request.result;
      const oldVersion = event.oldVersion;

      if (oldVersion < 1) {
        // Fresh install: create store with both indexes
        const store = db.createObjectStore(STORE_NAME, {
          keyPath: 'id',
          autoIncrement: true,
        });
        store.createIndex('timestamp', 'timestamp', { unique: false });
        store.createIndex('tabId_timestamp', ['tabId', 'timestamp'], {
          unique: false,
        });
      } else if (oldVersion < 2) {
        // Upgrade from v1: add compound index for per-tab queries
        const store = request.transaction!.objectStore(STORE_NAME);
        store.createIndex('tabId_timestamp', ['tabId', 'timestamp'], {
          unique: false,
        });
      }
    };
    request.onblocked = () => {
      finish(() => reject(new Error('IndexedDB open was blocked by another tab.')));
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
      };
      if (settled) {
        db.close();
        return;
      }
      finish(() => resolve(db));
    };
    request.onerror = () => {
      finish(() => reject(request.error ?? new Error('Failed to open IndexedDB.')));
    };
  });
}

function hydrateValidatedDocument(raw: unknown): FIGMIIDocument | null {
  try {
    const validated = validateDocumentStructure(raw);
    return migrateDocument(validated);
  } catch {
    return null;
  }
}

export async function saveToDB(
  doc: FIGMIIDocument,
  tabId: string,
  savedAt = Date.now(),
): Promise<PersistenceSaveResult> {
  let db: IDBDatabase | null = null;
  try {
    db = await openDb();
    const record: SaveRecord = {
      timestamp: savedAt,
      tabId,
      document: migrateDocument(doc),
    };

    // Atomic add + per-tab pruning in a single readwrite transaction
    await new Promise<void>((resolve, reject) => {
      const tx = db!.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('tabId_timestamp');
      const range = IDBKeyRange.bound([tabId, 0], [tabId, Infinity]);

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed.'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted.'));

      const addReq = store.add(record);
      addReq.onerror = () => reject(addReq.error ?? new Error('IndexedDB add failed.'));
      addReq.onsuccess = () => {
        const countReq = index.count(range);
        countReq.onerror = () => reject(countReq.error ?? new Error('IndexedDB count failed.'));
        countReq.onsuccess = () => {
          const total = countReq.result;
          if (total <= MAX_SAVES) {
            return;
          }
          const toDelete = total - MAX_SAVES;
          const cursorReq = index.openCursor(range);
          let deleted = 0;
          cursorReq.onsuccess = () => {
            const c = cursorReq.result;
            if (c && deleted < toDelete) {
              c.delete();
              deleted++;
              c.continue();
            }
          };
          cursorReq.onerror = () => reject(cursorReq.error ?? new Error('IndexedDB prune cursor failed.'));
        };
      };
    });

    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to save to IndexedDB.',
    };
  } finally {
    db?.close();
  }
}

async function loadLatestSnapshotFromDB(tabId: string): Promise<PersistedSnapshot | null> {
  const db = await openDb();
  try {
    return await new Promise<PersistedSnapshot | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const index = tx.objectStore(STORE_NAME).index('tabId_timestamp');
      const range = IDBKeyRange.bound([tabId, 0], [tabId, Infinity]);
      const cursor = index.openCursor(range, 'prev');
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (!c) {
          resolve(null);
          return;
        }
        const record = c.value as Partial<SaveRecord> | undefined;
        const doc = hydrateValidatedDocument(record?.document);
        if (doc) {
          const ts = typeof record?.timestamp === 'number' && Number.isFinite(record.timestamp)
            ? record.timestamp
            : 0;
          resolve({ document: doc, savedAt: ts });
          return;
        }
        // Corrupt snapshot — walk backward to older retained snapshots
        c.continue();
      };
      cursor.onerror = () => reject(cursor.error ?? new Error('IndexedDB read failed.'));
    });
  } finally {
    db.close();
  }
}

export async function loadLatestFromDB(
  tabId: string,
): Promise<FIGMIIDocument | null> {
  const snapshot = await loadLatestSnapshotFromDB(tabId);
  return snapshot?.document ?? null;
}

export async function clearDB(): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function clearTabFromDB(tabId: string): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const index = tx.objectStore(STORE_NAME).index('tabId_timestamp');
      const range = IDBKeyRange.bound([tabId, 0], [tabId, Infinity]);
      const cursor = index.openCursor(range);
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (c) {
          c.delete();
          c.continue();
        }
      };
      cursor.onerror = () => reject(cursor.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// --- localStorage helpers ---

function loadSnapshotFromLocalStorage(tabId: string): PersistedSnapshot | null {
  try {
    const saved = localStorage.getItem(localStorageKey(tabId));
    if (!saved) return null;
    const parsed = safeJsonParse(saved);
    if (
      typeof parsed === 'object'
      && parsed !== null
      && !Array.isArray(parsed)
      && 'savedAt' in parsed
      && 'document' in parsed
      && typeof (parsed as { savedAt: unknown }).savedAt === 'number'
      && Number.isFinite((parsed as { savedAt: number }).savedAt)
    ) {
      const envelope = parsed as { savedAt: number; document: unknown };
      const doc = typeof envelope.document === 'string'
        ? deserializeDocument(envelope.document)
        : hydrateValidatedDocument(envelope.document);
      if (doc) {
        return { document: doc, savedAt: envelope.savedAt };
      }
      return null;
    }

    // Legacy bare document JSON without savedAt envelope
    const doc = hydrateValidatedDocument(parsed);
    return doc ? { document: doc, savedAt: 0 } : null;
  } catch {
    // Invalid JSON or storage unavailable
    return null;
  }
}

export function loadFromLocalStorage(tabId: string): FIGMIIDocument | null {
  return loadSnapshotFromLocalStorage(tabId)?.document ?? null;
}

export function saveToLocalStorage(
  doc: FIGMIIDocument,
  tabId: string,
  savedAt = Date.now(),
): PersistenceSaveResult {
  try {
    const payload = JSON.stringify({
      savedAt,
      document: migrateDocument(doc),
    });
    localStorage.setItem(localStorageKey(tabId), payload);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to save to localStorage.',
    };
  }
}

export function clearTabFromLocalStorage(tabId: string): void {
  try {
    localStorage.removeItem(localStorageKey(tabId));
  } catch {
    // Storage unavailable
  }
}

// --- Unified loaders ---

export async function loadPersistedDocument(
  tabId: string,
): Promise<FIGMIIDocument | null> {
  let idbSnapshot: PersistedSnapshot | null = null;
  try {
    idbSnapshot = await loadLatestSnapshotFromDB(tabId);
  } catch {
    // IndexedDB unavailable — rely on localStorage
  }

  const lsSnapshot = loadSnapshotFromLocalStorage(tabId);

  if (idbSnapshot && lsSnapshot) {
    return lsSnapshot.savedAt > idbSnapshot.savedAt
      ? lsSnapshot.document
      : idbSnapshot.document;
  }
  return idbSnapshot?.document ?? lsSnapshot?.document ?? null;
}

// --- Legacy v1 loaders (migration only) ---

export async function loadLegacyDocument(): Promise<FIGMIIDocument | null> {
  // Try IndexedDB: get most recent valid record regardless of tabId
  try {
    const db = await openDb();
    try {
      const doc = await new Promise<FIGMIIDocument | null>(
        (resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const index = tx.objectStore(STORE_NAME).index('timestamp');
          const cursor = index.openCursor(null, 'prev');
          cursor.onsuccess = () => {
            const c = cursor.result;
            if (!c) {
              resolve(null);
              return;
            }
            const candidate = hydrateValidatedDocument((c.value as Partial<SaveRecord> | undefined)?.document);
            if (candidate) {
              resolve(candidate);
              return;
            }
            c.continue();
          };
          cursor.onerror = () => reject(cursor.error);
        },
      );
      if (doc) return doc;
    } finally {
      db.close();
    }
  } catch {
    // IndexedDB unavailable
  }

  // Fall back to legacy localStorage key
  try {
    const saved = localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
    if (saved) return deserializeDocument(saved);
  } catch {
    // Invalid JSON or storage unavailable
  }
  return null;
}

export async function cleanupLegacyDB(): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (c) {
          const record = c.value as SaveRecord;
          if (record.tabId === undefined || record.tabId === null) {
            c.delete();
          }
          c.continue();
        }
      };
      cursor.onerror = () => reject(cursor.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function collectRecentHeartbeatTabIds(now: number): Set<string> {
  const activeTabs = new Set<string>();
  try {
    if (typeof localStorage === 'undefined' || typeof localStorage.length !== 'number') {
      return activeTabs;
    }
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(HEARTBEAT_PREFIX)) continue;
      const raw = localStorage.getItem(key);
      const ts = raw === null || raw.trim() === '' ? NaN : Number(raw);
      if (Number.isFinite(ts) && now - ts <= STALE_THRESHOLD_MS) {
        activeTabs.add(key.slice(HEARTBEAT_PREFIX.length));
      }
    }
  } catch {
    // localStorage unavailable
  }
  return activeTabs;
}

export async function enforceGlobalCap(
  maxRecords = 50,
  extraProtectedTabs?: ReadonlySet<string>,
): Promise<void> {
  const protectedTabs = collectRecentHeartbeatTabIds(Date.now());
  if (extraProtectedTabs) {
    for (const tabId of extraProtectedTabs) {
      protectedTabs.add(tabId);
    }
  }

  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const getAllReq = store.getAll();

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);

      getAllReq.onerror = () => reject(getAllReq.error);
      getAllReq.onsuccess = () => {
        const records = getAllReq.result as SaveRecord[];
        if (records.length <= maxRecords) return;

        // Identify the newest record id per protected tab so we never evict a live tab's latest save
        const newestByProtectedTab = new Map<string, SaveRecord>();
        for (const record of records) {
          if (!record.tabId || !protectedTabs.has(record.tabId) || record.id === undefined) continue;
          const current = newestByProtectedTab.get(record.tabId);
          if (
            !current
            || record.timestamp > current.timestamp
            || (record.timestamp === current.timestamp && (record.id ?? 0) > (current.id ?? 0))
          ) {
            newestByProtectedTab.set(record.tabId, record);
          }
        }
        const protectedRecordIds = new Set<number>();
        for (const rec of newestByProtectedTab.values()) {
          if (rec.id !== undefined) protectedRecordIds.add(rec.id);
        }

        const sorted = [...records].sort(
          (a, b) => a.timestamp - b.timestamp || (a.id ?? 0) - (b.id ?? 0),
        );

        let toDelete = records.length - maxRecords;
        for (const record of sorted) {
          if (toDelete <= 0) break;
          if (record.id === undefined) continue;
          if (protectedRecordIds.has(record.id)) continue;
          store.delete(record.id);
          toDelete--;
        }
      };
    });
  } finally {
    db.close();
  }
}
