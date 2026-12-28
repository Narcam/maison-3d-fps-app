// =========================================================================
// DoorSystem — Articulated animated doors, sliding glass bays, garage & gate
// with static frames, kinematic Rapier colliders, raycast interaction (E / click),
// and blocking query API ready for Lot 2A zombie pathfinding.
// =========================================================================
import * as THREE from 'three';
import type { PlanItem, PlanMaison } from '../contracts/planSchema.ts';
import type {
  GameConfig,
  InteriorDoorConfig,
  OpeningOverride,
} from '../contracts/gameConfigSchema.ts';
import { MAT, getMaterial } from './materials.ts';
import { buildArticulatedIronGateParts } from './catalog.ts';
import {
  OPENABLE_WINDOW_TYPES,
  OPENING_ITEM_TYPES,
  type PlayableBounds,
} from '../physics/colliderFilter.ts';
import type {
  DoorColliderHandle,
  QuatLike,
  Vec3Like,
} from '../physics/PhysicsWorld.ts';

export const DOOR_INTERACT_RANGE_M = 2.6;
export const CEILING_HEIGHT_M = 2.50;
const ANIM_SPEED_PER_S = 3.2;

export type DoorMotionKind = 'swing' | 'double_swing' | 'sliding' | 'garage' | 'window';

export interface DoorPhysicsBridge {
  addStaticDoorBox(
    x: number,
    y: number,
    z: number,
    hx: number,
    hy: number,
    hz: number,
    rot: QuatLike
  ): DoorColliderHandle;
  addKinematicDoorBox(
    x: number,
    y: number,
    z: number,
    hx: number,
    hy: number,
    hz: number,
    rot: QuatLike
  ): DoorColliderHandle;
  updateKinematicBox(handle: DoorColliderHandle, pos: Vec3Like, rot: QuatLike): void;
  clearDoorColliders(): void;
}

export interface DoorTargetInfo {
  id: string;
  label: string;
  isOpen: boolean;
  promptText: string;
}

export interface DoorStateInfo {
  id: string;
  label: string;
  type: string;
  kind: DoorMotionKind;
  isOpen: boolean;
  progress: number;
  isBlocking: boolean;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rotY: number;
  /** World-space bottom Y of the unobstructed window opening (when kind === 'window'). */
  sillY?: number;
  /** World-space top Y of the unobstructed window opening (when kind === 'window'). */
  openTopY?: number;
}

interface MovingPart {
  object: THREE.Object3D;
  collider: DoorColliderHandle | null;
  colliderLocalCenter: THREE.Vector3;
  baseRotY?: number;
  targetRotY?: number;
  basePosX?: number;
  targetPosX?: number;
  basePosY?: number;
  targetPosY?: number;
}

interface ManagedDoor {
  id: string;
  label: string;
  type: string;
  kind: DoorMotionKind;
  group: THREE.Group;
  isOpen: boolean;
  progress: number;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
  rotY: number;
  cosYaw: number;
  sinYaw: number;
  fixedHalfSide?: 'left' | 'right';
  fixedRightStartLocalX?: number;
  sillY?: number;
  openTopY?: number;
  parts: MovingPart[];
}

function makeBox(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  doorId: string
): THREE.Mesh {
  const geom = new THREE.BoxGeometry(
    Math.max(0.005, w),
    Math.max(0.005, h),
    Math.max(0.005, d)
  );
  const mesh = new THREE.Mesh(geom, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData['doorId'] = doorId;
  return mesh;
}

function addBoundsBox(
  target: THREE.Object3D,
  x1: number,
  x2: number,
  y1: number,
  y2: number,
  z1: number,
  z2: number,
  mat: THREE.Material,
  doorId: string
): THREE.Mesh {
  const m = makeBox(Math.abs(x2 - x1), Math.abs(y2 - y1), Math.abs(z2 - z1), mat, doorId);
  m.position.set((x1 + x2) * 0.5, (y1 + y2) * 0.5, (z1 + z2) * 0.5);
  target.add(m);
  return m;
}

function tagDoorId(root: THREE.Object3D, doorId: string): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.userData['doorId'] = doorId;
    }
  });
}

function disposeTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
      obj.geometry.dispose();
    }
  });
}

function isWithinBounds(x: number, z: number, bounds: PlayableBounds, margin = 0.25): boolean {
  return (
    x >= bounds.minX - margin &&
    x <= bounds.maxX + margin &&
    z >= bounds.minZ - margin &&
    z <= bounds.maxZ + margin
  );
}

