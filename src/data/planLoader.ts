// =========================================================================
// Plan & Game Config Loader (local Vite middleware + demo/file fallback)
// =========================================================================
import { parsePlanMaison, type PlanMaison } from '../contracts/planSchema.ts';
import {
  createDefaultGameConfig,
  parseGameConfig,
  type GameConfig,
} from '../contracts/gameConfigSchema.ts';
import { createDemoPlan } from './demoPlan.ts';

export type PlanSourceKind = 'live' | 'demo' | 'file';

export interface LoadedPlanResult {
  plan: PlanMaison;
  source: PlanSourceKind;
  warning?: string;
}

export async function loadInitialPlan(): Promise<LoadedPlanResult> {
  try {
    const res = await fetch('/api/live-plan', { cache: 'no-store' });
    if (res.ok) {
      const raw: unknown = await res.json();
      const plan = parsePlanMaison(raw);
      return { plan, source: 'live' };
    }
    return {
      plan: createDemoPlan(),
      source: 'demo',
      warning: 'Le plan réel n\'a pas été trouvé. Plan de démonstration chargé.',
    };
  } catch {
    return {
      plan: createDemoPlan(),
      source: 'demo',
      warning: 'Impossible de lire le plan réel. Plan de démonstration chargé.',
    };
  }
}

export async function parsePlanFile(file: File): Promise<LoadedPlanResult> {
  const text = await file.text();
  const raw: unknown = JSON.parse(text);
  const plan = parsePlanMaison(raw);
  return { plan, source: 'file' };
}

export async function loadGameConfig(): Promise<GameConfig> {
  try {
    const res = await fetch('/api/game-config', { cache: 'no-store' });
    if (!res.ok) return createDefaultGameConfig();
    const raw: unknown = await res.json();
    return parseGameConfig(raw);
  } catch {
    return createDefaultGameConfig();
  }
}

export async function saveGameConfig(config: GameConfig): Promise<boolean> {
  try {
    const res = await fetch('/api/game-config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    });
    return res.ok;
  } catch {
    return false;
  }
}
