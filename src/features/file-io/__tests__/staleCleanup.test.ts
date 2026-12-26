import 'fake-indexeddb/auto';
import {
  writeHeartbeat,
  cleanupStaleTabs,
  cleanupLegacySaves,
  isLegacyMigrated,
  STALE_THRESHOLD_MS,
} from '../staleCleanup.ts';
import { TAB_LOCK_PREFIX } from '../tabSession.ts';
import { saveToDB, loadLatestFromDB, clearDB } from '../persistenceDb.ts';
import { createEmptyDocument } from '@primitives/document-model/operations.ts';

const store: Record<string, string> = {};
const localStorageMock = {
  getItem: (key: string) => store[key] ?? null,
  setItem: (key: string, value: string) => { store[key] = value; },
  removeItem: (key: string) => { delete store[key]; },
  get length() { return Object.keys(store).length; },
  key: (i: number) => Object.keys(store)[i] ?? null,
};
vi.stubGlobal('localStorage', localStorageMock);

beforeEach(async () => {
  await clearDB();
  for (const key of Object.keys(store)) {
    delete store[key];
  }
});

describe('writeHeartbeat', () => {
  it('writes a timestamp to localStorage', () => {
    writeHeartbeat('tab-1');
    const ts = Number(store['figmii_heartbeat_tab-1']);
    expect(ts).toBeGreaterThan(0);
    expect(Date.now() - ts).toBeLessThan(1000);
  });
});

describe('cleanupStaleTabs', () => {
  it('uses a 7-day stale threshold and preserves sleeping tabs from minutes/hours ago', async () => {
    expect(STALE_THRESHOLD_MS).toBe(7 * 24 * 60 * 60 * 1000);

    const sleepingTab = 'sleeping-tab';
    // 2 minutes ago (used to be wiped under 60s threshold!)
    store[`figmii_heartbeat_${sleepingTab}`] = String(Date.now() - 120_000);
    store[`figmii_autosave_${sleepingTab}`] = JSON.stringify(createEmptyDocument('Sleeping'));
    await saveToDB(createEmptyDocument('Sleeping DB'), sleepingTab);

    await cleanupStaleTabs();

    expect(store[`figmii_heartbeat_${sleepingTab}`]).toBeDefined();
    expect(store[`figmii_autosave_${sleepingTab}`]).toBeDefined();
    expect(await loadLatestFromDB(sleepingTab)).not.toBeNull();
  });

  it('removes stale tab saves older than 7 days and corrupt non-finite heartbeats', async () => {
    const oldTab = 'old-tab';
    const corruptTab = 'corrupt-tab';
    store[`figmii_heartbeat_${oldTab}`] = String(Date.now() - STALE_THRESHOLD_MS - 60_000);
    store[`figmii_autosave_${oldTab}`] = JSON.stringify(createEmptyDocument('Old'));
    await saveToDB(createEmptyDocument('Old DB'), oldTab);

    store[`figmii_heartbeat_${corruptTab}`] = 'not-a-timestamp';
    store[`figmii_autosave_${corruptTab}`] = JSON.stringify(createEmptyDocument('Corrupt'));
    await saveToDB(createEmptyDocument('Corrupt DB'), corruptTab);

    await cleanupStaleTabs();

    expect(store[`figmii_heartbeat_${oldTab}`]).toBeUndefined();
    expect(store[`figmii_autosave_${oldTab}`]).toBeUndefined();
    expect(await loadLatestFromDB(oldTab)).toBeNull();

    expect(store[`figmii_heartbeat_${corruptTab}`]).toBeUndefined();
    expect(store[`figmii_autosave_${corruptTab}`]).toBeUndefined();
    expect(await loadLatestFromDB(corruptTab)).toBeNull();
  });

  it('preserves fresh tab saves while cleaning tabs older than 7 days', async () => {
    const staleId = 'stale';
    const freshId = 'fresh';

    store[`figmii_heartbeat_${staleId}`] = String(Date.now() - STALE_THRESHOLD_MS - 10_000);
    store[`figmii_autosave_${staleId}`] = 'x';
    await saveToDB(createEmptyDocument('Stale'), staleId);

    writeHeartbeat(freshId);
    await saveToDB(createEmptyDocument('Fresh'), freshId);

    await cleanupStaleTabs();

    expect(await loadLatestFromDB(staleId)).toBeNull();
    expect(await loadLatestFromDB(freshId)).not.toBeNull();
  });

  it('never deletes a tab that holds an active Web Lock even if its heartbeat is stale', async () => {
    const lockedId = 'background-live-tab';
    store[`figmii_heartbeat_${lockedId}`] = String(Date.now() - STALE_THRESHOLD_MS - 86_400_000);
    store[`figmii_autosave_${lockedId}`] = JSON.stringify(createEmptyDocument('Locked Live'));
    await saveToDB(createEmptyDocument('Locked Live DB'), lockedId);

    const origLocks = navigator.locks;
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        query: async () => ({
          held: [{ name: `${TAB_LOCK_PREFIX}${lockedId}`, mode: 'exclusive' }],
          pending: [],
        }),
      },
    });
    try {
      await cleanupStaleTabs();
    } finally {
      Object.defineProperty(navigator, 'locks', {
        configurable: true,
        value: origLocks,
      });
    }

    expect(store[`figmii_heartbeat_${lockedId}`]).toBeDefined();
    expect(store[`figmii_autosave_${lockedId}`]).toBeDefined();
    expect(await loadLatestFromDB(lockedId)).not.toBeNull();
  });
});

describe('Legacy migration helpers', () => {
  it('isLegacyMigrated returns false before migration', () => {
    expect(isLegacyMigrated()).toBe(false);
  });

  it('cleanupLegacySaves removes legacy key and sets migrated flag', async () => {
    store['figmii_autosave'] = JSON.stringify(createEmptyDocument('Legacy'));

    await cleanupLegacySaves();

    expect(store['figmii_autosave']).toBeUndefined();
    expect(isLegacyMigrated()).toBe(true);
  });
});
