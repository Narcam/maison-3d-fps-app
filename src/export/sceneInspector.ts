// =========================================================================
// sceneInspector — Frustum-based detector for visible furniture, dynamic
// openings (DoorSystem), current room label, and live zombies.
// =========================================================================
import * as THREE from 'three';
import type { PlanItem, PlanMaison, PlanRoom } from '../contracts/planSchema.ts';
import type { DoorStateInfo, DoorSystem } from '../world/DoorSystem.ts';
import type { BuiltWorld } from '../world/WorldBuilder.ts';
import type { LightingPresetId } from '../world/lightingPresets.ts';
import { getColorLabel } from '../world/materials.ts';
import type {
  HorizontalPosition,
  SceneExportSnapshot,
  VisibleSceneItem,
  VisibleZombieInfo,
  ZombieDistanceBand,
} from './nanoBananaPrompt.ts';

const MAX_VISIBLE_DISTANCE_M = 28;
const MAX_VISIBLE_ITEMS = 22;
const ROOM_FALLBACK_MAX_DIST_M = 12;
const EYE_HEIGHT_OFFSET_M = 1.55;
const ZOMBIE_HALF_EXTENT_M = 0.35;

export interface ZombieWorldSample {
  alive: boolean;
  x: number;
  y: number;
  z: number;
  hitboxHeight: number;
}

export interface InspectVisibleSceneParams {
  camera: THREE.PerspectiveCamera;
  activePlan: PlanMaison;
  world: BuiltWorld;
  doorSystem: DoorSystem;
  mode: 'visit' | 'zombie';
  lightingPreset: LightingPresetId;
  zombies?: readonly ZombieWorldSample[];
  equippedWeaponLabel?: string | null;
}

function classifyHorizontalPos(ndcX: number): HorizontalPosition {
  if (ndcX < -0.25) return 'left';
  if (ndcX > 0.25) return 'right';
  return 'center';
}

function classifyZombieDistanceBand(distanceM: number): ZombieDistanceBand {
  if (distanceM < 4) return 'proche';
  if (distanceM <= 10) return 'moyen';
  return 'eloigne';
}

function resolveCurrentRoomLabel(
  rooms: readonly PlanRoom[],
  camPos: THREE.Vector3
): string | null {
  if (rooms.length === 0) return null;

  const camFloorY = camPos.y - EYE_HEIGHT_OFFSET_M;
  let bestInside: { room: PlanRoom; floorDiff: number; area: number } | null = null;

  for (const room of rooms) {
    const b = room.bounds;
    if (!b) continue;
    const minX = Math.min(b.x1, b.x2);
    const maxX = Math.max(b.x1, b.x2);
    const minZ = Math.min(b.z1, b.z2);
    const maxZ = Math.max(b.z1, b.z2);
    if (camPos.x < minX || camPos.x > maxX || camPos.z < minZ || camPos.z > maxZ) {
      continue;
    }
    const floorY = b.floorY ?? room.y;
    const floorDiff = Math.abs(camFloorY - floorY);
    const area = Math.max(0.01, (maxX - minX) * (maxZ - minZ));
    if (
      !bestInside ||
      floorDiff < bestInside.floorDiff - 0.15 ||
      (Math.abs(floorDiff - bestInside.floorDiff) <= 0.15 && area < bestInside.area)
    ) {
      bestInside = { room, floorDiff, area };
    }
  }

  if (bestInside) {
    return bestInside.room.label;
  }

  // Fallback: nearest room within reasonable range
  let nearest: { label: string; dist: number } | null = null;
  for (const room of rooms) {
    const dx = camPos.x - room.x;
    const dy = camFloorY - (room.bounds?.floorY ?? room.y);
    const dz = camPos.z - room.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist <= ROOM_FALLBACK_MAX_DIST_M && (!nearest || dist < nearest.dist)) {
      nearest = { label: room.label, dist };
    }
  }

  return nearest ? nearest.label : null;
}

