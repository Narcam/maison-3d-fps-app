// =========================================================================
// graphicsProfile — Pure GPU profile helpers ("Mobile / Eco" vs Standard)
// Targets mobile Mali GPUs (e.g. Samsung Galaxy A32) while keeping desktop
// rendering strictly unchanged. Node-testable without jsdom.
// =========================================================================
import * as THREE from 'three';

export type GraphicsProfileId = 'standard' | 'eco';

export const STORAGE_MOBILE_ECO_KEY = 'maison3d_mobile_eco';
export const ECO_MAX_PIXEL_RATIO = 1.25;
export const STANDARD_MAX_PIXEL_RATIO = 2;
export const ECO_SHADOW_MAP_SIZE = 1024;
export const STANDARD_SHADOW_MAP_SIZE = 2048;
export const MAX_ECO_NIGHT_POINT_LIGHTS = 5;
export const ECO_LIGHT_UPDATE_MOVE_THRESHOLD_SQ = 2.25; // 1.5 m squared

const ECO_SMALL_MESH_MAX_DIM = 0.45;
const ECO_SMALL_MESH_MAX_VOLUME = 0.04;

const ECO_NO_CAST_SHADOW_ITEM_TYPES: ReadonlySet<string> = new Set([
  'tree',
  'arbre_laurier_sauce',
  'arbre_laurier_fleur',
  'arbre_olivier',
  'arbre_citronnier',
  'potted_plant',
  'haie_laurier',
  'bordure_haie_basse',
  'jardiniere_rectangulaire',
  'christmas_tree',
  'derouleur_pq',
  'brosse_wc',
  'poubelle_wc',
  'porte_serviette',
  'gamelles_chat',
  'robot_aspirateur',
  'chat_dormant',
  'panier_chat',
  'narguile',
  'thermomix',
  'coussin_canape',
  'guitare',
  'guitare_electrique',
  'ampli_guitare',
  'miroir_wc',
  'miroir_couloir',
  'luminaire_applique_ext',
]);

const ECO_NO_CAST_SHADOW_NAME_PATTERN =
  /(leaf|leaves|feuill|foliage|branch|twig|bush|plant|flower|fleur|grass|herbe|pot|decor|petit|small|cable|wire|bulb|ampoule|guirlande|ornament)/i;

export interface GraphicsRenderSettings {
  profile: GraphicsProfileId;
  ecoMode: boolean;
  pixelRatio: number;
  shadowMapSize: number;
  bloomEnabled: boolean;
  maxNightPointLights: number | null;
}

export interface EcoResolutionOptions {
  isTouchMobile: boolean;
  savedPreference: boolean | null;
  search?: string;
}

export interface ShadowCastBudgetStats {
  totalMeshes: number;
  disabledCount: number;
  keptCount: number;
}

export interface PointLightPositionLike {
  x: number;
  y: number;
  z: number;
}

export interface PointLightCandidate {
  x: number;
  y: number;
  z: number;
}

export function parseEcoOverride(search?: string): boolean | null {
  if (!search) {
    return null;
  }
  try {
    const params = new URLSearchParams(search);
    const raw = params.get('eco');
    if (raw === null) {
      return null;
    }
    const normalized = raw.trim().toLowerCase();
    if (normalized === '1' || normalized === 'true') {
      return true;
    }
    if (normalized === '0' || normalized === 'false') {
      return false;
    }
    return null;
  } catch {
    return null;
  }
}

export function resolveInitialEcoMode(options: EcoResolutionOptions): {
  ecoMode: boolean;
  fromUrlOverride: boolean;
} {
  const urlOverride = parseEcoOverride(options.search);
  if (urlOverride !== null) {
    return { ecoMode: urlOverride, fromUrlOverride: true };
  }
  if (options.savedPreference !== null) {
    return { ecoMode: options.savedPreference, fromUrlOverride: false };
  }
  return { ecoMode: options.isTouchMobile, fromUrlOverride: false };
}

export function computeGraphicsRenderSettings(
  ecoMode: boolean,
  devicePixelRatio: number,
  advancedEffectsPreference: boolean
): GraphicsRenderSettings {
  const safeDpr =
    Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const maxDpr = ecoMode ? ECO_MAX_PIXEL_RATIO : STANDARD_MAX_PIXEL_RATIO;
  return {
    profile: ecoMode ? 'eco' : 'standard',
    ecoMode,
    pixelRatio: Math.min(safeDpr, maxDpr),
    shadowMapSize: ecoMode ? ECO_SHADOW_MAP_SIZE : STANDARD_SHADOW_MAP_SIZE,
    bloomEnabled: ecoMode ? false : advancedEffectsPreference,
    maxNightPointLights: ecoMode ? MAX_ECO_NIGHT_POINT_LIGHTS : null,
  };
}