function createSwingLeafMesh(
  leafW: number,
  leafH: number,
  leafD: number,
  mat: THREE.Material,
  doorId: string,
  hingeSide: 'left' | 'right',
  isInteriorMolded: boolean
): THREE.Group {
  const pivot = new THREE.Group();
  const dir = hingeSide === 'left' ? 1 : -1;
  const centerX = dir * (leafW * 0.5);

  // Main door panel
  const panel = makeBox(leafW, leafH, isInteriorMolded ? leafD * 0.72 : leafD, mat, doorId);
  panel.position.set(centerX, leafH * 0.5, 0);
  pivot.add(panel);

  if (isInteriorMolded) {
    // 3-panel molded white trim strips on both sides
    [-1, 1].forEach((zSide) => {
      const zOff = zSide * (leafD * 0.42);
      const stileW = Math.min(0.075, leafW * 0.14);
      const stripD = Math.max(0.006, leafD * 0.16);
      const leftStile = makeBox(stileW, leafH, stripD, mat, doorId);
      leftStile.position.set(centerX - leafW * 0.5 + stileW * 0.5, leafH * 0.5, zOff);
      pivot.add(leftStile);

      const rightStile = makeBox(stileW, leafH, stripD, mat, doorId);
      rightStile.position.set(centerX + leafW * 0.5 - stileW * 0.5, leafH * 0.5, zOff);
      pivot.add(rightStile);

      const railW = Math.max(0.05, leafW - stileW * 2);
      const bottomRail = makeBox(railW, 0.14, stripD, mat, doorId);
      bottomRail.position.set(centerX, 0.07, zOff);
      pivot.add(bottomRail);

      const midRail = makeBox(railW, 0.08, stripD, mat, doorId);
      midRail.position.set(centerX, leafH * 0.42, zOff);
      pivot.add(midRail);

      const topRail = makeBox(railW, 0.11, stripD, mat, doorId);
      topRail.position.set(centerX, leafH - 0.055, zOff);
      pivot.add(topRail);
    });
  } else {
    // Vertical plank grooves on front door
    const grooves = 5;
    const span = leafW - 0.22;
    if (span > 0.12) {
      for (let i = 0; i < grooves; i++) {
        const gx = centerX - span * 0.5 + (i / (grooves - 1)) * span;
        [-1, 1].forEach((zSide) => {
          const groove = makeBox(0.007, Math.max(0.2, leafH - 0.24), 0.006, MAT.charcoal, doorId);
          groove.position.set(gx, leafH * 0.5, zSide * (leafD * 0.5 + 0.002));
          pivot.add(groove);
        });
      }
    }
  }

  // Chrome lever handles on opposite edge from hinge
  const handleX = dir * Math.max(0.08, leafW - 0.09);
  const handleY = Math.min(1.01, leafH * 0.55);
  [-1, 1].forEach((zSide) => {
    const plate = makeBox(0.036, 0.14, 0.01, MAT.chrome, doorId);
    plate.position.set(handleX, handleY, zSide * (leafD * 0.5 + 0.005));
    pivot.add(plate);

    const lever = makeBox(0.11, 0.022, 0.018, MAT.chrome, doorId);
    lever.position.set(handleX - dir * 0.045, handleY + 0.02, zSide * (leafD * 0.5 + 0.034));
    pivot.add(lever);

    if (!isInteriorMolded) {
      const key = new THREE.Mesh(new THREE.CylinderGeometry(0.010, 0.010, 0.010, 8), MAT.silver);
      key.rotation.x = Math.PI / 2;
      key.position.set(handleX, Math.max(0.12, handleY - 0.07), zSide * (leafD * 0.5 + 0.010));
      key.castShadow = true;
      key.receiveShadow = true;
      key.userData['doorId'] = doorId;
      pivot.add(key);
    }
  });

  return pivot;
}

function createGlassLeafMesh(
  leafW: number,
  leafH: number,
  leafD: number,
  doorId: string
): THREE.Group {
  const g = new THREE.Group();
  const b = Math.min(0.05, leafW * 0.14);

  // Outer white aluminum frame around glass pane
  addBoundsBox(g, -leafW * 0.5, -leafW * 0.5 + b, 0, leafH, -leafD * 0.5, leafD * 0.5, MAT.whiteFrame, doorId);
  addBoundsBox(g, leafW * 0.5 - b, leafW * 0.5, 0, leafH, -leafD * 0.5, leafD * 0.5, MAT.whiteFrame, doorId);
  addBoundsBox(g, -leafW * 0.5 + b, leafW * 0.5 - b, 0, b, -leafD * 0.5, leafD * 0.5, MAT.whiteFrame, doorId);
  addBoundsBox(g, -leafW * 0.5 + b, leafW * 0.5 - b, leafH - b, leafH, -leafD * 0.5, leafD * 0.5, MAT.whiteFrame, doorId);

  // Translucent glass pane preserving MAT.glass transparency
  const pane = makeBox(
    Math.max(0.05, leafW - b * 2),
    Math.max(0.05, leafH - b * 2),
    Math.max(0.008, leafD * 0.3),
    MAT.glass,
    doorId
  );
  pane.position.set(0, leafH * 0.5, 0);
  pane.castShadow = false;
  g.add(pane);

  return g;
}

export class DoorSystem {
  private readonly parentGroup: THREE.Group;
  private readonly physics: DoorPhysicsBridge | null;
  private readonly doors = new Map<string, ManagedDoor>();
  private readonly listeners = new Set<(state: DoorStateInfo) => void>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly centerNdc = new THREE.Vector2(0, 0);
  private readonly tmpWorldPos = new THREE.Vector3();
  private readonly tmpWorldQuat = new THREE.Quaternion();

  constructor(
    parentGroup: THREE.Group,
    physics: DoorPhysicsBridge | null,
    plan: PlanMaison,
    gameConfig: GameConfig,
    isDemoPlan: boolean,
    playableBounds: PlayableBounds
  ) {
    this.parentGroup = parentGroup;
    this.physics = physics;

    for (const item of plan.items) {
      if (!OPENING_ITEM_TYPES.has(item.type) && !OPENABLE_WINDOW_TYPES.has(item.type)) continue;
      const override = gameConfig.openingOverrides[item.id];
      this.registerPlanOpening(item, override);
    }

    // Only inject game-only interior white doors on real plans (never floating in demo studio)
    if (!isDemoPlan) {
      for (const doorCfg of gameConfig.interiorDoors) {
        if (!isWithinBounds(doorCfg.x, doorCfg.z, playableBounds, 0.25)) {
          continue;
        }
        this.registerInteriorDoor(doorCfg);
      }
    }

    this.syncColliders();
  }

