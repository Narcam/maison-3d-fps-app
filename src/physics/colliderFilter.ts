// =========================================================================
// Pure collider classification rules (zero DOM/WebGL/WASM dependencies)
// Shared by WorldBuilder, PhysicsWorld, and unit tests.
// =========================================================================
import type { PlanItem } from '../contracts/planSchema.ts';

export const OPENING_ITEM_TYPES = new Set<string>([
  'front_door_unit',
  'french_door',
  'porte_garage',
  'portail_fer_noir',
  'porte_placard_double',
  'interior_door',
]);

export const GROUND_SUPPORT_TYPES = new Set<string>([
  'sol_exterieur',
  'sol_carrelage_60',
  'zone_pelouse',
  'zone_parking',
  'talus_pente',
  'garden_lawn',
  'garden_slab',
  'stairs_wood',
  'stairs_terracotta',
  'stairs_concrete',
  'escalier_terrasse_inverse',
  'escalier_parpaing',
  'escalier_exterieur_dalle',
  'caillebotis_bois',
]);

export const TRIMESH_GROUND_TYPES = new Set<string>([
  'talus_pente',
  'stairs_wood',
  'stairs_terracotta',
  'stairs_concrete',
  'escalier_terrasse_inverse',
  'escalier_parpaing',
  'escalier_exterieur_dalle',
]);

export const THIN_FENCE_TYPES = new Set<string>([
  'fence_green',
  'brise_vue_cloture',
]);

export const WALKABLE_FLAT_TYPES = new Set<string>([
  'rug_round',
  'caillebotis_bois',
  'doormat',
  'paillasson',
  'tapis_entree',
]);

export const OVERHEAD_EXCLUDED_TYPES = new Set<string>([
  'ipn_beam',
  'pendant_light',
  'ceiling_light',
  'suspension_light',
  'luminaire_plafond',
  'luminaire_suspendu',
  'lustre',
  'plafonnier',
]);

export const POOL_TYPES = new Set<string>([
  'piscine',
]);

export const MIN_FENCE_THICKNESS_M = 0.12;
export const MIN_POOL_BLOCKER_HEIGHT_M = 1.6;
export const OVERHEAD_CLEARANCE_Y_M = 1.75;

export type ColliderClassification =
  | { kind: 'opening_passthrough' }
  | { kind: 'none'; reason: 'overhead' | 'flat_walkable' }
  | { kind: 'trimesh' }
  | { kind: 'pool_blocker'; minHeight: number }
  | { kind: 'thin_fence'; minThickness: number }
  | { kind: 'box' };

function isOverheadType(type: string): boolean {
  if (OVERHEAD_EXCLUDED_TYPES.has(type)) return true;
  const lower = type.toLowerCase();
  return (
    lower.includes('luminaire') ||
    lower.includes('pendant') ||
    lower.includes('plafonnier') ||
    lower.includes('lustre') ||
    lower.includes('suspension')
  );
}

function isFlatWalkableType(type: string): boolean {
  if (WALKABLE_FLAT_TYPES.has(type)) return true;
  const lower = type.toLowerCase();
  return lower.includes('paillasson') || lower.includes('doormat');
}

export function classifyPlanItemCollider(item: PlanItem): ColliderClassification {
  // TODO(Lot 1B): dynamic door collider
  if (OPENING_ITEM_TYPES.has(item.type)) {
    return { kind: 'opening_passthrough' };
  }

  if (POOL_TYPES.has(item.type)) {
    return { kind: 'pool_blocker', minHeight: MIN_POOL_BLOCKER_HEIGHT_M };
  }

  if (TRIMESH_GROUND_TYPES.has(item.type)) {
    return { kind: 'trimesh' };
  }

  if (THIN_FENCE_TYPES.has(item.type)) {
    return { kind: 'thin_fence', minThickness: MIN_FENCE_THICKNESS_M };
  }

  if (isFlatWalkableType(item.type)) {
    return { kind: 'none', reason: 'flat_walkable' };
  }

  const effectiveBaseY = Math.max(item.y, item.baseY ?? item.y);
  if (isOverheadType(item.type) || effectiveBaseY > OVERHEAD_CLEARANCE_Y_M) {
    return { kind: 'none', reason: 'overhead' };
  }

  if (item.layer === 'furniture' && item.h <= 0.04) {
    return { kind: 'none', reason: 'flat_walkable' };
  }

  return { kind: 'box' };
}
