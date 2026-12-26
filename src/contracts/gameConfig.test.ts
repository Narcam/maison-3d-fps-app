// =========================================================================
// Targeted unit tests — GameConfig Zod schema & Collider/Opening filter
// =========================================================================
import { describe, expect, it } from 'vitest';
import {
  createDefaultGameConfig,
  parseGameConfig,
} from './gameConfigSchema.ts';
import type { PlanItem } from './planSchema.ts';
import {
  classifyPlanItemCollider,
  MIN_FENCE_THICKNESS_M,
  MIN_POOL_BLOCKER_HEIGHT_M,
  OPENING_ITEM_TYPES,
} from '../physics/colliderFilter.ts';
import { createDemoPlan } from '../data/demoPlan.ts';

function makeItem(overrides: Partial<PlanItem>): PlanItem {
  return {
    id: 'item_test',
    layer: 'plan',
    type: 'wall_ext',
    name: 'Élément test',
    zone: 'Test',
    x: 0,
    y: 0,
    z: 0,
    rotY: 0,
    w: 1,
    h: 2.5,
    d: 0.2,
    color: 'wallExt',
    locked: false,
    isRear: false,
    ...overrides,
  };
}

describe('CD-02 gameConfigSchema', () => {
  it('validates default config and full config with overrides, doors and scores', () => {
    const base = createDefaultGameConfig();
    expect(parseGameConfig(base).schemaVersion).toBe(1);

    const populated = {
      ...base,
      settings: {
        mouseSensitivity: 1.4,
        fov: 78,
        defaultSpawn: 'terrace',
      },
      openingOverrides: {
        front_door_1: {
          label: 'Porte entrée',
          hingeSide: 'right',
          openAngleDeg: 100,
          kind: 'swing',
          defaultOpen: false,
        },
      },
      interiorDoors: [
        {
          id: 'game_door_1',
          label: 'Porte couloir',
          x: 4.5,
          y: 0,
          z: -2.5,
          rotY: 90,
          w: 0.83,
          h: 2.04,
          d: 0.05,
          hingeSide: 'left',
          openAngleDeg: 95,
          color: 'ceramicWhite',
        },
      ],
      highScores: [
        {
          id: 's1',
          playerName: 'Alex',
          mode: 'zombie',
          durationSec: 112.4,
          zombiesEliminated: 10,
          hpRemaining: 45,
          achievedAt: '2026-12-26T18:00:00.000Z',
        },
      ],
    };

    const parsed = parseGameConfig(populated);
    expect(parsed.settings.defaultSpawn).toBe('terrace');
    expect(parsed.interiorDoors).toHaveLength(1);
    expect(parsed.highScores[0]?.zombiesEliminated).toBe(10);
  });

  it('rejects invalid schemaVersion, sensitivity out of bounds and negative score', () => {
    const base = createDefaultGameConfig();
    expect(() => parseGameConfig({ ...base, schemaVersion: 2 })).toThrow();
    expect(() =>
      parseGameConfig({
        ...base,
        settings: { ...base.settings, mouseSensitivity: 9.5 },
      })
    ).toThrow();
    expect(() =>
      parseGameConfig({
        ...base,
        highScores: [
          {
            id: 'bad',
            playerName: 'Test',
            mode: 'zombie',
            durationSec: -5,
            zombiesEliminated: 10,
            hpRemaining: 100,
            achievedAt: '2026-12-26T18:00:00.000Z',
          },
        ],
      })
    ).toThrow();
  });
});

describe('classifyPlanItemCollider', () => {
  it('marks all 6 opening types as passthrough in Lot 1A', () => {
    for (const type of OPENING_ITEM_TYPES) {
      expect(classifyPlanItemCollider(makeItem({ type }))).toEqual({
        kind: 'opening_passthrough',
      });
    }
    const demo = createDemoPlan();
    const demoOpenings = demo.items.filter((i) => OPENING_ITEM_TYPES.has(i.type));
    expect(demoOpenings.length).toBeGreaterThanOrEqual(1);
    expect(classifyPlanItemCollider(demoOpenings[0]!)).toEqual({
      kind: 'opening_passthrough',
    });
  });

  it('enforces pool blocker height, thin fence thickness, and trimesh stairs/slopes', () => {
    expect(classifyPlanItemCollider(makeItem({ type: 'piscine', h: 0.2 }))).toEqual({
      kind: 'pool_blocker',
      minHeight: MIN_POOL_BLOCKER_HEIGHT_M,
    });
    expect(classifyPlanItemCollider(makeItem({ type: 'fence_green', d: 0.01 }))).toEqual({
      kind: 'thin_fence',
      minThickness: MIN_FENCE_THICKNESS_M,
    });
    expect(classifyPlanItemCollider(makeItem({ type: 'brise_vue_cloture', d: 0.01 }))).toEqual({
      kind: 'thin_fence',
      minThickness: MIN_FENCE_THICKNESS_M,
    });
    expect(classifyPlanItemCollider(makeItem({ type: 'talus_pente' }))).toEqual({
      kind: 'trimesh',
    });
    expect(classifyPlanItemCollider(makeItem({ type: 'stairs_wood' }))).toEqual({
      kind: 'trimesh',
    });
  });

  it('excludes overhead beams/fixtures and flat walkable items, keeps walls and furniture solid', () => {
    expect(classifyPlanItemCollider(makeItem({ type: 'ipn_beam', y: 2.3 }))).toEqual({
      kind: 'none',
      reason: 'overhead',
    });
    expect(classifyPlanItemCollider(makeItem({ type: 'custom_box', layer: 'furniture', y: 1.9 }))).toEqual({
      kind: 'none',
      reason: 'overhead',
    });
    expect(classifyPlanItemCollider(makeItem({ type: 'rug_round', layer: 'furniture', h: 0.02 }))).toEqual({
      kind: 'none',
      reason: 'flat_walkable',
    });
    expect(classifyPlanItemCollider(makeItem({ type: 'caillebotis_bois', layer: 'plan', h: 0.04 }))).toEqual({
      kind: 'none',
      reason: 'flat_walkable',
    });
    expect(classifyPlanItemCollider(makeItem({ type: 'wall_ext', layer: 'plan' }))).toEqual({
      kind: 'box',
    });
    expect(classifyPlanItemCollider(makeItem({ type: 'sofa_straight', layer: 'furniture', h: 0.86 }))).toEqual({
      kind: 'box',
    });
  });
});
