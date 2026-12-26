// =========================================================================
// Targeted unit tests — playableBounds, ceiling colliders & DoorSystem
// =========================================================================
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createDefaultGameConfig, type GameConfig } from '../contracts/gameConfigSchema.ts';
import type { PlanMaison } from '../contracts/planSchema.ts';
import { createDemoPlan } from '../data/demoPlan.ts';
import { computePlayableBounds, getCollidableSlabs } from '../physics/colliderFilter.ts';
import { PLAYER_CAPSULE_RADIUS } from '../physics/PhysicsWorld.ts';
import { DoorSystem, type DoorPhysicsBridge, type DoorStateInfo } from './DoorSystem.ts';

function makeFiveDoorsConfig(): GameConfig {
  return {
    ...createDefaultGameConfig(),
    openingOverrides: {
      plan_42: { label: "Porte d'entrée", hingeSide: 'right', swingSign: 1, openAngleDeg: 95, kind: 'swing', defaultOpen: false },
      item_103: { label: 'Portail fer noir', hingeSide: 'center', swingSign: -1, openAngleDeg: 95, kind: 'double_swing', defaultOpen: false },
    },
    interiorDoors: [
      { id: 'door_wc', label: 'Porte WC', x: 3.725, y: 0, z: -8.21, w: 0.75, h: 2.04, d: 0.12, rotY: 0, hingeSide: 'right', swingSign: -1, openAngleDeg: 95, color: 'ceramicWhite' },
      { id: 'door_sdb', label: 'Porte SDB', x: 4.87, y: 0, z: -10.175, w: 0.85, h: 2.04, d: 0.10, rotY: 90, hingeSide: 'left', swingSign: -1, openAngleDeg: 95, color: 'ceramicWhite' },
      { id: 'door_ch_parentale', label: 'Porte Ch. Parentale', x: 4.87, y: 0, z: -12.025, w: 0.95, h: 2.04, d: 0.10, rotY: 90, hingeSide: 'left', swingSign: -1, openAngleDeg: 95, color: 'ceramicWhite' },
      { id: 'door_ch_fille_1', label: 'Porte Ch. fille 1', x: 5.97, y: 0, z: -7.55, w: 0.80, h: 2.04, d: 0.10, rotY: 90, hingeSide: 'left', openAngleDeg: 95, color: 'ceramicWhite' },
      { id: 'door_ch_fille_2', label: 'Porte Ch. fille 2', x: 5.97, y: 0, z: -12.05, w: 0.80, h: 2.04, d: 0.10, rotY: 90, hingeSide: 'left', openAngleDeg: 95, color: 'ceramicWhite' },
    ],
  };
}

function getPivotWorldEndpoints(pivot: THREE.Object3D): { hinge: THREE.Vector3; freeEnd: THREE.Vector3 } {
  pivot.parent?.updateMatrixWorld(true);
  pivot.updateMatrixWorld(true);
  const hinge = new THREE.Vector3(0, 0, 0).applyMatrix4(pivot.matrixWorld);
  const localBox = new THREE.Box3();
  pivot.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.computeBoundingBox();
      if (obj.geometry.boundingBox) {
        const mb = obj.geometry.boundingBox.clone();
        mb.translate(obj.position);
        localBox.union(mb);
      }
    }
  });
  const localTipX = Math.abs(localBox.max.x) >= Math.abs(localBox.min.x) ? localBox.max.x : localBox.min.x;
  const freeEnd = new THREE.Vector3(localTipX, 1.0, 0).applyMatrix4(pivot.matrixWorld);
  return { hinge, freeEnd };
}

function getLeafWorldEndpoints(doorGroup: THREE.Object3D, pivotIndex = 0): { hinge: THREE.Vector3; freeEnd: THREE.Vector3 } {
  const pivots = doorGroup.children.filter((c) => c instanceof THREE.Group);
  const pivot = pivots[pivotIndex];
  if (!pivot) {
    throw new Error(`Missing pivot ${pivotIndex} on ${doorGroup.name}`);
  }
  return getPivotWorldEndpoints(pivot);
}

