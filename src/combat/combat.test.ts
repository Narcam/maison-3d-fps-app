// =========================================================================
// Targeted tests for Lot 2B:
// - Strict bilateral combat occlusion (zombie -> player across closed doors)
// - Player -> zombie hitscan & melee blocked by closed doors & windows
// - Zombie death at 0 PV (alive === false, corpse retained in list as dead)
// - Weapon pickup placement (inside house, >= 3 m spacing)
// - Top-10 high score sorting ascending by time with playerName & CD-02 Zod
// =========================================================================
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { PlanMaison } from '../contracts/planSchema.ts';
import {
  createDefaultGameConfig,
  parseGameConfig,
  type HighScoreEntry,
} from '../contracts/gameConfigSchema.ts';
import { computePlayableBounds } from '../physics/colliderFilter.ts';
import { DoorSystem } from '../world/DoorSystem.ts';
import { NavGrid } from '../ai/NavGrid.ts';
import {
  applyDamageToZombieRecord,
  canZombieAttackPlayer,
  type ZombieAiState,
} from '../ai/ZombieManager.ts';
import {
  hasClearCombatLine,
  rayIntersectVerticalCylinder,
  type CombatOcclusionQuery,
  type Vec3,
} from './LineOfSight.ts';
import {
  resolveOccludedHitscanShot,
  resolveOccludedMeleeStrike,
  type WeaponHitQuery,
  type ZombieCombatTarget,
} from './WeaponSystem.ts';
import { sampleWeaponPickupSpawns } from './WeaponPickups.ts';
import { HIGH_SCORE_LIMIT, recordHighScore } from '../data/scoreStore.ts';

