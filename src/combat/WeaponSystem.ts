// =========================================================================
// WeaponSystem — 4 unlimited-ammo weapons with procedural 3D FPS viewmodels,
// strict obstacle-first hit detection (doors/windows/walls stop shots),
// recoil/swing animations, muzzle flashes, and continuous chainsaw loop.
// =========================================================================
import * as THREE from 'three';
import type { SoundEngine } from '../audio/SoundEngine.ts';
import {
  findNearestCombatObstacle,
  hasClearCombatLine,
  type CombatOcclusionQuery,
  type Vec3,
} from './LineOfSight.ts';

export type WeaponId = 'knife' | 'pistol' | 'shotgun' | 'chainsaw';

export interface WeaponSpec {
  id: WeaponId;
  slot: 1 | 2 | 3 | 4;
  label: string;
  shortLabel: string;
  range: number;
  damage: number;
  cooldownSec: number;
  kind: 'melee' | 'hitscan' | 'continuous_melee';
  pellets: number;
  spreadRad: number;
}

export const WEAPON_ORDER: readonly WeaponId[] = [
  'knife',
  'pistol',
  'shotgun',
  'chainsaw',
];

export const WEAPON_SPECS: Readonly<Record<WeaponId, WeaponSpec>> = {
  knife: {
    id: 'knife',
    slot: 1,
    label: 'Couteau',
    shortLabel: 'Couteau',
    range: 1.8,
    damage: 35,
    cooldownSec: 0.42,
    kind: 'melee',
    pellets: 1,
    spreadRad: 0,
  },
  pistol: {
    id: 'pistol',
    slot: 2,
    label: 'Pistolet',
    shortLabel: 'Pistolet',
    range: 35,
    damage: 40,
    cooldownSec: 0.35,
    kind: 'hitscan',
    pellets: 1,
    spreadRad: 0,
  },
  shotgun: {
    id: 'shotgun',
    slot: 3,
    label: 'Fusil à pompe',
    shortLabel: 'Pompe',
    range: 18,
    damage: 20,
    cooldownSec: 0.9,
    kind: 'hitscan',
    pellets: 7,
    spreadRad: 0.056,
  },
  chainsaw: {
    id: 'chainsaw',
    slot: 4,
    label: 'Tronçonneuse',
    shortLabel: 'Tronço.',
    range: 2.1,
    damage: 22,
    cooldownSec: 0.16,
    kind: 'continuous_melee',
    pellets: 1,
    spreadRad: 0,
  },
};

export interface ZombieCombatTarget {
  id: string;
  alive: boolean;
  x: number;
  y: number;
  z: number;
  hitbox: { radius: number; height: number };
}

export interface WeaponHitQuery {
  getZombies(): readonly ZombieCombatTarget[];
  findHitscanZombie(
    origin: Vec3,
    direction: Vec3,
    maxDistance: number
  ): { zombie: ZombieCombatTarget; distance: number; point: Vec3 } | null;
  findMeleeZombies(
    origin: Vec3,
    direction: Vec3,
    range: number,
    minDot?: number
  ): Array<{ zombie: ZombieCombatTarget; distance: number; point: Vec3 }>;
  applyDamage(zombieId: string, damage: number, hitPoint: Vec3): boolean;
}

export interface WeaponHudState {
  active: WeaponId;
  unlocked: Record<WeaponId, boolean>;
}

export interface ResolveShotResult {
  hitZombieId: string | null;
  blockedByObstacle: boolean;
  hitPoint: Vec3 | null;
}

/**
 * Pure occlusion-first hitscan resolution function (testable in Node!).
 * Always checks obstacles (walls, partitions, closed doors, windows) BEFORE
 * applying damage to any zombie.
 */
export function resolveOccludedHitscanShot(
  origin: Vec3,
  direction: Vec3,
  maxDistance: number,
  damage: number,
  occlusion: CombatOcclusionQuery,
  targets: WeaponHitQuery
): ResolveShotResult {
  const obstacle = findNearestCombatObstacle(origin, direction, maxDistance, occlusion);
  const effectiveMax = obstacle ? obstacle.distance : maxDistance;

  const zombieHit = targets.findHitscanZombie(origin, direction, effectiveMax);
  if (!zombieHit) {
    return {
      hitZombieId: null,
      blockedByObstacle: obstacle !== null,
      hitPoint: obstacle ? obstacle.point : null,
    };
  }

  // Strictly reject if any obstacle lies closer than or equal to the zombie
  if (obstacle && obstacle.distance <= zombieHit.distance + 0.01) {
    return {
      hitZombieId: null,
      blockedByObstacle: true,
      hitPoint: obstacle.point,
    };
  }

  const applied = targets.applyDamage(zombieHit.zombie.id, damage, zombieHit.point);
  return {
    hitZombieId: applied ? zombieHit.zombie.id : null,
    blockedByObstacle: false,
    hitPoint: zombieHit.point,
  };
}

