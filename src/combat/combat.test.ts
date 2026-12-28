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
  canZombieSeePlayer,
  createZombieSpawnProfiles,
  ZOMBIE_HEAVY_COUNT,
  ZOMBIE_HEAVY_HP,
  ZOMBIE_LIGHT_COUNT,
  ZOMBIE_LIGHT_HP,
  type ZombieAiState,
} from '../ai/ZombieManager.ts';
import {
  PlayerHealth,
} from '../ai/PlayerHealth.ts';
import {
  classifyZombieSoundOcclusion,
  hasClearCombatLine,
  hasZombieVisualLineOfSight,
  rayIntersectVerticalCylinder,
  type CombatOcclusionQuery,
  type Vec3,
} from './LineOfSight.ts';
import {
  computeWeaponDamage,
  getNextUnlockedWeapon,
  HEADSHOT_MULTIPLIER,
  resolveOccludedHitscanShot,
  resolveOccludedMeleeStrike,
  resolveOccludedShotgunBlast,
  SHOTGUN_MAX_DAMAGE_PER_SHOT,
  SHOTGUN_PELLET_DAMAGE,
  TOUCH_AIM_ASSIST_MAX_ANGLE_DEG,
  WEAPON_SPECS,
  type WeaponHitQuery,
  type ZombieCombatTarget,
} from './WeaponSystem.ts';
import { sampleWeaponPickupSpawns } from './WeaponPickups.ts';
import {
  MEDKIT_COUNT,
  MEDKIT_HEAL_AMOUNT,
  MedkitPickup,
  sampleMedkitSpawns,
} from './MedkitPickup.ts';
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

