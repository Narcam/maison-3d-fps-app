// =========================================================================
// Plan & Game Config Loader — Dev (/api/*), Drive cache, file, demo fallback
// In production (import.meta.env.PROD), zero calls are made to /api/*.
// =========================================================================
import { parsePlanMaison, type PlanMaison } from '../contracts/planSchema.ts';
import {
  createDefaultGameConfig,
  parseGameConfig,
  type GameConfig,
} from '../contracts/gameConfigSchema.ts';
import { createDemoPlan } from './demoPlan.ts';
import { createSafeFetch, type FetchLike } from './drivePlanLoader.ts';
import { loadCachedPlan, saveCachedPlan } from './planCache.ts';

export type PlanSourceKind = 'live' | 'drive' | 'cache' | 'file' | 'demo';

export interface LoadedPlanResult {
  plan: PlanMaison;
  source: PlanSourceKind;
  warning?: string;
  syncedAt?: string;
}

export interface LoaderRuntimeOptions {
  isProd?: boolean;
  fetchFn?: FetchLike;
  storage?: Storage;
}

export async function loadInitialPlan(
  options?: LoaderRuntimeOptions
): Promise<LoadedPlanResult> {
  const isProd = options?.isProd ?? import.meta.env.PROD;

  if (isProd) {
    const cached = loadCachedPlan(options?.storage);
    if (cached) {
      return {
        plan: cached.plan,
        source: 'cache',
        syncedAt: cached.driveModifiedTime ?? cached.savedAt,
      };
    }
    return {
      plan: createDemoPlan(),
      source: 'demo',
    };
  }

  const safeFetch = createSafeFetch(options?.fetchFn);
  try {
    const res = await safeFetch('/api/live-plan', { cache: 'no-store' });
    if (res.ok) {
      const raw: unknown = await res.json();
      const plan = parsePlanMaison(raw);
      return { plan, source: 'live' };
    }
  } catch {
    // Fall through to local cache or demo plan.
  }

  const cached = loadCachedPlan(options?.storage);
  if (cached) {
    return {
      plan: cached.plan,
      source: 'cache',
      syncedAt: cached.driveModifiedTime ?? cached.savedAt,
      warning: 'Le plan local est indisponible. Dernier plan en cache chargé.',
    };
  }

  return {
    plan: createDemoPlan(),
    source: 'demo',
    warning: 'Le plan réel n\'a pas été trouvé. Plan de démonstration chargé.',
  };
}

export async function parsePlanFile(
  file: File,
  storage?: Storage
): Promise<LoadedPlanResult> {
  const text = await file.text();
  const raw: unknown = JSON.parse(text);
  const plan = parsePlanMaison(raw);
  const savedAt = new Date().toISOString();
  saveCachedPlan(plan, { source: 'file', savedAt }, storage);
  return { plan, source: 'file', syncedAt: savedAt };
}

export interface LoadedGameConfigResult {
  config: GameConfig;
  fromServer: boolean;
}

export async function loadGameConfigResult(
  options?: LoaderRuntimeOptions
): Promise<LoadedGameConfigResult> {
  const isProd = options?.isProd ?? import.meta.env.PROD;
  if (isProd) {
    return { config: createDefaultGameConfig(), fromServer: false };
  }

  const safeFetch = createSafeFetch(options?.fetchFn);
  try {
    const res = await safeFetch('/api/game-config', { cache: 'no-store' });
    if (!res.ok) return { config: createDefaultGameConfig(), fromServer: false };
    const raw: unknown = await res.json();
    return { config: parseGameConfig(raw), fromServer: true };
  } catch {
    return { config: createDefaultGameConfig(), fromServer: false };
  }
}

export async function loadGameConfig(
  options?: LoaderRuntimeOptions
): Promise<GameConfig> {
  const { config } = await loadGameConfigResult(options);
  return config;
}

export async function saveGameConfig(
  config: GameConfig,
  options?: LoaderRuntimeOptions
): Promise<boolean> {
  const isProd = options?.isProd ?? import.meta.env.PROD;
  if (isProd) {
    return false;
  }

  const safeFetch = createSafeFetch(options?.fetchFn);
  try {
    const res = await safeFetch('/api/game-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    });
    return res.ok;
  } catch {
    return false;
  }
}