/**
 * Pure occlusion-checked melee swing resolution (knife & chainsaw).
 */
export function resolveOccludedMeleeStrike(
  origin: Vec3,
  direction: Vec3,
  range: number,
  damage: number,
  occlusion: CombatOcclusionQuery,
  targets: WeaponHitQuery
): string[] {
  const candidates = targets.findMeleeZombies(origin, direction, range, 0.52);
  const hitIds: string[] = [];

  for (const c of candidates) {
    const chest: Vec3 = {
      x: c.zombie.x,
      y: c.zombie.y + c.zombie.hitbox.height * 0.62,
      z: c.zombie.z,
    };
    if (!hasClearCombatLine(origin, chest, occlusion)) {
      continue;
    }
    if (targets.applyDamage(c.zombie.id, damage, c.point)) {
      hitIds.push(c.zombie.id);
    }
  }

  return hitIds;
}

function addBoxMesh(
  parent: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  geoms: THREE.BufferGeometry[],
  rx = 0,
  ry = 0,
  rz = 0
): THREE.Mesh {
  const g = new THREE.BoxGeometry(w, h, d);
  geoms.push(g);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = false;
  m.receiveShadow = false;
  parent.add(m);
  return m;
}

interface ViewmodelRig {
  group: THREE.Group;
  muzzleFlash?: THREE.Mesh;
  chainStrip?: THREE.Mesh;
}

/**
 * Builds a compact 3D weapon replica used both for the FPS viewmodel
 * and floating ground pickups.
 */
export function buildWeaponMeshReplica(
  weaponId: WeaponId,
  geoms: THREE.BufferGeometry[],
  mats: THREE.Material[]
): ViewmodelRig {
  const group = new THREE.Group();
  group.name = `weapon_mesh_${weaponId}`;

  const metalDark = new THREE.MeshStandardMaterial({ color: 0x262b33, roughness: 0.42, metalness: 0.78 });
  const steel = new THREE.MeshStandardMaterial({ color: 0x9aa4b2, roughness: 0.25, metalness: 0.92 });
  const grip = new THREE.MeshStandardMaterial({ color: 0x1a1d24, roughness: 0.85, metalness: 0.1 });
  const wood = new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.72, metalness: 0.05 });
  const orange = new THREE.MeshStandardMaterial({ color: 0xe67e22, roughness: 0.48, metalness: 0.12 });
  const flashMat = new THREE.MeshBasicMaterial({
    color: 0xfff08a,
    transparent: true,
    opacity: 0.92,
  });
  mats.push(metalDark, steel, grip, wood, orange, flashMat);

  if (weaponId === 'knife') {
    addBoxMesh(group, 0.036, 0.044, 0.14, grip, 0, 0, 0.05, geoms);
    addBoxMesh(group, 0.08, 0.018, 0.022, steel, 0, 0.008, -0.025, geoms);
    addBoxMesh(group, 0.012, 0.042, 0.22, steel, 0, 0.006, -0.14, geoms);
    addBoxMesh(group, 0.008, 0.022, 0.07, steel, 0, 0.002, -0.26, geoms, 0.22, 0, 0);
    return { group };
  }

  if (weaponId === 'pistol') {
    addBoxMesh(group, 0.044, 0.11, 0.068, grip, 0, -0.055, 0.04, geoms, 0.18, 0, 0);
    addBoxMesh(group, 0.042, 0.044, 0.22, metalDark, 0, 0.012, -0.04, geoms);
    addBoxMesh(group, 0.036, 0.028, 0.19, steel, 0, 0.032, -0.045, geoms);
    addBoxMesh(group, 0.01, 0.014, 0.016, steel, 0, 0.052, -0.12, geoms);
    const flash = addBoxMesh(group, 0.085, 0.085, 0.085, flashMat, 0, 0.028, -0.2, geoms, 0, 0, Math.PI / 4);
    flash.visible = false;
    return { group, muzzleFlash: flash };
  }

  if (weaponId === 'shotgun') {
    addBoxMesh(group, 0.056, 0.095, 0.26, wood, 0, -0.03, 0.16, geoms, 0.14, 0, 0);
    addBoxMesh(group, 0.062, 0.078, 0.22, metalDark, 0, 0.015, -0.04, geoms);
    addBoxMesh(group, 0.036, 0.036, 0.44, steel, 0, 0.036, -0.32, geoms);
    addBoxMesh(group, 0.032, 0.032, 0.36, metalDark, 0, 0.002, -0.28, geoms);
    addBoxMesh(group, 0.052, 0.048, 0.14, wood, 0, -0.01, -0.24, geoms);
    const flash = addBoxMesh(group, 0.16, 0.16, 0.16, flashMat, 0, 0.036, -0.58, geoms, 0, 0, Math.PI / 4);
    flash.visible = false;
    return { group, muzzleFlash: flash };
  }

  // chainsaw
  addBoxMesh(group, 0.15, 0.14, 0.24, orange, 0, -0.01, 0.08, geoms);
  addBoxMesh(group, 0.16, 0.025, 0.025, grip, 0, 0.095, 0.02, geoms);
  addBoxMesh(group, 0.03, 0.09, 0.03, grip, -0.07, 0.055, 0.02, geoms);
  addBoxMesh(group, 0.03, 0.09, 0.03, grip, 0.07, 0.055, 0.02, geoms);
  addBoxMesh(group, 0.05, 0.05, 0.14, grip, 0, -0.02, 0.24, geoms);
  addBoxMesh(group, 0.024, 0.078, 0.44, steel, 0, -0.005, -0.24, geoms);
  const chainStrip = addBoxMesh(group, 0.032, 0.092, 0.45, metalDark, 0, -0.005, -0.245, geoms);
  return { group, chainStrip };
}

