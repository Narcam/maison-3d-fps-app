// =========================================================================
// LineOfSight — Strict bilateral combat occlusion (walls, partitions,
// solid furniture, closed doors, and closed windows / fixed glass panes).
// Works with pure analytical door/grid tests (Node) and Three.js raycasts.
// =========================================================================
import * as THREE from 'three';
import type { DoorStateInfo } from '../world/DoorSystem.ts';
import {
  OVERHEAD_EXCLUDED_TYPES,
  WALKABLE_FLAT_TYPES,
} from '../physics/colliderFilter.ts';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface CombatNavQuery {
  isBlockedByClosedDoor(x1: number, z1: number, x2: number, z2: number): boolean;
  getCellAtWorld(
    x: number,
    z: number
  ): {
    blocksSight: boolean;
    blocksVision?: boolean;
    doorId: string | null;
    doorBlocked: boolean;
  } | null;
}

export interface CombatDoorQuery {
  isBlockingAt(x: number, z: number, margin?: number): boolean;
  getDoorStates(): DoorStateInfo[];
}

export interface OrientedBoxBlocker {
  x: number;
  y: number; // Bottom Y
  z: number;
  w: number;
  h: number;
  d: number;
  rotY: number; // Degrees
  isTransparentWindow?: boolean;
}

export interface CombatOcclusionQuery {
  navGrid: CombatNavQuery;
  doorSystem: CombatDoorQuery;
  obstacleRoots?: THREE.Object3D[];
  staticBlockers?: readonly OrientedBoxBlocker[];
}

export interface RayHitResult {
  distance: number;
  point: Vec3;
  kind: 'door' | 'window' | 'wall' | 'obstacle';
}

export type SoundOcclusionState = 'clear' | 'muffled_door' | 'blocked';

const EPS = 1e-6;
const WINDOW_ITEM_TYPES = new Set<string>([
  'window_unit',
  'fenetre_volets',
  'french_door',
]);

const TRANSPARENT_WINDOW_TYPES = new Set<string>([
  'window_unit',
  'fenetre_volets',
]);

const reusableRaycaster = new THREE.Raycaster();
const reusableOrigin = new THREE.Vector3();
const reusableDir = new THREE.Vector3();

