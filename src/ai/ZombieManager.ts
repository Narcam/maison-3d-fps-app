// =========================================================================
// ZombieManager — Spawns and drives 10 articulated zombies strictly inside
// playableBounds, blocked by closed doors, with A* chase, strict bilateral
// combat occlusion (Lot 2B), damage/death fall animations, persistent corpses,
// and spatialized groans.
// =========================================================================
import * as THREE from 'three';
import type { DoorSystem } from '../world/DoorSystem.ts';
import type { SoundEngine } from '../audio/SoundEngine.ts';
import { SALON_EXCLUSION_KEYWORDS, type NavGrid, type NavPoint3 } from './NavGrid.ts';
import {
  animateZombieDeath,
  animateZombieRig,
  createZombieRig,
  disposeZombieRig,
  setZombieHitFlash,
  type ZombieAnimState,
  type ZombieRig,
  type ZombieTier,
} from './ZombieModel.ts';
import {
  classifyZombieSoundOcclusion,
  hasClearCombatLine,
  hasZombieVisualLineOfSight,
  rayIntersectVerticalCylinder,
  type CombatOcclusionQuery,
  type Vec3,
} from '../combat/LineOfSight.ts';

export const ZOMBIE_COUNT = 10;
export const ZOMBIE_LIGHT_COUNT = 5;
export const ZOMBIE_HEAVY_COUNT = 5;
export const ZOMBIE_LIGHT_HP = 2;
export const ZOMBIE_HEAVY_HP = 3;
export const ZOMBIE_LIGHT_CHASE_SPEED_MPS = 2.05;
export const ZOMBIE_HEAVY_CHASE_SPEED_MPS = 1.54;
export const ZOMBIE_LIGHT_WANDER_SPEED_MPS = 0.72;
export const ZOMBIE_HEAVY_WANDER_SPEED_MPS = 0.54;
export const ZOMBIE_ATTACK_DAMAGE = 15;
export const ZOMBIE_ATTACK_RANGE_M = 1.25;
export const ZOMBIE_ATTACK_COOLDOWN_S = 1.1;
export const ZOMBIE_DEATH_ANIM_S = 0.45;
export const DETECT_SIGHT_RANGE_M = 16.0;

const REPATH_INTERVAL_S = 0.40;
const SEPARATION_RADIUS_M = 0.85;
const SEPARATION_STRENGTH = 1.6;
const DOOR_STOP_MARGIN_M = 0.28;

export type ZombieAiState = ZombieAnimState;

export interface ZombieSpawnProfile {
  tier: ZombieTier;
  maxHp: number;
  chaseSpeed: number;
  wanderSpeed: number;
}

/**
 * Generates balanced zombie profiles: strictly 5 fast light (2 PV)
 * and 5 slower heavy (3 PV, ~75% speed) alternating across the spawn list.
 */
export function createZombieSpawnProfiles(count = ZOMBIE_COUNT): ZombieSpawnProfile[] {
  const profiles: ZombieSpawnProfile[] = [];
  for (let i = 0; i < count; i++) {
    const isHeavy = i % 2 === 1;
    if (isHeavy) {
      profiles.push({
        tier: 'heavy',
        maxHp: ZOMBIE_HEAVY_HP,
        chaseSpeed: ZOMBIE_HEAVY_CHASE_SPEED_MPS,
        wanderSpeed: ZOMBIE_HEAVY_WANDER_SPEED_MPS,
      });
    } else {
      profiles.push({
        tier: 'light',
        maxHp: ZOMBIE_LIGHT_HP,
        chaseSpeed: ZOMBIE_LIGHT_CHASE_SPEED_MPS,
        wanderSpeed: ZOMBIE_LIGHT_WANDER_SPEED_MPS,
      });
    }
  }
  return profiles;
}

export interface ZombieHitbox {
  radius: number;
  height: number;
}

export interface ZombieEntity {
  id: string;
  tier: ZombieTier;
  hp: number;
  maxHp: number;
  alive: boolean;
  state: ZombieAiState;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
  chaseSpeed: number;
  wanderSpeed: number;
  hitbox: ZombieHitbox;
  rig: ZombieRig;
}

