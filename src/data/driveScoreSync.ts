// =========================================================================
// Google Drive Shared Leaderboard Sync — Lot M6 (Option A)
// Dedicated file VITE_SCORES_FILE_ID (maison3d_scores.json) only.
// Zod validation, safe fetch binding ([ARCH-06]), preflight revision check,
// and BroadcastChannel coordination across tabs.
// =========================================================================
import { z } from 'zod';
import {
  HighScoreEntrySchema,
  type HighScoreEntry,
  type ScorePlatform,
} from '../contracts/gameConfigSchema.ts';
import { ensureZodJitless } from '../contracts/zodBootstrap.ts';
import {
  DRIVE_READWRITE_SCOPE,
  DriveApiError,
  clearDriveToken,
  createSafeFetch,
  getValidDriveToken,
  normalizeDriveFileId,
  type FetchLike,
} from './drivePlanLoader.ts';
import { readLocalHighScores, writeLocalHighScores } from './scoreStore.ts';

ensureZodJitless();

export const SCORES_SYNC_CHANNEL = 'maison3d_scores_sync';
export const DEFAULT_MAX_SCORES_PER_PLATFORM = 50;

export type ScoreEntry = HighScoreEntry;

export const SharedScoresFileSchema = z.object({
  version: z.literal(1),
  updatedAt: z.string().datetime().optional(),
  scores: z.array(HighScoreEntrySchema),
});

export type SharedScoresFile = z.infer<typeof SharedScoresFileSchema>;

export type ScoreSyncStatus = 'local' | 'syncing' | 'synced' | 'error';

export interface ScoreSyncState {
  status: ScoreSyncStatus;
  configured: boolean;
  connected: boolean;
  message?: string;
  updatedAt?: string;
}

export interface DriveScoreFileMetadata {
  id: string;
  headRevisionId?: string;
  md5Checksum?: string;
  modifiedTime?: string;
}

export interface DriveScorePullResult {
  scores: HighScoreEntry[];
  synced: boolean;
  revisionId?: string;
  md5Checksum?: string;
  modifiedTime?: string;
  errorMessage?: string;
}

export interface DriveScorePushResult {
  scores: HighScoreEntry[];
  pushed: boolean;
  retriedConflict: boolean;
  revisionId?: string;
  md5Checksum?: string;
  errorMessage?: string;
}

export interface DriveScoreSyncOptions {
  fileId: string;
  getAccessToken?: () => string | null;
  fetchFn?: FetchLike;
  storage?: Storage;
  maxPerPlatform?: number;
  requiredScope?: string;
  onExternalUpdate?: (scores: HighScoreEntry[]) => void;
}

interface BroadcastScoresMessage {
  type: 'scores-updated';
  scores: HighScoreEntry[];
}

function scoreSignature(entry: HighScoreEntry): string {
  const platform: ScorePlatform = entry.platform ?? 'desktop';
  const elapsedMs = Math.max(0, Math.round(entry.durationSec * 1000));
  return `${entry.playerName.trim().toLowerCase()}|${elapsedMs}|${entry.achievedAt}|${platform}`;
}

function compareScoresAsc(a: HighScoreEntry, b: HighScoreEntry): number {
  if (a.durationSec !== b.durationSec) {
    return a.durationSec - b.durationSec;
  }
  const dateCmp = a.achievedAt.localeCompare(b.achievedAt);
  if (dateCmp !== 0) {
    return dateCmp;
  }
  return a.id.localeCompare(b.id);
}

/**
 * Pure merge of local and remote score lists without overwriting concurrent entries.
 * Deduplicates by unique id, falling back to (playerName + elapsedMs + date + platform).
 */
