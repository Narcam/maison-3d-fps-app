// =========================================================================
// Unit Tests — Lot M6 Google Drive Shared Leaderboard Sync
// Covers normalizeDriveFileId, OAuth scope upgrade/purge, mergeScoreLists,
// preflight conflict retry ([ARCH-06]), Zod/HTTP negative cases, and safeFetch.
// =========================================================================
import { describe, expect, it } from 'vitest';
import type { HighScoreEntry, ScorePlatform } from '../contracts/gameConfigSchema.ts';
import {
  DRIVE_READONLY_SCOPE,
  DRIVE_READWRITE_SCOPE,
  STORAGE_DRIVE_TOKEN_KEY,
  getValidDriveToken,
  normalizeDriveFileId,
  resolveRequiredDriveScope,
  saveDriveToken,
  type FetchLike,
} from './drivePlanLoader.ts';
import {
  DriveScoreSync,
  mergeScoreLists,
} from './driveScoreSync.ts';
import { readLocalHighScores, writeLocalHighScores } from './scoreStore.ts';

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

function makeScore(
  id: string,
  playerName: string,
  durationSec: number,
  platform: ScorePlatform = 'desktop',
  achievedAt = '2026-12-27T18:00:00.000Z'
): HighScoreEntry {
  return {
    id,
    playerName,
    mode: 'zombie',
    durationSec,
    zombiesEliminated: 10,
    hpRemaining: 80,
    achievedAt,
    platform,
  };
}

describe('normalizeDriveFileId & OAuth scope resolution', () => {
  it('accepts a valid raw file ID', () => {
    expect(normalizeDriveFileId('  1ScoreFile_AbCdEf-12345  ')).toBe(
      '1ScoreFile_AbCdEf-12345'
    );
  });

  it('extracts file ID from /file/d/<ID>/view and ?id=<ID> URLs', () => {
    expect(
      normalizeDriveFileId(
        'https://drive.google.com/file/d/1ScoresDocID_98765/view?usp=sharing'
      )
    ).toBe('1ScoresDocID_98765');
    expect(
      normalizeDriveFileId(
        'https://drive.google.com/file/u/1/d/1ScoresDocID-42/view'
      )
    ).toBe('1ScoresDocID-42');
    expect(
      normalizeDriveFileId('https://drive.google.com/open?id=1OpenScoresID_77')
    ).toBe('1OpenScoresID_77');
  });

  it('rejects email addresses containing @ and invalid characters', () => {
    expect(() => normalizeDriveFileId('player@example.com')).toThrow(/@|e-mail/i);
    expect(() => normalizeDriveFileId('   ')).toThrow();
    expect(() => normalizeDriveFileId('invalid id with spaces!')).toThrow();
  });

  it('selects drive scope when VITE_SCORES_FILE_ID is configured and drive.readonly otherwise', () => {
    expect(resolveRequiredDriveScope('1ScoresDocID_98765')).toBe(DRIVE_READWRITE_SCOPE);
    expect(resolveRequiredDriveScope('')).toBe(DRIVE_READONLY_SCOPE);
    expect(resolveRequiredDriveScope(null)).toBe(DRIVE_READONLY_SCOPE);
  });

  it('purges an old drive.readonly token when full drive scope is required', () => {
    const store = createMemoryStorage();
    const now = 1_700_000_000_000;
    saveDriveToken('tok_readonly', 3600, now, store, DRIVE_READONLY_SCOPE);

    expect(getValidDriveToken(now + 1000, store, DRIVE_READONLY_SCOPE)?.accessToken).toBe(
      'tok_readonly'
    );
    expect(getValidDriveToken(now + 1000, store, DRIVE_READWRITE_SCOPE)).toBeNull();
    expect(store.getItem(STORAGE_DRIVE_TOKEN_KEY)).toBeNull();

    saveDriveToken('tok_rw', 3600, now, store, DRIVE_READWRITE_SCOPE);
    expect(getValidDriveToken(now + 1000, store, DRIVE_READWRITE_SCOPE)?.accessToken).toBe(
      'tok_rw'
    );
  });
});