function makeHouseTestPlan(): PlanMaison {
  return {
    schemaVersion: 1,
    metadata: {
      name: 'Maison Test Lot 1B',
      updatedAt: '2026-12-26T18:00:00.000Z',
      unit: 'm',
      gridStep: 0.5,
    },
    structure: {
      ground: { centerX: 5, centerZ: -7, y: -0.53, size: 105, color: '#cbd5c0' },
      grid: { minX: 0, maxX: 10, minZ: -16, maxZ: 2, step: 0.5, y: 0.015 },
      slabs: [
        { id: 'slab_floor', x1: 0, x2: 10, y1: -0.5, y2: 0, z1: -15.5, z2: 0, material: 'floorTile', group: 'static' },
        { id: 'slab_ceiling', x1: 0, x2: 10, y1: 2.5, y2: 2.6, z1: -15.5, z2: 0, material: 'ceiling', group: 'ceiling' },
      ],
      pendantLights: [],
    },
    rooms: [
      { id: 'r1', label: 'Salon', x: 5, y: 1.4, z: -3, isRear: false, bounds: { x1: 0, x2: 10, z1: -6, z2: 0, floorY: 0 } },
    ],
    cameraPresets: [{ id: 'p1', label: 'Vue', pos: [5, 8, 8], target: [5, 0, -5] }],
    items: [
      { id: 'front_1', layer: 'plan', type: 'front_door_unit', name: 'Porte entrée', zone: 'Entrée', x: 2.0, y: 0, z: 0.0, rotY: 0, w: 1.0, h: 2.1, d: 0.25, color: 'darkWood', locked: false, isRear: false },
      { id: 'bay_1', layer: 'plan', type: 'french_door', name: 'Baie terrasse', zone: 'Salon', x: 6.0, y: 0, z: 0.0, rotY: 0, w: 2.0, h: 2.15, d: 0.25, color: 'wallExt', locked: false, isRear: false },
      { id: 'gate_1', layer: 'furniture', type: 'portail_fer_noir', name: 'Portail', zone: 'Parking', x: 1.5, y: 0, z: 4.0, rotY: 0, w: 3.2, h: 1.75, d: 0.1, color: 'blackMetal', locked: false, isRear: false },
    ],
  };
}

describe('playableBounds and ceiling colliders', () => {
  it('computes strict bounds from real plan elements and ignores 105m outerGround', () => {
    const plan = makeHouseTestPlan();
    const bounds = computePlayableBounds(plan);

    expect(bounds.minX).toBeGreaterThan(-1);
    expect(bounds.maxX).toBeLessThan(11);
    expect(bounds.minZ).toBeCloseTo(-15.5, 2);
    // Includes the gate at z = 4.0 (depth 0.1 -> maxZ = 4.05)
    expect(bounds.maxZ).toBeCloseTo(4.05, 2);
  });

  it('includes ceiling slabs among collidable slabs', () => {
    const plan = makeHouseTestPlan();
    const slabs = getCollidableSlabs(plan);
    expect(slabs.some((s) => s.group === 'ceiling')).toBe(true);
    expect(slabs).toHaveLength(2);
  });
});

