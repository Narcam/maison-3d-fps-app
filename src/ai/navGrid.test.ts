// =========================================================================
// Targeted tests for Lot 2A: NavGrid 2.5D, spawn sampling, closed-door A*,
// and PlayerHealth (100 PV fixed, defeat at 0 PV).
// =========================================================================
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { PlanMaison } from '../contracts/planSchema.ts';
import { createDefaultGameConfig } from '../contracts/gameConfigSchema.ts';
import { computePlayableBounds } from '../physics/colliderFilter.ts';
import { DoorSystem } from '../world/DoorSystem.ts';
import { NavGrid, SALON_EXCLUSION_KEYWORDS } from './NavGrid.ts';
import { PlayerHealth, PLAYER_MAX_HP } from './PlayerHealth.ts';

function createHouseWithPoolAndDoorPlan(): PlanMaison {
  return {
    schemaVersion: 1,
    metadata: {
      name: 'Maison Test Lot 2A',
      updatedAt: '2026-12-26T12:00:00.000Z',
      unit: 'm',
      gridStep: 0.5,
    },
    structure: {
      ground: {
        centerX: 0,
        centerZ: 0,
        y: -0.05,
        size: 60,
        color: '#cbd5c0',
      },
      grid: {
        minX: -12,
        maxX: 12,
        minZ: -12,
        maxZ: 12,
        step: 0.5,
        y: 0.01,
      },
      slabs: [
        {
          id: 'slab_house_left',
          x1: -8,
          x2: 0,
          y1: -0.2,
          y2: 0,
          z1: -6,
          z2: 2,
          material: 'floorTile',
          group: 'static',
        },
        {
          id: 'slab_house_right',
          x1: 0,
          x2: 8,
          y1: -0.2,
          y2: 0,
          z1: -6,
          z2: 2,
          material: 'floorParquet',
          group: 'static',
        },
        {
          id: 'slab_garden',
          x1: -10,
          x2: 10,
          y1: -0.2,
          y2: -0.05,
          z1: 2,
          z2: 10,
          material: 'gardenLawn',
          group: 'terrace',
        },
        {
          id: 'slab_ceiling',
          x1: -8,
          x2: 8,
          y1: 2.5,
          y2: 2.58,
          z1: -6,
          z2: 2,
          material: 'ceiling',
          group: 'ceiling',
        },
      ],
      pendantLights: [],
    },
    rooms: [
      {
        id: 'room_left',
        label: 'Salon',
        x: -4,
        y: 1.4,
        z: -2,
        isRear: false,
        bounds: { x1: -8, x2: 0, z1: -6, z2: 2, floorY: 0 },
      },
      {
        id: 'room_right',
        label: 'Chambre',
        x: 4,
        y: 1.4,
        z: -2,
        isRear: false,
        bounds: { x1: 0, x2: 8, z1: -6, z2: 2, floorY: 0 },
      },
      {
        id: 'room_garden',
        label: 'Jardin',
        x: 0,
        y: 1.2,
        z: 6,
        isRear: false,
        bounds: { x1: -10, x2: 10, z1: 2, z2: 10, floorY: -0.05 },
      },
    ],
    cameraPresets: [
      { id: 'global', label: 'Global', pos: [0, 12, 16], target: [0, 0, 0] },
    ],
    items: [
      // Dividing wall between room_left (x < 0) and room_right (x > 0), with a gap at z in [-2.6, -1.4]
      {
        id: 'wall_div_north',
        layer: 'plan',
        type: 'wall_int',
        name: 'Cloison Nord',
        zone: 'Salon',
        x: 0,
        y: 0,
        z: -4.3,
        rotY: 90,
        w: 3.4,
        h: 2.5,
        d: 0.14,
        color: 'wallInt',
        locked: false,
        isRear: false,
      },
      {
        id: 'wall_div_south',
        layer: 'plan',
        type: 'wall_int',
        name: 'Cloison Sud',
        zone: 'Salon',
        x: 0,
        y: 0,
        z: 0.3,
        rotY: 90,
        w: 3.4,
        h: 2.5,
        d: 0.14,
        color: 'wallInt',
        locked: false,
        isRear: false,
      },
      // Interactive door closing the exact gap
      {
        id: 'door_mid',
        layer: 'plan',
        type: 'interior_door',
        name: 'Porte centrale',
        zone: 'Salon',
        x: 0,
        y: 0,
        z: -2.0,
        rotY: 90,
        w: 1.2,
        h: 2.1,
        d: 0.14,
        color: 'ceramicWhite',
        locked: false,
        isRear: false,
      },
      // Solid exterior south wall separating house from garden
      {
        id: 'wall_south_house',
        layer: 'plan',
        type: 'wall_ext',
        name: 'Façade Sud',
        zone: 'Salon',
        x: 0,
        y: 0,
        z: 2.0,
        rotY: 0,
        w: 16,
        h: 2.5,
        d: 0.2,
        color: 'wallExt',
        locked: false,
        isRear: false,
      },
      {
        id: 'wall_west_house',
        layer: 'plan',
        type: 'wall_ext',
        name: 'Façade Ouest',
        zone: 'Salon',
        x: -8.0,
        y: 0,
        z: -2.0,
        rotY: 90,
        w: 8.2,
        h: 2.5,
        d: 0.2,
        color: 'wallExt',
        locked: false,
        isRear: false,
      },
      {
        id: 'wall_east_house',
        layer: 'plan',
        type: 'wall_ext',
        name: 'Façade Est',
        zone: 'Chambre',
        x: 8.0,
        y: 0,
        z: -2.0,
        rotY: 90,
        w: 8.2,
        h: 2.5,
        d: 0.2,
        color: 'wallExt',
        locked: false,
        isRear: false,
      },
      // Swimming pool in the garden (must never receive spawn points)
      {
        id: 'pool_main',
        layer: 'plan',
        type: 'piscine',
        name: 'Piscine',
        zone: 'Jardin',
        x: 0,
        y: -0.05,
        z: 6.5,
        rotY: 0,
        w: 6.0,
        h: 1.4,
        d: 3.5,
        color: 'poolWater',
        locked: false,
        isRear: false,
      },
    ],
  };
}

