// =========================================================================
// Unit Tests — Google Drive Loader, OAuth Token, Local Cache & Prod/Dev
// =========================================================================
import { describe, expect, it, vi } from 'vitest';
import { createDefaultGameConfig } from '../contracts/gameConfigSchema.ts';
import { createDemoPlan } from './demoPlan.ts';
import {
  DriveApiError,
  STORAGE_DRIVE_FOLDER_KEY,
  STORAGE_DRIVE_TOKEN_KEY,
  TOKEN_EXPIRY_MARGIN_MS,
  createSafeFetch,
  disconnectDrive,
  fetchPlanFromDrive,
  getValidDriveToken,
  normalizeDriveFolderId,
  resolveDriveFolderId,
  saveDriveToken,
  type FetchLike,
} from './drivePlanLoader.ts';
import {
  STORAGE_PLAN_CACHE_KEY,
  clearCachedPlan,
  loadCachedPlan,
  saveCachedPlan,
} from './planCache.ts';
import { loadGameConfigResult, loadInitialPlan, saveGameConfig } from './planLoader.ts';

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    get length(): number {
      return map.size;
    },
    clear(): void {
      map.clear();
    },
    getItem(key: string): string | null {
      return map.get(key) ?? null;
    },
    key(index: number): string | null {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string): void {
      map.delete(key);
    },
    setItem(key: string, value: string): void {
      map.set(key, value);
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('normalizeDriveFolderId & resolveDriveFolderId', () => {
  it('accepts a valid raw folder ID', () => {
    expect(normalizeDriveFolderId('  1AbCdeFgHiJkLmNoPqR_123-xyz  ')).toBe(
      '1AbCdeFgHiJkLmNoPqR_123-xyz'
    );
  });

  it('extracts folder ID from standard and multi-account Drive URLs', () => {
    expect(
      normalizeDriveFolderId(
        'https://drive.google.com/drive/folders/1FolderID_987654?usp=sharing'
      )
    ).toBe('1FolderID_987654');
    expect(
      normalizeDriveFolderId(
        'https://drive.google.com/drive/u/0/folders/1AnotherFolder-42/'
      )
    ).toBe('1AnotherFolder-42');
  });

  it('explicitly rejects an email address containing @', () => {
    expect(() => normalizeDriveFolderId('user@example.com')).toThrow(/@|e-mail/i);
  });

  it('rejects empty or invalid characters', () => {
    expect(() => normalizeDriveFolderId('   ')).toThrow();
    expect(() => normalizeDriveFolderId('bad id with spaces!')).toThrow();
  });

  it('prioritizes localStorage over envFolderId', () => {
    const store = createMemoryStorage({
      [STORAGE_DRIVE_FOLDER_KEY]: 'https://drive.google.com/drive/folders/1UserOverrideID',
    });
    expect(
      resolveDriveFolderId({ envFolderId: '1DefaultEnvFolderID', storage: store })
    ).toBe('1UserOverrideID');

    store.removeItem(STORAGE_DRIVE_FOLDER_KEY);
    expect(
      resolveDriveFolderId({ envFolderId: '1DefaultEnvFolderID', storage: store })
    ).toBe('1DefaultEnvFolderID');
  });
});

describe('createSafeFetch ([ARCH-06])', () => {
  it('binds custom fetch to globalThis to prevent Illegal invocation', async () => {
    const strictFetch = function (
      this: unknown,
      _input: RequestInfo | URL,
      _init?: RequestInit
    ): Promise<Response> {
      if (this !== globalThis) {
        throw new TypeError('Illegal invocation');
      }
      return Promise.resolve(jsonResponse({ ok: true }));
    };

    const holder = { fetch: createSafeFetch(strictFetch) };
    const res = await holder.fetch('https://example.test/ping');
    expect(res.ok).toBe(true);
  });

  it('preserves globalThis context inside fetchPlanFromDrive', async () => {
    const demoPlan = createDemoPlan();
    const calls: string[] = [];
    const strictFetch: FetchLike = function (
      this: unknown,
      input: RequestInfo | URL
    ): Promise<Response> {
      if (this !== globalThis) {
        throw new TypeError('Illegal invocation');
      }
      const url = String(input);
      calls.push(url);
      if (url.includes('/drive/v3/files?')) {
        return Promise.resolve(
          jsonResponse({
            files: [
              {
                id: 'file_12345',
                name: 'plan_maison.json',
                modifiedTime: '2026-12-27T18:00:00.000Z',
              },
            ],
          })
        );
      }
      return Promise.resolve(jsonResponse(demoPlan));
    };

    const result = await fetchPlanFromDrive({
      accessToken: 'tok_valid',
      folderId: '1FolderID_987654',
      fetchFn: strictFetch,
    });
    expect(result.fileId).toBe('file_12345');
    expect(result.plan.metadata.name).toBe(demoPlan.metadata.name);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toContain('alt=media');
  });
});

describe('OAuth token lifecycle ([SEC-06])', () => {
  it('stores and retrieves a valid token outside the 60s margin', () => {
    const store = createMemoryStorage();
    const now = 1_700_000_000_000;
    saveDriveToken('tok_abc', 3600, now, store);

    const valid = getValidDriveToken(now + 10_000, store);
    expect(valid).not.toBeNull();
    expect(valid?.accessToken).toBe('tok_abc');
  });

  it('treats a token within the 60s expiry margin as expired and purges it', () => {
    const store = createMemoryStorage();
    const now = 1_700_000_000_000;
    saveDriveToken('tok_expiring', 120, now, store);

    // At 60s remaining (exact margin boundary), token must be rejected and removed.
    const expired = getValidDriveToken(now + 120_000 - TOKEN_EXPIRY_MARGIN_MS, store);
    expect(expired).toBeNull();
    expect(store.getItem(STORAGE_DRIVE_TOKEN_KEY)).toBeNull();
  });

  it('purges token on HTTP 401 and flags requiresReauth', async () => {
    const store = createMemoryStorage();
    saveDriveToken('tok_stale', 3600, Date.now(), store);

    const unauthorizedFetch: FetchLike = () =>
      Promise.resolve(jsonResponse({ error: { message: 'Invalid Credentials' } }, 401));

    await expect(
      fetchPlanFromDrive({
        accessToken: 'tok_stale',
        folderId: '1FolderID_987654',
        fetchFn: unauthorizedFetch,
        storage: store,
      })
    ).rejects.toSatisfy((err: unknown) => {
      return err instanceof DriveApiError && err.status === 401 && err.requiresReauth;
    });

    expect(store.getItem(STORAGE_DRIVE_TOKEN_KEY)).toBeNull();
  });

  it('purges token on explicit disconnect', () => {
    const store = createMemoryStorage();
    saveDriveToken('tok_connected', 3600, Date.now(), store);
    disconnectDrive(store);
    expect(store.getItem(STORAGE_DRIVE_TOKEN_KEY)).toBeNull();
  });
});

describe('Local plan cache (planCache.ts)', () => {
  it('saves and reloads a valid plan with metadata', () => {
    const store = createMemoryStorage();
    const demo = createDemoPlan();
    const saved = saveCachedPlan(
      demo,
      {
        source: 'drive',
        savedAt: '2026-12-27T18:00:00.000Z',
        driveModifiedTime: '2026-12-27T17:55:00.000Z',
      },
      store
    );
    expect(saved).toBe(true);

    const loaded = loadCachedPlan(store);
    expect(loaded).not.toBeNull();
    expect(loaded?.source).toBe('drive');
    expect(loaded?.planName).toBe(demo.metadata.name);
    expect(loaded?.driveModifiedTime).toBe('2026-12-27T17:55:00.000Z');
  });

  it('purges cache silently on corrupted JSON or invalid Zod schema', () => {
    const store = createMemoryStorage({
      [STORAGE_PLAN_CACHE_KEY]: '{not-valid-json',
    });
    expect(loadCachedPlan(store)).toBeNull();
    expect(store.getItem(STORAGE_PLAN_CACHE_KEY)).toBeNull();

    store.setItem(
      STORAGE_PLAN_CACHE_KEY,
      JSON.stringify({
        version: 1,
        source: 'drive',
        savedAt: '2026-12-27T18:00:00.000Z',
        planName: 'Bad',
        plan: { invalid: true },
      })
    );
    expect(loadCachedPlan(store)).toBeNull();
    expect(store.getItem(STORAGE_PLAN_CACHE_KEY)).toBeNull();
  });

  it('handles QuotaExceededError gracefully when saving', () => {
    const fullStorage = createMemoryStorage();
    fullStorage.setItem = (): void => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    };
    expect(saveCachedPlan(createDemoPlan(), { source: 'file' }, fullStorage)).toBe(false);
    clearCachedPlan(fullStorage);
  });
});

