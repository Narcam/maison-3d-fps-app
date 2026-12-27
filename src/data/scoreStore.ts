// =========================================================================
// scoreStore — Pure top-10 Zombie Mode leaderboard sorting & persistence
// Conforms strictly to Zod contract CD-02 HighScoreEntrySchema and mirrors
// to localStorage as fallback when /api/game-config is unreachable.
// =========================================================================
import {
  HighScoreEntrySchema,
  type GameConfig,
  type HighScoreEntry,
  type ScorePlatform,
} from '../contracts/gameConfigSchema.ts';
import { saveGameConfig } from './planLoader.ts';

export const HIGH_SCORE_LIMIT = 10;
const STORAGE_SCORES_KEY = 'maison3d_zombie_highscores_v1';

export interface ScoreInput {
  playerName: string;
  timeMs: number;
  dateIso?: string;
  hpRemaining?: number;
  zombiesEliminated?: number;
  platform?: ScorePlatform;
}

export interface RecordScoreResult {
  scores: HighScoreEntry[];
  entry: HighScoreEntry;
  rank: number; // 1-based rank, or 0 if outside top 10
  isNewRecord: boolean;
}

export function readLocalHighScores(storage?: Storage): HighScoreEntry[] {
  try {
    const store =
      storage ?? (typeof window !== 'undefined' && window.localStorage ? window.localStorage : null);
    if (!store) return [];
    const raw = store.getItem(STORAGE_SCORES_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: HighScoreEntry[] = [];
    for (const item of parsed) {
      const res = HighScoreEntrySchema.safeParse(item);
      if (res.success) valid.push(res.data);
    }
    return valid;
  } catch {
    return [];
  }
}

export function writeLocalHighScores(scores: readonly HighScoreEntry[], storage?: Storage): void {
  try {
    const store =
      storage ?? (typeof window !== 'undefined' && window.localStorage ? window.localStorage : null);
    if (!store) return;
    store.setItem(STORAGE_SCORES_KEY, JSON.stringify(scores));
  } catch {
    // Ignore storage quota or sandbox errors.
  }
}

function readLocalScores(): HighScoreEntry[] {
  return readLocalHighScores();
}

function writeLocalScores(scores: readonly HighScoreEntry[]): void {
  writeLocalHighScores(scores);
}

function compareScores(a: HighScoreEntry, b: HighScoreEntry): number {
  if (a.durationSec !== b.durationSec) {
    return a.durationSec - b.durationSec;
  }
  return a.achievedAt.localeCompare(b.achievedAt);
}

export function filterHighScoresByPlatform(
  entries: readonly HighScoreEntry[],
  platform: ScorePlatform,
  limit = HIGH_SCORE_LIMIT
): HighScoreEntry[] {
  const seen = new Set<string>();
  const filtered: HighScoreEntry[] = [];
  for (const e of entries) {
    const entryPlatform: ScorePlatform = e.platform ?? 'desktop';
    if (entryPlatform !== platform || seen.has(e.id)) continue;
    seen.add(e.id);
    filtered.push({ ...e, platform: entryPlatform });
  }
  filtered.sort(compareScores);
  return filtered.slice(0, Math.max(1, limit));
}

export function sortAndTrimHighScores(
  entries: readonly HighScoreEntry[],
  limit = HIGH_SCORE_LIMIT
): HighScoreEntry[] {
  const desktop = filterHighScoresByPlatform(entries, 'desktop', limit);
  const mobile = filterHighScoresByPlatform(entries, 'mobile', limit);
  return [...desktop, ...mobile].sort(compareScores);
}

export function recordHighScore(
  existing: readonly HighScoreEntry[],
  input: ScoreInput,
  limit = HIGH_SCORE_LIMIT
): RecordScoreResult {
  const cleanedName = input.playerName.trim().slice(0, 40) || 'Joueur';
  const safeTimeMs = Math.max(0, Math.round(input.timeMs));
  const durationSec = Number((safeTimeMs / 1000).toFixed(3));
  const dateIso = input.dateIso ?? new Date().toISOString();
  const platform: ScorePlatform = input.platform ?? 'desktop';
  const id = `sc_${safeTimeMs}_${Math.random().toString(36).slice(2, 8)}`;

  const entry: HighScoreEntry = HighScoreEntrySchema.parse({
    id,
    playerName: cleanedName,
    mode: 'zombie',
    durationSec,
    zombiesEliminated: Math.min(10, Math.max(0, Math.round(input.zombiesEliminated ?? 10))),
    hpRemaining: Math.min(100, Math.max(0, Math.round(input.hpRemaining ?? 100))),
    achievedAt: dateIso,
    platform,
  });

  const sorted = sortAndTrimHighScores([...existing, entry], limit);
  const platformBoard = filterHighScoresByPlatform(sorted, platform, limit);
  const idx = platformBoard.findIndex((s) => s.id === entry.id);
  const rank = idx >= 0 ? idx + 1 : 0;

  return {
    scores: sorted,
    entry,
    rank,
    isNewRecord: rank === 1,
  };
}

export function resolveHighScores(
  configScores: readonly HighScoreEntry[],
  serverAuthoritative: boolean
): HighScoreEntry[] {
  if (serverAuthoritative) {
    const authoritative = sortAndTrimHighScores(configScores, HIGH_SCORE_LIMIT);
    writeLocalScores(authoritative);
    return authoritative;
  }
  return sortAndTrimHighScores([...configScores, ...readLocalScores()], HIGH_SCORE_LIMIT);
}

export function mergeHighScores(
  configScores: readonly HighScoreEntry[],
  serverAuthoritative = true
): HighScoreEntry[] {
  return resolveHighScores(configScores, serverAuthoritative);
}

export async function persistHighScore(
  gameConfig: GameConfig,
  input: ScoreInput,
  serverAuthoritative = true
): Promise<RecordScoreResult & { savedToServer: boolean }> {
  const baseScores = resolveHighScores(gameConfig.highScores, serverAuthoritative);
  const result = recordHighScore(baseScores, input, HIGH_SCORE_LIMIT);

  gameConfig.highScores = result.scores;
  gameConfig.updatedAt = new Date().toISOString();
  writeLocalScores(result.scores);

  const savedToServer = await saveGameConfig(gameConfig);
  return {
    ...result,
    savedToServer,
  };
}
