// =========================================================================
// ZombieManager — Spawns and drives 10 articulated zombies strictly inside
// playableBounds, blocked by closed doors, with A* chase, gentle separation,
// melee attacks (15 PV, 1.1 s cooldown) and spatialized groans.
// Entity structure stays ready for Lot 2B shooting/hitboxes.
// =========================================================================
import * as THREE from 'three';
import type { DoorSystem } from '../world/DoorSystem.ts';
import type { SoundEngine } from '../audio/SoundEngine.ts';
import type { NavGrid, NavPoint3 } from './NavGrid.ts';
import {
  animateZombieRig,
  createZombieRig,
  disposeZombieRig,
  type ZombieAnimState,
  type ZombieRig,
} from './ZombieModel.ts';

export const ZOMBIE_COUNT = 10;
export const ZOMBIE_MAX_HP = 100;
export const ZOMBIE_ATTACK_DAMAGE = 15;
export const ZOMBIE_ATTACK_RANGE_M = 1.25;
export const ZOMBIE_ATTACK_COOLDOWN_S = 1.1;

const CHASE_SPEED_MPS = 2.05;
const WANDER_SPEED_MPS = 0.72;
const DETECT_PROXIMITY_M = 4.5;
const DETECT_SIGHT_RANGE_M = 16.0;
const REPATH_INTERVAL_S = 0.40;
const SEPARATION_RADIUS_M = 0.85;
const SEPARATION_STRENGTH = 1.6;
const DOOR_STOP_MARGIN_M = 0.28;

export type ZombieAiState = ZombieAnimState;

export interface ZombieHitbox {
  radius: number;
  height: number;
}

export interface ZombieEntity {
  id: string;
  hp: number;
  maxHp: number;
  alive: boolean;
  state: ZombieAiState;
  x: number;
  y: number;
  z: number;
  yaw: number;
  speed: number;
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
  groanTimer: number;
  wanderTarget: { x: number; z: number } | null;
  wanderWaitTimer: number;
}

export interface ZombieManagerCallbacks {
  onPlayerDamaged?: (damage: number, attackerId: string) => void;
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

  constructor(
    scene: THREE.Scene,
    navGrid: NavGrid,
    doorSystem: DoorSystem,
    soundEngine: SoundEngine,
    playerPos: { x: number; y: number; z: number },
    callbacks: ZombieManagerCallbacks = {}
  ) {
    this.scene = scene;
    this.navGrid = navGrid;
    this.doorSystem = doorSystem;
    this.soundEngine = soundEngine;
    this.callbacks = callbacks;

    this.rootGroup = new THREE.Group();
    this.rootGroup.name = 'zombie_entities_root';
    this.scene.add(this.rootGroup);

    const spawns = this.navGrid.sampleSpawnPoints(ZOMBIE_COUNT, {
      playerPos: { x: playerPos.x, z: playerPos.z },
      minPlayerDist: 5.5,
      minZombieDist: 2.0,
      preferBalancedInsideOutside: true,
    });

    for (let i = 0; i < spawns.length; i++) {
      const sp = spawns[i];
      const id = `zombie_${i + 1}`;
      const rig = createZombieRig(i, id);
      const yaw = Math.atan2(playerPos.x - sp.x, playerPos.z - sp.z);
      rig.root.position.set(sp.x, sp.y, sp.z);
      rig.root.rotation.y = yaw;
      this.rootGroup.add(rig.root);

      this.zombies.push({
        id,
        hp: ZOMBIE_MAX_HP,
        maxHp: ZOMBIE_MAX_HP,
        alive: true,
        state: 'wander',
        x: sp.x,
        y: sp.y,
        z: sp.z,
        yaw,
        speed: 0,
        hitbox: {
          radius: 0.30 * rig.scale,
          height: 1.72 * rig.scale,
        },
        rig,
        variantIndex: i,
        path: [],
        pathIndex: 0,
        repathTimer: i * 0.04,
        attackCooldown: 0.3,
        attackAnimTimer: 0,
        groanTimer: 2.0 + Math.random() * 5.5,
        wanderTarget: null,
        wanderWaitTimer: Math.random() * 1.5,
      });
    }

    this.unsubscribeDoors = this.doorSystem.onDoorStateChange(() => {
      this.navGrid.syncDoors();
      for (const z of this.zombies) {
        if (z.alive) {
          z.repathTimer = 0;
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

  public getZombies(): readonly ZombieEntity[] {
    return this.zombies;
  }

  public update(
    dt: number,
    playerPos: { x: number; y: number; z: number },
    playerYaw: number,
    isPlaying: boolean
  ): void {
    if (!isPlaying) return;
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    if (safeDt <= 0) return;

    const rightX = Math.cos(playerYaw);
    const rightZ = -Math.sin(playerYaw);

    for (let i = 0; i < this.zombies.length; i++) {
      const z = this.zombies[i];
      if (!z.alive) continue;

      z.attackCooldown = Math.max(0, z.attackCooldown - safeDt);
      z.attackAnimTimer = Math.max(0, z.attackAnimTimer - safeDt);
      z.repathTimer -= safeDt;
      z.groanTimer -= safeDt;

      const dxP = playerPos.x - z.x;
      const dyP = playerPos.y - z.y;
      const dzP = playerPos.z - z.z;
      const distPlayer = Math.hypot(dxP, dzP);

      const blockedByDoor = this.navGrid.isBlockedByClosedDoor(z.x, z.z, playerPos.x, playerPos.z);
      const hasSight = !blockedByDoor && this.navGrid.hasLineOfSight(z.x, z.z, playerPos.x, playerPos.z);

      // Periodic spatialized groans
      if (z.groanTimer <= 0) {
        const pan = distPlayer > 0.1 ? (dxP * -rightX + dzP * -rightZ) / distPlayer : 0;
        this.soundEngine.playZombieGroan(distPlayer, pan, z.variantIndex);
        z.groanTimer = 4.5 + Math.random() * 6.5;
      }

      // Melee attack when close and unobstructed
      if (
        distPlayer <= ZOMBIE_ATTACK_RANGE_M &&
        Math.abs(dyP) <= 1.1 &&
        !blockedByDoor &&
        hasSight
      ) {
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

      // Detection logic: proximity or line of sight
      const detectsPlayer =
        distPlayer <= DETECT_PROXIMITY_M ||
        (distPlayer <= DETECT_SIGHT_RANGE_M && hasSight);

      if (detectsPlayer) {
        if (z.repathTimer <= 0) {
          z.repathTimer = REPATH_INTERVAL_S + Math.random() * 0.12;
          z.path = this.navGrid.findPath({ x: z.x, z: z.z }, { x: playerPos.x, z: playerPos.z });
          z.pathIndex = 0;
        }

        if (z.path.length > 0 && z.pathIndex < z.path.length) {
          z.state = 'chase';
          const moveSpeed = CHASE_SPEED_MPS + (z.variantIndex % 3) * 0.08;
          this.followPath(z, i, moveSpeed, safeDt);
        } else {
          // Player is behind a closed door or unreachable: stay on this side without clipping
          z.state = z.attackAnimTimer > 0 ? 'attack' : 'idle';
          z.speed = 0;
          z.yaw = this.turnToward(z.yaw, Math.atan2(dxP, dzP), safeDt * 4);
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
      this.followPath(z, selfIndex, WANDER_SPEED_MPS, dt);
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