export interface WeaponSystemCallbacks {
  onHudChange?: (state: WeaponHudState) => void;
  onHitConfirm?: () => void;
}

export class WeaponSystem {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly soundEngine: SoundEngine;
  private readonly callbacks: WeaponSystemCallbacks;

  private readonly viewmodelRoot = new THREE.Group();
  private readonly rigs = new Map<WeaponId, ViewmodelRig>();
  private readonly geoms: THREE.BufferGeometry[] = [];
  private readonly mats: THREE.Material[] = [];

  private readonly unlocked: Record<WeaponId, boolean> = {
    knife: true,
    pistol: false,
    shotgun: false,
    chainsaw: false,
  };

  private activeWeapon: WeaponId = 'knife';
  private cooldownTimer = 0;
  private primaryHeld = false;
  private recoilAmount = 0;
  private slashTimer = 0;
  private muzzleFlashTimer = 0;
  private bobTimer = 0;
  private equipDip = 0;
  private vibrationPhase = 0;

  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();

  constructor(
    camera: THREE.PerspectiveCamera,
    soundEngine: SoundEngine,
    callbacks: WeaponSystemCallbacks = {}
  ) {
    this.camera = camera;
    this.soundEngine = soundEngine;
    this.callbacks = callbacks;

    this.viewmodelRoot.name = 'fps_weapon_rig';
    this.viewmodelRoot.position.set(0.27, -0.24, -0.44);
    this.camera.add(this.viewmodelRoot);

    for (const id of WEAPON_ORDER) {
      const rig = buildWeaponMeshReplica(id, this.geoms, this.mats);
      rig.group.visible = id === this.activeWeapon;
      this.viewmodelRoot.add(rig.group);
      this.rigs.set(id, rig);
    }

    this.emitHud();
  }

  public getActiveWeapon(): WeaponId {
    return this.activeWeapon;
  }

  public getUnlockedState(): Record<WeaponId, boolean> {
    return { ...this.unlocked };
  }

  public getHudState(): WeaponHudState {
    return {
      active: this.activeWeapon,
      unlocked: { ...this.unlocked },
    };
  }

  public unlockAndEquip(id: WeaponId): boolean {
    const wasLocked = !this.unlocked[id];
    this.unlocked[id] = true;
    this.equip(id);
    return wasLocked;
  }

