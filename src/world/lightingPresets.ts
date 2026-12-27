// =========================================================================
// lightingPresets — Calibrated daylight, twilight & starry night presets
// Pure configuration & helpers for Visit Mode procedural sky and lights.
// All sky/celestial colors stay below UnrealBloomPass threshold (0.86).
// =========================================================================

export type LightingPresetId = 'dawn' | 'sunny' | 'cloudy' | 'dusk' | 'starry_night';

export const DEFAULT_LIGHTING_PRESET: LightingPresetId = 'sunny';

export const LIGHTING_PRESET_ORDER: readonly LightingPresetId[] = [
  'dawn',
  'sunny',
  'cloudy',
  'dusk',
  'starry_night',
] as const;

export interface CelestialBodyConfig {
  readonly kind: 'sun' | 'moon';
  readonly direction: readonly [number, number, number];
  readonly color: number;
  readonly haloColor: number;
  readonly size: number;
  readonly haloStrength: number;
}

export interface SkyConfig {
  readonly backgroundColor: number;
  readonly zenithColor: number;
  readonly horizonColor: number;
  readonly groundColor: number;
  readonly cloudColor: number;
  readonly cloudDensity: number;
  readonly starOpacity: number;
  readonly celestial: CelestialBodyConfig;
}

export interface DirectionalLightConfig {
  readonly color: number;
  readonly intensity: number;
  readonly distance: number;
  readonly castShadow: boolean;
}

export interface HemisphereLightConfig {
  readonly skyColor: number;
  readonly groundColor: number;
  readonly intensity: number;
}

export interface AmbientLightConfig {
  readonly color: number;
  readonly intensity: number;
}

export interface FogConfig {
  readonly color: number;
  readonly near: number;
  readonly far: number;
}

export interface LightingPresetConfig {
  readonly id: LightingPresetId;
  readonly label: string;
  readonly sky: SkyConfig;
  readonly sunLight: DirectionalLightConfig;
  readonly hemiLight: HemisphereLightConfig;
  readonly interiorFill: HemisphereLightConfig;
  readonly ambientLight: AmbientLightConfig;
  readonly environmentIntensity: number;
  readonly nightLightsFactor: number;
  readonly fog: FogConfig;
}