describe('Lot 3-fix — Balancing (2/3 PV), Weapon Damage, 2 Medkits, Visual Sight & Occlusion', () => {
  it('spawns exactly 5 fast zombies (2 PV) and 5 slower zombies (3 PV, ~75% speed)', () => {
    const profiles = createZombieSpawnProfiles();
    expect(profiles).toHaveLength(10);

    const lights = profiles.filter((p) => p.tier === 'light');
    const heavies = profiles.filter((p) => p.tier === 'heavy');
    expect(lights).toHaveLength(ZOMBIE_LIGHT_COUNT);
    expect(heavies).toHaveLength(ZOMBIE_HEAVY_COUNT);
    expect(ZOMBIE_LIGHT_HP).toBe(2);
    expect(ZOMBIE_HEAVY_HP).toBe(3);

    for (const l of lights) {
      expect(l.maxHp).toBe(2);
    }
    for (const h of heavies) {
      expect(h.maxHp).toBe(3);
      const ratio = h.chaseSpeed / lights[0].chaseSpeed;
      expect(ratio).toBeGreaterThanOrEqual(0.72);
      expect(ratio).toBeLessThanOrEqual(0.78);
      expect(h.wanderSpeed).toBeLessThan(lights[0].wanderSpeed);
    }
  });

  it('applies uniform weapon damage (knife/pistol=1, shotgun=2 capped, chainsaw=2) with zero headshot bonus', () => {
    expect(HEADSHOT_MULTIPLIER).toBe(1);
    expect(WEAPON_SPECS.knife.damage).toBe(1);
    expect(WEAPON_SPECS.pistol.damage).toBe(1);
    expect(WEAPON_SPECS.shotgun.damage).toBe(2);
    expect(SHOTGUN_MAX_DAMAGE_PER_SHOT).toBe(2);
    expect(WEAPON_SPECS.chainsaw.damage).toBe(2);

    // Head === body for every weapon
    for (const weaponId of ['knife', 'pistol', 'shotgun', 'chainsaw'] as const) {
      expect(computeWeaponDamage(weaponId, true)).toBe(computeWeaponDamage(weaponId, false));
    }

    // Knife kills 2 PV in 2 hits and 3 PV in 3 hits
    const zLight = { hp: 2, alive: true, state: 'chase' as ZombieAiState, speed: 2 };
    expect(applyDamageToZombieRecord(zLight, computeWeaponDamage('knife', false))).toEqual({
      applied: true,
      killed: false,
    });
    expect(applyDamageToZombieRecord(zLight, computeWeaponDamage('knife', true))).toEqual({
      applied: true,
      killed: true,
    });

    // Shotgun blast with 7 pellets hitting the same zombie is strictly capped at 2 damage
    const plan = createCombatTestPlan();
    const bounds = computePlayableBounds(plan);
    const parent = new THREE.Group();
    const doorSystem = new DoorSystem(parent, null, plan, createDefaultGameConfig(), true, bounds);
    const navGrid = new NavGrid(plan, bounds, doorSystem, { cellSize: 0.35 });
    const occlusion: CombatOcclusionQuery = { navGrid, doorSystem, obstacleRoots: [] };

    const zHeavy = {
      id: 'z_heavy',
      hp: 3,
      alive: true,
      state: 'chase' as ZombieAiState,
      x: -3.0,
      y: 0,
      z: -2.0,
      speed: 1.54,
      hitbox: { radius: 0.35, height: 1.72 },
    };
    const targets = makeMockHitQuery([zHeavy]);
    const sevenDirs: Vec3[] = Array.from({ length: 7 }, () => ({ x: 1, y: 0, z: 0 }));
    const blast = resolveOccludedShotgunBlast(
      { x: -5.0, y: 1.2, z: -2.0 },
      sevenDirs,
      18,
      SHOTGUN_PELLET_DAMAGE,
      SHOTGUN_MAX_DAMAGE_PER_SHOT,
      occlusion,
      targets
    );
    expect(blast.hitZombieIds).toEqual(['z_heavy']);
    expect(blast.damageByZombie['z_heavy']).toBe(2);
    expect(zHeavy.hp).toBe(1);
    expect(zHeavy.alive).toBe(true);

    // Chainsaw deals 2 damage per tick (leaves 3 PV at 1 PV, then kills on 2nd tick)
    const zHeavy2 = { hp: 3, alive: true, state: 'chase' as ZombieAiState, speed: 1.54 };
    expect(applyDamageToZombieRecord(zHeavy2, computeWeaponDamage('chainsaw', false))).toEqual({
      applied: true,
      killed: false,
    });
    expect(zHeavy2.hp).toBe(1);
    expect(applyDamageToZombieRecord(zHeavy2, computeWeaponDamage('chainsaw', false))).toEqual({
      applied: true,
      killed: true,
    });

    doorSystem.dispose();
  });

  it('spawns 2 spaced interior medkits healing +20 PV capped at 100 and staying on ground at full HP', () => {
    const plan = createCombatTestPlan();
    const bounds = computePlayableBounds(plan);
    const parent = new THREE.Group();
    const doorSystem = new DoorSystem(parent, null, plan, createDefaultGameConfig(), true, bounds);
    const navGrid = new NavGrid(plan, bounds, doorSystem, { cellSize: 0.4 });
    const scene = new THREE.Scene();

    const weapons = sampleWeaponPickupSpawns(navGrid, { x: -4, z: -2 }, createSeededRng(11));
    const medkitSpawns = sampleMedkitSpawns(navGrid, { x: -4, z: -2 }, weapons, MEDKIT_COUNT, createSeededRng(17));
    expect(medkitSpawns).toHaveLength(2);
    for (const sp of medkitSpawns) {
      const cell = navGrid.getCellAtWorld(sp.x, sp.z);
      expect(cell?.isInside).toBe(true);
      expect(cell?.baseWalkable).toBe(true);
    }
    expect(
      Math.hypot(medkitSpawns[0].x - medkitSpawns[1].x, medkitSpawns[0].z - medkitSpawns[1].z)
    ).toBeGreaterThanOrEqual(0.8);

    const medkits = new MedkitPickup(scene, navGrid, { x: -4, z: -2 }, weapons, createSeededRng(17));
    expect(medkits.getTotalCount()).toBe(2);
    expect(medkits.getRemainingCount()).toBe(2);

    const [firstPos, secondPos] = medkits.getSpawnPoints();
    expect(firstPos).toBeDefined();
    expect(secondPos).toBeDefined();

    // At 100 PV, both medkits stay on the ground
    const health = new PlayerHealth(100);
    expect(medkits.updateAndCollect(0.016, firstPos, health.hp, health.maxHp, false)).toBeNull();
    expect(medkits.getRemainingCount()).toBe(2);

    // At 90 PV, first medkit is consumed and caps healing at 100 PV (+10 applied)
    health.applyDamage(10);
    const picked1 = medkits.updateAndCollect(0.016, firstPos, health.hp, health.maxHp, false);
    expect(picked1?.healAmount).toBe(MEDKIT_HEAL_AMOUNT);
    expect(medkits.getRemainingCount()).toBe(1);
    expect(medkits.isCollected()).toBe(false);
    expect(health.heal(picked1?.healAmount ?? 0)).toEqual({ healed: 10, hp: 100 });

    // At 60 PV, second medkit heals +20 PV (to 80)
    health.applyDamage(40);
    const picked2 = medkits.updateAndCollect(0.016, secondPos, health.hp, health.maxHp, false);
    expect(picked2?.healAmount).toBe(MEDKIT_HEAL_AMOUNT);
    expect(medkits.getRemainingCount()).toBe(0);
    expect(medkits.isCollected()).toBe(true);
    expect(health.heal(picked2?.healAmount ?? 0)).toEqual({ healed: 20, hp: 80 });

    medkits.dispose();
    doorSystem.dispose();
  });

  it('lets zombie vision pass through transparent windows while blocking on closed doors and walls', () => {
    const plan = createCombatTestPlan();
    const bounds = computePlayableBounds(plan);
    const parent = new THREE.Group();
    const doorSystem = new DoorSystem(parent, null, plan, createDefaultGameConfig(), true, bounds);
    const navGrid = new NavGrid(plan, bounds, doorSystem, { cellSize: 0.35 });

    const windowMesh = new THREE.Mesh(
      new THREE.BoxGeometry(1.8, 1.2, 0.2),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3 })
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

    const zBehindDoor = { alive: true, x: 0.8, y: 0, z: -2.0, hitbox: { height: 1.72 } };
    const zBehindWall = { alive: true, x: 0.8, y: 0, z: -4.2, hitbox: { height: 1.72 } };
    const zBehindWindow = { alive: true, x: -4.0, y: 0, z: 3.5, hitbox: { height: 1.72 } };

    // Closed door blocks vision even at very close range
    expect(canZombieSeePlayer(zBehindDoor, { x: -0.8, y: 0, z: -2.0 }, occlusion)).toBe(false);
    // Solid wall blocks vision
    expect(canZombieSeePlayer(zBehindWall, { x: -0.8, y: 0, z: -4.2 }, occlusion)).toBe(false);
    // Transparent window lets vision pass through...
    expect(canZombieSeePlayer(zBehindWindow, { x: -4.0, y: 0, z: 0.5 }, occlusion)).toBe(true);
    expect(
      hasZombieVisualLineOfSight(
        { x: -4.0, y: 1.5, z: 3.5 },
        { x: -4.0, y: 1.5, z: 0.5 },
        occlusion
      )
    ).toBe(true);
    // ...while combat damage remains strictly blocked by the window!
    expect(
      hasClearCombatLine(
        { x: -4.0, y: 1.5, z: 3.5 },
        { x: -4.0, y: 1.5, z: 0.5 },
        occlusion
      )
    ).toBe(false);

    // Opening the door restores vision
    doorSystem.toggleDoor('door_mid');
    for (let i = 0; i < 4; i++) {
      doorSystem.update(0.1);
    }
    navGrid.syncDoors();
    expect(canZombieSeePlayer(zBehindDoor, { x: -0.8, y: 0, z: -2.0 }, occlusion)).toBe(true);

    windowMesh.geometry.dispose();
    (windowMesh.material as THREE.Material).dispose();
    doorSystem.dispose();
  });

  it('occludes zombie groans behind walls/windows while keeping closed doors muffled & audible', () => {
    const plan = createCombatTestPlan();
    const bounds = computePlayableBounds(plan);
    const parent = new THREE.Group();
    const doorSystem = new DoorSystem(parent, null, plan, createDefaultGameConfig(), true, bounds);
    const navGrid = new NavGrid(plan, bounds, doorSystem, { cellSize: 0.35 });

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

    // Unobstructed inside same room -> clear
    expect(
      classifyZombieSoundOcclusion(
        { x: -4.0, y: 1.2, z: -3.5 },
        { x: -4.0, y: 1.2, z: -1.5 },
        occlusion
      )
    ).toBe('clear');

    // Behind closed door ONLY (no wall) -> muffled_door (audible)
    expect(
      classifyZombieSoundOcclusion(
        { x: 1.0, y: 1.2, z: -2.0 },
        { x: -1.0, y: 1.2, z: -2.0 },
        occlusion
      )
    ).toBe('muffled_door');

    // Behind solid partition wall -> blocked (silent)
    expect(
      classifyZombieSoundOcclusion(
        { x: 1.0, y: 1.2, z: -4.2 },
        { x: -1.0, y: 1.2, z: -4.2 },
        occlusion
      )
    ).toBe('blocked');

    // Behind window -> blocked (silent)
    expect(
      classifyZombieSoundOcclusion(
        { x: -4.0, y: 1.4, z: 3.5 },
        { x: -4.0, y: 1.4, z: 0.5 },
        occlusion
      )
    ).toBe('blocked');

    // Open the door -> groan becomes clear
    doorSystem.toggleDoor('door_mid');
    for (let i = 0; i < 4; i++) {
      doorSystem.update(0.1);
    }
    navGrid.syncDoors();
    expect(
      classifyZombieSoundOcclusion(
        { x: 1.0, y: 1.2, z: -2.0 },
        { x: -1.0, y: 1.2, z: -2.0 },
        occlusion
      )
    ).toBe('clear');

    windowMesh.geometry.dispose();
    (windowMesh.material as THREE.Material).dispose();
    doorSystem.dispose();
  });

  it('cycles mouse wheel strictly among unlocked weapons in both directions', () => {
    const onlyKnife = { knife: true, pistol: false, shotgun: false, chainsaw: false };
    expect(getNextUnlockedWeapon('knife', onlyKnife, 1)).toBe('knife');
    expect(getNextUnlockedWeapon('knife', onlyKnife, -1)).toBe('knife');

    const knifeAndChainsaw = { knife: true, pistol: false, shotgun: false, chainsaw: true };
    expect(getNextUnlockedWeapon('knife', knifeAndChainsaw, 1)).toBe('chainsaw');
    expect(getNextUnlockedWeapon('chainsaw', knifeAndChainsaw, 1)).toBe('knife');
    expect(getNextUnlockedWeapon('knife', knifeAndChainsaw, -1)).toBe('chainsaw');

    const threeUnlocked = { knife: true, pistol: true, shotgun: false, chainsaw: true };
    expect(getNextUnlockedWeapon('pistol', threeUnlocked, 1)).toBe('chainsaw');
    expect(getNextUnlockedWeapon('chainsaw', threeUnlocked, -1)).toBe('pistol');
  });

  it('applies soft touch aim-assist only when enabled and strictly respects occlusion (Lot M5)', () => {
    const plan = createCombatTestPlan();
    const bounds = computePlayableBounds(plan);
    const itemsRoot = new THREE.Group();
    const doorSystem = new DoorSystem(itemsRoot, null, plan, createDefaultGameConfig(), false, bounds);
    const navGrid = new NavGrid(plan, bounds, doorSystem, { cellSize: 0.35 });
    const occlusion: CombatOcclusionQuery = { navGrid, doorSystem, obstacleRoots: [itemsRoot] };

    // Zombie in open garden at distance 10 m, slightly off-axis by ~3.5 degrees (inside 5 deg cone).
    const zombieOpen: ZombieCombatTarget & { hp: number; state: ZombieAiState; speed: number } = {
      id: 'z_open',
      hp: 4,
      alive: true,
      state: 'chase',
      x: 5.0,
      y: 0,
      z: 6.0,
      speed: 0,
      hitbox: { radius: 0.32, height: 1.72 },
    };
    const origin: Vec3 = { x: -5.0, y: 1.0, z: 6.0 };
    const offAxisAngleRad = (3.5 * Math.PI) / 180;
    const offAxisDir: Vec3 = {
      x: Math.cos(offAxisAngleRad),
      y: 0,
      z: Math.sin(offAxisAngleRad),
    };

    expect(TOUCH_AIM_ASSIST_MAX_ANGLE_DEG).toBe(5);

    const openTargets = makeMockHitQuery([zombieOpen]);

    // 1. Desktop negative test: touchAimAssist: false -> same off-axis shot MISSES completely
    const desktopShot = resolveOccludedHitscanShot(
      origin,
      offAxisDir,
      35,
      WEAPON_SPECS.pistol.damage,
      occlusion,
      openTargets,
      { touchAimAssist: false }
    );
    expect(desktopShot.hitZombieId).toBeNull();
    expect(zombieOpen.hp).toBe(4);

    // 2. Mobile positive test: touchAimAssist: true -> hits unobstructed zombie with exact damage
    const mobileShot = resolveOccludedHitscanShot(
      origin,
      offAxisDir,
      35,
      WEAPON_SPECS.pistol.damage,
      occlusion,
      openTargets,
      { touchAimAssist: true }
    );
    expect(mobileShot.hitZombieId).toBe('z_open');
    expect(mobileShot.blockedByObstacle).toBe(false);
    expect(zombieOpen.hp).toBe(3);

    // 3. Occlusion negative test: zombie inside cone behind closed door -> NOT hit
    const zombieBehindDoor: ZombieCombatTarget & { hp: number; state: ZombieAiState; speed: number } = {
      id: 'z_occluded',
      hp: 4,
      alive: true,
      state: 'idle',
      x: 1.5,
      y: 0,
      z: -2.0,
      speed: 0,
      hitbox: { radius: 0.32, height: 1.72 },
    };
    const occludedTargets = makeMockHitQuery([zombieBehindDoor]);
    const occludedAimShot = resolveOccludedHitscanShot(
      { x: -1.0, y: 1.0, z: -2.0 },
      offAxisDir,
      35,
      WEAPON_SPECS.pistol.damage,
      occlusion,
      occludedTargets,
      { touchAimAssist: true }
    );
    expect(occludedAimShot.hitZombieId).toBeNull();
    expect(zombieBehindDoor.hp).toBe(4);

    doorSystem.dispose();
  });

  it('lets direct shots and touch aim-assist hit through open doors and open windows, while blocking closed ones, sill, and walls (Lot M7)', () => {
    const plan = createCombatTestPlan();
    // Replace win_south with a ground-based window (sillH = 0.95) to test sill vs open pane
    plan.items = plan.items.filter((i) => i.id !== 'win_south');
    plan.items.push({
      id: 'win_south',
      layer: 'plan',
      type: 'window_unit',
      name: 'Fenêtre Sud',
      zone: 'Salon',
      x: -4.0,
      y: 0,
      z: 2.0,
      rotY: 0,
      w: 1.8,
      h: 2.15,
      d: 0.2,
      sillH: 0.95,
      color: 'whiteFrame',
      locked: false,
      isRear: false,
    });

    const bounds = computePlayableBounds(plan);
    const itemsRoot = new THREE.Group();
    const wallMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 2.5, 3.4),
      new THREE.MeshBasicMaterial()
    );
    wallMesh.position.set(0, 1.25, -4.3);
    wallMesh.userData['itemId'] = 'wall_div_n';
    wallMesh.userData['itemType'] = 'wall_int';
    wallMesh.updateMatrixWorld(true);
    itemsRoot.add(wallMesh);
    const doorSystem = new DoorSystem(itemsRoot, null, plan, createDefaultGameConfig(), false, bounds);
    itemsRoot.updateMatrixWorld(true);
    const navGrid = new NavGrid(plan, bounds, doorSystem, { cellSize: 0.35 });
    const occlusion: CombatOcclusionQuery = { navGrid, doorSystem, obstacleRoots: [itemsRoot] };

    const zombieBehindDoor: ZombieCombatTarget & { hp: number; state: ZombieAiState; speed: number } = {
      id: 'z_door',
      hp: 4,
      alive: true,
      state: 'idle',
      x: 1.2,
      y: 0,
      z: -2.0,
      speed: 0,
      hitbox: { radius: 0.32, height: 1.72 },
    };
    const zombieBehindWindow: ZombieCombatTarget & { hp: number; state: ZombieAiState; speed: number } = {
      id: 'z_win',
      hp: 4,
      alive: true,
      state: 'idle',
      x: -4.0,
      y: 0,
      z: 3.8,
      speed: 0,
      hitbox: { radius: 0.32, height: 1.72 },
    };
    const zombieBehindWall: ZombieCombatTarget & { hp: number; state: ZombieAiState; speed: number } = {
      id: 'z_wall',
      hp: 4,
      alive: true,
      state: 'idle',
      x: 1.2,
      y: 0,
      z: -4.2,
      speed: 0,
      hitbox: { radius: 0.32, height: 1.72 },
    };
    const targets = makeMockHitQuery([zombieBehindDoor, zombieBehindWindow, zombieBehindWall]);

    const slightAngleRad = (3.5 * Math.PI) / 180;
    const dirXOff: Vec3 = { x: Math.cos(slightAngleRad), y: 0, z: Math.sin(slightAngleRad) };
    const dirZOff: Vec3 = { x: Math.sin(slightAngleRad), y: 0, z: Math.cos(slightAngleRad) };

    // --- 1. Closed door & closed window & solid wall all block direct + aim-assist ---
    expect(
      resolveOccludedHitscanShot({ x: -1.2, y: 1.2, z: -2.0 }, { x: 1, y: 0, z: 0 }, 35, 1, occlusion, targets)
        .hitZombieId
    ).toBeNull();
    expect(
      resolveOccludedHitscanShot({ x: -1.2, y: 1.2, z: -2.0 }, dirXOff, 35, 1, occlusion, targets, {
        touchAimAssist: true,
      }).hitZombieId
    ).toBeNull();

    expect(
      resolveOccludedHitscanShot({ x: -4.0, y: 1.4, z: 0.4 }, { x: 0, y: 0, z: 1 }, 35, 1, occlusion, targets)
        .hitZombieId
    ).toBeNull();
    expect(
      resolveOccludedHitscanShot({ x: -4.0, y: 1.4, z: 0.4 }, dirZOff, 35, 1, occlusion, targets, {
        touchAimAssist: true,
      }).hitZombieId
    ).toBeNull();

    expect(
      resolveOccludedHitscanShot({ x: -1.2, y: 1.2, z: -4.2 }, { x: 1, y: 0, z: 0 }, 35, 1, occlusion, targets)
        .hitZombieId
    ).toBeNull();
    expect(
      resolveOccludedHitscanShot({ x: -1.2, y: 1.2, z: -4.2 }, dirXOff, 35, 1, occlusion, targets, {
        touchAimAssist: true,
      }).hitZombieId
    ).toBeNull();

    // --- 2. Open door_mid: direct shot AND touch aim-assist both hit cleanly ---
    doorSystem.toggleDoor('door_mid');
    for (let i = 0; i < 4; i++) doorSystem.update(0.1);
    navGrid.syncDoors();

    const directOpenDoor = resolveOccludedHitscanShot(
      { x: -1.2, y: 1.2, z: -2.0 },
      { x: 1, y: 0, z: 0 },
      35,
      1,
      occlusion,
      targets
    );
    expect(directOpenDoor.hitZombieId).toBe('z_door');
    expect(directOpenDoor.blockedByObstacle).toBe(false);

    const assistOpenDoor = resolveOccludedHitscanShot(
      { x: -1.2, y: 1.2, z: -2.0 },
      dirXOff,
      35,
      1,
      occlusion,
      targets,
      { touchAimAssist: true }
    );
    expect(assistOpenDoor.hitZombieId).toBe('z_door');
    expect(assistOpenDoor.blockedByObstacle).toBe(false);
    expect(zombieBehindDoor.hp).toBe(2);

    // --- 3. Open win_south: shot through opening hits, shot into sill blocks ---
    doorSystem.toggleDoor('win_south');
    for (let i = 0; i < 4; i++) doorSystem.update(0.1);
    navGrid.syncDoors();

    const directOpenWin = resolveOccludedHitscanShot(
      { x: -4.0, y: 1.4, z: 0.4 },
      { x: 0, y: 0, z: 1 },
      35,
      1,
      occlusion,
      targets
    );
    expect(directOpenWin.hitZombieId).toBe('z_win');
    expect(directOpenWin.blockedByObstacle).toBe(false);

    const assistOpenWin = resolveOccludedHitscanShot(
      { x: -4.0, y: 1.4, z: 0.4 },
      dirZOff,
      35,
      1,
      occlusion,
      targets,
      { touchAimAssist: true }
    );
    expect(assistOpenWin.hitZombieId).toBe('z_win');
    expect(assistOpenWin.blockedByObstacle).toBe(false);
    expect(zombieBehindWindow.hp).toBe(2);

    // Low shot hitting solid sill below open window (y = 0.45 < sillY = 1.0) MUST block
    const sillShot = resolveOccludedHitscanShot(
      { x: -4.0, y: 0.45, z: 0.4 },
      { x: 0, y: 0, z: 1 },
      35,
      1,
      occlusion,
      targets
    );
    expect(sillShot.hitZombieId).toBeNull();
    expect(sillShot.blockedByObstacle).toBe(true);
    expect(zombieBehindWindow.hp).toBe(2);

    // Solid wall still blocks even after opening door and window
    expect(
      resolveOccludedHitscanShot({ x: -1.2, y: 1.2, z: -4.2 }, { x: 1, y: 0, z: 0 }, 35, 1, occlusion, targets)
        .hitZombieId
    ).toBeNull();
    expect(zombieBehindWall.hp).toBe(4);

    wallMesh.geometry.dispose();
    (wallMesh.material as THREE.Material).dispose();
    doorSystem.dispose();
  });
});
