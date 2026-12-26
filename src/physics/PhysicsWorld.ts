// =========================================================================
// PhysicsWorld — Rapier3D WASM collision world & KinematicCharacterController
// Player capsule: radius 0.20 m, total height 1.70 m, eye level 1.62 m.
// Enforces ceiling colliders, strict playableBounds perimeter walls (6 m),
// and exposes dynamic/kinematic door collider bridges for DoorSystem.
// =========================================================================
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import type { PlanItem, PlanMaison, PlanRoom } from '../contracts/planSchema.ts';
import type { SpawnPreference } from '../contracts/gameConfigSchema.ts';
import {
  classifyPlanItemCollider,
  computePlayableBounds,
  getCollidableSlabs,
  GROUND_SUPPORT_TYPES,
  type PlayableBounds,
} from './colliderFilter.ts';

export const PLAYER_CAPSULE_RADIUS = 0.20;
export const PLAYER_TOTAL_HEIGHT = 1.70;
export const PLAYER_HALF_HEIGHT = (PLAYER_TOTAL_HEIGHT - 2 * PLAYER_CAPSULE_RADIUS) / 2; // 0.65 m
export const PLAYER_EYE_HEIGHT = 1.62;
export const GRAVITY_MPS2 = 18.0;
export const PERIMETER_WALL_HEIGHT_M = 6.0;

export interface SafeSpawnPoint {
  x: number;
  y: number;
  z: number;
  yawRad: number;
  label: string;
}

export interface PhysicsMoveResult {
  position: { x: number; y: number; z: number };
  grounded: boolean;
}

export interface QuatLike {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface DoorColliderHandle {
  readonly id: number;
}

function yawToQuat(yawRad: number): QuatLike {
  const half = yawRad * 0.5;
  return { x: 0, y: Math.sin(half), z: 0, w: Math.cos(half) };
}

function eulerXYZToQuat(rx: number, ry: number, rz: number): QuatLike {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'));
  return { x: q.x, y: q.y, z: q.z, w: q.w };
}

function extractWorldTrimesh(group: THREE.Group): { vertices: Float32Array; indices: Uint32Array } | null {
  group.updateMatrixWorld(true);
  const verticesList: number[] = [];
  const indicesList: number[] = [];
  const v = new THREE.Vector3();
  let vertexOffset = 0;

  group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geom = obj.geometry;
    const posAttr = geom.getAttribute('position');
    if (!posAttr) return;

    const worldMat = obj.matrixWorld;
    for (let i = 0; i < posAttr.count; i++) {
      v.fromBufferAttribute(posAttr, i).applyMatrix4(worldMat);
      verticesList.push(v.x, v.y, v.z);
    }

    const indexAttr = geom.getIndex();
    if (indexAttr) {
      for (let i = 0; i < indexAttr.count; i++) {
        indicesList.push(indexAttr.getX(i) + vertexOffset);
      }
    } else {
      for (let i = 0; i < posAttr.count; i++) {
        indicesList.push(i + vertexOffset);
      }
    }

    vertexOffset += posAttr.count;
  });

  if (verticesList.length < 9 || indicesList.length < 3) {
    return null;
  }

  return {
    vertices: new Float32Array(verticesList),
    indices: new Uint32Array(indicesList),
  };
}

function roomMatchesPreference(room: PlanRoom, preference: SpawnPreference): boolean {
  const label = room.label.toLowerCase();
  const isOutdoor =
    label.includes('terrasse') ||
    label.includes('balcon') ||
    label.includes('jardin') ||
    label.includes('piscine') ||
    label.includes('parking') ||
    label.includes('cour');

  if (preference === 'terrace') {
    return isOutdoor;
  }
  return !isOutdoor;
}

export class PhysicsWorld {
  private readonly world: RAPIER.World;
  private readonly controller: RAPIER.KinematicCharacterController;
  private readonly playerBody: RAPIER.RigidBody;
  private readonly playerCollider: RAPIER.Collider;
  private readonly staticBodies: RAPIER.RigidBody[] = [];
  private readonly doorBodies: RAPIER.RigidBody[] = [];

  public playableBounds: PlayableBounds = {
    minX: -10,
    maxX: 10,
    minZ: -10,
    maxZ: 10,
  };

  private constructor(
    world: RAPIER.World,
    controller: RAPIER.KinematicCharacterController,
    playerBody: RAPIER.RigidBody,
    playerCollider: RAPIER.Collider
  ) {
    this.world = world;
    this.controller = controller;
    this.playerBody = playerBody;
    this.playerCollider = playerCollider;
  }