function isIgnoredMesh(obj: THREE.Object3D): boolean {
  if (!(obj instanceof THREE.Mesh)) return true;
  if (!obj.visible) return true;

  // Walk up parent chain to check visibility
  let parent: THREE.Object3D | null = obj.parent;
  while (parent) {
    if (!parent.visible) return true;
    parent = parent.parent;
  }

  const itemType = obj.userData['itemType'];
  if (typeof itemType === 'string') {
    if (WALKABLE_FLAT_TYPES.has(itemType) || OVERHEAD_EXCLUDED_TYPES.has(itemType)) {
      return true;
    }
    const lower = itemType.toLowerCase();
    if (
      lower.includes('luminaire') ||
      lower.includes('pendant') ||
      lower.includes('plafonnier') ||
      lower.includes('lustre') ||
      lower.includes('suspension') ||
      lower.includes('paillasson') ||
      lower.includes('doormat')
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Exact ray vs oriented box (rotated around Y axis) intersection using slab method.
 * Matches DoorSystem local coordinate transform:
 *   localX = dx * cosYaw - dz * sinYaw
 *   localZ = dx * sinYaw + dz * cosYaw
 */
export function rayIntersectOrientedBox(
  origin: Vec3,
  dir: Vec3,
  maxDist: number,
  box: OrientedBoxBlocker,
  padX = 0,
  padZ = 0
): number | null {
  const yawRad = ((box.rotY || 0) * Math.PI) / 180;
  const cosYaw = Math.cos(yawRad);
  const sinYaw = Math.sin(yawRad);

  const dx = origin.x - box.x;
  const dz = origin.z - box.z;
  const oLx = dx * cosYaw - dz * sinYaw;
  const oLy = origin.y;
  const oLz = dx * sinYaw + dz * cosYaw;

  const dLx = dir.x * cosYaw - dir.z * sinYaw;
  const dLy = dir.y;
  const dLz = dir.x * sinYaw + dir.z * cosYaw;

  const hw = Math.max(0.03, box.w * 0.5) + padX;
  const hd = Math.max(0.05, box.d * 0.5) + padZ;
  const minY = box.y;
  const maxY = box.y + Math.max(0.05, box.h);

  let tMin = 0;
  let tMax = maxDist;

  // X slab
  if (Math.abs(dLx) < EPS) {
    if (oLx < -hw || oLx > hw) return null;
  } else {
    let t1 = (-hw - oLx) / dLx;
    let t2 = (hw - oLx) / dLx;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  // Y slab
  if (Math.abs(dLy) < EPS) {
    if (oLy < minY || oLy > maxY) return null;
  } else {
    let t1 = (minY - oLy) / dLy;
    let t2 = (maxY - oLy) / dLy;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  // Z slab
  if (Math.abs(dLz) < EPS) {
    if (oLz < -hd || oLz > hd) return null;
  } else {
    let t1 = (-hd - oLz) / dLz;
    let t2 = (hd - oLz) / dLz;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return null;
  }

  if (tMin >= 0 && tMin <= maxDist) {
    return tMin;
  }
  if (tMin < 0 && tMax >= 0) {
    return 0;
  }
  return null;
}

/**
 * Checks analytical hit distance against all closed doors, fixed glass panes,
 * and (when includeWindows is true) closed windows or open window sill/lintel.
 */
function findDoorPlaneHit(
  origin: Vec3,
  dir: Vec3,
  maxDist: number,
  doorSystem: CombatDoorQuery,
  includeWindows = true
): { distance: number; kind: 'door' | 'window' } | null {
  let closest: { distance: number; kind: 'door' | 'window' } | null = null;
  const states = doorSystem.getDoorStates();

  for (const door of states) {
    if (door.kind === 'window') {
      if (!includeWindows) continue;
      if (door.isBlocking) {
        const hit = rayIntersectOrientedBox(
          origin,
          dir,
          maxDist,
          {
            x: door.x,
            y: door.y,
            z: door.z,
            w: door.w,
            h: door.h,
            d: door.d,
            rotY: door.rotY,
          },
          0.02,
          0.04
        );
        if (hit !== null && (closest === null || hit < closest.distance)) {
          closest = { distance: hit, kind: 'window' };
        }
      } else {
        // Open window: leave [sillY, openTopY] completely clear while still
        // blocking rays that hit the solid sill below or lintel above.
        const sillY = door.sillY ?? door.y + 0.05;
        const openTopY = door.openTopY ?? door.y + door.h - 0.05;
        const topY = door.y + door.h;
        if (sillY > door.y + 0.01) {
          const sillHit = rayIntersectOrientedBox(
            origin,
            dir,
            maxDist,
            {
              x: door.x,
              y: door.y,
              z: door.z,
              w: door.w,
              h: sillY - door.y,
              d: door.d,
              rotY: door.rotY,
            },
            0.02,
            0.04
          );
          if (sillHit !== null && (closest === null || sillHit < closest.distance)) {
            closest = { distance: sillHit, kind: 'window' };
          }
        }
        if (topY > openTopY + 0.01) {
          const lintelHit = rayIntersectOrientedBox(
            origin,
            dir,
            maxDist,
            {
              x: door.x,
              y: openTopY,
              z: door.z,
              w: door.w,
              h: topY - openTopY,
              d: door.d,
              rotY: door.rotY,
            },
            0.02,
            0.04
          );
          if (lintelHit !== null && (closest === null || lintelHit < closest.distance)) {
            closest = { distance: lintelHit, kind: 'window' };
          }
        }
      }
      continue;
    }

    if (door.kind === 'sliding') {
      // Left half is always fixed glass (always blocks)
      const yawRad = ((door.rotY || 0) * Math.PI) / 180;
      const cosYaw = Math.cos(yawRad);
      const sinYaw = Math.sin(yawRad);
      const halfW = door.w * 0.5;
      const fixedOffsetLocalX = -halfW * 0.5;
      // Local (+x, 0) -> world (+x*cosYaw, +x*sinYaw) matches inverse above:
      // world dx = localX * cosYaw + localZ * sinYaw
      // world dz = -localX * sinYaw + localZ * cosYaw
      const fixedBox: OrientedBoxBlocker = {
        x: door.x + fixedOffsetLocalX * cosYaw,
        y: door.y,
        z: door.z - fixedOffsetLocalX * sinYaw,
        w: halfW,
        h: door.h,
        d: door.d,
        rotY: door.rotY,
      };
      const fixedHit = rayIntersectOrientedBox(origin, dir, maxDist, fixedBox, 0.02, 0.04);
      if (fixedHit !== null && (closest === null || fixedHit < closest.distance)) {
        closest = { distance: fixedHit, kind: 'door' };
      }

      if (door.isBlocking) {
        const rightOffsetLocalX = halfW * 0.5;
        const movingBox: OrientedBoxBlocker = {
          x: door.x + rightOffsetLocalX * cosYaw,
          y: door.y,
          z: door.z - rightOffsetLocalX * sinYaw,
          w: halfW,
          h: door.h,
          d: door.d,
          rotY: door.rotY,
        };
        const movingHit = rayIntersectOrientedBox(origin, dir, maxDist, movingBox, 0.02, 0.04);
        if (movingHit !== null && (closest === null || movingHit < closest.distance)) {
          closest = { distance: movingHit, kind: 'door' };
        }
      }
      continue;
    }

    if (door.isBlocking) {
      const hit = rayIntersectOrientedBox(
        origin,
        dir,
        maxDist,
        {
          x: door.x,
          y: door.y,
          z: door.z,
          w: door.w,
          h: door.h,
          d: door.d,
          rotY: door.rotY,
        },
        0.02,
        0.04
      );
      if (hit !== null && (closest === null || hit < closest.distance)) {
        closest = { distance: hit, kind: 'door' };
      }
    }
  }

  return closest;
}

/**
 * Checks whether any NavGrid sight-blocking or closed-door cell separates
 * origin and target along their horizontal projection.
 */
function hasGridLineObstacle(
  origin: Vec3,
  target: Vec3,
  navGrid: CombatNavQuery
): boolean {
  if (navGrid.isBlockedByClosedDoor(origin.x, origin.z, target.x, target.z)) {
    return true;
  }

  const distXZ = Math.hypot(target.x - origin.x, target.z - origin.z);
  const steps = Math.max(2, Math.ceil(distXZ / 0.1));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const sx = origin.x + (target.x - origin.x) * t;
    const sz = origin.z + (target.z - origin.z) * t;
    const cell = navGrid.getCellAtWorld(sx, sz);
    if (!cell) continue;
    if (cell.doorId !== null && cell.doorBlocked) {
      return true;
    }
    if (i > 0 && i < steps && cell.blocksSight) {
      return true;
    }
  }

  return false;
}

/**
 * Finds the nearest obstacle blocking a combat ray (closed door, window,
 * wall, partition, solid furniture). Returns null if completely clear.
 */
export function findNearestCombatObstacle(
  origin: Vec3,
  direction: Vec3,
  maxDistance: number,
  query: CombatOcclusionQuery
): RayHitResult | null {
  const len = Math.hypot(direction.x, direction.y, direction.z);
  if (len < EPS || maxDistance <= 0) return null;
  const dir: Vec3 = {
    x: direction.x / len,
    y: direction.y / len,
    z: direction.z / len,
  };

  let best: RayHitResult | null = null;

  // 1. Analytical closed door / fixed glass pane / window check (guaranteed even mid-frame)
  const doorHit = findDoorPlaneHit(origin, dir, maxDistance, query.doorSystem, true);
  if (doorHit !== null) {
    best = {
      distance: doorHit.distance,
      point: {
        x: origin.x + dir.x * doorHit.distance,
        y: origin.y + dir.y * doorHit.distance,
        z: origin.z + dir.z * doorHit.distance,
      },
      kind: doorHit.kind,
    };
  }

  // 2. Optional analytical static blockers (useful for windows/walls in Node tests)
  if (query.staticBlockers) {
    for (const box of query.staticBlockers) {
      const limit = best ? best.distance : maxDistance;
      const hitDist = rayIntersectOrientedBox(origin, dir, limit, box);
      if (hitDist !== null && (!best || hitDist < best.distance)) {
        best = {
          distance: hitDist,
          point: {
            x: origin.x + dir.x * hitDist,
            y: origin.y + dir.y * hitDist,
            z: origin.z + dir.z * hitDist,
          },
          kind: 'window',
        };
      }
    }
  }

  // 3. 3D scene mesh raycast (walls, partitions, furniture, windows, doors)
  if (query.obstacleRoots && query.obstacleRoots.length > 0) {
    reusableOrigin.set(origin.x, origin.y, origin.z);
    reusableDir.set(dir.x, dir.y, dir.z);
    reusableRaycaster.set(reusableOrigin, reusableDir);
    reusableRaycaster.near = 0.02;
    reusableRaycaster.far = best ? Math.min(maxDistance, best.distance) : maxDistance;

    const hits = reusableRaycaster.intersectObjects(query.obstacleRoots, true);
    for (const hit of hits) {
      if (isIgnoredMesh(hit.object)) continue;
      if (best && hit.distance >= best.distance) break;

      const doorId = hit.object.userData['doorId'];
      const itemType = hit.object.userData['itemType'];
      let kind: RayHitResult['kind'] = 'obstacle';
      if (typeof doorId === 'string') {
        kind = 'door';
      } else if (typeof itemType === 'string' && WINDOW_ITEM_TYPES.has(itemType)) {
        kind = 'window';
      } else if (typeof itemType === 'string' && itemType.includes('wall')) {
        kind = 'wall';
      }

      best = {
        distance: hit.distance,
        point: { x: hit.point.x, y: hit.point.y, z: hit.point.z },
        kind,
      };
      break;
    }
  }

  return best;
}

function isTransparentGlassMaterial(obj: THREE.Mesh): boolean {
  const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
  return mats.some((m) => m.transparent && m.opacity < 0.85);
}

/**
 * Checks whether a zombie has unobstructed visual line of sight to the player.
 * Blocked by walls, partitions, high furniture, and closed doors.
 * Transparent windows let sight pass through (while still blocking movement and combat).
 */
export function hasZombieVisualLineOfSight(
  zombieEye: Vec3,
  playerEye: Vec3,
  query: CombatOcclusionQuery
): boolean {
  const dx = playerEye.x - zombieEye.x;
  const dy = playerEye.y - zombieEye.y;
  const dz = playerEye.z - zombieEye.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.05) return true;

  // 1. Closed door check on NavGrid
  if (query.navGrid.isBlockedByClosedDoor(zombieEye.x, zombieEye.z, playerEye.x, playerEye.z)) {
    return false;
  }

  const dir: Vec3 = { x: dx / dist, y: dy / dist, z: dz / dist };
  const maxCheckDist = Math.max(0.02, dist - 0.04);

  // 2. Analytical closed-door plane check (windows allow visual sight)
  const doorHit = findDoorPlaneHit(zombieEye, dir, maxCheckDist, query.doorSystem, false);
  if (doorHit !== null && doorHit.distance < maxCheckDist) {
    return false;
  }

  // 3. NavGrid cell vision check (opaque walls, high furniture, closed doors; windows allowed)
  const distXZ = Math.hypot(dx, dz);
  const steps = Math.max(2, Math.ceil(distXZ / 0.1));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const sx = zombieEye.x + dx * t;
    const sz = zombieEye.z + dz * t;
    const cell = query.navGrid.getCellAtWorld(sx, sz);
    if (!cell) continue;
    if (cell.doorId !== null && cell.doorBlocked) {
      return false;
    }
    if (i > 0 && i < steps && (cell.blocksVision ?? cell.blocksSight)) {
      return false;
    }
  }

  // 4. Analytical static blockers (skip transparent windows)
  if (query.staticBlockers) {
    for (const box of query.staticBlockers) {
      if (box.isTransparentWindow) continue;
      const hitDist = rayIntersectOrientedBox(zombieEye, dir, maxCheckDist, box);
      if (hitDist !== null && hitDist < maxCheckDist) {
        return false;
      }
    }
  }

  // 5. 3D scene mesh raycast (skip transparent glass / windows, block on opaque walls/doors/furniture)
  if (query.obstacleRoots && query.obstacleRoots.length > 0) {
    reusableOrigin.set(zombieEye.x, zombieEye.y, zombieEye.z);
    reusableDir.set(dir.x, dir.y, dir.z);
    reusableRaycaster.set(reusableOrigin, reusableDir);
    reusableRaycaster.near = 0.02;
    reusableRaycaster.far = maxCheckDist;

    const hits = reusableRaycaster.intersectObjects(query.obstacleRoots, true);
    for (const hit of hits) {
      if (isIgnoredMesh(hit.object)) continue;
      const itemType = hit.object.userData['itemType'];
      if (typeof itemType === 'string' && TRANSPARENT_WINDOW_TYPES.has(itemType)) {
        continue;
      }
      if (hit.object instanceof THREE.Mesh && isTransparentGlassMaterial(hit.object)) {
        continue;
      }
      return false;
    }
  }

  return true;
}

/**
 * Returns true ONLY if the combat line between origin and target is completely
 * unobstructed by walls, partitions, solid furniture, closed doors, or closed
 * windows / fixed glass panes.
 */
export function hasClearCombatLine(
  origin: Vec3,
  target: Vec3,
  query: CombatOcclusionQuery
): boolean {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const dz = target.z - origin.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.02) return true;

  // Check NavGrid cell/door separation first (hard block across closed doors)
  if (hasGridLineObstacle(origin, target, query.navGrid)) {
    return false;
  }

  // Analytical + 3D raycast check
  const obstacle = findNearestCombatObstacle(
    origin,
    { x: dx / dist, y: dy / dist, z: dz / dist },
    Math.max(0.02, dist - 0.04),
    query
  );

  return obstacle === null;
}

function isStructureWallObject(obj: THREE.Object3D): boolean {
  let curr: THREE.Object3D | null = obj;
  while (curr) {
    const name = curr.name.toLowerCase();
    if (
      name.includes('fullonly') ||
      name.includes('wall') ||
      name.includes('rearhouse')
    ) {
      return true;
    }
    curr = curr.parent;
  }
  return false;
}

/**
 * Classifies zombie groan audio occlusion between zombie and player:
 * - 'blocked'      : separated by a wall, partition, or window -> silent
 * - 'muffled_door' : separated only by a closed door (no wall) -> audible, low-pass muffled
 * - 'clear'        : unobstructed line -> normal groan
 */
export function classifyZombieSoundOcclusion(
  zombiePos: Vec3,
  playerPos: Vec3,
  query: CombatOcclusionQuery
): SoundOcclusionState {
  const dx = playerPos.x - zombiePos.x;
  const dy = playerPos.y - zombiePos.y;
  const dz = playerPos.z - zombiePos.z;
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 0.05) return 'clear';

  const dir: Vec3 = { x: dx / dist, y: dy / dist, z: dz / dist };
  const maxCheckDist = Math.max(0.02, dist - 0.04);

  // 1. NavGrid check for solid walls / partitions / closed windows
  const distXZ = Math.hypot(dx, dz);
  const steps = Math.max(2, Math.ceil(distXZ / 0.1));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const sx = zombiePos.x + dx * t;
    const sz = zombiePos.z + dz * t;
    const cell = query.navGrid.getCellAtWorld(sx, sz);
    if (cell && cell.blocksSight) {
      return 'blocked';
    }
  }

  // 2. Analytical static blockers (windows / walls in tests)
  if (query.staticBlockers) {
    for (const box of query.staticBlockers) {
      const hitDist = rayIntersectOrientedBox(zombiePos, dir, maxCheckDist, box);
      if (hitDist !== null && hitDist < maxCheckDist) {
        return 'blocked';
      }
    }
  }

  // 3. 3D scene raycast for walls, partitions, and windows (ignoring doors)
  if (query.obstacleRoots && query.obstacleRoots.length > 0) {
    reusableOrigin.set(zombiePos.x, zombiePos.y, zombiePos.z);
    reusableDir.set(dir.x, dir.y, dir.z);
    reusableRaycaster.set(reusableOrigin, reusableDir);
    reusableRaycaster.near = 0.02;
    reusableRaycaster.far = maxCheckDist;

    const hits = reusableRaycaster.intersectObjects(query.obstacleRoots, true);
    for (const hit of hits) {
      if (isIgnoredMesh(hit.object)) continue;

      const itemType = hit.object.userData['itemType'];
      if (typeof itemType === 'string') {
        const lower = itemType.toLowerCase();
        if (
          WINDOW_ITEM_TYPES.has(itemType) ||
          lower.includes('wall') ||
          lower.includes('cloison') ||
          lower.includes('partition')
        ) {
          return 'blocked';
        }
      } else if (isStructureWallObject(hit.object)) {
        return 'blocked';
      }

      if (typeof hit.object.userData['doorId'] === 'string') continue;
    }
  }

  // 4. Closed door check (without wall -> muffled audible groan)
  if (query.navGrid.isBlockedByClosedDoor(zombiePos.x, zombiePos.z, playerPos.x, playerPos.z)) {
    return 'muffled_door';
  }
  if (findDoorPlaneHit(zombiePos, dir, maxCheckDist, query.doorSystem, false) !== null) {
    return 'muffled_door';
  }

  return 'clear';
}

