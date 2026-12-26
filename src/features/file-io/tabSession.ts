const SESSION_KEY = 'figmii_tab_id';
export const TAB_LOCK_PREFIX = 'figmii_tab_lock_';

let memoryTabId: string | null = null;
let heldLockTabId: string | null = null;
let releaseHeldLock: (() => void) | null = null;

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  const seg = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  const variant = (8 + Math.floor(Math.random() * 4)).toString(16);
  return `${seg()}${seg()}-${seg()}-4${seg().slice(1)}-${variant}${seg().slice(1)}-${seg()}${seg()}${seg()}`;
}

function mintTabId(): string {
  return `tab_${Date.now()}_${generateUuid()}`;
}

function readStoredTabId(): string | null {
  try {
    return sessionStorage.getItem(SESSION_KEY);
  } catch {
    return memoryTabId;
  }
}

function writeStoredTabId(tabId: string): void {
  memoryTabId = tabId;
  try {
    sessionStorage.setItem(SESSION_KEY, tabId);
  } catch {
    // sessionStorage unavailable; fall back to in-memory tabId
  }
}

export function getTabId(): string {
  let tabId = readStoredTabId();
  if (!tabId) {
    tabId = mintTabId();
    writeStoredTabId(tabId);
  }
  return tabId;
}

async function tryAcquireWebLock(tabId: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.locks || typeof navigator.locks.request !== 'function') {
    return true;
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (acquired: boolean) => {
      if (!settled) {
        settled = true;
        resolve(acquired);
      }
    };

    try {
      const requestPromise = navigator.locks.request(
        `${TAB_LOCK_PREFIX}${tabId}`,
        { mode: 'exclusive', ifAvailable: true },
        (lock) => {
          if (!lock) {
            finish(false);
            return;
          }
          heldLockTabId = tabId;
          finish(true);
          return new Promise<void>((release) => {
            releaseHeldLock = release;
          });
        },
      );
      void Promise.resolve(requestPromise).catch(() => {
        finish(true);
      });
    } catch {
      finish(true);
    }
  });
}

/**
 * Claim an exclusive Web Lock for this tab's ID.
 * If another live tab already holds the lock (e.g. browser "Duplicate Tab"
 * cloned sessionStorage), mints a fresh tabId, stores it, and locks the new ID.
 */
export async function claimTabLock(candidateTabId?: string): Promise<string> {
  const tabId = candidateTabId ?? getTabId();
  if (heldLockTabId === tabId) {
    return tabId;
  }

  if (releaseHeldLock) {
    releaseHeldLock();
    releaseHeldLock = null;
    heldLockTabId = null;
  }

  const acquired = await tryAcquireWebLock(tabId);
  if (acquired) {
    return tabId;
  }

  const freshTabId = mintTabId();
  writeStoredTabId(freshTabId);
  await tryAcquireWebLock(freshTabId);
  return freshTabId;
}

export function releaseTabLock(): void {
  if (releaseHeldLock) {
    releaseHeldLock();
    releaseHeldLock = null;
  }
  heldLockTabId = null;
  memoryTabId = null;
}