describe('Prod vs Dev /api/* isolation', () => {
  it('never calls /api/live-plan or /api/game-config in production mode', async () => {
    const fetchSpy = vi.fn<FetchLike>(() =>
      Promise.reject(new Error('Should not be called in prod'))
    );
    const store = createMemoryStorage();

    const planResult = await loadInitialPlan({
      isProd: true,
      fetchFn: fetchSpy,
      storage: store,
    });
    expect(planResult.source).toBe('demo');

    const configResult = await loadGameConfigResult({
      isProd: true,
      fetchFn: fetchSpy,
      storage: store,
    });
    expect(configResult.fromServer).toBe(false);

    const saved = await saveGameConfig(createDefaultGameConfig(), {
      isProd: true,
      fetchFn: fetchSpy,
      storage: store,
    });
    expect(saved).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('loads cached plan immediately in prod when available without calling fetch', async () => {
    const fetchSpy = vi.fn<FetchLike>(() =>
      Promise.reject(new Error('Should not be called in prod'))
    );
    const store = createMemoryStorage();
    const demo = createDemoPlan();
    saveCachedPlan(
      demo,
      { source: 'drive', driveModifiedTime: '2026-12-27T18:10:00.000Z' },
      store
    );

    const planResult = await loadInitialPlan({
      isProd: true,
      fetchFn: fetchSpy,
      storage: store,
    });
    expect(planResult.source).toBe('cache');
    expect(planResult.syncedAt).toBe('2026-12-27T18:10:00.000Z');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('calls /api/live-plan in dev mode', async () => {
    const demo = createDemoPlan();
    const fetchSpy = vi.fn<FetchLike>(() => Promise.resolve(jsonResponse(demo)));
    const store = createMemoryStorage();

    const planResult = await loadInitialPlan({
      isProd: false,
      fetchFn: fetchSpy,
      storage: store,
    });
    expect(planResult.source).toBe('live');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('/api/live-plan');
  });
});