  public equip(id: WeaponId): boolean {
    if (!this.unlocked[id]) return false;
    if (this.activeWeapon === id) return true;

    this.activeWeapon = id;
    this.equipDip = 1.0;
    this.cooldownTimer = Math.min(this.cooldownTimer, 0.14);
    this.muzzleFlashTimer = 0;
    this.soundEngine.setChainsawActive(false);

    for (const [wId, rig] of this.rigs.entries()) {
      rig.group.visible = wId === id;
      if (rig.muzzleFlash) rig.muzzleFlash.visible = false;
    }

    this.emitHud();
    return true;
  }

  public equipBySlot(slot: number): boolean {
    const found = WEAPON_ORDER[slot - 1];
    if (!found) return false;
    return this.equip(found);
  }

  public cycleWeapon(delta: number): void {
    const available = WEAPON_ORDER.filter((id) => this.unlocked[id]);
    if (available.length <= 1) return;
    const idx = available.indexOf(this.activeWeapon);
    const step = delta >= 0 ? 1 : -1;
    const nextIdx = (idx + step + available.length) % available.length;
    const next = available[nextIdx];
    if (next) {
      this.equip(next);
    }
  }

  public setPrimaryHeld(held: boolean): void {
    this.primaryHeld = held;
    if (!held) {
      this.soundEngine.setChainsawActive(false);
    }
  }

  public tryFire(
    occlusion: CombatOcclusionQuery,
    targets: WeaponHitQuery
  ): boolean {
    if (this.cooldownTimer > 0) return false;
    const spec = WEAPON_SPECS[this.activeWeapon];
    this.cooldownTimer = spec.cooldownSec;

    this.camera.getWorldPosition(this.tmpOrigin);
    this.camera.getWorldDirection(this.tmpForward).normalize();
    const origin: Vec3 = { x: this.tmpOrigin.x, y: this.tmpOrigin.y, z: this.tmpOrigin.z };
    const forward: Vec3 = { x: this.tmpForward.x, y: this.tmpForward.y, z: this.tmpForward.z };

    if (spec.id === 'knife') {
      this.slashTimer = 0.24;
      this.recoilAmount = 0.45;
      this.soundEngine.playKnifeSlash();
      const hits = resolveOccludedMeleeStrike(origin, forward, spec.range, spec.damage, occlusion, targets);
      if (hits.length > 0) {
        this.soundEngine.playZombieHit();
        this.callbacks.onHitConfirm?.();
      }
      return true;
    }

    if (spec.id === 'chainsaw') {
      this.recoilAmount = 0.28;
      this.soundEngine.setChainsawActive(true);
      const hits = resolveOccludedMeleeStrike(origin, forward, spec.range, spec.damage, occlusion, targets);
      if (hits.length > 0) {
        this.soundEngine.playZombieHit();
        this.callbacks.onHitConfirm?.();
      }
      return true;
    }

    if (spec.id === 'pistol') {
      this.recoilAmount = 0.65;
      this.muzzleFlashTimer = 0.055;
      this.soundEngine.playPistolShot();
      const res = resolveOccludedHitscanShot(origin, forward, spec.range, spec.damage, occlusion, targets);
      if (res.hitZombieId) {
        this.soundEngine.playZombieHit();
        this.callbacks.onHitConfirm?.();
      }
      return true;
    }

    // Shotgun: 7 pellets in a tight cone
    this.recoilAmount = 1.0;
    this.muzzleFlashTimer = 0.085;
    this.soundEngine.playShotgunBlast();

    this.tmpRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
    this.tmpUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion).normalize();

    let hitAny = false;
    for (let i = 0; i < spec.pellets; i++) {
      let angleX = 0;
      let angleY = 0;
      if (i > 0) {
        const ringAngle = ((i - 1) / (spec.pellets - 1)) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
        const radius = spec.spreadRad * (0.45 + Math.random() * 0.55);
        angleX = Math.cos(ringAngle) * radius;
        angleY = Math.sin(ringAngle) * radius;
      }

      this.tmpDir
        .copy(this.tmpForward)
        .addScaledVector(this.tmpRight, angleX)
        .addScaledVector(this.tmpUp, angleY)
        .normalize();

      const res = resolveOccludedHitscanShot(
        origin,
        { x: this.tmpDir.x, y: this.tmpDir.y, z: this.tmpDir.z },
        spec.range,
        spec.damage,
        occlusion,
        targets
      );
      if (res.hitZombieId) {
        hitAny = true;
      }
    }