  public static async create(): Promise<PhysicsWorld> {
    await RAPIER.init();
    const world = new RAPIER.World({ x: 0, y: -GRAVITY_MPS2, z: 0 });
    const controller = world.createCharacterController(0.015);
    controller.enableAutostep(0.30, 0.15, true);
    controller.enableSnapToGround(0.32);
    controller.setMaxSlopeClimbAngle(Math.PI / 3);
    controller.setMinSlopeSlideAngle(Math.PI / 3.2);
    controller.setApplyImpulsesToDynamicBodies(false);

    const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 2, 0);
    const playerBody = world.createRigidBody(bodyDesc);
    const colDesc = RAPIER.ColliderDesc.capsule(PLAYER_HALF_HEIGHT, PLAYER_CAPSULE_RADIUS).setFriction(0.0);
    const playerCollider = world.createCollider(colDesc, playerBody);

    return new PhysicsWorld(world, controller, playerBody, playerCollider);
  }

  public clearStaticColliders(): void {
    for (const body of this.staticBodies) {
      this.world.removeRigidBody(body);
    }
    this.staticBodies.length = 0;
  }

  public clearDoorColliders(): void {
    for (const body of this.doorBodies) {
      this.world.removeRigidBody(body);
    }
    this.doorBodies.length = 0;
  }

  public addStaticDoorBox(
    x: number,
    y: number,
    z: number,
    hx: number,
    hy: number,
    hz: number,
    rot: QuatLike
  ): DoorColliderHandle {
    const bodyDesc = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(x, y, z)
      .setRotation(rot);
    const body = this.world.createRigidBody(bodyDesc);
    const colDesc = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.0);
    this.world.createCollider(colDesc, body);
    this.doorBodies.push(body);
    return { id: this.doorBodies.length - 1 };
  }

  public addKinematicDoorBox(
    x: number,
    y: number,
    z: number,
    hx: number,
    hy: number,
    hz: number,
    rot: QuatLike
  ): DoorColliderHandle {
    const bodyDesc = RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setTranslation(x, y, z)
      .setRotation(rot);
    const body = this.world.createRigidBody(bodyDesc);
    const colDesc = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.0);
    this.world.createCollider(colDesc, body);
    this.doorBodies.push(body);
    return { id: this.doorBodies.length - 1 };
  }

  public updateKinematicBox(handle: DoorColliderHandle, pos: Vec3Like, rot: QuatLike): void {
    const body = this.doorBodies[handle.id];
    if (!body) return;
    body.setNextKinematicTranslation(pos);
    body.setNextKinematicRotation(rot);
  }

  public buildFromPlan(plan: PlanMaison, itemGroups: Map<string, THREE.Group>): void {
    this.clearStaticColliders();
    this.clearDoorColliders();

    const { ground } = plan.structure;
    this.playableBounds = computePlayableBounds(plan);

    // 1. Outer ground plane as a thick slab below y = ground.y - 0.015
    const groundHalfThickness = 0.25;
    this.addStaticBox(
      ground.centerX,
      ground.y - 0.015 - groundHalfThickness,
      ground.centerZ,
      ground.size / 2,
      groundHalfThickness,
      ground.size / 2,
      { x: 0, y: 0, z: 0, w: 1 }
    );

    // 2. Strict perimeter invisible walls (6 m high) aligned with playableBounds
    // Prevents leaving the plan after opening the gate or wandering to outerGround.
    const { minX, maxX, minZ, maxZ } = this.playableBounds;
    const centerX = (minX + maxX) * 0.5;
    const centerZ = (minZ + maxZ) * 0.5;
    const halfSpanX = Math.max(0.5, (maxX - minX) * 0.5);
    const halfSpanZ = Math.max(0.5, (maxZ - minZ) * 0.5);
    const wallHalfThick = 0.25;
    const wallHalfHeight = PERIMETER_WALL_HEIGHT_M * 0.5;
    const wallCenterY = ground.y + wallHalfHeight;
    const identityRot: QuatLike = { x: 0, y: 0, z: 0, w: 1 };

    this.addStaticBox(maxX + wallHalfThick, wallCenterY, centerZ, wallHalfThick, wallHalfHeight, halfSpanZ + 0.5, identityRot);
    this.addStaticBox(minX - wallHalfThick, wallCenterY, centerZ, wallHalfThick, wallHalfHeight, halfSpanZ + 0.5, identityRot);
    this.addStaticBox(centerX, wallCenterY, maxZ + wallHalfThick, halfSpanX + 0.5, wallHalfHeight, wallHalfThick, identityRot);
    this.addStaticBox(centerX, wallCenterY, minZ - wallHalfThick, halfSpanX + 0.5, wallHalfHeight, wallHalfThick, identityRot);

    // 3. All slabs including ceiling slabs so jumping never pierces the ceiling
    for (const slab of getCollidableSlabs(plan)) {
      const w = Math.max(0.01, Math.abs(slab.x2 - slab.x1));
      const h = Math.max(0.01, Math.abs(slab.y2 - slab.y1));
      const d = Math.max(0.01, Math.abs(slab.z2 - slab.z1));
      const cx = (slab.x1 + slab.x2) / 2;
      const cy = (slab.y1 + slab.y2) / 2;
      const cz = (slab.z1 + slab.z2) / 2;
      const rot = slab.rotX ? eulerXYZToQuat(slab.rotX, 0, 0) : identityRot;
      this.addStaticBox(cx, cy, cz, w / 2, h / 2, d / 2, rot);
    }

    // 4. Plan items (walls, windows, fences, pool, stairs, terrain slopes, furniture)
    for (const item of plan.items) {
      this.addItemCollider(item, itemGroups.get(item.id));
    }

    this.world.step();
  }

  private addItemCollider(item: PlanItem, group?: THREE.Group): void {
    const classification = classifyPlanItemCollider(item);
    const yawRad = THREE.MathUtils.degToRad(item.rotY || 0);
    const quat = yawToQuat(yawRad);

    switch (classification.kind) {
      case 'opening_dynamic':
        // Managed by DoorSystem with static frames and kinematic Rapier colliders.
        return;

      case 'none':
        return;

      case 'trimesh': {
        if (group) {
          const tri = extractWorldTrimesh(group);
          if (tri) {
            const bodyDesc = RAPIER.RigidBodyDesc.fixed();
            const body = this.world.createRigidBody(bodyDesc);
            const colDesc = RAPIER.ColliderDesc.trimesh(tri.vertices, tri.indices).setFriction(0.0);
            this.world.createCollider(colDesc, body);
            this.staticBodies.push(body);
            return;
          }
        }
        // Fallback box when geometry is unavailable
        this.addStaticBox(item.x, item.y + item.h / 2, item.z, item.w / 2, item.h / 2, item.d / 2, quat);
        return;
      }

      case 'pool_blocker': {
        const blockerH = Math.max(item.h, classification.minHeight);
        this.addStaticBox(
          item.x,
          item.y + blockerH / 2,
          item.z,
          Math.max(0.05, item.w / 2),
          blockerH / 2,
          Math.max(0.05, item.d / 2),
          quat
        );
        return;
      }

      case 'thin_fence': {
        const w = Math.max(item.w, classification.minThickness);
        const d = Math.max(item.d, classification.minThickness);
        this.addStaticBox(item.x, item.y + item.h / 2, item.z, w / 2, Math.max(0.05, item.h / 2), d / 2, quat);
        return;
      }

      case 'box': {
        // Ensure thin ground-support plates remain walkable even if very flat
        const h = GROUND_SUPPORT_TYPES.has(item.type) ? Math.max(item.h, 0.04) : Math.max(item.h, 0.02);
        const yCenter = GROUND_SUPPORT_TYPES.has(item.type) ? item.y + item.h / 2 : item.y + h / 2;
        this.addStaticBox(
          item.x,
          yCenter,
          item.z,
          Math.max(0.02, item.w / 2),
          h / 2,
          Math.max(0.02, item.d / 2),
          quat
        );
        return;
      }
    }
  }

  private addStaticBox(
    x: number,
    y: number,
    z: number,
    hx: number,
    hy: number,
    hz: number,
    rot: QuatLike
  ): void {
    const bodyDesc = RAPIER.RigidBodyDesc.fixed()
      .setTranslation(x, y, z)
      .setRotation(rot);
    const body = this.world.createRigidBody(bodyDesc);
    const colDesc = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setFriction(0.0);
    this.world.createCollider(colDesc, body);
    this.staticBodies.push(body);
  }

  public setPlayerFeetPosition(x: number, y: number, z: number): void {
    const centerY = y + PLAYER_HALF_HEIGHT + PLAYER_CAPSULE_RADIUS;
    this.playerBody.setTranslation({ x, y: centerY, z }, true);
    this.playerBody.setNextKinematicTranslation({ x, y: centerY, z });
    this.world.step();
  }

  public getPlayerFeetPosition(): Vec3Like {
    const t = this.playerBody.translation();
    return {
      x: t.x,
      y: t.y - (PLAYER_HALF_HEIGHT + PLAYER_CAPSULE_RADIUS),
      z: t.z,
    };
  }

  public movePlayer(desiredDelta: Vec3Like): PhysicsMoveResult {
    this.controller.computeColliderMovement(this.playerCollider, desiredDelta);
    const corrected = this.controller.computedMovement();
    const grounded = this.controller.computedGrounded();
    const cur = this.playerBody.translation();
    const nextX = cur.x + corrected.x;
    const nextY = cur.y + corrected.y;
    const nextZ = cur.z + corrected.z;

    this.playerBody.setNextKinematicTranslation({ x: nextX, y: nextY, z: nextZ });
    this.world.step();

    return {
      position: {
        x: nextX,
        y: nextY - (PLAYER_HALF_HEIGHT + PLAYER_CAPSULE_RADIUS),
        z: nextZ,
      },
      grounded,
    };
  }

  public raycastGroundY(x: number, z: number, startY = 2.2): number | null {
    const ray = new RAPIER.Ray({ x, y: startY, z }, { x: 0, y: -1, z: 0 });
    const hit = this.world.castRay(
      ray,
      12,
      true,
      undefined,
      undefined,
      this.playerCollider
    );
    if (!hit) return null;
    return startY - hit.timeOfImpact;
  }

  public isCapsuleClearAtFeet(x: number, y: number, z: number): boolean {
    const centerY = y + PLAYER_HALF_HEIGHT + PLAYER_CAPSULE_RADIUS + 0.04;
    const shape = new RAPIER.Capsule(PLAYER_HALF_HEIGHT * 0.92, PLAYER_CAPSULE_RADIUS * 0.95);
    const hit = this.world.intersectionWithShape(
      { x, y: centerY, z },
      { x: 0, y: 0, z: 0, w: 1 },
      shape,
      undefined,
      undefined,
      this.playerCollider
    );
    return hit === null;
  }

  public findSafeSpawn(plan: PlanMaison, preference: SpawnPreference): SafeSpawnPoint {
    const preferredRooms = plan.rooms.filter((r) => roomMatchesPreference(r, preference));
    const orderedRooms =
      preferredRooms.length > 0
        ? [
            ...preferredRooms.slice().sort((a, b) => {
              const score = (r: PlanRoom): number => {
                const l = r.label.toLowerCase();
                if (preference === 'interior') {
                  if (l.includes('salon') || l.includes('séjour') || l.includes('sejour')) return 0;
                  if (l.includes('cuisine')) return 1;
                  return 2;
                }
                if (l.includes('terrasse')) return 0;
                if (l.includes('balcon')) return 1;
                return 2;
              };
              return score(a) - score(b);
            }),
            ...plan.rooms.filter((r) => !roomMatchesPreference(r, preference)),
          ]
        : plan.rooms;

    const offsets: Array<[number, number]> = [
      [0, 0],
      [0.6, 0],
      [-0.6, 0],
      [0, 0.6],
      [0, -0.6],
      [0.8, 0.8],
      [-0.8, 0.8],
      [0.8, -0.8],
      [-0.8, -0.8],
      [1.2, 0],
      [-1.2, 0],
      [0, 1.2],
      [0, -1.2],
    ];

    for (const room of orderedRooms) {
      const baseFloor = room.bounds?.floorY ?? 0;
      for (const [ox, oz] of offsets) {
        const cx = room.x + ox;
        const cz = room.z + oz;
        const groundY = this.raycastGroundY(cx, cz, baseFloor + 2.2) ?? baseFloor;
        if (Math.abs(groundY - baseFloor) > 0.75) {
          continue;
        }
        if (this.isCapsuleClearAtFeet(cx, groundY, cz)) {
          return {
            x: cx,
            y: groundY + 0.02,
            z: cz,
            yawRad: preference === 'terrace' ? 0 : Math.PI,
            label: room.label,
          };
        }
      }
    }

    const fallbackX = (this.playableBounds.minX + this.playableBounds.maxX) * 0.5;
    const fallbackZ = (this.playableBounds.minZ + this.playableBounds.maxZ) * 0.5;
    const fallbackGround = this.raycastGroundY(fallbackX, fallbackZ, 2.2) ?? plan.structure.ground.y;
    return {
      x: fallbackX,
      y: fallbackGround + 0.05,
      z: fallbackZ,
      yawRad: 0,
      label: 'Extérieur',
    };
  }

  public dispose(): void {
    this.clearDoorColliders();
    this.clearStaticColliders();
    this.world.free();
  }
}
