// =========================================================================
// Pure collider classification rules (zero DOM/WebGL/WASM dependencies)
// Shared by WorldBuilder, PhysicsWorld, DoorSystem, and unit tests.
// =========================================================================
import type { PlanItem, PlanMaison, PlanSlab } from '../contracts/planSchema.ts';

export const OPENING_ITEM_TYPES = new Set<string>([
  'front_door_unit',
  'french_door',
  'porte_garage',
  'portail_fer_noir',
  'interior_door',
]);

export const OPENABLE_WINDOW_TYPES = new Set<string>([
  'window_unit',
  'fenetre_volets',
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

export const PERIMETER_STRUCTURE_TYPES = new Set<string>([
  'wall_ext',
  'wall_int',
  'partition_wall',
  'half_wall',
  'accent_wall',
  'window_unit',
  'portail_fer_noir',
  'portail_vantail_parking',
  'portail_double_fer_noir',
  'portail_grille_fixe',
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

export interface PlayableBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export type ColliderClassification =
  | { kind: 'opening_dynamic' }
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
  if (OPENING_ITEM_TYPES.has(item.type)) {
    return { kind: 'opening_dynamic' };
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

/**
 * Returns every slab that must receive a static collider, including ceilings
 * so jumping players can never pass through the ceiling plane.
 */
export function getCollidableSlabs(plan: PlanMaison): PlanSlab[] {
  return plan.structure.slabs.slice();
}

/**
 * Computes strict playable perimeter bounds from real plan elements:
 * slabs (excluding outerGround), rooms.bounds, ground-support items, walls,
 * fences, openings and gates. Never uses structure.ground (outerGround).
 */
export function computePlayableBounds(plan: PlanMaison): PlayableBounds {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  const expand = (x1: number, x2: number, z1: number, z2: number): void => {
    const lx = Math.min(x1, x2);
    const hx = Math.max(x1, x2);
    const lz = Math.min(z1, z2);
    const hz = Math.max(z1, z2);
    if (lx < minX) minX = lx;
    if (hx > maxX) maxX = hx;
    if (lz < minZ) minZ = lz;
    if (hz > maxZ) maxZ = hz;
  };

  for (const slab of plan.structure.slabs) {
    expand(slab.x1, slab.x2, slab.z1, slab.z2);
  }

  for (const room of plan.rooms) {
    if (room.bounds) {
      expand(room.bounds.x1, room.bounds.x2, room.bounds.z1, room.bounds.z2);
    }
  }

  for (const item of plan.items) {
    if (
      !GROUND_SUPPORT_TYPES.has(item.type) &&
      !THIN_FENCE_TYPES.has(item.type) &&
      !OPENING_ITEM_TYPES.has(item.type) &&
      !PERIMETER_STRUCTURE_TYPES.has(item.type)
    ) {
      continue;
    }
    const rad = ((item.rotY || 0) * Math.PI) / 180;
    const c = Math.abs(Math.cos(rad));
    const s = Math.abs(Math.sin(rad));
    const hw = item.w * 0.5;
    const hd = item.d * 0.5;
    const extX = hw * c + hd * s;
    const extZ = hw * s + hd * c;
    expand(item.x - extX, item.x + extX, item.z - extZ, item.z + extZ);
  }

  if (!Number.isFinite(minX) || !Number.isFinite(maxX) || !Number.isFinite(minZ) || !Number.isFinite(maxZ)) {
    const g = plan.structure.grid;
    return {
      minX: Math.min(g.minX, g.maxX),
      maxX: Math.max(g.minX, g.maxX),
      minZ: Math.min(g.minZ, g.maxZ),
      maxZ: Math.max(g.minZ, g.maxZ),
    };
  }

  return { minX, maxX, minZ, maxZ };
}