  private registerPlanOpening(item: PlanItem, override?: OpeningOverride): void {
    const label = override?.label ?? item.name;
    const defaultOpen = override?.defaultOpen ?? false;

    switch (item.type) {
      case 'front_door_unit':
        this.buildSwingDoor({
          id: item.id,
          label,
          type: item.type,
          x: item.x,
          y: item.y,
          z: item.z,
          w: item.w,
          h: item.h,
          d: item.d,
          rotY: item.rotY,
          mat: getMaterial(item.color || 'darkWood'),
          hingeSide: override?.hingeSide === 'right' ? 'right' : 'left',
          swingSign: override?.swingSign,
          openAngleDeg: override?.openAngleDeg ?? 95,
          defaultOpen,
          isInteriorMolded: false,
        });
        return;

      case 'interior_door':
        this.buildSwingDoor({
          id: item.id,
          label,
          type: item.type,
          x: item.x,
          y: item.y,
          z: item.z,
          w: item.w,
          h: item.h,
          d: item.d,
          rotY: item.rotY,
          mat: getMaterial(item.color || 'ceramicWhite'),
          hingeSide: override?.hingeSide === 'right' ? 'right' : 'left',
          swingSign: override?.swingSign,
          openAngleDeg: override?.openAngleDeg ?? 95,
          defaultOpen,
          isInteriorMolded: true,
        });
        return;

      case 'french_door':
        this.buildSlidingGlassBay(item, label, defaultOpen);
        return;

      case 'porte_garage':
        this.buildGarageDoor(item, label, defaultOpen);
        return;

      case 'portail_fer_noir':
        this.buildIronGate(item, label, override?.openAngleDeg ?? 95, defaultOpen, override?.swingSign);
        return;

      case 'window_unit':
      case 'fenetre_volets':
        this.buildOpenableWindow(item, label, defaultOpen);
        return;
    }
  }

  private registerInteriorDoor(cfg: InteriorDoorConfig): void {
    this.buildSwingDoor({
      id: cfg.id,
      label: cfg.label,
      type: 'interior_door',
      x: cfg.x,
      y: cfg.y,
      z: cfg.z,
      w: cfg.w,
      h: cfg.h,
      d: cfg.d,
      rotY: cfg.rotY,
      mat: getMaterial(cfg.color || 'ceramicWhite'),
      hingeSide: cfg.hingeSide,
      swingSign: cfg.swingSign,
      openAngleDeg: cfg.openAngleDeg,
      defaultOpen: false,
      isInteriorMolded: true,
    });
  }

  private createDoorRoot(
    id: string,
    x: number,
    y: number,
    z: number,
    rotY: number
  ): { group: THREE.Group; yawRad: number; cosYaw: number; sinYaw: number } {
    const group = new THREE.Group();
    group.name = `door_${id}`;
    group.position.set(x, y, z);
    group.rotation.order = 'YXZ';
    const yawRad = THREE.MathUtils.degToRad(rotY || 0);
    group.rotation.set(0, yawRad, 0, 'YXZ');
    this.parentGroup.add(group);
    return {
      group,
      yawRad,
      cosYaw: Math.cos(yawRad),
      sinYaw: Math.sin(yawRad),
    };
  }

  private createStaticColliderForLocalBox(
    group: THREE.Group,
    cx: number,
    cy: number,
    cz: number,
    hx: number,
    hy: number,
    hz: number
  ): void {
    if (!this.physics) return;
    group.updateMatrixWorld(true);
    const localPos = new THREE.Vector3(cx, cy, cz);
    localPos.applyMatrix4(group.matrixWorld);
    group.getWorldQuaternion(this.tmpWorldQuat);
    this.physics.addStaticDoorBox(
      localPos.x,
      localPos.y,
      localPos.z,
      Math.max(0.02, hx),
      Math.max(0.02, hy),
      Math.max(0.02, hz),
      {
        x: this.tmpWorldQuat.x,
        y: this.tmpWorldQuat.y,
        z: this.tmpWorldQuat.z,
        w: this.tmpWorldQuat.w,
      }
    );
  }

  private createKinematicColliderForPart(
    part: MovingPart,
    hx: number,
    hy: number,
    hz: number
  ): DoorColliderHandle | null {
    if (!this.physics) return null;
    part.object.updateMatrixWorld(true);
    this.tmpWorldPos.copy(part.colliderLocalCenter).applyMatrix4(part.object.matrixWorld);
    part.object.getWorldQuaternion(this.tmpWorldQuat);
    return this.physics.addKinematicDoorBox(
      this.tmpWorldPos.x,
      this.tmpWorldPos.y,
      this.tmpWorldPos.z,
      Math.max(0.02, hx),
      Math.max(0.02, hy),
      Math.max(0.02, hz),
      {
        x: this.tmpWorldQuat.x,
        y: this.tmpWorldQuat.y,
        z: this.tmpWorldQuat.z,
        w: this.tmpWorldQuat.w,
      }
    );
  }