/**
 * Exact ray vs vertical cylinder hit test for fast, deterministic zombie hits.
 */
export function rayIntersectVerticalCylinder(
  origin: Vec3,
  direction: Vec3,
  maxDistance: number,
  cx: number,
  bottomY: number,
  cz: number,
  radius: number,
  height: number
): { distance: number; point: Vec3 } | null {
  const len = Math.hypot(direction.x, direction.y, direction.z);
  if (len < EPS || maxDistance <= 0) return null;
  const dx = direction.x / len;
  const dy = direction.y / len;
  const dz = direction.z / len;

  const ox = origin.x - cx;
  const oz = origin.z - cz;
  const topY = bottomY + height;

  const a = dx * dx + dz * dz;
  let bestT: number | null = null;

  if (a > EPS) {
    const b = 2 * (ox * dx + oz * dz);
    const c = ox * ox + oz * oz - radius * radius;
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sqrtDisc = Math.sqrt(disc);
      const t0 = (-b - sqrtDisc) / (2 * a);
      const t1 = (-b + sqrtDisc) / (2 * a);
      for (const t of [t0, t1]) {
        if (t >= 0 && t <= maxDistance) {
          const hy = origin.y + dy * t;
          if (hy >= bottomY && hy <= topY) {
            if (bestT === null || t < bestT) bestT = t;
          }
        }
      }
    }
  }

  // Check top and bottom caps (useful when shooting steeply downward/upward)
  if (Math.abs(dy) > EPS) {
    for (const capY of [topY, bottomY]) {
      const t = (capY - origin.y) / dy;
      if (t >= 0 && t <= maxDistance) {
        const hx = ox + dx * t;
        const hz = oz + dz * t;
        if (hx * hx + hz * hz <= radius * radius) {
          if (bestT === null || t < bestT) bestT = t;
        }
      }
    }
  }

  if (bestT === null) return null;
  return {
    distance: bestT,
    point: {
      x: origin.x + dx * bestT,
      y: origin.y + dy * bestT,
      z: origin.z + dz * bestT,
    },
  };
}