interface ManagedZombie extends ZombieEntity {
  variantIndex: number;
  path: NavPoint3[];
  pathIndex: number;
  repathTimer: number;
  attackCooldown: number;
  attackAnimTimer: number;
  hitFlashTimer: number;
  deathProgress: number;
  deathSide: -1 | 1;
  groanTimer: number;
  wanderTarget: { x: number; z: number } | null;
  wanderWaitTimer: number;
  lastSeenPos: { x: number; z: number } | null;
  hadVisualContact: boolean;
}

export interface ZombieManagerCallbacks {
  onPlayerDamaged?: (damage: number, attackerId: string) => void;
  onZombieHit?: (zombieId: string, point: Vec3, groundY: number, killed: boolean) => void;
  onZombieKilled?: (zombieId: string, aliveRemaining: number) => void;
}

/**
 * Pure check verifying whether a zombie can visually see the player.
 * Blocked by walls, partitions, high furniture, and closed doors.
 * Transparent windows let sight pass through.
 */
export function canZombieSeePlayer(
  zombie: { alive: boolean; x: number; y: number; z: number; hitbox: { height: number } },
  playerPos: Vec3,
  occlusion: CombatOcclusionQuery,
  maxRange = DETECT_SIGHT_RANGE_M
): boolean {
  if (!zombie.alive) return false;
  const distXZ = Math.hypot(playerPos.x - zombie.x, playerPos.z - zombie.z);
  if (distXZ > maxRange) return false;

  const zombieEye: Vec3 = {
    x: zombie.x,
    y: zombie.y + Math.max(1.3, zombie.hitbox.height * 0.88),
    z: zombie.z,
  };
  const playerEye: Vec3 = {
    x: playerPos.x,
    y: playerPos.y + 1.52,
    z: playerPos.z,
  };
  return hasZombieVisualLineOfSight(zombieEye, playerEye, occlusion);
}

/**
 * Pure check verifying whether a zombie can deal melee damage to the player.
 * Blocks attacks strictly when separated by a closed door, window, or wall.
 */
export function canZombieAttackPlayer(
  zombie: { alive: boolean; x: number; y: number; z: number; hitbox: { height: number } },
  playerPos: Vec3,
  occlusion: CombatOcclusionQuery
): boolean {
  if (!zombie.alive) return false;
  const dx = playerPos.x - zombie.x;
  const dy = playerPos.y - zombie.y;
  const dz = playerPos.z - zombie.z;
  const distXZ = Math.hypot(dx, dz);
  if (distXZ > ZOMBIE_ATTACK_RANGE_M || Math.abs(dy) > 1.1) {
    return false;
  }

  // Hard NavGrid door check
  if (occlusion.navGrid.isBlockedByClosedDoor(zombie.x, zombie.z, playerPos.x, playerPos.z)) {
    return false;
  }

  // Strict bilateral combat line from zombie chest to player chest
  const zombieChest: Vec3 = {
    x: zombie.x,
    y: zombie.y + Math.max(0.85, zombie.hitbox.height * 0.64),
    z: zombie.z,
  };
  const playerChest: Vec3 = {
    x: playerPos.x,
    y: playerPos.y + 1.15,
    z: playerPos.z,
  };

  return hasClearCombatLine(zombieChest, playerChest, occlusion);
}

/**
 * Pure damage helper on a minimal zombie state record (shared with tests).
 */
export function applyDamageToZombieRecord(
  zombie: { hp: number; alive: boolean; state: ZombieAiState; speed: number },
  damage: number
): { applied: boolean; killed: boolean } {
  if (!zombie.alive || !Number.isFinite(damage) || damage <= 0) {
    return { applied: false, killed: false };
  }
  zombie.hp = Math.max(0, zombie.hp - damage);
  if (zombie.hp <= 1e-6) {
    zombie.hp = 0;
    zombie.alive = false;
    zombie.state = 'dead';
    zombie.speed = 0;
    return { applied: true, killed: true };
  }
  return { applied: true, killed: false };
}