export function mergeScoreLists(
  localScores: readonly HighScoreEntry[],
  remoteScores: readonly HighScoreEntry[],
  maxPerPlatform = DEFAULT_MAX_SCORES_PER_PLATFORM
): HighScoreEntry[] {
  const limit = Math.max(1, Math.floor(maxPerPlatform));
  const seenIds = new Set<string>();
  const seenSigs = new Set<string>();
  const desktop: HighScoreEntry[] = [];
  const mobile: HighScoreEntry[] = [];

  const addCandidate = (raw: HighScoreEntry): void => {
    const platform: ScorePlatform = raw.platform ?? 'desktop';
    const normalized: HighScoreEntry = { ...raw, platform };
    const sig = scoreSignature(normalized);
    if (seenIds.has(normalized.id) || seenSigs.has(sig)) {
      return;
    }
    seenIds.add(normalized.id);
    seenSigs.add(sig);
    if (platform === 'mobile') {
      mobile.push(normalized);
    } else {
      desktop.push(normalized);
    }
  };

  for (const entry of remoteScores) {
    addCandidate(entry);
  }
  for (const entry of localScores) {
    addCandidate(entry);
  }

  desktop.sort(compareScoresAsc);
  mobile.sort(compareScoresAsc);

  return [...desktop.slice(0, limit), ...mobile.slice(0, limit)].sort(compareScoresAsc);
}

function hasRevisionChanged(
  before: DriveScoreFileMetadata,
  after: DriveScoreFileMetadata
): boolean {
  if (before.headRevisionId || after.headRevisionId) {
    return before.headRevisionId !== after.headRevisionId;
  }
  if (before.md5Checksum || after.md5Checksum) {
    return before.md5Checksum !== after.md5Checksum;
  }
  if (before.modifiedTime || after.modifiedTime) {
    return before.modifiedTime !== after.modifiedTime;
  }
  return false;
}

function parseSharedScoresPayload(raw: unknown): SharedScoresFile {
  ensureZodJitless();
  const parsed = SharedScoresFileSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue ? issue.path.join('.') : 'racine';
    const detail = issue ? issue.message : 'Format invalide';
    throw new DriveApiError(
      `Fichier de scores partagé invalide (${path}) : ${detail}.`
    );
  }
  return parsed.data;
}

function mapScoresHttpError(status: number, storage?: Storage): DriveApiError {
  if (status === 401) {
    clearDriveToken(storage);
    return new DriveApiError(
      'Session Google expirée. Reconnectez-vous pour synchroniser le classement.',
      401,
      true
    );
  }
  if (status === 403) {
    return new DriveApiError(
      'Accès refusé au classement partagé Google Drive (vérifiez le partage et le scope).',
      403
    );
  }
  if (status === 404) {
    return new DriveApiError(
      'Fichier de classement partagé introuvable dans Google Drive (VITE_SCORES_FILE_ID).',
      404
    );
  }
  return new DriveApiError(
    `Erreur Google Drive (HTTP ${status}) lors de la synchronisation des scores.`,
    status
  );
}

export class DriveScoreSync {
  private readonly fileId: string;
  private readonly safeFetch: FetchLike;
  private readonly storage?: Storage;
  private readonly maxPerPlatform: number;
  private readonly requiredScope: string;
  private readonly getAccessTokenFn?: () => string | null;
  private readonly onExternalUpdate?: (scores: HighScoreEntry[]) => void;
  private readonly channel: BroadcastChannel | null;

  constructor(options: DriveScoreSyncOptions) {
    this.fileId = normalizeDriveFileId(options.fileId);
    this.safeFetch = createSafeFetch(options.fetchFn);
    this.storage = options.storage;
    this.maxPerPlatform = Math.max(
      1,
      Math.floor(options.maxPerPlatform ?? DEFAULT_MAX_SCORES_PER_PLATFORM)
    );
    this.requiredScope = options.requiredScope ?? DRIVE_READWRITE_SCOPE;
    this.getAccessTokenFn = options.getAccessToken;
    this.onExternalUpdate = options.onExternalUpdate;
    this.channel = this.createBroadcastChannel();
  }