  private buildSwingDoor(opts: {
    id: string;
    label: string;
    type: string;
    x: number;
    y: number;
    z: number;
    w: number;
    h: number;
    d: number;
    rotY: number;
    mat: THREE.Material;
    hingeSide: 'left' | 'right';
    swingSign?: 1 | -1;
    openAngleDeg: number;
    defaultOpen: boolean;
    isInteriorMolded: boolean;
  }): void {
    const { group, cosYaw, sinYaw } = this.createDoorRoot(opts.id, opts.x, opts.y, opts.z, opts.rotY);
    const frameMat = opts.isInteriorMolded ? MAT.whiteFrame : opts.mat;
    const transomMat = opts.isInteriorMolded ? MAT.wallInt : MAT.wallRear;
    const jambW = opts.isInteriorMolded ? 0.052 : 0.065;
    const frameD = Math.max(0.08, opts.d);
    const thresholdH = opts.isInteriorMolded ? 0.01 : 0.028;

    // Fixed jambs & threshold
    addBoundsBox(group, -opts.w * 0.5, -opts.w * 0.5 + jambW, 0, opts.h, -frameD * 0.5, frameD * 0.5, frameMat, opts.id);
    addBoundsBox(group, opts.w * 0.5 - jambW, opts.w * 0.5, 0, opts.h, -frameD * 0.5, frameD * 0.5, frameMat, opts.id);
    addBoundsBox(group, -opts.w * 0.5, opts.w * 0.5, opts.h - jambW, opts.h, -frameD * 0.5, frameD * 0.5, frameMat, opts.id);
    if (!opts.isInteriorMolded) {
      addBoundsBox(group, -opts.w * 0.5, opts.w * 0.5, 0, thresholdH, -frameD * 0.54, frameD * 0.54, MAT.silver, opts.id);
    }

    // Imposte up to ceiling (2.50 m) so there is zero gap above the door frame
    if (opts.h < CEILING_HEIGHT_M - 0.01) {
      addBoundsBox(group, -opts.w * 0.5, opts.w * 0.5, opts.h, CEILING_HEIGHT_M, -frameD * 0.5, frameD * 0.5, transomMat, opts.id);
    }

    // Articulated leaf on hinge pivot
    const leafW = Math.max(0.2, opts.w - jambW * 2);
    const leafH = Math.max(0.2, opts.h - thresholdH - jambW);
    const leafD = Math.min(0.05, Math.max(0.036, frameD * 0.45));
    const pivot = createSwingLeafMesh(leafW, leafH, leafD, opts.mat, opts.id, opts.hingeSide, opts.isInteriorMolded);
    const hingeX = opts.hingeSide === 'left' ? -opts.w * 0.5 + jambW : opts.w * 0.5 - jambW;
    pivot.position.set(hingeX, thresholdH, 0);
    group.add(pivot);
    tagDoorId(group, opts.id);

    const baseOpenSign = opts.hingeSide === 'left' ? -1 : 1;
    const swingSign = opts.swingSign ?? (opts.openAngleDeg < 0 ? -1 : 1);
    const openRad = THREE.MathUtils.degToRad(Math.abs(opts.openAngleDeg)) * baseOpenSign * swingSign;
    const dir = opts.hingeSide === 'left' ? 1 : -1;

    const part: MovingPart = {
      object: pivot,
      collider: null,
      colliderLocalCenter: new THREE.Vector3(dir * leafW * 0.5, leafH * 0.5, 0),
      baseRotY: 0,
      targetRotY: openRad,
    };

    const progress = opts.defaultOpen ? 1 : 0;
    pivot.rotation.y = progress * openRad;
    part.collider = this.createKinematicColliderForPart(part, leafW * 0.5, leafH * 0.5, leafD * 0.5);

    this.doors.set(opts.id, {
      id: opts.id,
      label: opts.label,
      type: opts.type,
      kind: 'swing',
      group,
      isOpen: opts.defaultOpen,
      progress,
      x: opts.x,
      y: opts.y,
      z: opts.z,
      w: opts.w,
      h: opts.h,
      d: opts.d,
      rotY: opts.rotY,
      cosYaw,
      sinYaw,
      parts: [part],
    });
  }

