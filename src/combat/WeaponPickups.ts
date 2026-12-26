// =========================================================================
// WeaponPickups — Random interior placement of pistol, shotgun & chainsaw
// on walkable NavGrid cells (isInside === true, >= 3 m apart).
// Presented as hovering 3D rotating weapons with a subtle glowing halo ring.
// =========================================================================
import * as THREE from 'three';
import type { NavGrid } from '../ai/NavGrid.ts';
import {
  buildWeaponMeshReplica,
  WEAPON_SPECS,
  type WeaponId,
} from './WeaponSystem.ts';

export const PICKUP_WEAPON_IDS: readonly WeaponId[] = [
  'pistol',
  'shotgun',
  'chainsaw',
];

export const PICKUP_AUTO_RADIUS_M = 1.3;
export const PICKUP_MANUAL_RADIUS_M = 1.8;
const MIN_PICKUP_SPACING_M = 3.0;
const PICKUP_HOVER_HEIGHT_M = 0.55;

export interface PickupSpawnPoint {
  weaponId: WeaponId;
  x: number;
  y: number;
  z: number;
}

interface ManagedPickup {
  weaponId: WeaponId;
  x: number;
  y: number;
  z: number;
  collected: boolean;
  group: THREE.Group;
  modelPivot: THREE.Group;
  haloMesh: THREE.Mesh;
  phase: number;
}

const HALO_COLORS: Readonly<Record<WeaponId, number>> = {
  knife: 0xffffff,
  pistol: 0x60a5fa,
  shotgun: 0xf59e0b,
  chainsaw: 0x4ade80,
};

const PICKUP_TOASTS: Readonly<Record<WeaponId, string>> = {
  knife: 'Couteau récupéré !',
  pistol: 'Pistolet récupéré !',
  shotgun: 'Fusil à pompe récupéré !',
  chainsaw: 'Tronçonneuse récupérée !',
};

/**
 * Pure placement helper: samples 3 walkable interior cells (isInside === true,
 * no closed doors) spaced >= 3 m apart whenever possible.
 */
export function sampleWeaponPickupSpawns(
  navGrid: NavGrid,
  playerPos: { x: number; z: number },
  rng: () => number = Math.random
): PickupSpawnPoint[] {
  const candidates: Array<{ x: number; y: number; z: number }> = [];
  const stepX = navGrid.cellSize;
  const { minX, maxX, minZ, maxZ } = navGrid.bounds;

  for (let z = minZ + stepX; z <= maxZ - stepX; z += stepX) {
    for (let x = minX + stepX; x <= maxX - stepX; x += stepX) {
      const cell = navGrid.getCellAtWorld(x, z);
      if (!cell) continue;
      if (!cell.isInside || !cell.baseWalkable || cell.doorId !== null) continue;
      if (navGrid.isInsidePool(cell.x, cell.z, 0.25)) continue;
      candidates.push({ x: cell.x, y: cell.y, z: cell.z });
    }
  }

  // Shuffle candidates
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = candidates[i];
    candidates[i] = candidates[j];
    candidates[j] = tmp;
  }

  // Prefer cells not directly under the player's feet (> 1.6 m) so pickups require exploration
  const preferred = candidates.filter(
    (c) => Math.hypot(c.x - playerPos.x, c.z - playerPos.z) >= 1.6
  );
  const pool = preferred.length >= 3 ? preferred : candidates;

  const chosen: Array<{ x: number; y: number; z: number }> = [];
  const spacingSteps = [MIN_PICKUP_SPACING_M, 2.2, 1.5, 0.8, 0.2];

  for (const minDist of spacingSteps) {
    const minDistSq = minDist * minDist;
    for (const c of pool) {
      if (chosen.length >= PICKUP_WEAPON_IDS.length) break;
      let ok = true;
      for (const existing of chosen) {
        const dx = c.x - existing.x;
        const dz = c.z - existing.z;
        if (dx * dx + dz * dz < minDistSq) {
          ok = false;
          break;
        }
      }
      if (ok) chosen.push(c);
    }
    if (chosen.length >= PICKUP_WEAPON_IDS.length) break;
  }

  return chosen.map((pt, idx) => ({
    weaponId: PICKUP_WEAPON_IDS[idx],
    x: pt.x,
    y: pt.y,
    z: pt.z,
  }));
}