function isOpaqueStructureHit(object: THREE.Object3D): boolean {
  if (!(object instanceof THREE.Mesh)) return false;
  const mat = object.material;
  if (Array.isArray(mat)) {
    return mat.some((m) => !m.transparent || m.opacity >= 0.85);
  }
  return !mat.transparent || mat.opacity >= 0.85;
}

function isOccludedByStructure(
  raycaster: THREE.Raycaster,
  origin: THREE.Vector3,
  targetCenter: THREE.Vector3,
  distance: number,
  structureRoots: readonly THREE.Object3D[],
  tmpDir: THREE.Vector3
): boolean {
  if (distance <= 0.5 || structureRoots.length === 0) return false;
  tmpDir.subVectors(targetCenter, origin).normalize();
  raycaster.set(origin, tmpDir);
  raycaster.near = 0.1;
  raycaster.far = Math.max(0.1, distance - 0.35);

  const hits = raycaster.intersectObjects(structureRoots as THREE.Object3D[], true);
  for (const hit of hits) {
    if (isOpaqueStructureHit(hit.object)) {
      return true;
    }
  }
  return false;
}

function resolveOpeningDescriptor(
  doorId: string,
  openingItemsById: ReadonlyMap<string, PlanItem>,
  planItemsById: ReadonlyMap<string, PlanItem>,
  doorStatesById: ReadonlyMap<string, DoorStateInfo>
): {
  name: string;
  zone: string;
  w: number;
  d: number;
  h: number;
  color: string;
} | null {
  const planOpening = openingItemsById.get(doorId) ?? planItemsById.get(doorId);
  if (planOpening) {
    return {
      name: planOpening.name,
      zone: planOpening.zone,
      w: planOpening.w,
      d: planOpening.d,
      h: planOpening.h,
      color: planOpening.color,
    };
  }
  const state = doorStatesById.get(doorId);
  if (state) {
    return {
      name: state.label,
      zone: 'Ouverture intérieure',
      w: state.w,
      d: state.d,
      h: state.h,
      color: 'ceramicWhite',
    };
  }
  return null;
}