  private buildSlidingGlassBay(item: PlanItem, label: string, defaultOpen: boolean): void {
    const { group, cosYaw, sinYaw } = this.createDoorRoot(item.id, item.x, item.y, item.z, item.rotY);
    const top = Math.min(item.h, CEILING_HEIGHT_M);
    const frameD = Math.min(0.11, item.d * 0.55);
    const stileW = 0.04;

    // Slim aluminum threshold & outer vertical stiles + top rail
    addBoundsBox(group, -item.w * 0.5, item.w * 0.5, 0, 0.032, -frameD * 0.52, frameD * 0.52, MAT.silver, item.id);
    addBoundsBox(group, -item.w * 0.5, -item.w * 0.5 + stileW, 0.032, top, -frameD * 0.5, frameD * 0.5, MAT.whiteFrame, item.id);
    addBoundsBox(group, item.w * 0.5 - stileW, item.w * 0.5, 0.032, top, -frameD * 0.5, frameD * 0.5, MAT.whiteFrame, item.id);
    addBoundsBox(group, -item.w * 0.5, item.w * 0.5, top - 0.055, top, -frameD * 0.5, frameD * 0.5, MAT.whiteFrame, item.id);

    // Imposte up to ceiling (2.50 m)
    if (top < CEILING_HEIGHT_M - 0.01) {
      addBoundsBox(group, -item.w * 0.5, item.w * 0.5, top, CEILING_HEIGHT_M, -item.d * 0.5, item.d * 0.5, getMaterial(item.color || 'wallExt'), item.id);
    }

    const leafW = Math.max(0.24, (item.w - stileW * 2) * 0.5 + 0.01);
    const leafH = Math.max(0.2, top - 0.032 - 0.055);
    const leafD = Math.max(0.03, frameD * 0.42);

    // Left fixed glass leaf (static Rapier collider)
    const leftX = -item.w * 0.5 + stileW + leafW * 0.5 - 0.005;
    const fixedLeaf = createGlassLeafMesh(leafW, leafH, leafD, item.id);
    fixedLeaf.position.set(leftX, 0.032, -frameD * 0.16);
    group.add(fixedLeaf);
    this.createStaticColliderForLocalBox(group, leftX, 0.032 + leafH * 0.5, -frameD * 0.16, leafW * 0.5, leafH * 0.5, Math.max(0.04, leafD * 0.5));

    // Right mobile sliding glass leaf (slides along local X toward fixed leaf)
    const rightClosedX = item.w * 0.5 - stileW - leafW * 0.5 + 0.005;
    const rightOpenX = leftX + 0.015;
    const slidingLeaf = createGlassLeafMesh(leafW, leafH, leafD, item.id);
    const progress = defaultOpen ? 1 : 0;
    slidingLeaf.position.set(THREE.MathUtils.lerp(rightClosedX, rightOpenX, progress), 0.032, frameD * 0.16);

    // Pull handles on both faces (±Z) of sliding leaf
    [-1, 1].forEach((zSide) => {
      const handle = makeBox(0.018, 0.18, 0.025, MAT.chrome, item.id);
      handle.position.set(-leafW * 0.5 + 0.04, Math.min(1.05, leafH * 0.55), zSide * (leafD * 0.5 + 0.014));
      slidingLeaf.add(handle);
    });

    group.add(slidingLeaf);
    tagDoorId(group, item.id);

    const part: MovingPart = {
      object: slidingLeaf,
      collider: null,
      colliderLocalCenter: new THREE.Vector3(0, leafH * 0.5, 0),
      basePosX: rightClosedX,
      targetPosX: rightOpenX,
    };
    part.collider = this.createKinematicColliderForPart(part, leafW * 0.5, leafH * 0.5, Math.max(0.04, leafD * 0.5));

    this.doors.set(item.id, {
      id: item.id,
      label,
      type: item.type,
      kind: 'sliding',
      group,
      isOpen: defaultOpen,
      progress,
      x: item.x,
      y: item.y,
      z: item.z,
      w: item.w,
      h: item.h,
      d: item.d,
      rotY: item.rotY,
      cosYaw,
      sinYaw,
      fixedHalfSide: 'left',
      parts: [part],
    });
  }