describe('mergeScoreLists', () => {
  it('merges scores from two players without overwriting and sorts ascending by time', () => {
    const local = [makeScore('sc_alice', 'Alice', 52.4, 'desktop')];
    const remote = [makeScore('sc_bob', 'Bob', 41.2, 'desktop')];

    const merged = mergeScoreLists(local, remote);
    expect(merged.map((s) => s.id)).toEqual(['sc_bob', 'sc_alice']);
  });

  it('deduplicates by id and fallback signature (playerName + elapsedMs + date + platform)', () => {
    const shared = makeScore('sc_dup', 'Claire', 48.0, 'desktop', '2026-12-27T19:00:00.000Z');
    const sameId = makeScore('sc_dup', 'Claire', 48.0, 'desktop', '2026-12-27T19:00:00.000Z');
    const sameSigDifferentId = makeScore(
      'sc_other_id',
      'Claire',
      48.0,
      'desktop',
      '2026-12-27T19:00:00.000Z'
    );

    const merged = mergeScoreLists([shared, sameSigDifferentId], [sameId]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.id).toBe('sc_dup');
  });

  it('keeps desktop and mobile leaderboards separate and enforces maxPerPlatform', () => {
    const desktop = [
      makeScore('d1', 'A', 10, 'desktop'),
      makeScore('d2', 'B', 20, 'desktop'),
      makeScore('d3', 'C', 30, 'desktop'),
    ];
    const mobile = [
      makeScore('m1', 'M1', 15, 'mobile'),
      makeScore('m2', 'M2', 25, 'mobile'),
      makeScore('m3', 'M3', 35, 'mobile'),
    ];

    const merged = mergeScoreLists(desktop, mobile, 2);
    expect(merged.filter((s) => s.platform === 'desktop').map((s) => s.id)).toEqual(['d1', 'd2']);
    expect(merged.filter((s) => s.platform === 'mobile').map((s) => s.id)).toEqual(['m1', 'm2']);
  });
});