function createCombatTestPlan(): PlanMaison {
  return {
    schemaVersion: 1,
    metadata: {
      name: 'Maison Combat Lot 2B',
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
          id: 'slab_house',
          x1: -8,
          x2: 8,
          y1: -0.2,
          y2: 0,
          z1: -6,
          z2: 2,
          material: 'floorTile',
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
        label: 'Cuisine',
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
      {
        id: 'wall_div_n',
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
        id: 'wall_div_s',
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
      {
        id: 'win_south',
        layer: 'plan',
        type: 'window_unit',
        name: 'Fenêtre Sud',
        zone: 'Salon',
        x: -4.0,
        y: 0.9,
        z: 2.0,
        rotY: 0,
        w: 1.8,
        h: 1.2,
        d: 0.2,
        color: 'whiteFrame',
        locked: false,
        isRear: false,
      },
      {
        id: 'french_bay',
        layer: 'plan',
        type: 'french_door',
        name: 'Baie vitrée',
        zone: 'Cuisine',
        x: 4.0,
        y: 0,
        z: 2.0,
        rotY: 0,
        w: 2.4,
        h: 2.15,
        d: 0.18,
        color: 'whiteFrame',
        locked: false,
        isRear: false,
      },
    ],
  };
}

function makeMockHitQuery(zombies: Array<ZombieCombatTarget & { hp: number; state: ZombieAiState; speed: number }>): WeaponHitQuery {
  return {
    getZombies: () => zombies,
    findHitscanZombie: (origin: Vec3, direction: Vec3, maxDistance: number) => {
      let best: { zombie: ZombieCombatTarget; distance: number; point: Vec3 } | null = null;
      for (const z of zombies) {
        if (!z.alive) continue;
        const limit = best ? best.distance : maxDistance;
        const hit = rayIntersectVerticalCylinder(
          origin,
          direction,
          limit,
          z.x,
          z.y,
          z.z,
          z.hitbox.radius,
          z.hitbox.height
        );
        if (hit && (!best || hit.distance < best.distance)) {
          best = { zombie: z, distance: hit.distance, point: hit.point };
        }
      }
      return best;
    },
    findMeleeZombies: (origin: Vec3, _direction: Vec3, range: number) => {
      return zombies
        .filter((z) => z.alive && Math.hypot(z.x - origin.x, z.z - origin.z) <= range + z.hitbox.radius)
        .map((z) => ({
          zombie: z,
          distance: Math.hypot(z.x - origin.x, z.z - origin.z),
          point: { x: z.x, y: z.y + z.hitbox.height * 0.6, z: z.z },
        }));
    },
    applyDamage: (zombieId: string, damage: number) => {
      const z = zombies.find((e) => e.id === zombieId);
      if (!z) return false;
      return applyDamageToZombieRecord(z, damage).applied;
    },
  };
}

function createSeededRng(seedStart: number): () => number {
  let seed = seedStart;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

describe('Lot 2B — Combat Occlusion, Weapons, Corpses & Scores', () => {
  it('blocks zombie -> player melee attacks across a closed door and allows them once opened', () => {
    const plan = createCombatTestPlan();
    const bounds = computePlayableBounds(plan);
    const parent = new THREE.Group();
    const doorSystem = new DoorSystem(parent, null, plan, createDefaultGameConfig(), true, bounds);
    const navGrid = new NavGrid(plan, bounds, doorSystem, { cellSize: 0.35 });

    const occlusion: CombatOcclusionQuery = {
      navGrid,
      doorSystem,
      obstacleRoots: [parent],
    };

    const zombie = {
      alive: true,
      x: -0.45,
      y: 0,
      z: -2.0,
      hitbox: { height: 1.72 },
    };
    const player = { x: 0.45, y: 0, z: -2.0 };

    // Door closed -> attack strictly blocked even though distance is only 0.90 m (< 1.25 m)
    expect(canZombieAttackPlayer(zombie, player, occlusion)).toBe(false);
    expect(
      hasClearCombatLine(
        { x: zombie.x, y: 1.15, z: zombie.z },
        { x: player.x, y: 1.15, z: player.z },
        occlusion
      )
    ).toBe(false);

    // Open the door and advance past blocking threshold
    doorSystem.toggleDoor('door_mid');
    for (let i = 0; i < 4; i++) {
      doorSystem.update(0.1);
    }
    navGrid.syncDoors();

    expect(canZombieAttackPlayer(zombie, player, occlusion)).toBe(true);

    // Dead zombie can never attack even with clear line
    expect(canZombieAttackPlayer({ ...zombie, alive: false }, player, occlusion)).toBe(false);

    doorSystem.dispose();
  });

  it('blocks player -> zombie shots and melee across a closed door or a window', () => {
    const plan = createCombatTestPlan();
    const bounds = computePlayableBounds(plan);
    const parent = new THREE.Group();
    const doorSystem = new DoorSystem(parent, null, plan, createDefaultGameConfig(), true, bounds);
    const navGrid = new NavGrid(plan, bounds, doorSystem, { cellSize: 0.35 });

    // Build a real Three.js mesh for the south window so 3D raycast tests it
    const windowMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1.8, 1.2, 0.2),
      new THREE.MeshBasicMaterial()
    );
    windowMesh.position.set(-4.0, 1.5, 2.0);
    windowMesh.userData['itemId'] = 'win_south';
    windowMesh.userData['itemType'] = 'window_unit';
    windowMesh.updateMatrixWorld(true);
    const obstacleRoot = new THREE.Group();
    obstacleRoot.add(windowMesh);
    obstacleRoot.add(parent);
    obstacleRoot.updateMatrixWorld(true);

    const occlusion: CombatOcclusionQuery = {
      navGrid,
      doorSystem,
      obstacleRoots: [obstacleRoot],
    };

    const zombieBehindDoor = {
      id: 'z_door',
      hp: 100,
      alive: true,
      state: 'idle' as ZombieAiState,
      x: 0.65,
      y: 0,
      z: -2.0,
      speed: 0,
      hitbox: { radius: 0.32, height: 1.72 },
    };
    const zombieBehindWindow = {
      id: 'z_win',
      hp: 100,
      alive: true,
      state: 'idle' as ZombieAiState,
      x: -4.0,
      y: 0,
      z: 3.5,
      speed: 0,
      hitbox: { radius: 0.32, height: 1.72 },
    };
    const zombieBehindFixedGlass = {
      id: 'z_bay',
      hp: 100,
      alive: true,
      state: 'idle' as ZombieAiState,
      x: 3.4,
      y: 0,
      z: 3.5,
      speed: 0,
      hitbox: { radius: 0.32, height: 1.72 },
    };

    const targets = makeMockHitQuery([zombieBehindDoor, zombieBehindWindow, zombieBehindFixedGlass]);

    // 1. Pistol shot through closed door -> blocked, 0 damage
    const doorShot = resolveOccludedHitscanShot(
      { x: -1.0, y: 1.2, z: -2.0 },
      { x: 1, y: 0, z: 0 },
      35,
      40,
      occlusion,
      targets
    );
    expect(doorShot.hitZombieId).toBeNull();
    expect(doorShot.blockedByObstacle).toBe(true);
    expect(zombieBehindDoor.hp).toBe(100);

    // 2. Knife melee through closed door -> blocked, 0 damage
    const knifeHits = resolveOccludedMeleeStrike(
      { x: -0.5, y: 1.2, z: -2.0 },
      { x: 1, y: 0, z: 0 },
      1.8,
      35,
      occlusion,
      targets
    );
    expect(knifeHits).toEqual([]);
    expect(zombieBehindDoor.hp).toBe(100);

    // 3. Pistol shot through window_unit -> blocked, 0 damage
    const windowShot = resolveOccludedHitscanShot(
      { x: -4.0, y: 1.4, z: 0.5 },
      { x: 0, y: 0, z: 1 },
      35,
      40,
      occlusion,
      targets
    );
    expect(windowShot.hitZombieId).toBeNull();
    expect(windowShot.blockedByObstacle).toBe(true);
    expect(zombieBehindWindow.hp).toBe(100);

    // 4. Pistol shot through fixed glass pane of french_door -> blocked even when bay is open
    doorSystem.toggleDoor('french_bay');
    for (let i = 0; i < 4; i++) {
      doorSystem.update(0.1);
    }
    navGrid.syncDoors();

    const fixedGlassShot = resolveOccludedHitscanShot(
      { x: 3.4, y: 1.2, z: 0.5 },
      { x: 0, y: 0, z: 1 },
      35,
      40,
      occlusion,
      targets
    );
    expect(fixedGlassShot.hitZombieId).toBeNull();
    expect(fixedGlassShot.blockedByObstacle).toBe(true);
    expect(zombieBehindFixedGlass.hp).toBe(100);

    // 5. Open door_mid -> shot now hits zombie cleanly!
    doorSystem.toggleDoor('door_mid');
    for (let i = 0; i < 4; i++) {
      doorSystem.update(0.1);
    }
    navGrid.syncDoors();

    const openShot = resolveOccludedHitscanShot(
      { x: -1.0, y: 1.2, z: -2.0 },
      { x: 1, y: 0, z: 0 },
      35,
      40,
      occlusion,
      targets
    );
    expect(openShot.hitZombieId).toBe('z_door');
    expect(openShot.blockedByObstacle).toBe(false);
    expect(zombieBehindDoor.hp).toBe(60);

    windowMesh.geometry.dispose();
    (windowMesh.material as THREE.Material).dispose();
    doorSystem.dispose();
  });

  it('kills a zombie at 0 HP, marks it dead, and preserves its corpse in the entity list', () => {
    const zombies: Array<ZombieCombatTarget & { hp: number; state: ZombieAiState; speed: number }> = [
      {
        id: 'z_1',
        hp: 100,
        alive: true,
        state: 'chase',
        x: 2,
        y: 0,
        z: 0,
        speed: 2.0,
        hitbox: { radius: 0.3, height: 1.72 },
      },
      {
        id: 'z_2',
        hp: 100,
        alive: true,
        state: 'wander',
        x: 5,
        y: 0,
        z: 0,
        speed: 0.7,
        hitbox: { radius: 0.3, height: 1.72 },
      },
    ];

    const hit1 = applyDamageToZombieRecord(zombies[0], 40);
    expect(hit1).toEqual({ applied: true, killed: false });
    expect(zombies[0].hp).toBe(60);
    expect(zombies[0].alive).toBe(true);

    const lethal = applyDamageToZombieRecord(zombies[0], 80);
    expect(lethal).toEqual({ applied: true, killed: true });
    expect(zombies[0].hp).toBe(0);
    expect(zombies[0].alive).toBe(false);
    expect(zombies[0].state).toBe('dead');
    expect(zombies[0].speed).toBe(0);

    // Corpse stays in the list
    expect(zombies).toHaveLength(2);
    expect(zombies.filter((z) => z.alive)).toHaveLength(1);

    // Extra damage on corpse is ignored
    const overkill = applyDamageToZombieRecord(zombies[0], 50);
    expect(overkill).toEqual({ applied: false, killed: false });
  });

  it('spawns pistol, shotgun and chainsaw strictly inside the house and spaced >= 3 m apart', () => {
    const plan = createCombatTestPlan();
    const bounds = computePlayableBounds(plan);
    const parent = new THREE.Group();
    const doorSystem = new DoorSystem(parent, null, plan, createDefaultGameConfig(), true, bounds);
    const navGrid = new NavGrid(plan, bounds, doorSystem, { cellSize: 0.4 });

    const pickups = sampleWeaponPickupSpawns(navGrid, { x: -4, z: -2 }, createSeededRng(7));
    expect(pickups.map((p) => p.weaponId)).toEqual(['pistol', 'shotgun', 'chainsaw']);

    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i];
      const cell = navGrid.getCellAtWorld(p.x, p.z);
      expect(cell).not.toBeNull();
      expect(cell?.isInside).toBe(true);
      expect(cell?.baseWalkable).toBe(true);
      for (let j = i + 1; j < pickups.length; j++) {
        const other = pickups[j];
        expect(Math.hypot(p.x - other.x, p.z - other.z)).toBeGreaterThanOrEqual(3.0);
      }
    }

    doorSystem.dispose();
  });

  it('sorts and keeps top 10 high scores ascending by time with playerName valid under CD-02', () => {
    let scores: HighScoreEntry[] = [];
    for (let i = 1; i <= 12; i++) {
      const res = recordHighScore(scores, {
        playerName: `Joueur_${i}`,
        timeMs: (200 - i * 10) * 1000,
        dateIso: `2026-12-26T18:${String(i).padStart(2, '0')}:00.000Z`,
        hpRemaining: 75,
        zombiesEliminated: 10,
      });
      scores = res.scores;
    }

    expect(scores).toHaveLength(HIGH_SCORE_LIMIT);
    expect(scores[0]?.playerName).toBe('Joueur_12');
    expect(scores[0]?.durationSec).toBe(80);

    for (let i = 1; i < scores.length; i++) {
      expect(scores[i].durationSec).toBeGreaterThanOrEqual(scores[i - 1].durationSec);
    }

    // New record check
    const recordAttempt = recordHighScore(scores, {
      playerName: 'Champion',
      timeMs: 42500,
      dateIso: '2026-12-26T19:00:00.000Z',
    });
    expect(recordAttempt.isNewRecord).toBe(true);
    expect(recordAttempt.rank).toBe(1);
    expect(recordAttempt.scores).toHaveLength(10);
    expect(recordAttempt.scores[0]?.playerName).toBe('Champion');
    expect(recordAttempt.scores[0]?.durationSec).toBe(42.5);

    // Must validate cleanly against CD-02 GameConfigSchema
    const cfg = createDefaultGameConfig();
    cfg.highScores = recordAttempt.scores;
    const parsed = parseGameConfig(cfg);
    expect(parsed.highScores).toHaveLength(10);
    expect(parsed.highScores[0]?.playerName).toBe('Champion');
  });
});