  private buildGarageDoor(item: PlanItem, label: string, defaultOpen: boolean): void {
    const { group, cosYaw, sinYaw } = this.createDoorRoot(item.id, item.x, item.y, item.z, item.rotY);
    const frameT = 0.06;
    const panelMat = getMaterial(item.color || 'ceramicWhite');

    // Fixed anthracite frame
    addBoundsBox(group, -item.w * 0.5, -item.w * 0.5 + frameT, 0, item.h, -item.d * 0.5, item.d * 0.5, MAT.charcoal, item.id);
    addBoundsBox(group, item.w * 0.5 - frameT, item.w * 0.5, 0, item.h, -item.d * 0.5, item.d * 0.5, MAT.charcoal, item.id);
    addBoundsBox(group, -item.w * 0.5, item.w * 0.5, item.h - frameT, item.h, -item.d * 0.5, item.d * 0.5, MAT.charcoal, item.id);

    const innerW = Math.max(0.3, item.w - frameT * 2);
    const innerH = Math.max(0.3, item.h - frameT);
    const panelD = Math.min(0.06, Math.max(0.04, item.d * 0.55));

    const apron = new THREE.Group();
    const backing = makeBox(innerW, innerH, panelD, panelMat, item.id);
    backing.position.set(0, innerH * 0.5, 0);
    apron.add(backing);

    // Bottom black seal + subtle vertical slats
    const seal = makeBox(innerW, 0.03, panelD + 0.008, MAT.blackMetal, item.id);
    seal.position.set(0, 0.015, 0);
    apron.add(seal);

    const slats = Math.max(6, Math.round(innerW / 0.22));
    for (let i = 1; i < slats; i++) {
      const sx = -innerW * 0.5 + (i / slats) * innerW;
      const seam = makeBox(0.008, innerH - 0.04, panelD + 0.006, MAT.rearFurniture, item.id);
      seam.position.set(sx, innerH * 0.5, 0);
      apron.add(seam);
    }

    // Centered exterior lock escutcheon + chrome cylinder matching catalog.ts
    const lockZ = Math.min(item.d * 0.5 - 0.012, panelD * 0.48 + 0.012);
    const lockEscutcheon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.030, 0.020, 12),
      MAT.blackMetal
    );
    lockEscutcheon.rotation.x = Math.PI / 2;
    lockEscutcheon.position.set(0, innerH * 0.24, lockZ);
    lockEscutcheon.castShadow = true;
    lockEscutcheon.receiveShadow = true;
    lockEscutcheon.userData['doorId'] = item.id;
    apron.add(lockEscutcheon);

    const lockCylinder = new THREE.Mesh(
      new THREE.CylinderGeometry(0.009, 0.009, 0.006, 8),
      MAT.chrome
    );
    lockCylinder.rotation.x = Math.PI / 2;
    lockCylinder.position.set(0, innerH * 0.24, lockZ + 0.010);
    lockCylinder.castShadow = true;
    lockCylinder.receiveShadow = true;
    lockCylinder.userData['doorId'] = item.id;
    apron.add(lockCylinder);

    const liftY = Math.max(0.2, item.h - 0.15);
    const progress = defaultOpen ? 1 : 0;
    apron.position.set(0, progress * liftY, 0);
    group.add(apron);
    tagDoorId(group, item.id);

    const part: MovingPart = {
      object: apron,
      collider: null,
      colliderLocalCenter: new THREE.Vector3(0, innerH * 0.5, 0),
      basePosY: 0,
      targetPosY: liftY,
    };
    part.collider = this.createKinematicColliderForPart(part, innerW * 0.5, innerH * 0.5, Math.max(0.04, panelD * 0.5));

    this.doors.set(item.id, {
      id: item.id,
      label,
      type: item.type,
      kind: 'garage',
      group,
      isOpen: defaultOpen,
      progress,
      x: item.x,
      y: item.y,
      z: item.z,
      w: item.w,
      h: item.h,
      d: item.d,
      rotY: item.rotY,
      cosYaw,
      sinYaw,
      parts: [part],
    });
  }

  private buildIronGate(
    item: PlanItem,
    label: string,
    openAngleDeg: number,
    defaultOpen: boolean,
    swingSign?: 1 | -1
  ): void {
    const { group, cosYaw, sinYaw } = this.createDoorRoot(item.id, item.x, item.y, item.z, item.rotY);
    const gateParts = buildArticulatedIronGateParts(
      item.w,
      item.h,
      item.d,
      getMaterial(item.color || 'blackMetal'),
      MAT.silver
    );

    // Strictly static left/right posts + right convex fixed grille (+X)
    group.add(gateParts.staticGroup);
    for (const boxSpec of gateParts.staticBoxes) {
      this.createStaticColliderForLocalBox(
        group,
        boxSpec.cx,
        boxSpec.cy,
        boxSpec.cz,
        boxSpec.hx,
        boxSpec.hy,
        boxSpec.hz
      );
    }

    const progress = defaultOpen ? 1 : 0;
    const resolvedSwing = swingSign ?? -1;
    const absAngleDeg = Math.abs(openAngleDeg);
    // Clamp both mobile leaves to <= 90 deg so they park cleanly along -Z without clipping into -X or +X
    const openRad = THREE.MathUtils.degToRad(Math.min(absAngleDeg, 90));
    const parts: MovingPart[] = [];

    for (const leaf of gateParts.leaves) {
      const targetRotY =
        leaf.hingeSide === 'right'
          ? openRad * resolvedSwing
          : -openRad * resolvedSwing;

      leaf.pivot.position.set(leaf.hingeX, 0, 0);
      leaf.pivot.rotation.y = progress * targetRotY;
      group.add(leaf.pivot);

      const part: MovingPart = {
        object: leaf.pivot,
        collider: null,
        colliderLocalCenter: leaf.colliderLocalCenter.clone(),
        baseRotY: 0,
        targetRotY,
      };
      part.collider = this.createKinematicColliderForPart(
        part,
        leaf.colliderHalfExtents.x,
        leaf.colliderHalfExtents.y,
        leaf.colliderHalfExtents.z
      );
      parts.push(part);
    }

    tagDoorId(group, item.id);

    this.doors.set(item.id, {
      id: item.id,
      label,
      type: item.type,
      kind: 'double_swing',
      group,
      isOpen: defaultOpen,
      progress,
      x: item.x,
      y: item.y,
      z: item.z,
      w: item.w,
      h: item.h,
      d: item.d,
      rotY: item.rotY,
      cosYaw,
      sinYaw,
      fixedRightStartLocalX: gateParts.fixedRightStartLocalX,
      parts,
    });
  }

  private buildOpenableWindow(item: PlanItem, label: string, defaultOpen: boolean): void {
    const { group, cosYaw, sinYaw } = this.createDoorRoot(item.id, item.x, item.y, item.z, item.rotY);
    const primaryMat = getMaterial(item.color || 'wallExt');
    const isShutters = item.type === 'fenetre_volets';
    const defaultSill = item.y >= 0.5 ? 0 : isShutters ? 1.0 : 0.95;
    const sillH = item.sillH !== undefined ? item.sillH : defaultSill;
    const wallTop = item.y >= 0.5 ? item.h : Math.max(item.h, CEILING_HEIGHT_M);
    const lintelH = isShutters && item.h > sillH + 0.5 ? Math.min(0.35, item.h * 0.14) : 0;
    const openTop = Math.min(item.h - lintelH, wallTop);

    // Solid sill below window opening
    if (sillH > 0.01) {
      addBoundsBox(
        group,
        -item.w * 0.5,
        item.w * 0.5,
        0,
        Math.min(sillH, wallTop),
        -item.d * 0.5,
        item.d * 0.5,
        primaryMat,
        item.id
      );
    }

    const openY1 = sillH + 0.05;
    const openH = Math.max(0.05, openTop - openY1);
    const frameD = Math.min(0.09, item.d * 0.44);
    const border = Math.min(0.052, item.w * 0.12, openH * 0.18);

    // Sill ledge & outer window frame (static)
    addBoundsBox(
      group,
      -item.w * 0.5,
      item.w * 0.5,
      sillH,
      openY1,
      -item.d * 0.42,
      item.d * 0.42,
      MAT.whiteFrame,
      item.id
    );
    addBoundsBox(
      group,
      -item.w * 0.5,
      -item.w * 0.5 + border,
      openY1,
      openTop,
      -frameD * 0.5,
      frameD * 0.5,
      MAT.whiteFrame,
      item.id
    );
    addBoundsBox(
      group,
      item.w * 0.5 - border,
      item.w * 0.5,
      openY1,
      openTop,
      -frameD * 0.5,
      frameD * 0.5,
      MAT.whiteFrame,
      item.id
    );
    addBoundsBox(
      group,
      -item.w * 0.5,
      item.w * 0.5,
      openTop - border,
      openTop,
      -frameD * 0.5,
      frameD * 0.5,
      MAT.whiteFrame,
      item.id
    );

    // Solid lintel above window opening up to wallTop
    if (openTop < wallTop - 0.01) {
      addBoundsBox(
        group,
        -item.w * 0.5,
        item.w * 0.5,
        openTop,
        wallTop,
        -item.d * 0.5,
        item.d * 0.5,
        primaryMat,
        item.id
      );
    }

    // Articulated casement glass leaves (swing inward toward -Z)
    const innerW = Math.max(0.12, item.w - border * 2);
    const leafH = Math.max(0.1, openH - border);
    const leafD = Math.max(0.03, frameD * 0.5);
    const openRad = THREE.MathUtils.degToRad(95);
    const progress = defaultOpen ? 1 : 0;
    const parts: MovingPart[] = [];

    const addWindowLeaf = (hingeX: number, leafW: number, dir: 1 | -1): void => {
      const pivot = new THREE.Group();
      pivot.position.set(hingeX, openY1, 0);
      const leafMesh = createGlassLeafMesh(leafW, leafH, leafD, item.id);
      leafMesh.position.set(dir * leafW * 0.5, 0, 0);
      pivot.add(leafMesh);

      const targetRotY = dir === 1 ? openRad : -openRad;
      pivot.rotation.y = progress * targetRotY;
      group.add(pivot);

      parts.push({
        object: pivot,
        collider: null,
        colliderLocalCenter: new THREE.Vector3(dir * leafW * 0.5, leafH * 0.5, 0),
        baseRotY: 0,
        targetRotY,
      });
    };

    if (item.w >= 0.85) {
      const leafW = innerW * 0.5;
      addWindowLeaf(-item.w * 0.5 + border, leafW, 1);
      addWindowLeaf(item.w * 0.5 - border, leafW, -1);
    } else {
      addWindowLeaf(-item.w * 0.5 + border, innerW, 1);
    }

    tagDoorId(group, item.id);
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.userData['itemType'] = item.type;
        obj.userData['itemId'] = item.id;
      }
    });

    const sillY = item.y + openY1;
    const openTopY = item.y + Math.max(openY1 + 0.05, openTop - border);

    this.doors.set(item.id, {
      id: item.id,
      label,
      type: item.type,
      kind: 'window',
      group,
      isOpen: defaultOpen,
      progress,
      x: item.x,
      y: item.y,
      z: item.z,
      w: item.w,
      h: item.h,
      d: item.d,
      rotY: item.rotY,
      cosYaw,
      sinYaw,
      sillY,
      openTopY,
      parts,
    });
  }

  private syncColliders(): void {
    if (!this.physics) return;
    for (const door of this.doors.values()) {
      door.group.updateMatrixWorld(true);
      for (const part of door.parts) {
        if (!part.collider) continue;
        part.object.updateMatrixWorld(true);
        this.tmpWorldPos.copy(part.colliderLocalCenter).applyMatrix4(part.object.matrixWorld);
        part.object.getWorldQuaternion(this.tmpWorldQuat);
        this.physics.updateKinematicBox(
          part.collider,
          { x: this.tmpWorldPos.x, y: this.tmpWorldPos.y, z: this.tmpWorldPos.z },
          {
            x: this.tmpWorldQuat.x,
            y: this.tmpWorldQuat.y,
            z: this.tmpWorldQuat.z,
            w: this.tmpWorldQuat.w,
          }
        );
      }
    }
  }

  public update(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    let anyMoved = false;

    for (const door of this.doors.values()) {
      const target = door.isOpen ? 1 : 0;
      if (Math.abs(door.progress - target) < 0.001) {
        if (door.progress !== target) {
          door.progress = target;
          this.applyDoorPose(door);
          anyMoved = true;
        }
        continue;
      }

      const wasBlocking = door.progress < 0.7;
      const delta = ANIM_SPEED_PER_S * safeDt;
      if (door.progress < target) {
        door.progress = Math.min(target, door.progress + delta);
      } else {
        door.progress = Math.max(target, door.progress - delta);
      }
      this.applyDoorPose(door);
      anyMoved = true;

      const isNowBlocking = door.progress < 0.7;
      if (isNowBlocking !== wasBlocking) {
        const state = this.toStateInfo(door);
        for (const listener of this.listeners) {
          listener(state);
        }
      }
    }

    if (anyMoved) {
      this.syncColliders();
    }
  }

  private applyDoorPose(door: ManagedDoor): void {
    const t = door.progress;
    const eased = t * t * (3 - 2 * t);
    for (const part of door.parts) {
      if (part.baseRotY !== undefined && part.targetRotY !== undefined) {
        part.object.rotation.y = THREE.MathUtils.lerp(part.baseRotY, part.targetRotY, eased);
      }
      if (part.basePosX !== undefined && part.targetPosX !== undefined) {
        part.object.position.x = THREE.MathUtils.lerp(part.basePosX, part.targetPosX, eased);
      }
      if (part.basePosY !== undefined && part.targetPosY !== undefined) {
        part.object.position.y = THREE.MathUtils.lerp(part.basePosY, part.targetPosY, eased);
      }
    }
    door.group.updateMatrixWorld(true);
  }

  public getTargetedDoor(camera: THREE.Camera): DoorTargetInfo | null {
    if (this.doors.size === 0) return null;
    this.raycaster.setFromCamera(this.centerNdc, camera);
    this.raycaster.far = DOOR_INTERACT_RANGE_M;

    const roots = Array.from(this.doors.values()).map((d) => d.group);
    const hits = this.raycaster.intersectObjects(roots, true);
    for (const hit of hits) {
      const doorId = hit.object.userData['doorId'];
      if (typeof doorId === 'string') {
        const door = this.doors.get(doorId);
        if (door) {
          return {
            id: door.id,
            label: door.label,
            isOpen: door.isOpen,
            promptText: `[E] ${door.isOpen ? 'Fermer' : 'Ouvrir'} — ${door.label}`,
          };
        }
      }
    }
    return null;
  }

  public toggleDoor(id: string): DoorStateInfo | null {
    const door = this.doors.get(id);
    if (!door) return null;
    door.isOpen = !door.isOpen;
    const state = this.toStateInfo(door);
    for (const listener of this.listeners) {
      listener(state);
    }
    return state;
  }

  public interactWithTarget(camera: THREE.Camera): DoorStateInfo | null {
    const target = this.getTargetedDoor(camera);
    if (!target) return null;
    return this.toggleDoor(target.id);
  }

  public resetAllDoors(): void {
    const changedStates: DoorStateInfo[] = [];
    for (const door of this.doors.values()) {
      const wasChanged = door.isOpen || door.progress !== 0;
      door.isOpen = false;
      door.progress = 0;
      this.applyDoorPose(door);
      if (wasChanged) {
        changedStates.push(this.toStateInfo(door));
      }
    }
    this.syncColliders();
    for (const state of changedStates) {
      for (const listener of this.listeners) {
        listener(state);
      }
    }
  }

  public getDoorStates(): DoorStateInfo[] {
    return Array.from(this.doors.values()).map((d) => this.toStateInfo(d));
  }

  public getDoorCount(): number {
    return this.doors.size;
  }

  /**
   * Returns true if a closed door (or the fixed glass pane of a sliding bay)
   * blocks passage at world coordinate (x, z) within margin meters.
   */
  public isBlockingAt(x: number, z: number, margin = 0.25): boolean {
    for (const door of this.doors.values()) {
      // Windows remain non-walkable via NavGrid/static colliders and should not
      // trigger closed-door vision/movement checks as swing doors.
      if (door.kind === 'window') continue;
      const dx = x - door.x;
      const dz = z - door.z;
      // Rotate world offset into door local space (-rotY)
      const localX = dx * door.cosYaw - dz * door.sinYaw;
      const localZ = dx * door.sinYaw + dz * door.cosYaw;

      const halfD = Math.max(0.08, door.d * 0.5) + margin;
      if (Math.abs(localZ) > halfD) continue;

      const halfW = door.w * 0.5 + margin * 0.4;
      if (Math.abs(localX) > halfW) continue;

      if (door.kind === 'sliding' && door.fixedHalfSide === 'left') {
        // Left half is always fixed glass and therefore always blocks.
        if (localX <= 0.02) {
          return true;
        }
        // Right half blocks until mostly slid open.
        if (door.progress < 0.7) {
          return true;
        }
        continue;
      }

      if (door.fixedRightStartLocalX !== undefined && localX >= door.fixedRightStartLocalX - 0.02) {
        return true;
      }

      if (door.progress < 0.7) {
        return true;
      }
    }
    return false;
  }

  public onDoorStateChange(listener: (state: DoorStateInfo) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private toStateInfo(door: ManagedDoor): DoorStateInfo {
    const info: DoorStateInfo = {
      id: door.id,
      label: door.label,
      type: door.type,
      kind: door.kind,
      isOpen: door.isOpen,
      progress: door.progress,
      isBlocking: door.progress < 0.7,
      x: door.x,
      y: door.y,
      z: door.z,
      w: door.w,
      h: door.h,
      d: door.d,
      rotY: door.rotY,
    };
    if (door.sillY !== undefined) info.sillY = door.sillY;
    if (door.openTopY !== undefined) info.openTopY = door.openTopY;
    return info;
  }

  public dispose(): void {
    for (const door of this.doors.values()) {
      disposeTree(door.group);
      this.parentGroup.remove(door.group);
    }
    this.doors.clear();
    this.listeners.clear();
    this.physics?.clearDoorColliders();
  }
}