function createSeededRng(seedStart: number): () => number {
  let seed = seedStart;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

describe('NavGrid & Lot 2A', () => {
  it('samples 10 balanced spawns strictly inside playableBounds, outside pool, and far from player', () => {
    const plan = createHouseWithPoolAndDoorPlan();
    const bounds = computePlayableBounds(plan);
    const parent = new THREE.Group();
    const doorSystem = new DoorSystem(parent, null, plan, createDefaultGameConfig(), true, bounds);
    const navGrid = new NavGrid(plan, bounds, doorSystem, { cellSize: 0.4 });

    const playerPos = { x: -4, z: -2 };
    const spawns = navGrid.sampleSpawnPoints(10, {
      playerPos,
      minPlayerDist: 5.5,
      minZombieDist: 2.0,
      preferBalancedInsideOutside: true,
      rng: createSeededRng(42),
    });

    expect(spawns).toHaveLength(10);

    let insideCount = 0;
    let outsideCount = 0;
    for (let i = 0; i < spawns.length; i++) {
      const sp = spawns[i];
      expect(sp.x).toBeGreaterThanOrEqual(bounds.minX);
      expect(sp.x).toBeLessThanOrEqual(bounds.maxX);
      expect(sp.z).toBeGreaterThanOrEqual(bounds.minZ);
      expect(sp.z).toBeLessThanOrEqual(bounds.maxZ);
      expect(navGrid.isInsidePool(sp.x, sp.z, 0)).toBe(false);
      expect(Math.hypot(sp.x - playerPos.x, sp.z - playerPos.z)).toBeGreaterThanOrEqual(5.5);
      if (sp.isInside) insideCount++;
      else outsideCount++;

      for (let j = i + 1; j < spawns.length; j++) {
        const other = spawns[j];
        expect(Math.hypot(sp.x - other.x, sp.z - other.z)).toBeGreaterThanOrEqual(2.0);
      }
    }

    expect(insideCount).toBe(5);
    expect(outsideCount).toBe(5);
    doorSystem.dispose();
  });

  it('excludes all 10 initial zombie spawns from the Salon room bounds', () => {
    const plan = createHouseWithPoolAndDoorPlan();
    const bounds = computePlayableBounds(plan);
    const parent = new THREE.Group();
    const doorSystem = new DoorSystem(parent, null, plan, createDefaultGameConfig(), true, bounds);
    const navGrid = new NavGrid(plan, bounds, doorSystem, { cellSize: 0.4 });

    const playerPos = { x: -4, z: -2 };
    for (const seed of [1, 7, 42, 99]) {
      const spawns = navGrid.sampleSpawnPoints(10, {
        playerPos,
        minPlayerDist: 5.5,
        minZombieDist: 2.0,
        preferBalancedInsideOutside: true,
        excludeRoomKeywords: SALON_EXCLUSION_KEYWORDS,
        rng: createSeededRng(seed),
      });

      expect(spawns).toHaveLength(10);
      for (const sp of spawns) {
        const insideSalon = sp.x >= -8 && sp.x <= 0 && sp.z >= -6 && sp.z <= 2;
        expect(insideSalon).toBe(false);
        expect(navGrid.isInsideExcludedRoom(sp.x, sp.z, SALON_EXCLUSION_KEYWORDS)).toBe(false);
        expect(navGrid.isInsidePool(sp.x, sp.z, 0)).toBe(false);
      }
    }

    doorSystem.dispose();
  });

  it('keeps minPlayerDist safety radius when plan has no Salon room', () => {
    const plan = createHouseWithPoolAndDoorPlan();
    plan.rooms[0] = {
      ...plan.rooms[0],
      label: 'Entrée',
    };
    const bounds = computePlayableBounds(plan);
    const parent = new THREE.Group();
    const doorSystem = new DoorSystem(parent, null, plan, createDefaultGameConfig(), true, bounds);
    const navGrid = new NavGrid(plan, bounds, doorSystem, { cellSize: 0.4 });

    const playerPos = { x: -4, z: -2 };
    const spawns = navGrid.sampleSpawnPoints(10, {
      playerPos,
      minPlayerDist: 5.5,
      minZombieDist: 2.0,
      preferBalancedInsideOutside: true,
      excludeRoomKeywords: SALON_EXCLUSION_KEYWORDS,
      rng: createSeededRng(17),
    });

    expect(spawns).toHaveLength(10);
    for (const sp of spawns) {
      expect(Math.hypot(sp.x - playerPos.x, sp.z - playerPos.z)).toBeGreaterThanOrEqual(5.5);
    }

    doorSystem.dispose();
  });

  it('blocks A* path when door is closed and opens it once door swings open', () => {
    const plan = createHouseWithPoolAndDoorPlan();
    const bounds = computePlayableBounds(plan);
    const parent = new THREE.Group();
    const doorSystem = new DoorSystem(parent, null, plan, createDefaultGameConfig(), true, bounds);
    const navGrid = new NavGrid(plan, bounds, doorSystem, { cellSize: 0.35 });

    const from = { x: -4.0, z: -2.0 };
    const to = { x: 4.0, z: -2.0 };

    // Initially closed -> blocked
    expect(navGrid.findPath(from, to)).toEqual([]);
    expect(navGrid.isBlockedByClosedDoor(from.x, from.z, to.x, to.z)).toBe(true);

    // Open the door and advance animation past the 0.7 blocking threshold
    let notifiedOpen = false;
    doorSystem.onDoorStateChange((st) => {
      if (st.id === 'door_mid' && !st.isBlocking) {
        notifiedOpen = true;
      }
    });
    doorSystem.toggleDoor('door_mid');
    for (let i = 0; i < 4; i++) {
      doorSystem.update(0.1);
    }
    navGrid.syncDoors();

    expect(notifiedOpen).toBe(true);
    const openPath = navGrid.findPath(from, to);
    expect(openPath.length).toBeGreaterThan(0);
    expect(navGrid.isBlockedByClosedDoor(from.x, from.z, to.x, to.z)).toBe(false);

    // Close the door again -> path must fail again
    doorSystem.toggleDoor('door_mid');
    for (let i = 0; i < 4; i++) {
      doorSystem.update(0.1);
    }
    navGrid.syncDoors();
    expect(navGrid.findPath(from, to)).toEqual([]);
    expect(navGrid.isBlockedByClosedDoor(from.x, from.z, to.x, to.z)).toBe(true);

    doorSystem.dispose();
  });

  it('manages PlayerHealth with 100 max HP, medkit heal capped at 100, and defeat at 0', () => {
    const health = new PlayerHealth();
    expect(health.hp).toBe(PLAYER_MAX_HP);
    expect(health.maxHp).toBe(100);
    expect(health.isDead).toBe(false);

    // Negative damage must be ignored
    const negDamage = health.applyDamage(-20);
    expect(negDamage.applied).toBe(0);
    expect(health.hp).toBe(100);

    // Healing at full HP does nothing
    expect(health.heal(20)).toEqual({ healed: 0, hp: 100 });

    const hit1 = health.applyDamage(15);
    expect(hit1).toEqual({ applied: 15, hp: 85, defeated: false });

    // Healing +20 caps at 100 PV
    expect(health.heal(20)).toEqual({ healed: 15, hp: 100 });

    const lethal = health.applyDamage(200);
    expect(lethal).toEqual({ applied: 100, hp: 0, defeated: true });
    expect(health.isDead).toBe(true);

    // Extra damage or healing while dead does nothing
    const afterDeath = health.applyDamage(15);
    expect(afterDeath).toEqual({ applied: 0, hp: 0, defeated: true });
    expect(health.heal(20)).toEqual({ healed: 0, hp: 0 });

    health.reset();
    expect(health.hp).toBe(100);
    expect(health.isDead).toBe(false);
  });

  it('marks window cells as non-walkable and combat-blocking while keeping blocksVision false', () => {
    const plan = createHouseWithPoolAndDoorPlan();
    plan.items.push({
      id: 'win_test',
      layer: 'plan',
      type: 'window_unit',
      name: 'Fenêtre test',
      zone: 'Salon',
      x: -3.0,
      y: 0.9,
      z: 2.0,
      rotY: 0,
      w: 1.8,
      h: 1.2,
      d: 0.2,
      color: 'whiteFrame',
      locked: false,
      isRear: false,
    });
    const bounds = computePlayableBounds(plan);
    const parent = new THREE.Group();
    const doorSystem = new DoorSystem(parent, null, plan, createDefaultGameConfig(), true, bounds);
    const navGrid = new NavGrid(plan, bounds, doorSystem, { cellSize: 0.35 });

    // Remove the overlapping exterior wall segment at x=-3 by testing a dedicated standalone window plan
    const windowOnlyPlan = createHouseWithPoolAndDoorPlan();
    windowOnlyPlan.items = windowOnlyPlan.items.filter((i) => i.id !== 'wall_south_house');
    windowOnlyPlan.items.push({
      id: 'win_only',
      layer: 'plan',
      type: 'window_unit',
      name: 'Fenêtre libre',
      zone: 'Salon',
      x: -3.0,
      y: 0.9,
      z: 2.0,
      rotY: 0,
      w: 1.8,
      h: 1.2,
      d: 0.2,
      color: 'whiteFrame',
      locked: false,
      isRear: false,
    });
    const winGrid = new NavGrid(windowOnlyPlan, bounds, doorSystem, { cellSize: 0.35 });
    const winCell = winGrid.getCellAtWorld(-3.0, 2.0);
    expect(winCell).not.toBeNull();
    expect(winCell?.baseWalkable).toBe(false);
    expect(winCell?.blocksSight).toBe(true);
    expect(winCell?.blocksVision).toBe(false);

    const wallCell = navGrid.getCellAtWorld(0.0, -4.3);
    expect(wallCell?.blocksVision).toBe(true);

    doorSystem.dispose();
  });
});