describe('DriveScoreSync ([ARCH-06])', () => {
  it('preserves globalThis context inside createSafeFetch (no Illegal invocation)', async () => {
    const store = createMemoryStorage();
    const strictFetch: FetchLike = function (
      this: unknown,
      input: RequestInfo | URL
    ): Promise<Response> {
      if (this !== globalThis) {
        throw new TypeError('Illegal invocation');
      }
      const url = String(input);
      if (url.includes('fields=id,headRevisionId')) {
        return Promise.resolve(
          jsonResponse({
            id: '1ScoreFileID_01',
            headRevisionId: 'rev_1',
            md5Checksum: 'md5_1',
          })
        );
      }
      return Promise.resolve(
        jsonResponse({
          version: 1,
          updatedAt: '2026-12-27T20:00:00.000Z',
          scores: [makeScore('srv_1', 'Serveur', 39.5, 'desktop')],
        })
      );
    };

    const sync = new DriveScoreSync({
      fileId: '1ScoreFileID_01',
      getAccessToken: () => 'tok_valid',
      fetchFn: strictFetch,
      storage: store,
    });

    const pulled = await sync.pullSharedScores([]);
    sync.dispose();

    expect(pulled.synced).toBe(true);
    expect(pulled.scores.map((s) => s.id)).toEqual(['srv_1']);
  });

  it('retries once and re-merges when headRevisionId changes before preflight PATCH', async () => {
    const store = createMemoryStorage();
    const alice = makeScore('sc_alice', 'Alice', 50.0, 'desktop');
    const bobInitial = makeScore('sc_bob', 'Bob', 45.0, 'desktop');
    const charlieConcurrent = makeScore('sc_charlie', 'Charlie', 40.0, 'desktop');

    let metaCalls = 0;
    let mediaCalls = 0;
    let patchBody: string | null = null;
    let patchCalls = 0;

    const mockFetch: FetchLike = (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';

      if (method === 'PATCH' && url.includes('/upload/drive/v3/files/')) {
        patchCalls += 1;
        patchBody = typeof init?.body === 'string' ? init.body : null;
        return Promise.resolve(
          jsonResponse({ id: '1ScoreFileID_01', headRevisionId: 'rev_3', md5Checksum: 'md5_3' })
        );
      }

      if (url.includes('fields=id,headRevisionId')) {
        metaCalls += 1;
        // Call 1: initial read (rev_1)
        // Call 2: preflight check sees rev_2 (concurrent write!)
        // Call 3: retry initial read (rev_2)
        // Call 4: retry preflight check confirms rev_2 (unchanged)
        const rev = metaCalls === 1 ? 'rev_1' : 'rev_2';
        return Promise.resolve(
          jsonResponse({ id: '1ScoreFileID_01', headRevisionId: rev, md5Checksum: `md5_${rev}` })
        );
      }

      if (url.includes('alt=media')) {
        mediaCalls += 1;
        const remoteScores =
          mediaCalls === 1 ? [bobInitial] : [bobInitial, charlieConcurrent];
        return Promise.resolve(
          jsonResponse({
            version: 1,
            updatedAt: '2026-12-27T20:00:00.000Z',
            scores: remoteScores,
          })
        );
      }

      return Promise.resolve(jsonResponse({}, 404));
    };

    const sync = new DriveScoreSync({
      fileId: '1ScoreFileID_01',
      getAccessToken: () => 'tok_valid',
      fetchFn: mockFetch,
      storage: store,
    });

    const result = await sync.pushMergedScore(alice, []);
    sync.dispose();

    expect(result.pushed).toBe(true);
    expect(result.retriedConflict).toBe(true);
    expect(metaCalls).toBe(4);
    expect(mediaCalls).toBe(2);
    expect(patchCalls).toBe(1);
    expect(result.scores.map((s) => s.id)).toEqual(['sc_charlie', 'sc_bob', 'sc_alice']);
    expect(patchBody).not.toBeNull();
    const parsedPatch = JSON.parse(patchBody ?? '{}') as { scores: HighScoreEntry[] };
    expect(parsedPatch.scores.map((s) => s.id)).toEqual(['sc_charlie', 'sc_bob', 'sc_alice']);
  });

  it('handles corrupted JSON / invalid Zod schema without crashing or losing local scores', async () => {
    const store = createMemoryStorage();
    const localScore = makeScore('sc_local', 'LocalPlayer', 42.1, 'desktop');
    writeLocalHighScores([localScore], store);

    const mockFetch: FetchLike = (input) => {
      const url = String(input);
      if (url.includes('fields=id,headRevisionId')) {
        return Promise.resolve(jsonResponse({ id: '1ScoreFileID_01', headRevisionId: 'rev_1' }));
      }
      return Promise.resolve(jsonResponse({ version: 99, scores: 'invalid' }));
    };

    const sync = new DriveScoreSync({
      fileId: '1ScoreFileID_01',
      getAccessToken: () => 'tok_valid',
      fetchFn: mockFetch,
      storage: store,
    });

    const pulled = await sync.pullSharedScores();
    sync.dispose();

    expect(pulled.synced).toBe(false);
    expect(pulled.scores).toEqual([localScore]);
    expect(readLocalHighScores(store)).toEqual([localScore]);
  });

  it('preserves local scores on HTTP 403 and 404 errors without throwing', async () => {
    for (const status of [403, 404]) {
      const store = createMemoryStorage();
      const localScore = makeScore(`sc_local_${status}`, 'Offline', 55.0, 'mobile');
      writeLocalHighScores([localScore], store);

      const mockFetch: FetchLike = () =>
        Promise.resolve(jsonResponse({ error: { message: 'Denied or missing' } }, status));

      const sync = new DriveScoreSync({
        fileId: '1ScoreFileID_01',
        getAccessToken: () => 'tok_valid',
        fetchFn: mockFetch,
        storage: store,
      });

      const pulled = await sync.pullSharedScores();
      const pushed = await sync.pushMergedScore(undefined, [localScore]);
      sync.dispose();

      expect(pulled.synced).toBe(false);
      expect(pulled.scores).toEqual([localScore]);
      expect(pushed.pushed).toBe(false);
      expect(pushed.scores).toEqual([localScore]);
      expect(readLocalHighScores(store)).toEqual([localScore]);
    }
  });
});