describe('DoorSystem', () => {
  it('does not inject the 5 game interior doors on demoPlan, but injects all 5 on real plan', () => {
    const config = makeFiveDoorsConfig();
    const demo = createDemoPlan();
    const demoRoot = new THREE.Group();
    const demoSystem = new DoorSystem(demoRoot, null, demo, config, true, computePlayableBounds(demo));
    expect(demoSystem.getDoorStates().some((d) => d.id === 'door_wc')).toBe(false);
    demoSystem.dispose();

    const realPlan = makeHouseTestPlan();
    const realRoot = new THREE.Group();
    const realSystem = new DoorSystem(realRoot, null, realPlan, config, false, computePlayableBounds(realPlan));
    const ids = realSystem.getDoorStates().map((d) => d.id);
    expect(ids).toContain('door_wc');
    expect(ids).toContain('door_sdb');
    expect(ids).toContain('door_ch_parentale');
    expect(ids).toContain('door_ch_fille_1');
    expect(ids).toContain('door_ch_fille_2');
    realSystem.dispose();
  });

  it('animates a swing door and updates zombie blocking state + listener', () => {
    const plan = makeHouseTestPlan();
    const root = new THREE.Group();
    const system = new DoorSystem(root, null, plan, makeFiveDoorsConfig(), false, computePlayableBounds(plan));
    const listener = vi.fn<(state: DoorStateInfo) => void>();
    system.onDoorStateChange(listener);

    // Closed initially: front_1 at (2.0, 0.0) blocks
    expect(system.isBlockingAt(2.0, 0.0)).toBe(true);

    const toggled = system.toggleDoor('front_1');
    expect(toggled?.isOpen).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    // Advance animation to fully open
    system.update(0.1);
    system.update(0.1);
    system.update(0.1);
    system.update(0.1);
    expect(system.isBlockingAt(2.0, 0.0)).toBe(false);
    const openState = system.getDoorStates().find((d) => d.id === 'front_1');
    expect(openState?.progress).toBe(1);

    // Close again
    system.toggleDoor('front_1');
    system.update(0.1);
    system.update(0.1);
    system.update(0.1);
    system.update(0.1);
    expect(system.isBlockingAt(2.0, 0.0)).toBe(true);

    system.dispose();
  });

  it('keeps fixed glass half blocking while opening the sliding half of a french_door', () => {
    const plan = makeHouseTestPlan();
    const root = new THREE.Group();
    const system = new DoorSystem(root, null, plan, makeFiveDoorsConfig(), false, computePlayableBounds(plan));

    // Bay centered at (6.0, 0.0), width 2.0 -> left half x=5.5 (fixed), right half x=6.5 (mobile)
    expect(system.isBlockingAt(5.5, 0.0)).toBe(true);
    expect(system.isBlockingAt(6.5, 0.0)).toBe(true);

    system.toggleDoor('bay_1');
    for (let i = 0; i < 6; i++) {
      system.update(0.1);
    }

    // Fixed glass pane stays blocking; mobile sliding side is now clear
    expect(system.isBlockingAt(5.5, 0.0)).toBe(true);
    expect(system.isBlockingAt(6.5, 0.0)).toBe(false);

    system.dispose();
  });

  it('uses 0.20 m player capsule radius for comfortable passage through narrow doors', () => {
    expect(PLAYER_CAPSULE_RADIUS).toBe(0.20);
  });

  it('keeps porte_placard_double (plan_69) static and non-interactive in DoorSystem', () => {
    const plan = makeHouseTestPlan();
    plan.items.push({
      id: 'plan_69',
      layer: 'plan',
      type: 'porte_placard_double',
      name: 'Placard double',
      zone: 'Couloir',
      x: 4.0,
      y: 0,
      z: -10.0,
      rotY: 0,
      w: 1.2,
      h: 2.1,
      d: 0.08,
      color: 'ceramicWhite',
      locked: false,
      isRear: false,
    });
    const root = new THREE.Group();
    const system = new DoorSystem(root, null, plan, makeFiveDoorsConfig(), false, computePlayableBounds(plan));
    expect(system.getDoorStates().some((d) => d.id === 'plan_69')).toBe(false);
    expect(system.toggleDoor('plan_69')).toBeNull();
    system.dispose();
  });

  it('slides a 1.20 m french_door leaf by >= 90% of half-width leaving >= 0.50 m clear', () => {
    const plan = makeHouseTestPlan();
    plan.items.push({
      id: 'bay_120',
      layer: 'plan',
      type: 'french_door',
      name: 'Porte-fenêtre 1.20m',
      zone: 'Salon',
      x: 8.0,
      y: 0,
      z: -1.0,
      rotY: 0,
      w: 1.2,
      h: 2.15,
      d: 0.22,
      color: 'wallExt',
      locked: false,
      isRear: false,
    });
    const root = new THREE.Group();
    const system = new DoorSystem(root, null, plan, makeFiveDoorsConfig(), false, computePlayableBounds(plan));
    const doorGroup = root.getObjectByName('door_bay_120');
    expect(doorGroup).toBeDefined();
    const leafGroups = doorGroup!.children.filter((c) => c instanceof THREE.Group);
    expect(leafGroups).toHaveLength(2);
    const slidingLeaf = leafGroups[1]!;
    const closedX = slidingLeaf.position.x;

    system.toggleDoor('bay_120');
    for (let i = 0; i < 6; i++) {
      system.update(0.1);
    }
    const openX = slidingLeaf.position.x;
    const travel = Math.abs(closedX - openX);
    expect(travel).toBeGreaterThanOrEqual(0.6 * 0.9); // >= 90% of half-width (0.54 m)

    const localBox = new THREE.Box3();
    slidingLeaf.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.computeBoundingBox();
        if (obj.geometry.boundingBox) {
          const mb = obj.geometry.boundingBox.clone();
          mb.translate(obj.position);
          localBox.union(mb);
        }
      }
    });
    const slidingRightEdge = openX + localBox.max.x;
    const rightStileInnerEdge = 0.6 - 0.04; // half-width 0.6 - slim stile 0.04
    const clearPassage = rightStileInnerEdge - slidingRightEdge;
    expect(clearPassage).toBeGreaterThanOrEqual(0.50);

    system.dispose();
  });

  it('opens the 5 Lot 1B-fix doors with the exact world hinge side and swing direction', () => {
    const plan = makeHouseTestPlan();
    plan.items.push(
      { id: 'plan_42', layer: 'plan', type: 'front_door_unit', name: "Porte d'entrée", zone: 'Entrée', x: 2.175, y: 0, z: -7.375, rotY: 90, w: 0.95, h: 2.1, d: 0.25, color: 'darkWood', locked: false, isRear: false },
      { id: 'item_103', layer: 'furniture', type: 'portail_fer_noir', name: 'Portail fer noir', zone: 'Parking', x: -0.7, y: -0.48, z: -8.45, rotY: 0, w: 3.2, h: 1.75, d: 0.1, color: 'blackMetal', locked: false, isRear: false }
    );
    const root = new THREE.Group();
    const system = new DoorSystem(root, null, plan, makeFiveDoorsConfig(), false, computePlayableBounds(plan));

    const targetIds = ['door_wc', 'door_sdb', 'door_ch_parentale', 'plan_42', 'item_103'];
    for (const id of targetIds) {
      expect(system.toggleDoor(id)?.isOpen).toBe(true);
    }
    for (let i = 0; i < 6; i++) {
      system.update(0.1);
    }

    // 1. door_wc (pos 3.725, 0, -8.21, rotY=0): hinge at +X, leaf swings to -Z
    const wc = getLeafWorldEndpoints(root.getObjectByName('door_door_wc')!);
    expect(wc.hinge.x).toBeGreaterThan(3.725);
    expect(wc.freeEnd.z).toBeLessThan(-8.21 - 0.5);

    // 2. door_sdb (pos 4.87, 0, -10.175, rotY=90): hinge at +Z, leaf swings to -X
    const sdb = getLeafWorldEndpoints(root.getObjectByName('door_door_sdb')!);
    expect(sdb.hinge.z).toBeGreaterThan(-10.175);
    expect(sdb.freeEnd.x).toBeLessThan(4.87 - 0.5);

    // 3. door_ch_parentale (pos 4.87, 0, -12.025, rotY=90): hinge at +Z, leaf swings to -X
    const chp = getLeafWorldEndpoints(root.getObjectByName('door_door_ch_parentale')!);
    expect(chp.hinge.z).toBeGreaterThan(-12.025);
    expect(chp.freeEnd.x).toBeLessThan(4.87 - 0.5);

    // 4. plan_42 front door (pos 2.175, 0, -7.375, rotY=90): hinge at -Z, leaf swings to +X
    const front = getLeafWorldEndpoints(root.getObjectByName('door_plan_42')!);
    expect(front.hinge.z).toBeLessThan(-7.375);
    expect(front.freeEnd.x).toBeGreaterThan(2.175 + 0.5);

    // 5. item_103 iron gate (pos -0.7, -0.48, -8.45, rotY=0): exactly 2 mobile leaves swing to -Z
    const gateGroup = root.getObjectByName('door_item_103')!;
    const leftLeaf = getPivotWorldEndpoints(gateGroup.getObjectByName('gate_leaf_left')!);
    const rightLeaf = getPivotWorldEndpoints(gateGroup.getObjectByName('gate_leaf_right')!);
    expect(leftLeaf.freeEnd.z).toBeLessThan(-8.45 - 0.5);
    expect(rightLeaf.freeEnd.z).toBeLessThan(-8.45 - 0.5);
    // Both mobile leaves park cleanly along -Z without clipping past their outer hinges
    expect(leftLeaf.freeEnd.x).toBeGreaterThanOrEqual(leftLeaf.hinge.x - 0.01);
    expect(rightLeaf.freeEnd.x).toBeLessThanOrEqual(rightLeaf.hinge.x + 0.01);

    system.dispose();
  });

  it('reuses real 2-leaf portail_fer_noir geometry, keeps right section strictly static, and leaves center clear when open', () => {
    const plan = makeHouseTestPlan();
    plan.items.push({
      id: 'item_103',
      layer: 'furniture',
      type: 'portail_fer_noir',
      name: 'Portail fer noir',
      zone: 'Parking',
      x: -0.7,
      y: -0.48,
      z: -8.45,
      rotY: 0,
      w: 5.4,
      h: 1.75,
      d: 0.1,
      color: 'blackMetal',
      locked: false,
      isRear: false,
    });

    let nextKinematicId = 1;
    const addStaticDoorBox = vi.fn<DoorPhysicsBridge['addStaticDoorBox']>(() => ({ kind: 'static' } as never));
    const addKinematicDoorBox = vi.fn<DoorPhysicsBridge['addKinematicDoorBox']>(() => ({ kind: 'kinematic', id: nextKinematicId++ } as never));
    const updateKinematicBox = vi.fn<DoorPhysicsBridge['updateKinematicBox']>();
    const clearDoorColliders = vi.fn<DoorPhysicsBridge['clearDoorColliders']>();
    const physicsMock: DoorPhysicsBridge = {
      addStaticDoorBox,
      addKinematicDoorBox,
      updateKinematicBox,
      clearDoorColliders,
    };

    const root = new THREE.Group();
    const system = new DoorSystem(root, physicsMock, plan, makeFiveDoorsConfig(), false, computePlayableBounds(plan));
    const gateGroup = root.getObjectByName('door_item_103')!;
    const staticFixed = gateGroup.getObjectByName('gate_static_fixed')!;
    expect(staticFixed).toBeDefined();

    const mobileLeaves = gateGroup.children.filter(
      (c) => c instanceof THREE.Group && c.name.startsWith('gate_leaf_')
    );
    expect(mobileLeaves.map((l) => l.name)).toEqual(['gate_leaf_left', 'gate_leaf_right']);

    // Verify real catalog.ts wrought-iron geometries (curves/scrolls + spear finials)
    let hasTube = false;
    let hasOctahedron = false;
    gateGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        if (obj.geometry instanceof THREE.TubeGeometry) hasTube = true;
        if (obj.geometry instanceof THREE.OctahedronGeometry) hasOctahedron = true;
      }
    });
    expect(hasTube).toBe(true);
    expect(hasOctahedron).toBe(true);

    // Filter mock calls corresponding to item_103 (at z=-8.45)
    const gateStaticCalls = addStaticDoorBox.mock.calls.filter((c) => Math.abs(c[2] - (-8.45)) < 0.2);
    const gateKinematicCalls = addKinematicDoorBox.mock.calls.filter((c) => Math.abs(c[2] - (-8.45)) < 0.2);
    expect(gateStaticCalls).toHaveLength(3); // left post + right post + right fixed grille
    expect(gateKinematicCalls).toHaveLength(2); // 2 mobile leaves (left & right)

    // No static collider inside the central driveway opening
    const openingMinX = -0.7 - 5.4 / 2 + 0.2;
    const openingMaxX = -0.7 + 5.4 * 0.31 - 0.2;
    for (const call of gateStaticCalls) {
      const cx = call[0];
      expect(cx > openingMinX && cx < openingMaxX).toBe(false);
    }

    const gateKinematicHandles = addKinematicDoorBox.mock.results
      .filter((_res, idx) => Math.abs(addKinematicDoorBox.mock.calls[idx]![2] - (-8.45)) < 0.2)
      .map((res) => res.value);

    gateGroup.updateMatrixWorld(true);
    const staticPosBefore = staticFixed.position.clone();
    const staticRotBefore = staticFixed.rotation.clone();
    const staticBoxBefore = new THREE.Box3().setFromObject(staticFixed);

    // Right fixed section localX starts at -w/2 + w*0.36 + w*0.45 = 1.674 -> world X = 0.974
    const fixedWorldX = -0.7 + 1.9;
    const centerOpenWorldX = -0.7 + 0.2;
    const formerMiddlePostWorldX = -0.7 - 5.4 * 0.5 + 5.4 * 0.36;
    expect(system.isBlockingAt(fixedWorldX, -8.45)).toBe(true);
    expect(system.isBlockingAt(centerOpenWorldX, -8.45)).toBe(true);
    expect(system.isBlockingAt(formerMiddlePostWorldX, -8.45)).toBe(true);

    expect(system.toggleDoor('item_103')?.isOpen).toBe(true);
    for (let i = 0; i < 6; i++) {
      system.update(0.1);
    }

    // Static group (left/right posts + right grille) never moves
    gateGroup.updateMatrixWorld(true);
    expect(staticFixed.position.equals(staticPosBefore)).toBe(true);
    expect(staticFixed.rotation.equals(staticRotBefore)).toBe(true);
    const staticBoxAfter = new THREE.Box3().setFromObject(staticFixed);
    expect(staticBoxAfter.min.distanceTo(staticBoxBefore.min)).toBeLessThan(1e-6);
    expect(staticBoxAfter.max.distanceTo(staticBoxBefore.max)).toBeLessThan(1e-6);

    // Fixed right grille remains blocking even when gate is open; entire central passage is clear
    expect(system.isBlockingAt(fixedWorldX, -8.45)).toBe(true);
    expect(system.isBlockingAt(centerOpenWorldX, -8.45)).toBe(false);
    expect(system.isBlockingAt(formerMiddlePostWorldX, -8.45)).toBe(false);

    // Both mobile leaves swing toward -Z and align cleanly along their hinges
    const leftLeaf = getPivotWorldEndpoints(gateGroup.getObjectByName('gate_leaf_left')!);
    const rightLeaf = getPivotWorldEndpoints(gateGroup.getObjectByName('gate_leaf_right')!);
    expect(leftLeaf.freeEnd.z).toBeLessThan(-8.45 - 0.8);
    expect(rightLeaf.freeEnd.z).toBeLessThan(-8.45 - 0.8);
    expect(leftLeaf.freeEnd.x).toBeGreaterThanOrEqual(leftLeaf.hinge.x - 0.01);
    expect(rightLeaf.freeEnd.x).toBeLessThanOrEqual(rightLeaf.hinge.x + 0.01);

    // Both kinematic colliders moved away from z = -8.45 toward -Z
    for (const handle of gateKinematicHandles) {
      const updates = updateKinematicBox.mock.calls.filter((c) => c[0] === handle);
      expect(updates.length).toBeGreaterThan(0);
      const latestPos = updates[updates.length - 1]![1];
      expect(latestPos.z).toBeLessThan(-8.45 - 0.5);
    }

    system.dispose();
  });

  it('resetAllDoors closes all openings immediately, resets poses, syncs colliders, and notifies listeners', () => {
    const plan = makeHouseTestPlan();
    const updateKinematicBox = vi.fn<DoorPhysicsBridge['updateKinematicBox']>();
    const physicsMock: DoorPhysicsBridge = {
      addStaticDoorBox: vi.fn(() => ({ kind: 'static' } as never)),
      addKinematicDoorBox: vi.fn((_x, _y, _z) => ({ kind: 'kinematic', id: Math.random() } as never)),
      updateKinematicBox,
      clearDoorColliders: vi.fn(),
    };

    const root = new THREE.Group();
    const system = new DoorSystem(root, physicsMock, plan, makeFiveDoorsConfig(), false, computePlayableBounds(plan));
    const listener = vi.fn<(state: DoorStateInfo) => void>();
    system.onDoorStateChange(listener);

    // Open every door (front door, sliding bay, iron gate, and 5 interior doors)
    for (const d of system.getDoorStates()) {
      system.toggleDoor(d.id);
    }
    for (let i = 0; i < 6; i++) {
      system.update(0.1);
    }
    expect(system.getDoorStates().every((d) => d.isOpen && d.progress === 1)).toBe(true);

    listener.mockClear();
    updateKinematicBox.mockClear();

    system.resetAllDoors();

    for (const d of system.getDoorStates()) {
      expect(d.isOpen).toBe(false);
      expect(d.progress).toBe(0);
      expect(d.isBlocking).toBe(true);
    }
    expect(system.isBlockingAt(2.0, 0.0)).toBe(true);
    expect(system.isBlockingAt(6.5, 0.0)).toBe(true);
    expect(listener).toHaveBeenCalledTimes(system.getDoorCount());
    expect(updateKinematicBox).toHaveBeenCalled();

    system.dispose();
  });
});