export const LIGHTING_PRESETS: Record<LightingPresetId, LightingPresetConfig> = {
  dawn: {
    id: 'dawn',
    label: 'Aube',
    sky: {
      backgroundColor: 0xe2a48a,
      zenithColor: 0x5d84b8,
      horizonColor: 0xe2a48a,
      groundColor: 0x7d6b66,
      cloudColor: 0xe8c3b2,
      cloudDensity: 0.28,
      starOpacity: 0,
      celestial: {
        kind: 'sun',
        direction: [0.82, 0.24, 0.52],
        color: 0xe8bfa0,
        haloColor: 0xdca082,
        size: 0.042,
        haloStrength: 0.42,
      },
    },
    sunLight: {
      color: 0xffcfb0,
      intensity: 1.05,
      distance: 36,
      castShadow: true,
    },
    hemiLight: {
      skyColor: 0x9eb8de,
      groundColor: 0xb09688,
      intensity: 0.72,
    },
    interiorFill: {
      skyColor: 0xffe8d6,
      groundColor: 0xb8a89e,
      intensity: 0.42,
    },
    ambientLight: {
      color: 0xffe8dc,
      intensity: 0.20,
    },
    environmentIntensity: 0.32,
    nightLightsFactor: 0,
    fog: {
      color: 0xdcb09c,
      near: 38,
      far: 105,
    },
  },
  sunny: {
    id: 'sunny',
    label: 'Jour ensoleillé',
    sky: {
      backgroundColor: 0xb8d8f0,
      zenithColor: 0x3a78c2,
      horizonColor: 0xb8d8f0,
      groundColor: 0x96a89a,
      cloudColor: 0xd8e2ec,
      cloudDensity: 0.22,
      starOpacity: 0,
      celestial: {
        kind: 'sun',
        direction: [0.45, 0.73, 0.51],
        color: 0xeae2cc,
        haloColor: 0xdcd4be,
        size: 0.036,
        haloStrength: 0.32,
      },
    },
    sunLight: {
      color: 0xfff6e5,
      intensity: 1.38,
      distance: 36,
      castShadow: true,
    },
    hemiLight: {
      skyColor: 0xf6faff,
      groundColor: 0x9aa68f,
      intensity: 0.92,
    },
    interiorFill: {
      skyColor: 0xfff9f0,
      groundColor: 0xd8d0c4,
      intensity: 0.52,
    },
    ambientLight: {
      color: 0xffffff,
      intensity: 0.24,
    },
    environmentIntensity: 0.40,
    nightLightsFactor: 0,
    fog: {
      color: 0xc2daf0,
      near: 45,
      far: 115,
    },
  },
  cloudy: {
    id: 'cloudy',
    label: 'Nuageux',
    sky: {
      backgroundColor: 0x9aa5b1,
      zenithColor: 0x5e6c7a,
      horizonColor: 0x9aa5b1,
      groundColor: 0x6c7276,
      cloudColor: 0x8f9aa6,
      cloudDensity: 0.78,
      starOpacity: 0,
      celestial: {
        kind: 'sun',
        direction: [0.42, 0.76, 0.49],
        color: 0xcfd6de,
        haloColor: 0xbec7d1,
        size: 0.048,
        haloStrength: 0.14,
      },
    },
    sunLight: {
      color: 0xe8eef5,
      intensity: 0.28,
      distance: 36,
      castShadow: true,
    },
    hemiLight: {
      skyColor: 0xb4c0cc,
      groundColor: 0x8f9694,
      intensity: 0.68,
    },
    interiorFill: {
      skyColor: 0xd2dae2,
      groundColor: 0xbac0c4,
      intensity: 0.38,
    },
    ambientLight: {
      color: 0xeef3f8,
      intensity: 0.20,
    },
    environmentintensity: 0.28,
    nightLightsFactor: 0,
    fog: {
      color: 0x96a1ad,
      near: 32,
      far: 95,
    },
  },
  dusk: {
    id: 'dusk',
    label: 'Crépuscule',
    sky: {
      backgroundColor: 0xdc724c,
      zenithColor: 0x222d5a,
      horizonColor: 0xdc724c,
      groundColor: 0x45353a,
      cloudColor: 0xd98a6c,
      cloudDensity: 0.34,
      starOpacity: 0.22,
      celestial: {
        kind: 'sun',
        direction: [-0.84, 0.19, -0.51],
        color: 0xe8a87c,
        haloColor: 0xdc764e,
        size: 0.046,
        haloStrength: 0.46,
      },
    },
    sunLight: {
      color: 0xffaa66,
      intensity: 0.96,
      distance: 36,
      castShadow: true,
    },
    hemiLight: {
      skyColor: 0x6f7fb0,
      groundColor: 0x7d5848,
      intensity: 0.58,
    },
    interiorFill: {
      skyColor: 0xffcfa8,
      groundColor: 0x6f5850,
      intensity: 0.38,
    },
    ambientLight: {
      color: 0xdcc6c0,
      intensity: 0.18,
    },
    environmentIntensity: 0.26,
    nightLightsFactor: 0.45,
    fog: {
      color: 0xb86d58,
      near: 35,
      far: 100,
    },
  },
  starry_night: {
    id: 'starry_night',
    label: 'Nuit étoilée',
    sky: {
      backgroundColor: 0x101c36,
      zenithColor: 0x070d1c,
      horizonColor: 0x101c36,
      groundColor: 0x080d1a,
      cloudColor: 0x1e2f4f,
      cloudDensity: 0.10,
      starOpacity: 0.90,
      celestial: {
        kind: 'moon',
        direction: [-0.46, 0.62, 0.64],
        color: 0xcad8eb,
        haloColor: 0x5c7aa8,
        size: 0.032,
        haloStrength: 0.28,
      },
    },
    sunLight: {
      color: 0x88aae0,
      intensity: 0.22,
      distance: 36,
      castShadow: true,
    },
    hemiLight: {
      skyColor: 0x3b5888,
      groundColor: 0x162030,
      intensity: 0.22,
    },
    interiorFill: {
      skyColor: 0x5c7aa8,
      groundColor: 0x1a2436,
      intensity: 0.08,
    },
    ambientLight: {
      color: 0x6f8db8,
      intensity: 0.09,
    },
    environmentIntensity: 0.07,
    nightLightsFactor: 1.0,
    fog: {
      color: 0x0d172b,
      near: 35,
      far: 105,
    },
  },
};

export function isValidLightingPreset(value: unknown): value is LightingPresetId {
  return (
    typeof value === 'string' &&
    (LIGHTING_PRESET_ORDER as readonly string[]).includes(value)
  );
}

export function getNextLightingPreset(current: LightingPresetId): LightingPresetId {
  const index = LIGHTING_PRESET_ORDER.indexOf(current);
  if (index === -1) {
    return DEFAULT_LIGHTING_PRESET;
  }
  return LIGHTING_PRESET_ORDER[(index + 1) % LIGHTING_PRESET_ORDER.length];
}

export function getLightingPresetConfig(id: LightingPresetId): LightingPresetConfig {
  return LIGHTING_PRESETS[id];
}
