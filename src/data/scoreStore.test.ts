// =========================================================================
// Targeted tests — scoreStore server authority & localStorage fallback
// =========================================================================
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HighScoreEntrySchema,
  createDefaultGameConfig,
  type HighScoreEntry,
  type ScorePlatform,
} from '../contracts/gameConfigSchema.ts';
import {
  filterHighScoresByPlatform,
  mergeHighScores,
  persistHighScore,
  recordHighScore,
  resolveHighScores,
} from './scoreStore.ts';

const STORAGE_KEY = 'maison3d_zombie_highscores_v1';

function makeScore(
  id: string,
  playerName: string,
  durationSec: number,
  platform: ScorePlatform = 'desktop'
): HighScoreEntry {
  return {
    id,
    playerName,
    mode: 'zombie',
    durationSec,
    zombiesEliminated: 10,
    hpRemaining: 80,
    achievedAt: '2026-12-26T18:00:00.000Z',
    platform,
  };
}

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

describe('scoreStore server authority and fallback', () => {
  const originalWindow = globalThis.window;
  const originalFetch = globalThis.fetch;
  let storage: Storage;

  beforeEach(() => {
    storage = createMemoryStorage();
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: storage },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    if (originalWindow === undefined) {
      Reflect.deleteProperty(globalThis, 'window');
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: originalWindow,
        configurable: true,
        writable: true,
      });
    }
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('overwrites stale localStorage scores when server returns an empty list', () => {
    storage.setItem(STORAGE_KEY, JSON.stringify([makeScore('old_1', 'Ancien', 45)]));

    const resolved = resolveHighScores([], true);
    expect(resolved).toEqual([]);
    expect(JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null')).toEqual([]);

    // mergeHighScores defaults to server-authoritative behavior
    storage.setItem(STORAGE_KEY, JSON.stringify([makeScore('old_2', 'Cache', 30)]));
    expect(mergeHighScores([])).toEqual([]);
    expect(JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null')).toEqual([]);
  });

  it('replaces stale localStorage entries with authoritative non-empty server scores', () => {
    storage.setItem(STORAGE_KEY, JSON.stringify([makeScore('old_1', 'Ancien', 25)]));
    const serverScore = makeScore('srv_1', 'Serveur', 60);

    const resolved = resolveHighScores([serverScore], true);
    expect(resolved).toEqual([serverScore]);
    expect(JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null')).toEqual([serverScore]);
  });

  it('falls back to localStorage only when /api/game-config is unavailable', () => {
    const cached = makeScore('local_1', 'HorsLigne', 55);
    storage.setItem(STORAGE_KEY, JSON.stringify([cached]));

    const resolved = resolveHighScores([], false);
    expect(resolved).toEqual([cached]);
    expect(JSON.parse(storage.getItem(STORAGE_KEY) ?? 'null')).toEqual([cached]);
  });

  it('does not revive stale localStorage scores during persistHighScore when server is authoritative', async () => {
    storage.setItem(STORAGE_KEY, JSON.stringify([makeScore('old_1', 'Ancien', 10)]));
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true });

    const config = createDefaultGameConfig();
    const res = await persistHighScore(
      config,
      {
        playerName: 'Nouveau',
        timeMs: 90_000,
        dateIso: '2026-12-26T20:00:00.000Z',
        hpRemaining: 75,
        zombiesEliminated: 10,
      },
      true
    );

    expect(res.savedToServer).toBe(true);
    expect(res.scores).toHaveLength(1);
    expect(res.scores[0]?.playerName).toBe('Nouveau');
    expect(config.highScores.map((s) => s.playerName)).toEqual(['Nouveau']);
    expect(JSON.parse(storage.getItem(STORAGE_KEY) ?? '[]')).toHaveLength(1);
  });

  it('saves and filters scores separately by platform (desktop vs mobile)', () => {
    const desktopSeed = makeScore('d_1', 'PC_Fast', 40, 'desktop');
    const mobileSeed = makeScore('m_1', 'Mob_Prev', 90, 'mobile');

    const addedMobile = recordHighScore([desktopSeed, mobileSeed], {
      playerName: 'Mob_Best',
      timeMs: 65_000,
      dateIso: '2026-12-27T10:00:00.000Z',
      hpRemaining: 85,
      zombiesEliminated: 10,
      platform: 'mobile',
    });

    expect(addedMobile.entry.platform).toBe('mobile');
    // Best on mobile even though desktop has a faster 40s score
    expect(addedMobile.rank).toBe(1);
    expect(addedMobile.isNewRecord).toBe(true);

    const desktopBoard = filterHighScoresByPlatform(addedMobile.scores, 'desktop');
    const mobileBoard = filterHighScoresByPlatform(addedMobile.scores, 'mobile');

    expect(desktopBoard.map((s) => s.playerName)).toEqual(['PC_Fast']);
    expect(mobileBoard.map((s) => s.playerName)).toEqual(['Mob_Best', 'Mob_Prev']);
  });

  it('defaults legacy scores without platform (and optional id) to desktop deterministically', () => {
    const legacyRaw = {
      playerName: 'AncienJoueur',
      mode: 'zombie',
      durationSec: 52.345,
      zombiesEliminated: 10,
      hpRemaining: 60,
      achievedAt: '2026-12-20T14:30:00.000Z',
    };

    const parsed1 = HighScoreEntrySchema.parse(legacyRaw);
    const parsed2 = HighScoreEntrySchema.parse(legacyRaw);
    expect(parsed1.platform).toBe('desktop');
    expect(parsed1.id).toBeTruthy();
    expect(parsed1.id).toBe(parsed2.id);

    storage.setItem(STORAGE_KEY, JSON.stringify([legacyRaw]));
    const resolved = resolveHighScores([], false);
    expect(resolved).toHaveLength(1);
    expect(resolved[0]?.platform).toBe('desktop');
    expect(resolved[0]?.playerName).toBe('AncienJoueur');
    expect(filterHighScoresByPlatform(resolved, 'desktop')).toHaveLength(1);
    expect(filterHighScoresByPlatform(resolved, 'mobile')).toHaveLength(0);
  });
});
