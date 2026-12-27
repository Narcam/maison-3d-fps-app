// =========================================================================
// Targeted Vitest suite — Lot M2 ("Mobile / Eco" GPU Profile)
// =========================================================================
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  ECO_MAX_PIXEL_RATIO,
  ECO_SHADOW_MAP_SIZE,
  MAX_ECO_NIGHT_POINT_LIGHTS,
  STANDARD_MAX_PIXEL_RATIO,
  STANDARD_SHADOW_MAP_SIZE,
  applyShadowCastBudget,
  computeGraphicsRenderSettings,
  parseEcoOverride,
  resolveInitialEcoMode,
  selectActivePointLightIndices,
  selectActivePointLights,
} from './graphicsProfile.ts';

describe('parseEcoOverride & resolveInitialEcoMode', () => {
  it('parses URL query overrides accurately', () => {
    expect(parseEcoOverride('?eco=1')).toBe(true);
    expect(parseEcoOverride('?eco=true')).toBe(true);
    expect(parseEcoOverride('?eco=0')).toBe(false);
    expect(parseEcoOverride('?eco=false')).toBe(false);
    expect(parseEcoOverride('?eco=maybe')).toBeNull();
    expect(parseEcoOverride('?touch=1')).toBeNull();
    expect(parseEcoOverride('')).toBeNull();
  });

  it('activates eco mode automatically on touch mobile and keeps desktop standard', () => {
    expect(
      resolveInitialEcoMode({ isTouchMobile: true, savedPreference: null, search: '' })
    ).toEqual({ ecoMode: true, fromUrlOverride: false });

    expect(
      resolveInitialEcoMode({ isTouchMobile: false, savedPreference: null, search: '' })
    ).toEqual({ ecoMode: false, fromUrlOverride: false });
  });

  it('respects explicit saved preference over device detection', () => {
    expect(
      resolveInitialEcoMode({ isTouchMobile: true, savedPreference: false, search: '' })
    ).toEqual({ ecoMode: false, fromUrlOverride: false });

    expect(
      resolveInitialEcoMode({ isTouchMobile: false, savedPreference: true, search: '' })
    ).toEqual({ ecoMode: true, fromUrlOverride: false });
  });

  it('gives URL override precedence without mutating saved preference', () => {
    expect(
      resolveInitialEcoMode({ isTouchMobile: false, savedPreference: false, search: '?eco=1' })
    ).toEqual({ ecoMode: true, fromUrlOverride: true });

    expect(
      resolveInitialEcoMode({ isTouchMobile: true, savedPreference: true, search: '?eco=0' })
    ).toEqual({ ecoMode: false, fromUrlOverride: true });
  });
});

describe('computeGraphicsRenderSettings', () => {
  it('clamps pixelRatio, halves shadow map and disables bloom in eco mode', () => {
    const ecoHighDpr = computeGraphicsRenderSettings(true, 3, true);
    expect(ecoHighDpr).toEqual({
      profile: 'eco',
      ecoMode: true,
      pixelRatio: ECO_MAX_PIXEL_RATIO,
      shadowMapSize: ECO_SHADOW_MAP_SIZE,
      bloomEnabled: false,
      maxNightPointLights: MAX_ECO_NIGHT_POINT_LIGHTS,
    });

    const ecoLowDpr = computeGraphicsRenderSettings(true, 1, true);
    expect(ecoLowDpr.pixelRatio).toBe(1);
    expect(ecoLowDpr.bloomEnabled).toBe(false);
    expect(ecoLowDpr.shadowMapSize).toBe(1024);
  });

  it('preserves standard desktop settings unchanged', () => {
    const desktopOn = computeGraphicsRenderSettings(false, 2.5, true);
    expect(desktopOn).toEqual({
      profile: 'standard',
      ecoMode: false,
      pixelRatio: STANDARD_MAX_PIXEL_RATIO,
      shadowMapSize: STANDARD_SHADOW_MAP_SIZE,
      bloomEnabled: true,
      maxNightPointLights: null,
    });

    const desktopOff = computeGraphicsRenderSettings(false, 1.5, false);
    expect(desktopOff.pixelRatio).toBe(1.5);
    expect(desktopOff.bloomEnabled).toBe(false);
    expect(desktopOff.maxNightPointLights).toBeNull();
  });
});