  private createBroadcastChannel(): BroadcastChannel | null {
    try {
      if (typeof globalThis.BroadcastChannel === 'undefined') {
        return null;
      }
      const ch = new globalThis.BroadcastChannel(SCORES_SYNC_CHANNEL);
      ch.addEventListener('message', (event: MessageEvent<unknown>) => {
        this.handleBroadcastMessage(event.data);
      });
      return ch;
    } catch {
      return null;
    }
  }

  private handleBroadcastMessage(data: unknown): void {
    if (typeof data !== 'object' || data === null) return;
    const record = data as Record<string, unknown>;
    if (record['type'] !== 'scores-updated' || !Array.isArray(record['scores'])) return;

    const validIncoming: HighScoreEntry[] = [];
    for (const item of record['scores']) {
      const parsed = HighScoreEntrySchema.safeParse(item);
      if (parsed.success) {
        validIncoming.push(parsed.data);
      }
    }
    if (validIncoming.length === 0) return;

    const currentLocal = readLocalHighScores(this.storage);
    const merged = mergeScoreLists(currentLocal, validIncoming, this.maxPerPlatform);
    writeLocalHighScores(merged, this.storage);
    this.onExternalUpdate?.(merged);
  }

  public broadcastScores(scores: readonly HighScoreEntry[]): void {
    if (!this.channel) return;
    try {
      const message: BroadcastScoresMessage = {
        type: 'scores-updated',
        scores: [...scores],
      };
      this.channel.postMessage(message);
    } catch {
      // Ignore BroadcastChannel errors (e.g. closed channel).
    }
  }

  public dispose(): void {
    if (!this.channel) return;
    try {
      this.channel.close();
    } catch {
      // Ignore close errors.
    }
  }

  private resolveToken(): string | null {
    if (this.getAccessTokenFn) {
      const token = this.getAccessTokenFn();
      return token && token.trim().length > 0 ? token.trim() : null;
    }
    const stored = getValidDriveToken(Date.now(), this.storage, this.requiredScope);
    return stored ? stored.accessToken : null;
  }

