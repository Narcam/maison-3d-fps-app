// =========================================================================
// MedkitPickup — Two random interior medkits (+20 PV each, capped at 100 PV).
// White procedural medical cases with a red cross and subtle soft halo.
// Consumed only when the player has HP < maxHP.
// =========================================================================
import * as THREE from 'three';
import type { NavGrid } from '../ai/NavGrid.ts';

export const MEDKIT_COUNT = 2;
export const MEDKIT_HEAL_AMOUNT = 20;
export const MEDKIT_AUTO_RADIUS_M = 1.3;
export const MEDKIT_MANUAL_RADIUS_M = 1.8;
export const MEDKIT_TOAST = '+20 PV — Pack de soin utilisé';
const MEDKIT_HOVER_HEIGHT_M = 0.42;

export interface MedkitSpawnPoint {
  x: number;
  y: number;
  z: number;
}

interface MedkitEntry {
  spawn: MedkitSpawnPoint;
  group: THREE.Group;
  modelPivot: THREE.Group;
  haloMesh: THREE.Mesh;
  collected: boolean;
  phase: number;
}

/**
 * Pure placement helper: samples up to `count` walkable interior cells
 * (isInside === true, no closed doors, outside pool) spaced away from weapons,
 * the player, and each other.
 */
export function sampleMedkitSpawns(
  navGrid: NavGrid,
  playerPos: { x: number; z: number },
  avoidPositions: ReadonlyArray<{ x: number; z: number }>,
  count = MEDKIT_COUNT,
  rng: () => number = Math.random
): MedkitSpawnPoint[] {
  if (count <= 0) return [];
  const candidates: MedkitSpawnPoint[] = [];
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

  if (candidates.length === 0) return [];

  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = candidates[i];
    candidates[i] = candidates[j];
    candidates[j] = tmp;
  }

  const chosen: MedkitSpawnPoint[] = [];
  const spacingSteps = [3.0, 2.5, 1.5, 0.8, 0];

  for (const minDist of spacingSteps) {
    if (chosen.length >= count) break;
    const minDistSq = minDist * minDist;
    const minPlayerDist = Math.min(2.0, minDist);

    for (const c of candidates) {
      if (chosen.length >= count) break;
      if (chosen.some((existing) => Math.hypot(c.x - existing.x, c.z - existing.z) < 0.05)) {
        continue;
      }
      if (minDist > 0 && Math.hypot(c.x - playerPos.x, c.z - playerPos.z) < minPlayerDist) {
        continue;
      }

      let ok = true;
      for (const av of avoidPositions) {
        const dx = c.x - av.x;
        const dz = c.z - av.z;
        if (dx * dx + dz * dz < minDistSq) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;

      for (const existing of chosen) {
        const dx = c.x - existing.x;
        const dz = c.z - existing.z;
        if (dx * dx + dz * dz < minDistSq) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;

      chosen.push(c);
    }
  }

  return chosen;
}

/**
 * Compatibility helper returning a single medkit spawn point.
 */
export function sampleMedkitSpawn(
  navGrid: NavGrid,
  playerPos: { x: number; z: number },
  avoidPositions: ReadonlyArray<{ x: number; z: number }>,
  rng: () => number = Math.random
): MedkitSpawnPoint | null {
  return sampleMedkitSpawns(navGrid, playerPos, avoidPositions, 1, rng)[0] ?? null;
}

export class MedkitPickup {
  private readonly scene: THREE.Scene;
  private readonly root: THREE.Group;
  private readonly entries: MedkitEntry[] = [];
  private readonly geoms: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];

  constructor(
    scene: THREE.Scene,
    navGrid: NavGrid,
    playerPos: { x: number; z: number },
    avoidPositions: ReadonlyArray<{ x: number; z: number }>,
    rng: () => number = Math.random,
    count = MEDKIT_COUNT
  ) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.name = 'medkit_pickups_root';

    const whiteMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.35,
      metalness: 0.08,
    });
    const redMat = new THREE.MeshBasicMaterial({ color: 0xe63946 });
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.28,
      metalness: 0.85,
    });
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.mats.push(whiteMat, redMat, metalMat, haloMat);

    // Shared geometries across all medkit instances
    const boxGeom = new THREE.BoxGeometry(0.36, 0.22, 0.26);
    const handleTopGeom = new THREE.BoxGeometry(0.14, 0.025, 0.028);
    const handlePostGeom = new THREE.BoxGeometry(0.024, 0.045, 0.024);
    const claspGeom = new THREE.BoxGeometry(0.032, 0.042, 0.022);
    const crossHGeom = new THREE.BoxGeometry(0.12, 0.034, 0.012);
    const crossVGeom = new THREE.BoxGeometry(0.034, 0.12, 0.012);
    const topCrossHGeom = new THREE.BoxGeometry(0.12, 0.012, 0.034);
    const topCrossVGeom = new THREE.BoxGeometry(0.034, 0.012, 0.12);
    const haloGeom = new THREE.RingGeometry(0.28, 0.42, 24);
    haloGeom.rotateX(-Math.PI / 2);
    this.geoms.push(
      boxGeom,
      handleTopGeom,
      handlePostGeom,
      claspGeom,
      crossHGeom,
      crossVGeom,
      topCrossHGeom,
      topCrossVGeom,
      haloGeom
    );

    const spawns = sampleMedkitSpawns(navGrid, playerPos, avoidPositions, count, rng);
    for (let i = 0; i < spawns.length; i++) {
      const spawn = spawns[i];
      const group = new THREE.Group();
      group.name = `medkit_pickup_${i + 1}`;
      group.position.set(spawn.x, spawn.y, spawn.z);

      const modelPivot = new THREE.Group();
      modelPivot.position.y = MEDKIT_HOVER_HEIGHT_M;

      const boxMesh = new THREE.Mesh(boxGeom, whiteMat);
      boxMesh.castShadow = true;
      boxMesh.receiveShadow = true;
      modelPivot.add(boxMesh);

      const handleTop = new THREE.Mesh(handleTopGeom, metalMat);
      handleTop.position.set(0, 0.148, 0);
      modelPivot.add(handleTop);
      for (const side of [-1, 1]) {
        const post = new THREE.Mesh(handlePostGeom, metalMat);
        post.position.set(side * 0.058, 0.125, 0);
        modelPivot.add(post);
      }

      for (const side of [-1, 1]) {
        const clasp = new THREE.Mesh(claspGeom, metalMat);
        clasp.position.set(side * 0.11, 0.045, 0.132);
        modelPivot.add(clasp);
      }

      for (const zSide of [-1, 1]) {
        const ch = new THREE.Mesh(crossHGeom, redMat);
        ch.position.set(0, 0, zSide * 0.132);
        const cv = new THREE.Mesh(crossVGeom, redMat);
        cv.position.set(0, 0, zSide * 0.132);
        modelPivot.add(ch, cv);
      }

      const tch = new THREE.Mesh(topCrossHGeom, redMat);
      tch.position.set(0, 0.112, 0);
      const tcv = new THREE.Mesh(topCrossVGeom, redMat);
      tcv.position.set(0, 0.112, 0);
      modelPivot.add(tch, tcv);

      const haloMesh = new THREE.Mesh(haloGeom, haloMat);
      haloMesh.position.y = 0.03;

      group.add(haloMesh, modelPivot);
      this.root.add(group);

      this.entries.push({
        spawn,
        group,
        modelPivot,
        haloMesh,
        collected: false,
        phase: i * Math.PI * 0.7,
      });
    }

    if (this.entries.length > 0) {
      this.scene.add(this.root);
    }
  }

  public getSpawnPoints(): MedkitSpawnPoint[] {
    return this.entries.map((entry) => ({ ...entry.spawn }));
  }

  public getSpawnPoint(): MedkitSpawnPoint | null {
    const first = this.entries[0];
    return first ? { ...first.spawn } : null;
  }

  public getTotalCount(): number {
    return this.entries.length;
  }

  public getRemainingCount(): number {
    let remaining = 0;
    for (const entry of this.entries) {
      if (!entry.collected) remaining++;
    }
    return remaining;
  }

  public isCollected(): boolean {
    return this.entries.length > 0 && this.entries.every((entry) => entry.collected);
  }

  public getNearbyPrompt(
    playerPos: { x: number; y: number; z: number },
    playerHp: number,
    playerMaxHp: number
  ): string | null {
    let nearestDist = MEDKIT_MANUAL_RADIUS_M;
    let found = false;
    for (const entry of this.entries) {
      if (entry.collected) continue;
      if (Math.abs(playerPos.y - entry.spawn.y) > 1.2) continue;
      const d = Math.hypot(playerPos.x - entry.spawn.x, playerPos.z - entry.spawn.z);
      if (d <= nearestDist) {
        nearestDist = d;
        found = true;
      }
    }
    if (!found) return null;
    if (playerHp >= playerMaxHp) {
      return 'Pack de soin (+20 PV) — PV au maximum';
    }
    return '[E] Utiliser — Pack de soin (+20 PV)';
  }

  public updateAndCollect(
    dt: number,
    playerPos: { x: number; y: number; z: number },
    playerHp: number,
    playerMaxHp: number,
    forceManual = false
  ): { healAmount: number; toast: string } | null {
    if (this.entries.length === 0) return null;

    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    const radius = forceManual ? MEDKIT_MANUAL_RADIUS_M : MEDKIT_AUTO_RADIUS_M;
    let bestEntry: MedkitEntry | null = null;
    let bestDist = radius;

    for (const entry of this.entries) {
      if (entry.collected) continue;

      entry.phase += safeDt * 2.1;
      entry.modelPivot.rotation.y += safeDt * 1.2;
      entry.modelPivot.position.y = MEDKIT_HOVER_HEIGHT_M + Math.sin(entry.phase) * 0.045;
      const haloScale = 0.94 + Math.sin(entry.phase * 1.6) * 0.08;
      entry.haloMesh.scale.setScalar(haloScale);

      if (playerHp < playerMaxHp && Math.abs(playerPos.y - entry.spawn.y) <= 1.2) {
        const d = Math.hypot(playerPos.x - entry.spawn.x, playerPos.z - entry.spawn.z);
        if (d <= bestDist) {
          bestDist = d;
          bestEntry = entry;
        }
      }
    }

    // Leave medkits on the ground when player is already at full HP
    if (bestEntry) {
      bestEntry.collected = true;
      bestEntry.group.visible = false;
      return {
        healAmount: MEDKIT_HEAL_AMOUNT,
        toast: MEDKIT_TOAST,
      };
    }

    return null;
  }

  public dispose(): void {
    for (const g of this.geoms) g.dispose();
    for (const m of this.mats) m.dispose();
    this.geoms.length = 0;
    this.mats.length = 0;
    this.entries.length = 0;
    this.scene.remove(this.root);
  }
}