    if (hitAny) {
      this.soundEngine.playZombieHit();
      this.callbacks.onHitConfirm?.();
    }
    return true;
  }

  public update(
    dt: number,
    isPlaying: boolean,
    isMoving: boolean,
    isSprinting: boolean,
    occlusion: CombatOcclusionQuery,
    targets: WeaponHitQuery
  ): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    if (safeDt <= 0) return;

    this.cooldownTimer = Math.max(0, this.cooldownTimer - safeDt);
    this.recoilAmount = Math.max(0, this.recoilAmount - safeDt * 4.5);
    this.slashTimer = Math.max(0, this.slashTimer - safeDt);
    this.muzzleFlashTimer = Math.max(0, this.muzzleFlashTimer - safeDt);
    this.equipDip = Math.max(0, this.equipDip - safeDt * 4.2);

    // Continuous chainsaw damage while left button is held
    if (isPlaying && this.primaryHeld && this.activeWeapon === 'chainsaw') {
      this.soundEngine.setChainsawActive(true);
      this.tryFire(occlusion, targets);
    } else if (!isPlaying || this.activeWeapon !== 'chainsaw' || !this.primaryHeld) {
      this.soundEngine.setChainsawActive(false);
    }

    // Muzzle flash visibility
    const activeRig = this.rigs.get(this.activeWeapon);
    if (activeRig?.muzzleFlash) {
      activeRig.muzzleFlash.visible = this.muzzleFlashTimer > 0;
      if (activeRig.muzzleFlash.visible) {
        const s = 0.8 + Math.random() * 0.5;
        activeRig.muzzleFlash.scale.setScalar(s);
        activeRig.muzzleFlash.rotation.z = Math.random() * Math.PI;
      }
    }

    // Viewmodel sway, recoil, knife slash, chainsaw vibration
    this.bobTimer += safeDt * (isMoving ? (isSprinting ? 11.5 : 7.5) : 1.8);
    const bobAmp = isMoving ? (isSprinting ? 0.018 : 0.011) : 0.003;
    const swayX = Math.cos(this.bobTimer) * bobAmp;
    const swayY = Math.abs(Math.sin(this.bobTimer)) * bobAmp;

    let vibX = 0;
    let vibY = 0;
    if (this.activeWeapon === 'chainsaw' && isPlaying) {
      this.vibrationPhase += safeDt * (this.primaryHeld ? 62 : 18);
      const amp = this.primaryHeld ? 0.011 : 0.002;
      vibX = Math.sin(this.vibrationPhase) * amp;
      vibY = Math.cos(this.vibrationPhase * 1.4) * amp;
      if (activeRig?.chainStrip) {
        activeRig.chainStrip.position.z = -0.245 + Math.sin(this.vibrationPhase * 1.8) * 0.008;
      }
    }

    const baseOffsetX = this.activeWeapon === 'chainsaw' ? 0.25 : 0.27;
    const baseOffsetY = this.activeWeapon === 'chainsaw' ? -0.26 : -0.24;
    const baseOffsetZ = this.activeWeapon === 'shotgun' ? -0.46 : -0.44;

    const slashProg = this.slashTimer > 0 ? 1 - this.slashTimer / 0.24 : 0;
    const slashCurve = this.slashTimer > 0 ? Math.sin(slashProg * Math.PI) : 0;

    this.viewmodelRoot.position.set(
      baseOffsetX + swayX + vibX - slashCurve * 0.14,
      baseOffsetY - swayY + vibY - this.equipDip * 0.22,
      baseOffsetZ + this.recoilAmount * 0.09 - slashCurve * 0.08
    );

    this.viewmodelRoot.rotation.set(
      this.recoilAmount * (this.activeWeapon === 'shotgun' ? 0.28 : 0.14) - slashCurve * 0.18,
      slashCurve * 0.45,
      slashCurve * 0.35
    );
  }

  public setVisible(visible: boolean): void {
    this.viewmodelRoot.visible = visible;
  }

  private emitHud(): void {
    this.callbacks.onHudChange?.(this.getHudState());
  }

  public dispose(): void {
    this.soundEngine.setChainsawActive(false);
    this.camera.remove(this.viewmodelRoot);
    for (const g of this.geoms) g.dispose();
    for (const m of this.mats) m.dispose();
    this.geoms.length = 0;
    this.mats.length = 0;
    this.rigs.clear();
  }
}