function normalizeAngleDiff(target: number, current: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

export class ZombieManager {
  private readonly scene: THREE.Scene;
  private readonly rootGroup: THREE.Group;
  private readonly navGrid: NavGrid;
  private readonly doorSystem: DoorSystem;
  private readonly soundEngine: SoundEngine;
  private readonly callbacks: ZombieManagerCallbacks;
  private readonly zombies: ManagedZombie[] = [];
  private readonly unsubscribeDoors: () => void;
  private obstacleRoots: THREE.Object3D[] = [];
  private ecoMode = false;

  constructor(
    scene: THREE.Scene,
    navGrid: NavGrid,
    doorSystem: DoorSystem,
    soundEngine: SoundEngine,
    playerPos: { x: number; y: number; z: number },
    callbacks: ZombieManagerCallbacks = {},
    ecoMode = false
  ) {
    this.scene = scene;
    this.navGrid = navGrid;
    this.doorSystem = doorSystem;
    this.soundEngine = soundEngine;
    this.callbacks = callbacks;
    this.ecoMode = ecoMode;

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'zombie_entities_root';
    this.scene.add(this.rootGroup);

    const spawns = this.navGrid.sampleSpawnPoints(ZOMBIE_COUNT, {
      playerPos: { x: playerPos.x, z: playerPos.z },
      minPlayerDist: 5.5,
      minZombieDist: 2.0,
      preferBalancedInsideOutside: true,
      excludeRoomKeywords: SALON_EXCLUSION_KEYWORDS,
    });

    const profiles = createZombieSpawnProfiles(spawns.length);
    for (let i = 0; i < spawns.length; i++) {
      const sp = spawns[i];
      const profile = profiles[i];
      const id = `zombie_${i + 1}`;
      const rig = createZombieRig(i, id, profile.tier);
      const yaw = Math.atan2(playerPos.x - sp.x, playerPos.z - sp.z);
      rig.root.position.set(sp.x, sp.y, sp.z);
      rig.root.rotation.y = yaw;
      this.rootGroup.add(rig.root);

      this.zombies.push({
        id,
        tier: profile.tier,
        hp: profile.maxHp,
        maxHp: profile.maxHp,
        alive: true,
        state: 'wander',
        x: sp.x,
        y: sp.y,
        z: sp.z,
        yaw,
        speed: 0,
        chaseSpeed: profile.chaseSpeed,
        wanderSpeed: profile.wanderSpeed,
        hitbox: {
          radius: (profile.tier === 'heavy' ? 0.34 : 0.30) * rig.scale,
          height: 1.72 * rig.scale,
        },
        rig,
        variantIndex: i,
        path: [],
        pathIndex: 0,
        repathTimer: i * 0.04,
        attackCooldown: 0.3,
        attackAnimTimer: 0,
        hitFlashTimer: 0,
        deathProgress: 0,
        deathSide: i % 2 === 0 ? 1 : -1,
        groanTimer: 2.0 + Math.random() * 5.5,
        wanderTarget: null,
        wanderWaitTimer: Math.random() * 1.5,
        lastSeenPos: null,
        hadVisualContact: false,
      });
    }

    this.unsubscribeDoors = this.doorSystem.onDoorStateChange(() => {
      this.navGrid.syncDoors();
      for (const z of this.zombies) {
        if (z.alive) {
          z.repathTimer = 0;
          if (!z.hadVisualContact && z.lastSeenPos) {
            z.path = this.navGrid.findPath({ x: z.x, z: z.z }, z.lastSeenPos);
            z.pathIndex = 0;
          }
        }
      }
    });
  }

  public getTotalCount(): number {
    return this.zombies.length;
  }

  public getAliveCount(): number {
    let alive = 0;
    for (const z of this.zombies) {
      if (z.alive) alive++;
    }
    return alive;
  }

  public setObstacleRoots(roots: THREE.Object3D[]): void {
    this.obstacleRoots = roots;
    this.applyEcoShadowBudget();
  }

  public setEcoMode(ecoMode: boolean): void {
    this.ecoMode = ecoMode;
    this.applyEcoShadowBudget();
  }

  private applyEcoShadowBudget(): void {
    const castShadow = !this.ecoMode;
    for (let i = 0; i < this.zombies.length; i++) {
      this.zombies[i].rig.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          if (obj.material instanceof THREE.MeshBasicMaterial) {
            obj.castShadow = false;
          } else {
            obj.castShadow = castShadow;
          }
        }
      });
    }
  }

  public getOcclusionQuery(): CombatOcclusionQuery {
    return {
      navGrid: this.navGrid,
      doorSystem: this.doorSystem,
      obstacleRoots: this.obstacleRoots,
    };
  }

  public getZombies(): readonly ZombieEntity[] {
    return this.zombies;
  }

  public findHitscanZombie(
    origin: Vec3,
    direction: Vec3,
    maxDistance: number
  ): { zombie: ZombieEntity; distance: number; point: Vec3 } | null {
    let best: { zombie: ZombieEntity; distance: number; point: Vec3 } | null = null;
    for (let i = 0; i < this.zombies.length; i++) {
      const z = this.zombies[i];
      if (!z.alive) continue;
      const limit = best ? best.distance : maxDistance;
      const hit = rayIntersectVerticalCylinder(
        origin,
        direction,
        limit,
        z.x,
        z.y,
        z.z,
        z.hitbox.radius * 1.08,
        z.hitbox.height
      );
      if (hit && (!best || hit.distance < best.distance)) {
        best = { zombie: z, distance: hit.distance, point: hit.point };
      }
    }
    return best;
  }

  public findMeleeZombies(
    origin: Vec3,
    direction: Vec3,
    range: number,
    minDot = 0.52
  ): Array<{ zombie: ZombieEntity; distance: number; point: Vec3 }> {
    const dirLen = Math.hypot(direction.x, direction.y, direction.z);
    if (dirLen < 1e-6) return [];
    const fx = direction.x / dirLen;
    const fy = direction.y / dirLen;
    const fz = direction.z / dirLen;

    const results: Array<{ zombie: ZombieEntity; distance: number; point: Vec3 }> = [];
    for (let i = 0; i < this.zombies.length; i++) {
      const z = this.zombies[i];
      if (!z.alive) continue;
      const chestY = z.y + z.hitbox.height * 0.62;
      const dx = z.x - origin.x;
      const dy = chestY - origin.y;
      const dz = z.z - origin.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > range + z.hitbox.radius) continue;

      const horizDist = Math.hypot(dx, dz);
      const dot = dist > 0.001 ? (dx * fx + dy * fy + dz * fz) / dist : 1;
      if (dot >= minDot || horizDist <= 0.85) {
        results.push({
          zombie: z,
          distance: dist,
          point: { x: z.x, y: chestY, z: z.z },
        });
      }
    }

    results.sort((a, b) => a.distance - b.distance);
    return results;
  }

  public applyDamage(zombieId: string, damage: number, hitPoint: Vec3): boolean {
    const z = this.zombies.find((entry) => entry.id === zombieId);
    if (!z || !z.alive) return false;

    const res = applyDamageToZombieRecord(z, damage);
    if (!res.applied) return false;

    z.hitFlashTimer = 0.09;
    setZombieHitFlash(z.rig, true);
    this.callbacks.onZombieHit?.(z.id, hitPoint, z.y, res.killed);

    if (res.killed) {
      z.path = [];
      z.pathIndex = 0;
      z.deathProgress = 0;
      z.hitFlashTimer = 0;
      setZombieHitFlash(z.rig, false);
      this.soundEngine.playZombieDeath();
      this.callbacks.onZombieKilled?.(z.id, this.getAliveCount());
    }

    return true;
  }

  public update(
    dt: number,
    playerPos: { x: number; y: number; z: number },
    playerYaw: number,
    isPlaying: boolean
  ): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    if (safeDt <= 0) return;

    // Keep animating dying zombies falling to the ground even right after victory
    for (let i = 0; i < this.zombies.length; i++) {
      const z = this.zombies[i];
      if (!z.alive && z.deathProgress < 1) {
        z.deathProgress = Math.min(1, z.deathProgress + safeDt / ZOMBIE_DEATH_ANIM_S);
        animateZombieDeath(z.rig, z.deathProgress, z.deathSide);
      }
    }

    if (!isPlaying) return;

    const rightX = Math.cos(playerYaw);
    const rightZ = -Math.sin(playerYaw);
    const occlusion = this.getOcclusionQuery();

    for (let i = 0; i < this.zombies.length; i++) {
      const z = this.zombies[i];
      if (!z.alive) continue;

      if (z.hitFlashTimer > 0) {
        z.hitFlashTimer = Math.max(0, z.hitFlashTimer - safeDt);
        if (z.hitFlashTimer === 0) {
          setZombieHitFlash(z.rig, false);
        }
      }

      z.attackCooldown = Math.max(0, z.attackCooldown - safeDt);
      z.attackAnimTimer = Math.max(0, z.attackAnimTimer - safeDt);
      z.repathTimer -= safeDt;
      z.groanTimer -= safeDt;

      const dxP = playerPos.x - z.x;
      const dzP = playerPos.z - z.z;
      const distPlayer = Math.hypot(dxP, dzP);

      // Periodic spatialized groans with sound occlusion:
      // blocked by walls/partitions/windows -> silent; closed door only -> muffled
      if (z.groanTimer <= 0) {
        const soundState = classifyZombieSoundOcclusion(
          { x: z.x, y: z.y + 1.15, z: z.z },
          { x: playerPos.x, y: playerPos.y + 1.35, z: playerPos.z },
          occlusion
        );
        if (soundState !== 'blocked') {
          const pan = distPlayer > 0.1 ? (dxP * -rightX + dzP * -rightZ) / distPlayer : 0;
          this.soundEngine.playZombieGroan(
            distPlayer,
            pan,
            z.variantIndex,
            soundState === 'muffled_door'
          );
        }
        z.groanTimer = 4.5 + Math.random() * 6.5;
      }

      // Melee attack ONLY with strict bilateral combat line (never through closed doors/windows/walls)
      if (canZombieAttackPlayer(z, playerPos, occlusion)) {
        z.lastSeenPos = { x: playerPos.x, z: playerPos.z };
        z.hadVisualContact = true;
        z.state = 'attack';
        z.speed = 0;
        z.yaw = this.turnToward(z.yaw, Math.atan2(dxP, dzP), safeDt * 9);
        if (z.attackCooldown <= 0) {
          z.attackCooldown = ZOMBIE_ATTACK_COOLDOWN_S;
          z.attackAnimTimer = 0.4;
          this.callbacks.onPlayerDamaged?.(ZOMBIE_ATTACK_DAMAGE, z.id);
        }
        this.applyTransformAndAnim(z, safeDt);
        continue;
      }

      // Visual-only detection: zombies never chase through walls or closed doors by proximity alone
      const seesPlayer = canZombieSeePlayer(z, playerPos, occlusion, DETECT_SIGHT_RANGE_M);

      if (seesPlayer) {
        z.lastSeenPos = { x: playerPos.x, z: playerPos.z };
        z.hadVisualContact = true;
        if (z.repathTimer <= 0) {
          z.repathTimer = REPATH_INTERVAL_S + Math.random() * 0.12;
          z.path = this.navGrid.findPath({ x: z.x, z: z.z }, { x: playerPos.x, z: playerPos.z });
          z.pathIndex = 0;
        }

        if (z.path.length > 0 && z.pathIndex < z.path.length) {
          z.state = 'chase';
          const moveSpeed = z.chaseSpeed + (z.variantIndex % 3) * 0.04;
          this.followPath(z, i, moveSpeed, safeDt);
        } else {
          // Player is visible behind a window or unreachable: face player without clipping
          z.state = z.attackAnimTimer > 0 ? 'attack' : 'idle';
          z.speed = 0;
          z.yaw = this.turnToward(z.yaw, Math.atan2(dxP, dzP), safeDt * 4);
        }
      } else if (z.lastSeenPos !== null) {
        if (z.hadVisualContact) {
          z.hadVisualContact = false;
          z.path = this.navGrid.findPath({ x: z.x, z: z.z }, z.lastSeenPos);
          z.pathIndex = 0;
        }
        const distLastSeen = Math.hypot(z.lastSeenPos.x - z.x, z.lastSeenPos.z - z.z);
        if (distLastSeen < 0.45 || z.path.length === 0 || z.pathIndex >= z.path.length) {
          z.lastSeenPos = null;
          this.updateWander(z, i, safeDt);
        } else {
          z.state = 'chase';
          const moveSpeed = z.chaseSpeed + (z.variantIndex % 3) * 0.04;
          this.followPath(z, i, moveSpeed, safeDt);
        }
      } else {
        this.updateWander(z, i, safeDt);
      }

      this.applyTransformAndAnim(z, safeDt);
    }
  }

  private updateWander(z: ManagedZombie, selfIndex: number, dt: number): void {
    if (z.path.length > 0 && z.pathIndex < z.path.length) {
      z.state = 'wander';
      this.followPath(z, selfIndex, z.wanderSpeed, dt);
      return;
    }

    z.state = 'idle';
    z.speed = 0;
    z.wanderWaitTimer -= dt;
    if (z.wanderWaitTimer > 0) return;

    z.wanderWaitTimer = 1.6 + Math.random() * 2.5;
    const angle = Math.random() * Math.PI * 2;
    const dist = 1.5 + Math.random() * 3.0;
    const tx = z.x + Math.cos(angle) * dist;
    const tz = z.z + Math.sin(angle) * dist;
    if (this.navGrid.isPointBlocked(tx, tz)) return;
    if (this.navGrid.isBlockedByClosedDoor(z.x, z.z, tx, tz)) return;
    z.path = this.navGrid.findPath({ x: z.x, z: z.z }, { x: tx, z: tz });
    z.pathIndex = 0;
    z.wanderTarget = { x: tx, z: tz };
  }

  private followPath(z: ManagedZombie, selfIndex: number, moveSpeed: number, dt: number): void {
    let wp = z.path[z.pathIndex];
    while (wp && Math.hypot(wp.x - z.x, wp.z - z.z) < 0.24) {
      z.pathIndex++;
      wp = z.path[z.pathIndex];
    }
    if (!wp) {
      z.speed = 0;
      z.path = [];
      z.pathIndex = 0;
      z.wanderTarget = null;
      return;
    }

    const dx = wp.x - z.x;
    const dz = wp.z - z.z;
    const d = Math.hypot(dx, dz);
    let vx = d > 0.001 ? (dx / d) * moveSpeed : 0;
    let vz = d > 0.001 ? (dz / d) * moveSpeed : 0;

    // Gentle separation so zombies never stack on each other
    let sepX = 0;
    let sepZ = 0;
    for (let j = 0; j < this.zombies.length; j++) {
      if (j === selfIndex) continue;
      const other = this.zombies[j];
      if (!other.alive) continue;
      const sx = z.x - other.x;
      const sz = z.z - other.z;
      const sd = Math.hypot(sx, sz);
      if (sd > 0.001 && sd < SEPARATION_RADIUS_M) {
        const push = (SEPARATION_RADIUS_M - sd) / SEPARATION_RADIUS_M;
        sepX += (sx / sd) * push * SEPARATION_STRENGTH;
        sepZ += (sz / sd) * push * SEPARATION_STRENGTH;
      }
    }

    vx += sepX;
    vz += sepZ;

    const totalSpd = Math.hypot(vx, vz);
    if (totalSpd > moveSpeed * 1.15) {
      const k = (moveSpeed * 1.15) / totalSpd;
      vx *= k;
      vz *= k;
    }

    const candX = z.x + vx * dt;
    const candZ = z.z + vz * dt;

    // Strict containment & closed-door checks
    const canMoveTo = (nx: number, nz: number): boolean => {
      if (!this.navGrid.isInsidePlayableBounds(nx, nz, 0.22)) return false;
      if (this.navGrid.isInsidePool(nx, nz, 0.16)) return false;
      if (this.doorSystem.isBlockingAt(nx, nz, DOOR_STOP_MARGIN_M)) return false;
      if (this.navGrid.isBlockedByClosedDoor(z.x, z.z, nx, nz)) return false;
      return true;
    };

    let moved = false;
    if (canMoveTo(candX, candZ)) {
      z.x = candX;
      z.z = candZ;
      moved = true;
    } else if (canMoveTo(candX, z.z)) {
      z.x = candX;
      moved = true;
    } else if (canMoveTo(z.x, candZ)) {
      z.z = candZ;
      moved = true;
    } else {
      z.path = [];
      z.pathIndex = 0;
      z.repathTimer = 0.25;
    }

    if (moved) {
      z.y = this.navGrid.getGroundYAt(z.x, z.z, z.y);
      z.speed = Math.hypot(vx, vz);
      const targetYaw = Math.atan2(vx, vz);
      z.yaw = this.turnToward(z.yaw, targetYaw, dt * 8);
    } else {
      z.speed = 0;
    }
  }

  private turnToward(current: number, target: number, maxStep: number): number {
    const diff = normalizeAngleDiff(target, current);
    if (Math.abs(diff) <= maxStep) return target;
    return current + Math.sign(diff) * maxStep;
  }

  private applyTransformAndAnim(z: ManagedZombie, dt: number): void {
    z.rig.root.position.set(z.x, z.y, z.z);
    z.rig.root.rotation.y = z.yaw;
    animateZombieRig(z.rig, dt, z.state, z.speed, z.attackAnimTimer);
  }

  public dispose(): void {
    this.unsubscribeDoors();
    for (const z of this.zombies) {
      disposeZombieRig(z.rig);
      this.rootGroup.remove(z.rig.root);
    }
    this.zombies.length = 0;
    this.scene.remove(this.rootGroup);
  }
}