  private async fetchMetadata(token: string): Promise<DriveScoreFileMetadata> {
    const url =
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(this.fileId)}` +
      '?fields=id,headRevisionId,md5Checksum,modifiedTime&supportsAllDrives=true';
    const res = await this.safeFetch(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });

    if (!res.ok) {
      throw mapScoresHttpError(res.status, this.storage);
    }

    const payload = (await res.json()) as Partial<DriveScoreFileMetadata>;
    return {
      id: typeof payload.id === 'string' && payload.id ? payload.id : this.fileId,
      headRevisionId:
        typeof payload.headRevisionId === 'string' ? payload.headRevisionId : undefined,
      md5Checksum: typeof payload.md5Checksum === 'string' ? payload.md5Checksum : undefined,
      modifiedTime:
        typeof payload.modifiedTime === 'string' ? payload.modifiedTime : undefined,
    };
  }

  private async fetchRemoteFile(token: string): Promise<{
    metadata: DriveScoreFileMetadata;
    file: SharedScoresFile;
  }> {
    const metadata = await this.fetchMetadata(token);
    const mediaUrl =
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(this.fileId)}` +
      '?alt=media&supportsAllDrives=true';
    const res = await this.safeFetch(mediaUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
      cache: 'no-store',
    });

    if (!res.ok) {
      throw mapScoresHttpError(res.status, this.storage);
    }

    let rawJson: unknown;
    try {
      rawJson = await res.json();
    } catch {
      throw new DriveApiError(
        'Le fichier de classement partagé téléchargé depuis Drive n’est pas un JSON valide.'
      );
    }

    const file = parseSharedScoresPayload(rawJson);
    return { metadata, file };
  }

  public async pullSharedScores(
    localScoresOverride?: readonly HighScoreEntry[]
  ): Promise<DriveScorePullResult> {
    const localScores = localScoresOverride
      ? [...localScoresOverride]
      : readLocalHighScores(this.storage);

    const token = this.resolveToken();
    if (!token) {
      return {
        scores: localScores,
        synced: false,
        errorMessage: 'Non connecté à Google Drive.',
      };
    }

    try {
      const { metadata, file } = await this.fetchRemoteFile(token);
      const merged = mergeScoreLists(localScores, file.scores, this.maxPerPlatform);
      writeLocalHighScores(merged, this.storage);
      this.broadcastScores(merged);
      return {
        scores: merged,
        synced: true,
        revisionId: metadata.headRevisionId,
        md5Checksum: metadata.md5Checksum,
        modifiedTime: metadata.modifiedTime ?? file.updatedAt,
      };
    } catch (err) {
      const errorMessage =
        err instanceof Error
          ? err.message
          : 'Impossible de lire le classement partagé Google Drive.';
      return {
        scores: localScores,
        synced: false,
        errorMessage,
      };
    }
  }

  public async pushMergedScore(
    newScore?: HighScoreEntry,
    localScoresOverride?: readonly HighScoreEntry[]
  ): Promise<DriveScorePushResult> {
    const storedLocal = readLocalHighScores(this.storage);
    const baseLocal = localScoresOverride
      ? mergeScoreLists(storedLocal, localScoresOverride, this.maxPerPlatform)
      : storedLocal;
    const localWithNew = newScore
      ? mergeScoreLists(baseLocal, [newScore], this.maxPerPlatform)
      : baseLocal;

    writeLocalHighScores(localWithNew, this.storage);
    this.broadcastScores(localWithNew);

    const token = this.resolveToken();
    if (!token) {
      return {
        scores: localWithNew,
        pushed: false,
        retriedConflict: false,
        errorMessage: 'Non connecté à Google Drive.',
      };
    }

    let retriedConflict = false;
    let latestScores = localWithNew;

    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const { metadata: initialMeta, file: remoteFile } = await this.fetchRemoteFile(token);
        const merged = mergeScoreLists(localWithNew, remoteFile.scores, this.maxPerPlatform);
        latestScores = merged;

        const payload = parseSharedScoresPayload({
          version: 1,
          updatedAt: new Date().toISOString(),
          scores: merged,
        });

        // Preflight revision check ([ARCH-06]) to avoid silently overwriting concurrent updates.
        const preflightMeta = await this.fetchMetadata(token);
        if (hasRevisionChanged(initialMeta, preflightMeta)) {
          if (attempt === 0) {
            retriedConflict = true;
            continue;
          }
          return {
            scores: merged,
            pushed: false,
            retriedConflict: true,
            revisionId: preflightMeta.headRevisionId,
            md5Checksum: preflightMeta.md5Checksum,
            errorMessage:
              'Conflit concurrent sur le classement partagé Google Drive. Réessayez plus tard.',
          };
        }

        const uploadUrl =
          `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(this.fileId)}` +
          '?uploadType=media&supportsAllDrives=true';
        const uploadRes = await this.safeFetch(uploadUrl, {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json; charset=UTF-8',
          },
          body: JSON.stringify(payload, null, 2),
        });

        if (!uploadRes.ok) {
          throw mapScoresHttpError(uploadRes.status, this.storage);
        }

        let uploadedMeta: Partial<DriveScoreFileMetadata> = {};
        try {
          uploadedMeta = (await uploadRes.json()) as Partial<DriveScoreFileMetadata>;
        } catch {
          // Upload response body is optional on some mock implementations.
        }

        writeLocalHighScores(merged, this.storage);
        this.broadcastScores(merged);

        return {
          scores: merged,
          pushed: true,
          retriedConflict,
          revisionId: uploadedMeta.headRevisionId ?? preflightMeta.headRevisionId,
          md5Checksum: uploadedMeta.md5Checksum ?? preflightMeta.md5Checksum,
        };
      } catch (err) {
        const errorMessage =
          err instanceof Error
            ? err.message
            : 'Impossible de publier le score sur Google Drive.';
        return {
          scores: latestScores,
          pushed: false,
          retriedConflict,
          errorMessage,
        };
      }
    }

    return {
      scores: latestScores,
      pushed: false,
      retriedConflict,
      errorMessage: 'Échec de synchronisation du classement partagé.',
    };
  }
}