export function shouldDisableCastShadowInEco(mesh: THREE.Mesh): boolean {
  if (mesh.userData['ecoKeepCastShadow'] === true) {
    return false;
  }
  if (mesh.userData['ecoNoCastShadow'] === true) {
    return true;
  }

  const itemType = mesh.userData['itemType'];
  if (typeof itemType === 'string' && ECO_NO_CAST_SHADOW_ITEM_TYPES.has(itemType)) {
    return true;
  }

  if (mesh.name && ECO_NO_CAST_SHADOW_NAME_PATTERN.test(mesh.name)) {
    return true;
  }

  const geometry = mesh.geometry;
  if (geometry) {
    if (!geometry.boundingBox) {
      geometry.computeBoundingBox();
    }
    const box = geometry.boundingBox;
    if (box) {
      const sx = (box.max.x - box.min.x) * Math.abs(mesh.scale.x);
      const sy = (box.max.y - box.min.y) * Math.abs(mesh.scale.y);
      const sz = (box.max.z - box.min.z) * Math.abs(mesh.scale.z);
      const maxDim = Math.max(sx, sy, sz);
      const volume = sx * sy * sz;
      if (maxDim < ECO_SMALL_MESH_MAX_DIM || volume < ECO_SMALL_MESH_MAX_VOLUME) {
        return true;
      }
    }
  }

  return false;
}

export function applyShadowCastBudget(
  root: THREE.Object3D,
  ecoMode: boolean
): ShadowCastBudgetStats {
  let totalMeshes = 0;
  let disabledCount = 0;
  let keptCount = 0;

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) {
      return;
    }
    totalMeshes += 1;

    if (typeof obj.userData['baseCastShadow'] !== 'boolean') {
      obj.userData['baseCastShadow'] = obj.castShadow;
    }
    const baseCast = obj.userData['baseCastShadow'] as boolean;

    if (!ecoMode) {
      obj.castShadow = baseCast;
      if (baseCast) {
        keptCount += 1;
      } else {
        disabledCount += 1;
      }
      return;
    }

    const nextCast = baseCast && !shouldDisableCastShadowInEco(obj);
    obj.castShadow = nextCast;
    if (nextCast) {
      keptCount += 1;
    } else {
      disabledCount += 1;
    }
  });

  return { totalMeshes, disabledCount, keptCount };
}

export function selectActivePointLightIndices(
  lights: readonly PointLightCandidate[],
  playerPos: PointLightPositionLike,
  maxCount: number | null,
  outActiveMask?: boolean[]
): boolean[] {
  const count = lights.length;
  const mask =
    outActiveMask && outActiveMask.length === count
      ? outActiveMask
      : new Array<boolean>(count);

  if (maxCount === null || maxCount >= count) {
    for (let i = 0; i < count; i++) {
      mask[i] = true;
    }
    return mask;
  }

  for (let i = 0; i < count; i++) {
    mask[i] = false;
  }

  if (maxCount <= 0) {
    return mask;
  }

  const px = playerPos.x;
  const py = playerPos.y;
  const pz = playerPos.z;

  for (let pick = 0; pick < maxCount; pick++) {
    let bestIdx = -1;
    let bestDistSq = Infinity;
    for (let i = 0; i < count; i++) {
      if (mask[i]) {
        continue;
      }
      const light = lights[i];
      if (!light) {
        continue;
      }
      const dx = light.x - px;
      const dy = light.y - py;
      const dz = light.z - pz;
      const distSq = dx * dx + dy * dy + dz * dz;
      if (distSq < bestDistSq) {
        bestDistSq = distSq;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) {
      break;
    }
    mask[bestIdx] = true;
  }

  return mask;
}

export function selectActivePointLights<T extends PointLightCandidate>(
  lights: readonly T[],
  playerPos: PointLightPositionLike,
  maxCount: number | null
): T[] {
  const mask = selectActivePointLightIndices(lights, playerPos, maxCount);
  const selected: T[] = [];
  for (let i = 0; i < lights.length; i++) {
    if (mask[i]) {
      const item = lights[i];
      if (item) {
        selected.push(item);
      }
    }
  }
  return selected;
}