export class WeaponPickups {
  private readonly scene: THREE.Scene;
  private readonly root: THREE.Group;
  private readonly pickups: ManagedPickup[] = [];
  private readonly geoms: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];

  constructor(
    scene: THREE.Scene,
    navGrid: NavGrid,
    playerPos: { x: number; z: number },
    rng: () => number = Math.random
  ) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.name = 'weapon_pickups_root';
    this.scene.add(this.root);

    const spawns = sampleWeaponPickupSpawns(navGrid, playerPos, rng);
    const haloGeom = new THREE.RingGeometry(0.28, 0.42, 24);
    haloGeom.rotateX(-Math.PI / 2);
    this.geoms.push(haloGeom);

    for (let i = 0; i < spawns.length; i++) {
      const sp = spawns[i];
      const group = new THREE.Group();
      group.name = `pickup_${sp.weaponId}`;
      group.position.set(sp.x, sp.y, sp.z);

      const haloMat = new THREE.MeshBasicMaterial({
        color: HALO_COLORS[sp.weaponId],
        transparent: true,
        opacity: 0.55,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.mats.push(haloMat);

      const haloMesh = new THREE.Mesh(haloGeom, haloMat);
      haloMesh.position.y = 0.03;
      group.add(haloMesh);

      const modelPivot = new THREE.Group();
      modelPivot.position.y = PICKUP_HOVER_HEIGHT_M;
      const replica = buildWeaponMeshReplica(sp.weaponId, this.geoms, this.mats);
      replica.group.scale.setScalar(1.35);
      modelPivot.add(replica.group);
      group.add(modelPivot);

      this.root.add(group);
      this.pickups.push({
        weaponId: sp.weaponId,
        x: sp.x,
        y: sp.y,
        z: sp.z,
        collected: false,
        group,
        modelPivot,
        haloMesh,
        phase: i * 1.4,
      });
    }
  }

  public getSpawnedWeapons(): WeaponId[] {
    return this.pickups.map((p) => p.weaponId);
  }

  public getSpawnPoints(): ReadonlyArray<{ x: number; z: number }> {
    return this.pickups.map((p) => ({ x: p.x, z: p.z }));
  }

  public getNearbyPrompt(playerPos: { x: number; y: number; z: number }): string | null {
    for (const p of this.pickups) {
      if (p.collected) continue;
      if (Math.abs(playerPos.y - p.y) > 1.2) continue;
      const d = Math.hypot(playerPos.x - p.x, playerPos.z - p.z);
      if (d <= PICKUP_MANUAL_RADIUS_M) {
        return `[E] Ramasser — ${WEAPON_SPECS[p.weaponId].label}`;
      }
    }
    return null;
  }

  public updateAndCollect(
    dt: number,
    playerPos: { x: number; y: number; z: number },
    forceManualPickup = false
  ): { weaponId: WeaponId; toast: string } | null {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    const radius = forceManualPickup ? PICKUP_MANUAL_RADIUS_M : PICKUP_AUTO_RADIUS_M;

    for (const p of this.pickups) {
      if (p.collected) continue;

      p.phase += safeDt * 2.2;
      p.modelPivot.rotation.y += safeDt * 1.5;
      p.modelPivot.position.y = PICKUP_HOVER_HEIGHT_M + Math.sin(p.phase) * 0.055;
      const haloScale = 0.94 + Math.sin(p.phase * 1.6) * 0.08;
      p.haloMesh.scale.setScalar(haloScale);

      if (Math.abs(playerPos.y - p.y) <= 1.2) {
        const d = Math.hypot(playerPos.x - p.x, playerPos.z - p.z);
        if (d <= radius) {
          p.collected = true;
          p.group.visible = false;
          return {
            weaponId: p.weaponId,
            toast: PICKUP_TOASTS[p.weaponId],
          };
        }
      }
    }

    return null;
  }

  public dispose(): void {
    for (const g of this.geoms) g.dispose();
    for (const m of this.mats) m.dispose();
    this.geoms.length = 0;
    this.mats.length = 0;
    this.pickups.length = 0;
    this.scene.remove(this.root);
  }
}
