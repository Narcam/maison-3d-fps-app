// =========================================================================
// Targeted tests — scoreStore server authority & localStorage fallback
// =========================================================================
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDefaultGameConfig,
  type HighScoreEntry,
} from '../contracts/gameConfigSchema.ts';
import {
  mergeHighScores,
  persistHighScore,
  resolveHighScores,
} from './scoreStore.ts';

const STORAGE_KEY = 'maison3d_zombie_highscores_v1';

function makeScore(id: string, playerName: string, durationSec: number): HighScoreEntry {
  return {
    id,
    playerName,
    mode: 'zombie',
    durationSec,
    zombiesEliminated: 10,
    hpRemaining: 80,
    achievedAt: '2026-12-26T18:00:00.000Z',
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
});
