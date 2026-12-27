// =========================================================================
// Targeted unit tests — lightingPresets exhaustive config & pure helpers
// =========================================================================
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIGHTING_PRESET,
  LIGHTING_PRESETS,
  LIGHTING_PRESET_ORDER,
  getLightingPresetConfig,
  getNextLightingPreset,
  isValidLightingPreset,
  type LightingPresetId,
} from './lightingPresets.ts';

function expectValidHexColor(value: number, label: string): void {
  expect(Number.isInteger(value), `${label} must be an integer`).toBe(true);
  expect(value, `${label} must be >= 0x000000`).toBeGreaterThanOrEqual(0x000000);
  expect(value, `${label} must be <= 0xffffff`).toBeLessThanOrEqual(0xffffff);
}

describe('lightingPresets', () => {
  it('defines the 5 expected presets in exact cyclic order with sunny as default', () => {
    expect(DEFAULT_LIGHTING_PRESET).toBe('sunny');
    expect(LIGHTING_PRESET_ORDER).toEqual([
      'dawn',
      'sunny',
      'cloudy',
      'dusk',
      'starry_night',
    ]);
    expect(new Set(LIGHTING_PRESET_ORDER).size).toBe(5);
    expect(Object.keys(LIGHTING_PRESETS).sort()).toEqual(
      [...LIGHTING_PRESET_ORDER].sort()
    );
  });

  it('keeps all numeric bounds, fog distances, directions and hex colors valid', () => {
    for (const id of LIGHTING_PRESET_ORDER) {
      const preset = getLightingPresetConfig(id);
      expect(preset.id).toBe(id);
      expect(preset.label.trim().length).toBeGreaterThan(0);

      // Sky colors
      expectValidHexColor(preset.sky.backgroundColor, `${id}.sky.backgroundColor`);
      expectValidHexColor(preset.sky.zenithColor, `${id}.sky.zenithColor`);
      expectValidHexColor(preset.sky.horizonColor, `${id}.sky.horizonColor`);
      expectValidHexColor(preset.sky.groundColor, `${id}.sky.groundColor`);
      expectValidHexColor(preset.sky.cloudColor, `${id}.sky.cloudColor`);
      expect(preset.sky.cloudDensity).toBeGreaterThanOrEqual(0);
      expect(preset.sky.cloudDensity).toBeLessThanOrEqual(1);
      expect(preset.sky.starOpacity).toBeGreaterThanOrEqual(0);
      expect(preset.sky.starOpacity).toBeLessThanOrEqual(1);

      // Celestial body
      const { celestial } = preset.sky;
      expect(['sun', 'moon']).toContain(celestial.kind);
      expectValidHexColor(celestial.color, `${id}.celestial.color`);
      expectValidHexColor(celestial.haloColor, `${id}.celestial.haloColor`);
      expect(celestial.size).toBeGreaterThan(0);
      expect(celestial.haloStrength).toBeGreaterThanOrEqual(0);
      expect(celestial.haloStrength).toBeLessThanOrEqual(1);
      const [dx, dy, dz] = celestial.direction;
      const len = Math.hypot(dx, dy, dz);
      expect(len).toBeGreaterThan(0);
      expect(dy).toBeGreaterThan(0);

      // Lights
      expectValidHexColor(preset.sunLight.color, `${id}.sunLight.color`);
      expect(preset.sunLight.intensity).toBeGreaterThanOrEqual(0);
      expect(preset.sunLight.distance).toBeGreaterThan(0);

      expectValidHexColor(preset.hemiLight.skyColor, `${id}.hemiLight.skyColor`);
      expectValidHexColor(preset.hemiLight.groundColor, `${id}.hemiLight.groundColor`);
      expect(preset.hemiLight.intensity).toBeGreaterThanOrEqual(0);

      expectValidHexColor(preset.interiorFill.skyColor, `${id}.interiorFill.skyColor`);
      expectValidHexColor(preset.interiorFill.groundColor, `${id}.interiorFill.groundColor`);
      expect(preset.interiorFill.intensity).toBeGreaterThanOrEqual(0);

      expectValidHexColor(preset.ambientLight.color, `${id}.ambientLight.color`);
      expect(preset.ambientLight.intensity).toBeGreaterThanOrEqual(0);

      expect(preset.environmentIntensity).toBeGreaterThanOrEqual(0);
      expect(preset.nightLightsFactor).toBeGreaterThanOrEqual(0);
      expect(preset.nightLightsFactor).toBeLessThanOrEqual(1);

      // Linear fog
      expectValidHexColor(preset.fog.color, `${id}.fog.color`);
      expect(preset.fog.near).toBeGreaterThanOrEqual(0);
      expect(preset.fog.far).toBeGreaterThan(preset.fog.near);
    }
  });

  it('cycles through all presets with getNextLightingPreset and wraps back to dawn', () => {
    const visited: LightingPresetId[] = [];
    let current: LightingPresetId = 'dawn';
    for (let i = 0; i < LIGHTING_PRESET_ORDER.length; i++) {
      visited.push(current);
      current = getNextLightingPreset(current);
    }
    expect(visited).toEqual(['dawn', 'sunny', 'cloudy', 'dusk', 'starry_night']);
    expect(current).toBe('dawn');
  });

  it('validates preset ids strictly with isValidLightingPreset', () => {
    for (const id of LIGHTING_PRESET_ORDER) {
      expect(isValidLightingPreset(id)).toBe(true);
    }
    expect(isValidLightingPreset('night')).toBe(false);
    expect(isValidLightingPreset('SUNNY')).toBe(false);
    expect(isValidLightingPreset('')).toBe(false);
    expect(isValidLightingPreset(null)).toBe(false);
    expect(isValidLightingPreset(undefined)).toBe(false);
    expect(isValidLightingPreset(42)).toBe(false);
    expect(isValidLightingPreset({})).toBe(false);
  });

  it('enforces star visibility invariants across day, dusk and starry night', () => {
    expect(LIGHTING_PRESETS.dawn.sky.starOpacity).toBe(0);
    expect(LIGHTING_PRESETS.sunny.sky.starOpacity).toBe(0);
    expect(LIGHTING_PRESETS.cloudy.sky.starOpacity).toBe(0);
    expect(LIGHTING_PRESETS.dusk.sky.starOpacity).toBeGreaterThan(0);
    expect(LIGHTING_PRESETS.dusk.sky.starOpacity).toBeLessThan(0.5);
    expect(LIGHTING_PRESETS.starry_night.sky.starOpacity).toBeGreaterThan(0.5);
    expect(LIGHTING_PRESETS.starry_night.sky.celestial.kind).toBe('moon');
  });

  it('enforces nightLightsFactor invariants across day, dusk and starry night', () => {
    expect(LIGHTING_PRESETS.dawn.nightLightsFactor).toBe(0);
    expect(LIGHTING_PRESETS.sunny.nightLightsFactor).toBe(0);
    expect(LIGHTING_PRESETS.cloudy.nightLightsFactor).toBe(0);
    expect(LIGHTING_PRESETS.dusk.nightLightsFactor).toBeGreaterThan(0);
    expect(LIGHTING_PRESETS.dusk.nightLightsFactor).toBeLessThan(1);
    expect(LIGHTING_PRESETS.starry_night.nightLightsFactor).toBe(1);
  });
});
