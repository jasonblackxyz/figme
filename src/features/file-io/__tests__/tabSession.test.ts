import { claimTabLock, getTabId, releaseTabLock, TAB_LOCK_PREFIX } from '../tabSession.ts';

const store: Record<string, string> = {};
const sessionStorageMock = {
  getItem: (key: string) => store[key] ?? null,
  setItem: (key: string, value: string) => { store[key] = value; },
  removeItem: (key: string) => { delete store[key]; },
};
vi.stubGlobal('sessionStorage', sessionStorageMock);

beforeEach(() => {
  releaseTabLock();
  for (const key of Object.keys(store)) {
    delete store[key];
  }
});

describe('getTabId', () => {
  it('generates a new ID when sessionStorage is empty', () => {
    const id = getTabId();
    expect(id).toMatch(/^tab_\d+_/);
  });

  it('returns the same ID on repeated calls', () => {
    const first = getTabId();
    const second = getTabId();
    expect(first).toBe(second);
  });

  it('stores the ID in sessionStorage', () => {
    const id = getTabId();
    expect(store['figmii_tab_id']).toBe(id);
  });

  it('uses an existing ID from sessionStorage', () => {
    store['figmii_tab_id'] = 'existing-tab-id';
    expect(getTabId()).toBe('existing-tab-id');
  });

  it('falls back to in-memory tabId when sessionStorage throws', () => {
    const getSpy = vi.spyOn(sessionStorageMock, 'getItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });
    const setSpy = vi.spyOn(sessionStorageMock, 'setItem').mockImplementation(() => {
      throw new Error('SecurityError');
    });

    const first = getTabId();
    const second = getTabId();
    expect(first).toMatch(/^tab_\d+_/);
    expect(second).toBe(first);

    getSpy.mockRestore();
    setSpy.mockRestore();
  });

  it('generates a fallback UUID when crypto.randomUUID is unavailable', () => {
    const origRandomUUID = crypto.randomUUID;
    Object.defineProperty(crypto, 'randomUUID', {
      configurable: true,
      value: undefined,
    });
    try {
      const id = getTabId();
      expect(id).toMatch(/^tab_\d+_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    } finally {
      Object.defineProperty(crypto, 'randomUUID', {
        configurable: true,
        value: origRandomUUID,
      });
    }
  });
});

describe('claimTabLock', () => {
  it('mints and persists a fresh tabId when another tab already holds the Web Lock', async () => {
    store['figmii_tab_id'] = 'duplicated-tab-id';
    const origLocks = navigator.locks;
    const requestedNames: string[] = [];

    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request: (
          name: string,
          _opts: LockOptions,
          cb: (lock: Lock | null) => Promise<void> | void,
        ) => {
          requestedNames.push(name);
          if (name === `${TAB_LOCK_PREFIX}duplicated-tab-id`) {
            return Promise.resolve(cb(null));
          }
          return Promise.resolve(cb({ name, mode: 'exclusive' } as Lock));
        },
      },
    });

    try {
      const resolved = await claimTabLock('duplicated-tab-id');
      expect(resolved).not.toBe('duplicated-tab-id');
      expect(resolved).toMatch(/^tab_\d+_/);
      expect(store['figmii_tab_id']).toBe(resolved);
      expect(requestedNames).toEqual([
        `${TAB_LOCK_PREFIX}duplicated-tab-id`,
        `${TAB_LOCK_PREFIX}${resolved}`,
      ]);
    } finally {
      Object.defineProperty(navigator, 'locks', {
        configurable: true,
        value: origLocks,
      });
    }
  });
});