describe('applyShadowCastBudget', () => {
  function makeMesh(
    w: number,
    h: number,
    d: number,
    opts: {
      name?: string;
      itemType?: string;
      castShadow?: boolean;
      ecoNoCastShadow?: boolean;
      ecoKeepCastShadow?: boolean;
    } = {}
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshBasicMaterial()
    );
    mesh.name = opts.name ?? '';
    mesh.castShadow = opts.castShadow ?? true;
    if (opts.itemType) mesh.userData['itemType'] = opts.itemType;
    if (opts.ecoNoCastShadow) mesh.userData['ecoNoCastShadow'] = true;
    if (opts.ecoKeepCastShadow) mesh.userData['ecoKeepCastShadow'] = true;
    return mesh;
  }

  it('disables castShadow on small/foliage/flagged meshes in eco mode and restores faithfully', () => {
    const root = new THREE.Group();
    const wall = makeMesh(4, 2.5, 0.2, { name: 'wall_main', itemType: 'wall_ext', castShadow: true });
    const door = makeMesh(0.9, 2.1, 0.08, { name: 'door_leaf', itemType: 'interior_door', castShadow: true, ecoKeepCastShadow: true });
    const foliage = makeMesh(1.5, 2.0, 1.5, { name: 'laurier', itemType: 'arbre_laurier_sauce', castShadow: true });
    const namedLeaves = makeMesh(1.2, 1.2, 1.2, { name: 'bush_leaves_01', castShadow: true });
    const smallAccessory = makeMesh(0.15, 0.2, 0.15, { name: 'cup', castShadow: true });
    const flaggedOff = makeMesh(2, 2, 2, { name: 'custom_prop', castShadow: true, ecoNoCastShadow: true });
    const alreadyOff = makeMesh(3, 3, 3, { name: 'floor_tile', castShadow: false });

    root.add(wall, door, foliage, namedLeaves, smallAccessory, flaggedOff, alreadyOff);

    const ecoStats = applyShadowCastBudget(root, true);
    expect(ecoStats.totalMeshes).toBe(7);
    expect(ecoStats.keptCount).toBe(2);
    expect(ecoStats.disabledCount).toBe(5);

    expect(wall.castShadow).toBe(true);
    expect(door.castShadow).toBe(true);
    expect(foliage.castShadow).toBe(false);
    expect(namedLeaves.castShadow).toBe(false);
    expect(smallAccessory.castShadow).toBe(false);
    expect(flaggedOff.castShadow).toBe(false);
    expect(alreadyOff.castShadow).toBe(false);

    // Restoring to standard mode brings back original castShadow states
    const stdStats = applyShadowCastBudget(root, false);
    expect(stdStats.keptCount).toBe(6);
    expect(stdStats.disabledCount).toBe(1);

    expect(wall.castShadow).toBe(true);
    expect(door.castShadow).toBe(true);
    expect(foliage.castShadow).toBe(true);
    expect(namedLeaves.castShadow).toBe(true);
    expect(smallAccessory.castShadow).toBe(true);
    expect(flaggedOff.castShadow).toBe(true);
    expect(alreadyOff.castShadow).toBe(false);
  });
});

describe('selectActivePointLightIndices & selectActivePointLights', () => {
  const makeLights = () =>
    Array.from({ length: 12 }, (_, idx) => ({
      id: `L${idx}`,
      x: idx * 2,
      y: 2.2,
      z: 0,
    }));

  it('caps active lights to MAX_ECO_NIGHT_POINT_LIGHTS (5) in eco mode and picks closest ones', () => {
    const lights = makeLights();
    const playerPos = { x: 10, y: 1.6, z: 0 };

    const selected = selectActivePointLights(lights, playerPos, MAX_ECO_NIGHT_POINT_LIGHTS);
    expect(selected.length).toBe(MAX_ECO_NIGHT_POINT_LIGHTS);
    expect(selected.length).toBeLessThanOrEqual(5);

    const ids = selected.map((l) => l.id);
    // Light L5 is at x=10, L4 at 8, L6 at 12, L3 at 6, L7 at 14
    expect(ids).toEqual(['L3', 'L4', 'L5', 'L6', 'L7']);
  });

  it('never exceeds maxCount even when reusing pre-allocated mask buffer', () => {
    const lights = makeLights();
    const mask = new Array<boolean>(lights.length).fill(true);

    selectActivePointLightIndices(lights, { x: 0, y: 0, z: 0 }, MAX_ECO_NIGHT_POINT_LIGHTS, mask);
    const activeCount = mask.filter(Boolean).length;
    expect(activeCount).toBe(MAX_ECO_NIGHT_POINT_LIGHTS);
    expect(mask.slice(0, 5).every(Boolean)).toBe(true);
    expect(mask.slice(5).some(Boolean)).toBe(false);

    // Negative test: maxCount = 0 disables every light
    selectActivePointLightIndices(lights, { x: 0, y: 0, z: 0 }, 0, mask);
    expect(mask.filter(Boolean).length).toBe(0);
  });

  it('keeps all 12 lights active in standard mode (maxCount = null)', () => {
    const lights = makeLights();
    const selected = selectActivePointLights(lights, { x: 0, y: 0, z: 0 }, null);
    expect(selected.length).toBe(12);
  });
});