export function inspectVisibleScene(params: InspectVisibleSceneParams): SceneExportSnapshot {
  const {
    camera,
    activePlan,
    world,
    doorSystem,
    mode,
    lightingPreset,
    zombies,
    equippedWeaponLabel,
  } = params;

  camera.updateMatrixWorld();

  const camPos = new THREE.Vector3();
  camera.getWorldPosition(camPos);

  const projScreenMatrix = new THREE.Matrix4().multiplyMatrices(
    camera.projectionMatrix,
    camera.matrixWorldInverse
  );
  const frustum = new THREE.Frustum().setFromProjectionMatrix(projScreenMatrix);

  const structureRoots: THREE.Object3D[] = [
    world.structure.fullOnlyGroup,
    world.structure.fullOnlyRearGroup,
    world.structure.rearHouseGroup,
    world.structure.ceilingGroup,
  ];

  const raycaster = new THREE.Raycaster();
  const tmpBox = new THREE.Box3();
  const tmpCenter = new THREE.Vector3();
  const tmpProjected = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();

  const planItemsById = new Map<string, PlanItem>();
  for (const item of activePlan.items) {
    planItemsById.set(item.id, item);
  }
  const openingItemsById = new Map<string, PlanItem>();
  for (const item of world.openingItems) {
    openingItemsById.set(item.id, item);
  }
  const doorStatesById = new Map<string, DoorStateInfo>();
  for (const st of doorSystem.getDoorStates()) {
    doorStatesById.set(st.id, st);
  }

  const collectedItems: VisibleSceneItem[] = [];

  for (const child of world.itemsRoot.children) {
    if (!child.visible) continue;

    let desc: {
      name: string;
      zone: string;
      w: number;
      d: number;
      h: number;
      color: string;
    } | null = null;

    const itemIdRaw = child.userData['itemId'];
    if (typeof itemIdRaw === 'string') {
      const planItem = planItemsById.get(itemIdRaw);
      if (planItem) {
        desc = {
          name: planItem.name,
          zone: planItem.zone,
          w: planItem.w,
          d: planItem.d,
          h: planItem.h,
          color: planItem.color,
        };
      }
    } else if (child.name.startsWith('door_')) {
      const doorId = child.name.slice(5);
      desc = resolveOpeningDescriptor(doorId, openingItemsById, planItemsById, doorStatesById);
    }

    if (!desc) continue;

    tmpBox.setFromObject(child);
    if (tmpBox.isEmpty() || !frustum.intersectsBox(tmpBox)) continue;

    tmpBox.getCenter(tmpCenter);
    const distance = camPos.distanceTo(tmpCenter);
    if (!Number.isFinite(distance) || distance > MAX_VISIBLE_DISTANCE_M) continue;

    tmpProjected.copy(tmpCenter).project(camera);
    if (tmpProjected.z < -1 || tmpProjected.z > 1) continue;

    if (isOccludedByStructure(raycaster, camPos, tmpCenter, distance, structureRoots, tmpDir)) {
      continue;
    }

    collectedItems.push({
      name: desc.name,
      zone: desc.zone,
      widthCm: Math.round(desc.w * 100),
      depthCm: Math.round(desc.d * 100),
      heightCm: Math.round(desc.h * 100),
      materialLabel: getColorLabel(desc.color),
      distanceM: Math.round(distance * 10) / 10,
      horizontalPos: classifyHorizontalPos(tmpProjected.x),
    });
  }

  collectedItems.sort((a, b) => a.distanceM - b.distanceM);
  const visibleItems = collectedItems.slice(0, MAX_VISIBLE_ITEMS);

  const visibleZones: string[] = [];
  const seenZones = new Set<string>();
  for (const item of visibleItems) {
    if (item.zone && !seenZones.has(item.zone)) {
      seenZones.add(item.zone);
      visibleZones.push(item.zone);
    }
  }

  const visibleZombies: VisibleZombieInfo[] = [];
  if (mode === 'zombie' && zombies && zombies.length > 0) {
    for (const z of zombies) {
      if (!z.alive) continue;
      const height = Math.max(0.8, z.hitboxHeight);
      tmpBox.min.set(z.x - ZOMBIE_HALF_EXTENT_M, z.y, z.z - ZOMBIE_HALF_EXTENT_M);
      tmpBox.max.set(z.x + ZOMBIE_HALF_EXTENT_M, z.y + height, z.z + ZOMBIE_HALF_EXTENT_M);
      if (!frustum.intersectsBox(tmpBox)) continue;

      tmpCenter.set(z.x, z.y + height * 0.58, z.z);
      const distance = camPos.distanceTo(tmpCenter);
      if (!Number.isFinite(distance) || distance > MAX_VISIBLE_DISTANCE_M) continue;

      tmpProjected.copy(tmpCenter).project(camera);
      if (tmpProjected.z < -1 || tmpProjected.z > 1) continue;

      if (isOccludedByStructure(raycaster, camPos, tmpCenter, distance, structureRoots, tmpDir)) {
        continue;
      }

      const roundedDist = Math.round(distance * 10) / 10;
      visibleZombies.push({
        distanceM: roundedDist,
        distanceBand: classifyZombieDistanceBand(roundedDist),
        horizontalPos: classifyHorizontalPos(tmpProjected.x),
      });
    }
    visibleZombies.sort((a, b) => a.distanceM - b.distanceM);
  }

  return {
    mode,
    lightingPreset,
    currentRoomLabel: resolveCurrentRoomLabel(activePlan.rooms, camPos),
    visibleZones,
    visibleItems,
    visibleZombies,
    equippedWeaponLabel: mode === 'zombie' ? (equippedWeaponLabel ?? null) : null,
  };
}
