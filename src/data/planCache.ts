// =========================================================================
// Local Plan Cache — Stores last validated plan_maison.json in localStorage
// =========================================================================
import { parsePlanMaison, type PlanMaison } from '../contracts/planSchema.ts';

export const STORAGE_PLAN_CACHE_KEY = 'maison3d_cached_plan_v1';

export type CachedPlanSource = 'drive' | 'file';

export interface CachedPlanEntry {
  plan: PlanMaison;
  source: CachedPlanSource;
  savedAt: string;
  driveModifiedTime?: string;
  planName: string;
}

interface SerializedCachedPlan {
  version: 1;
  source: CachedPlanSource;
  savedAt: string;
  driveModifiedTime?: string;
  planName: string;
  plan: PlanMaison;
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

export function saveCachedPlan(
  plan: PlanMaison,
  meta: {
    source: CachedPlanSource;
    driveModifiedTime?: string;
    savedAt?: string;
  },
  storage?: Storage
): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;

  const payload: SerializedCachedPlan = {
    version: 1,
    source: meta.source,
    savedAt: meta.savedAt ?? new Date().toISOString(),
    driveModifiedTime: meta.driveModifiedTime,
    planName: plan.metadata.name,
    plan,
  };

  try {
    store.setItem(STORAGE_PLAN_CACHE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    // Handles QuotaExceededError and sandboxed storage cleanly.
    return false;
  }
}

export function loadCachedPlan(storage?: Storage): CachedPlanEntry | null {
  const store = resolveStorage(storage);
  if (!store) return null;

  let rawText: string | null = null;
  try {
    rawText = store.getItem(STORAGE_PLAN_CACHE_KEY);
  } catch {
    return null;
  }
  if (!rawText) return null;

  try {
    const parsed: unknown = JSON.parse(rawText);
    if (typeof parsed !== 'object' || parsed === null) {
      store.removeItem(STORAGE_PLAN_CACHE_KEY);
      return null;
    }
    const record = parsed as Record<string, unknown>;
    const source = record['source'];
    const savedAt = record['savedAt'];
    const driveModifiedTime = record['driveModifiedTime'];
    if (
      record['version'] !== 1 ||
      (source !== 'drive' && source !== 'file') ||
      typeof savedAt !== 'string' ||
      savedAt.trim().length === 0
    ) {
      store.removeItem(STORAGE_PLAN_CACHE_KEY);
      return null;
    }

    const plan = parsePlanMaison(record['plan']);
    return {
      plan,
      source,
      savedAt,
      driveModifiedTime:
        typeof driveModifiedTime === 'string' && driveModifiedTime.trim().length > 0
          ? driveModifiedTime
          : undefined,
      planName: plan.metadata.name,
    };
  } catch {
    try {
      store.removeItem(STORAGE_PLAN_CACHE_KEY);
    } catch {
      // Ignore secondary storage errors.
    }
    return null;
  }
}

export function clearCachedPlan(storage?: Storage): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    store.removeItem(STORAGE_PLAN_CACHE_KEY);
  } catch {
    // Ignore storage errors.
  }
}
