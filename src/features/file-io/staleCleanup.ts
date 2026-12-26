import {
  AUTOSAVE_PREFIX,
  clearTabFromDB,
  cleanupLegacyDB,
  enforceGlobalCap,
  HEARTBEAT_PREFIX,
  LEGACY_LOCAL_STORAGE_KEY,
  STALE_THRESHOLD_MS,
} from './persistenceDb.ts';
import { TAB_LOCK_PREFIX } from './tabSession.ts';

export { STALE_THRESHOLD_MS } from './persistenceDb.ts';

const LEGACY_MIGRATED_KEY = 'figmii_v2_migrated';

export function writeHeartbeat(tabId: string): void {
  try {
    localStorage.setItem(`${HEARTBEAT_PREFIX}${tabId}`, String(Date.now()));
  } catch {
    // Storage unavailable
  }
}

async function getLockedTabIds(): Promise<Set<string>> {
  const locked = new Set<string>();
  if (typeof navigator === 'undefined' || !navigator.locks || typeof navigator.locks.query !== 'function') {
    return locked;
  }
  try {
    const state = await navigator.locks.query();
    for (const lock of [...(state.held ?? []), ...(state.pending ?? [])]) {
      if (lock.name?.startsWith(TAB_LOCK_PREFIX)) {
        locked.add(lock.name.slice(TAB_LOCK_PREFIX.length));
      }
    }
  } catch {
    // Web Locks query unavailable — fall back to heartbeat timestamps
  }
  return locked;
}

export async function cleanupStaleTabs(): Promise<void> {
  const now = Date.now();
  const lockedTabIds = await getLockedTabIds();
  const staleTabIds: string[] = [];

  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(HEARTBEAT_PREFIX)) continue;

      const tabId = key.slice(HEARTBEAT_PREFIX.length);
      if (lockedTabIds.has(tabId)) continue;

      const raw = localStorage.getItem(key);
      const ts = raw === null || raw.trim() === '' ? NaN : Number(raw);
      if (!Number.isFinite(ts) || now - ts > STALE_THRESHOLD_MS) {
        staleTabIds.push(tabId);
      }
    }

    for (const tabId of staleTabIds) {
      try {
        localStorage.removeItem(`${HEARTBEAT_PREFIX}${tabId}`);
        localStorage.removeItem(`${AUTOSAVE_PREFIX}${tabId}`);
      } catch {
        // Storage unavailable
      }
      await clearTabFromDB(tabId).catch(() => {});
    }
  } catch {
    // localStorage unavailable
  }

  // Global safety cap on IndexedDB records (protecting live locked/recent tabs)
  await enforceGlobalCap(50, lockedTabIds).catch(() => {});
}

export function isLegacyMigrated(): boolean {
  try {
    return localStorage.getItem(LEGACY_MIGRATED_KEY) === 'true';
  } catch {
    return false;
  }
}

export async function cleanupLegacySaves(): Promise<void> {
  try {
    localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
  } catch {
    // Storage unavailable
  }
  await cleanupLegacyDB().catch(() => {});
  try {
    localStorage.setItem(LEGACY_MIGRATED_KEY, 'true');
  } catch {
    // Storage unavailable
  }
}
