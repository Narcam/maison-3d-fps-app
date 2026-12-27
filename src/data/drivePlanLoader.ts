// =========================================================================
// Google Drive API v3 (read-only) & GIS OAuth Loader — Lot M3
// Strict read-only scope (drive.readonly), safe fetch binding ([ARCH-06]),
// token expiry margin 60 s ([SEC-06]), and folder ID hardening.
// =========================================================================
import { parsePlanMaison, type PlanMaison } from '../contracts/planSchema.ts';

export const DRIVE_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
export const DRIVE_READWRITE_SCOPE = 'https://www.googleapis.com/auth/drive';
export const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
export const TOKEN_EXPIRY_MARGIN_MS = 60_000;
export const STORAGE_DRIVE_TOKEN_KEY = 'maison3d_drive_oauth_token_v1';
export const STORAGE_DRIVE_FOLDER_KEY = 'maison3d_drive_folder_id_v1';
export const PLAN_FILENAME = 'plan_maison.json';

const DRIVE_FOLDER_URL_RE = /drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([^/?#]+)/i;
const DRIVE_FILE_URL_RE = /drive\.google\.com\/file\/(?:u\/\d+\/)?d\/([^/?#]+)/i;
const DRIVE_ID_QUERY_RE = /[?&]id=([^&#]+)/i;
const DRIVE_ID_VALID_RE = /^[A-Za-z0-9_-]{5,128}$/;

export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface StoredDriveToken {
  accessToken: string;
  expiresAt: number;
  scope?: string;
}

export interface DrivePlanFetchResult {
  plan: PlanMaison;
  fileId: string;
  fileName: string;
  modifiedTime?: string;
}

export interface DriveEnvConfig {
  clientId: string;
  defaultFolderId: string;
  scoresFileId: string;
}

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface GisTokenClientConfig {
  client_id: string;
  scope: string;
  callback: (response: GisTokenResponse) => void;
  error_callback?: (error: { type?: string; message?: string }) => void;
}

interface GoogleOAuth2Api {
  initTokenClient: (config: GisTokenClientConfig) => GisTokenClient;
  revoke: (token: string, done?: () => void) => void;
}

interface GoogleWindow extends Window {
  google?: {
    accounts?: {
      oauth2?: GoogleOAuth2Api;
    };
  };
}

interface DriveFilesListResponse {
  files?: Array<{
    id?: string;
    name?: string;
    modifiedTime?: string;
  }>;
}

export class DriveApiError extends Error {
  public readonly status?: number;
  public readonly requiresReauth: boolean;

  constructor(message: string, status?: number, requiresReauth = false) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
    this.requiresReauth = requiresReauth;
  }
}

function resolveStorage(storage?: Storage): Storage | null {
  try {
    if (storage) return storage;
    if (typeof globalThis.localStorage !== 'undefined') {
      return globalThis.localStorage;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Encapsulates fetch so globalThis.fetch is never stored naked on an object
 * or class property (prevents Illegal invocation in browsers).
 */
export function createSafeFetch(customFetch?: FetchLike): FetchLike {
  if (customFetch) {
    return customFetch.bind(globalThis);
  }
  return (...args: Parameters<typeof fetch>) => globalThis.fetch(...args);
}

/**
 * Validates and extracts a Google Drive folder ID from a raw ID or Drive URL.
 * Explicitly rejects email addresses containing '@'.
 */
export function normalizeDriveFolderId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Identifiant de dossier Google Drive vide.');
  }
  if (trimmed.includes('@')) {
    throw new Error(
      'Identifiant de dossier invalide : ne saisissez pas une adresse e-mail, mais l’ID ou le lien du dossier Google Drive.'
    );
  }

  let candidate = trimmed;
  const folderMatch = DRIVE_FOLDER_URL_RE.exec(trimmed);
  if (folderMatch && folderMatch[1]) {
    candidate = folderMatch[1];
  } else {
    const queryMatch = DRIVE_ID_QUERY_RE.exec(trimmed);
    if (queryMatch && queryMatch[1]) {
      candidate = queryMatch[1];
    } else {
      const noQuery = trimmed.split(/[?#]/, 1)[0] ?? trimmed;
      candidate = noQuery.replace(/^\/+|\/+$/g, '');
    }
  }

  if (!DRIVE_ID_VALID_RE.test(candidate)) {
    throw new Error(
      'Identifiant de dossier Google Drive invalide. Utilisez l’ID alphanumérique ou l’URL https://drive.google.com/drive/folders/<ID>.'
    );
  }

  return candidate;
}

/**
 * Validates and extracts a Google Drive file ID from a raw ID or Drive URL.
 * Explicitly rejects email addresses containing '@'.
 */
export function normalizeDriveFileId(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Identifiant de fichier Google Drive vide.');
  }
  if (trimmed.includes('@')) {
    throw new Error(
      'Identifiant de fichier invalide : ne saisissez pas une adresse e-mail, mais l’ID ou le lien du fichier Google Drive.'
    );
  }

  let candidate = trimmed;
  const fileMatch = DRIVE_FILE_URL_RE.exec(trimmed);
  if (fileMatch && fileMatch[1]) {
    candidate = fileMatch[1];
  } else {
    const queryMatch = DRIVE_ID_QUERY_RE.exec(trimmed);
    if (queryMatch && queryMatch[1]) {
      candidate = queryMatch[1];
    } else {
      const noQuery = trimmed.split(/[?#]/, 1)[0] ?? trimmed;
      candidate = noQuery.replace(/^\/+|\/+$/g, '');
    }
  }

  if (!DRIVE_ID_VALID_RE.test(candidate)) {
    throw new Error(
      'Identifiant de fichier Google Drive invalide. Utilisez l’ID alphanumérique ou l’URL https://drive.google.com/file/d/<ID>/view.'
    );
  }

  return candidate;
}

export function getDriveEnvConfig(): DriveEnvConfig {
  const env = import.meta.env;
  const clientId = (env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
  const defaultFolderId = (env.VITE_DRIVE_FOLDER_ID ?? '').trim();
  const scoresFileId = (env.VITE_SCORES_FILE_ID ?? '').trim();
  return { clientId, defaultFolderId, scoresFileId };
}

export function resolveDriveScoresFileId(options?: { envFileId?: string }): string | null {
  const raw = (options?.envFileId ?? import.meta.env.VITE_SCORES_FILE_ID ?? '').trim();
  if (!raw) return null;
  try {
    return normalizeDriveFileId(raw);
  } catch {
    return null;
  }
}

export function resolveRequiredDriveScope(scoresFileId?: string | null): string {
  const candidate =
    scoresFileId !== undefined ? (scoresFileId ?? '') : getDriveEnvConfig().scoresFileId;
  return candidate.trim().length > 0 ? DRIVE_READWRITE_SCOPE : DRIVE_READONLY_SCOPE;
}

function tokenHasRequiredScope(storedScope: string | undefined, requiredScope: string): boolean {
  if (requiredScope === DRIVE_READONLY_SCOPE) {
    if (!storedScope) return true;
    const scopes = storedScope.trim().split(/\s+/);
    return scopes.includes(DRIVE_READONLY_SCOPE) || scopes.includes(DRIVE_READWRITE_SCOPE);
  }
  if (!storedScope) return false;
  const scopes = storedScope.trim().split(/\s+/);
  return scopes.includes(requiredScope);
}

export function resolveDriveFolderId(options?: {
  envFolderId?: string;
  storage?: Storage;
}): string | null {
  const store = resolveStorage(options?.storage);
  if (store) {
    try {
      const stored = store.getItem(STORAGE_DRIVE_FOLDER_KEY);
      if (stored && stored.trim().length > 0) {
        return normalizeDriveFolderId(stored);
      }
    } catch {
      // Ignore invalid stored override and fall back to env.
    }
  }

  const fallbackRaw = (options?.envFolderId ?? import.meta.env.VITE_DRIVE_FOLDER_ID ?? '').trim();
  if (!fallbackRaw) return null;
  try {
    return normalizeDriveFolderId(fallbackRaw);
  } catch {
    return null;
  }
}

export function saveCustomDriveFolderId(raw: string, storage?: Storage): string {
  const normalized = normalizeDriveFolderId(raw);
  const store = resolveStorage(storage);
  if (store) {
    store.setItem(STORAGE_DRIVE_FOLDER_KEY, normalized);
  }
  return normalized;
}

export function clearCustomDriveFolderId(storage?: Storage): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(STORAGE_DRIVE_FOLDER_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function saveDriveToken(
  accessToken: string,
  expiresInSec: number,
  nowMs = Date.now(),
  storage?: Storage,
  scope?: string
): StoredDriveToken {
  const safeExpiresInSec = Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec : 0;
  const trimmedScope = scope?.trim();
  const token: StoredDriveToken = {
    accessToken: accessToken.trim(),
    expiresAt: nowMs + Math.round(safeExpiresInSec * 1000),
    ...(trimmedScope ? { scope: trimmedScope } : {}),
  };
  const store = resolveStorage(storage);
  if (store) {
    try {
      store.setItem(STORAGE_DRIVE_TOKEN_KEY, JSON.stringify(token));
    } catch {
      // Ignore storage quota errors.
    }
  }
  return token;
}

export function clearDriveToken(storage?: Storage): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(STORAGE_DRIVE_TOKEN_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function getValidDriveToken(
  nowMs = Date.now(),
  storage?: Storage,
  requiredScope?: string
): StoredDriveToken | null {
  const store = resolveStorage(storage);
  if (!store) return null;

  let rawText: string | null = null;
  try {
    rawText = store.getItem(STORAGE_DRIVE_TOKEN_KEY);
  } catch {
    return null;
  }
  if (!rawText) return null;

  try {
    const parsed: unknown = JSON.parse(rawText);
    if (typeof parsed !== 'object' || parsed === null) {
      clearDriveToken(store);
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const accessToken = record['accessToken'];
    const expiresAt = record['expiresAt'];
    const storedScope = typeof record['scope'] === 'string' ? record['scope'].trim() : undefined;
    if (
      typeof accessToken !== 'string' ||
      accessToken.trim().length === 0 ||
      typeof expiresAt !== 'number' ||
      !Number.isFinite(expiresAt) ||
      expiresAt - nowMs <= TOKEN_EXPIRY_MARGIN_MS
    ) {
      clearDriveToken(store);
      return null;
    }
    if (requiredScope && !tokenHasRequiredScope(storedScope, requiredScope)) {
      clearDriveToken(store);
      return null;
    }
    return {
      accessToken: accessToken.trim(),
      expiresAt,
      ...(storedScope ? { scope: storedScope } : {}),
    };
  } catch {
    clearDriveToken(store);
    return null;
  }
}

function getGoogleOAuth2Api(): GoogleOAuth2Api | null {
  if (typeof window === 'undefined') return null;
  const gWin = window as GoogleWindow;
  return gWin.google?.accounts?.oauth2 ?? null;
}

export function loadGisScript(timeoutMs = 10_000): Promise<GoogleOAuth2Api> {
  const existing = getGoogleOAuth2Api();
  if (existing) return Promise.resolve(existing);

  if (typeof document === 'undefined') {
    return Promise.reject(
      new Error('Google Identity Services est indisponible hors navigateur.')
    );
  }

  return new Promise<GoogleOAuth2Api>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      fn();
    };

    const timer = window.setTimeout(() => {
      finish(() => {
        reject(
          new Error(
            'Le service de connexion Google n’a pas répondu (hors-ligne ou bloqué par le navigateur).'
          )
        );
      });
    }, timeoutMs);

    const onReady = (): void => {
      const api = getGoogleOAuth2Api();
      if (api) {
        finish(() => resolve(api));
      } else {
        finish(() => {
          reject(
            new Error('Script Google Identity Services chargé mais API OAuth indisponible.')
          );
        });
      }
    };

    const onError = (): void => {
      finish(() => {
        reject(
          new Error(
            'Impossible de charger Google Identity Services. Vérifiez votre connexion ou un bloqueur.'
          )
        );
      });
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${GIS_SCRIPT_SRC}"]`
    );
    if (existingScript) {
      existingScript.addEventListener('load', onReady, { once: true });
      existingScript.addEventListener('error', onError, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', onReady, { once: true });
    script.addEventListener('error', onError, { once: true });
    document.head.appendChild(script);
  });
}

export async function requestDriveAccessToken(
  clientId: string,
  options?: { storage?: Storage; prompt?: string; scope?: string }
): Promise<StoredDriveToken> {
  const trimmedClientId = clientId.trim();
  if (!trimmedClientId) {
    throw new Error('Client ID Google non configuré (VITE_GOOGLE_CLIENT_ID manquant).');
  }

  const oauth2 = await loadGisScript();
  const requestedScope = (options?.scope ?? resolveRequiredDriveScope()).trim() || DRIVE_READONLY_SCOPE;

  return new Promise<StoredDriveToken>((resolve, reject) => {
    const tokenClient = oauth2.initTokenClient({
      client_id: trimmedClientId,
      scope: requestedScope,
      callback: (response: GisTokenResponse) => {
        if (response.error) {
          const detail = response.error_description
            ? ` (${response.error_description})`
            : '';
          reject(
            new DriveApiError(
              `Autorisation Google refusée ou interrompue${detail}.`
            )
          );
          return;
        }
        const tokenValue = response.access_token;
        const expiresIn = response.expires_in ?? 3600;
        if (!tokenValue) {
          reject(new DriveApiError('Aucun jeton OAuth retourné par Google.'));
          return;
        }
        const grantedScope = response.scope?.trim() || requestedScope;
        resolve(
          saveDriveToken(tokenValue, expiresIn, Date.now(), options?.storage, grantedScope)
        );
      },
      error_callback: (err) => {
        const message =
          err.type === 'popup_closed'
            ? 'Fenêtre de connexion Google fermée avant validation.'
            : err.message || 'Échec de l’authentification Google.';
        reject(new DriveApiError(message));
      },
    });

    tokenClient.requestAccessToken({ prompt: options?.prompt ?? '' });
  });
}

export function disconnectDrive(storage?: Storage): void {
  const existing = getValidDriveToken(Date.now(), storage);
  clearDriveToken(storage);

  if (existing) {
    const oauth2 = getGoogleOAuth2Api();
    if (oauth2) {
      try {
        oauth2.revoke(existing.accessToken);
      } catch {
        // Best-effort revocation; local token is already purged.
      }
    }
  }
}

function mapDriveHttpError(status: number, context: 'list' | 'download', storage?: Storage): DriveApiError {
  if (status === 401) {
    clearDriveToken(storage);
    return new DriveApiError(
      'Session Google expirée. Reconnectez-vous pour synchroniser le plan.',
      401,
      true
    );
  }
  if (status === 403) {
    return new DriveApiError(
      'Accès refusé à Google Drive. Vérifiez le partage du dossier et que votre compte est autorisé (utilisateur test GCP).',
      403
    );
  }
  if (status === 404) {
    return new DriveApiError(
      context === 'list'
        ? 'Dossier Google Drive introuvable. Vérifiez l’identifiant du dossier.'
        : `Fichier ${PLAN_FILENAME} introuvable dans Google Drive.`,
      404
    );
  }
  return new DriveApiError(
    `Erreur Google Drive (HTTP ${status}) lors de la lecture du plan.`,
    status
  );
}

export async function fetchPlanFromDrive(options: {
  accessToken: string;
  folderId: string;
  fetchFn?: FetchLike;
  storage?: Storage;
}): Promise<DrivePlanFetchResult> {
  const normalizedFolderId = normalizeDriveFolderId(options.folderId);
  const token = options.accessToken.trim();
  if (!token) {
    throw new DriveApiError(
      'Session Google manquante. Reconnectez-vous pour synchroniser le plan.',
      401,
      true
    );
  }

  const safeFetch = createSafeFetch(options.fetchFn);
  const headers: HeadersInit = {
    Authorization: `Bearer ${token}`,
  };

  const query = `'${normalizedFolderId}' in parents and name = '${PLAN_FILENAME}' and trashed = false`;
  const listParams = new URLSearchParams({
    q: query,
    orderBy: 'modifiedTime desc',
    pageSize: '1',
    fields: 'files(id,name,modifiedTime)',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const listUrl = `https://www.googleapis.com/drive/v3/files?${listParams.toString()}`;
  const listRes = await safeFetch(listUrl, {
    method: 'GET',
    headers,
    cache: 'no-store',
  });

  if (!listRes.ok) {
    throw mapDriveHttpError(listRes.status, 'list', options.storage);
  }

  const listPayload = (await listRes.json()) as DriveFilesListResponse;
  const targetFile = listPayload.files?.[0];
  if (!targetFile?.id) {
    throw new DriveApiError(
      `Fichier ${PLAN_FILENAME} introuvable dans ce dossier Google Drive.`,
      404
    );
  }

  const downloadUrl =
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(targetFile.id)}` +
    '?alt=media&supportsAllDrives=true';
  const downloadRes = await safeFetch(downloadUrl, {
    method: 'GET',
    headers,
    cache: 'no-store',
  });

  if (!downloadRes.ok) {
    throw mapDriveHttpError(downloadRes.status, 'download', options.storage);
  }

  let rawPlan: unknown;
  try {
    rawPlan = await downloadRes.json();
  } catch {
    throw new DriveApiError(
      `Le fichier ${PLAN_FILENAME} téléchargé depuis Drive n’est pas un JSON valide.`
    );
  }

  const plan = parsePlanMaison(rawPlan);
  return {
    plan,
    fileId: targetFile.id,
    fileName: targetFile.name ?? PLAN_FILENAME,
    modifiedTime: targetFile.modifiedTime,
  };
}
