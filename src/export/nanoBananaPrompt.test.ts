// =========================================================================
// Unit tests for nanoBananaPrompt pure prompt generator & contracts
// =========================================================================
import { describe, expect, it } from 'vitest';
import {
  EXPORT_ASPECT_RESOLUTIONS,
  buildNanoBananaPrompt,
  getAvailableStylesForMode,
  type SceneExportSnapshot,
} from './nanoBananaPrompt.ts';
import { LIGHTING_PRESET_ORDER } from '../world/lightingPresets.ts';

const FORBIDDEN_BRAND_OR_FRANCHISE_TERMS = [
  'resident evil',
  'last of us',
  'silent hill',
  'left 4 dead',
  'unreal',
  'ikea',
  'pinterest',
  'pixar',
  'disney',
];

const VISIT_SNAPSHOT_BASE: SceneExportSnapshot = {
  mode: 'visit',
  lightingPreset: 'sunny',
  currentRoomLabel: 'Salon / Séjour',
  visibleZones: ['Salon', 'Terrasse'],
  visibleItems: [
    {
      name: 'Canapé angle',
      zone: 'Salon',
      widthCm: 260,
      depthCm: 165,
      heightCm: 82,
      materialLabel: 'Gris tissu',
      distanceM: 3.4,
      horizontalPos: 'center',
    },
    {
      name: 'Table basse',
      zone: 'Salon',
      widthCm: 120,
      depthCm: 65,
      heightCm: 42,
      materialLabel: 'Chêne clair',
      distanceM: 2.1,
      horizontalPos: 'left',
    },
  ],
  visibleZombies: [],
  equippedWeaponLabel: null,
};

const ZOMBIE_SNAPSHOT_WITH_ENEMIES: SceneExportSnapshot = {
  mode: 'zombie',
  lightingPreset: 'starry_night',
  currentRoomLabel: 'Couloir principal',
  visibleZones: ['Couloir', 'Cuisine'],
  visibleItems: [
    {
      name: 'Porte cuisine',
      zone: 'Cuisine',
      widthCm: 85,
      depthCm: 10,
      heightCm: 205,
      materialLabel: 'Blanc',
      distanceM: 4.2,
      horizontalPos: 'right',
    },
  ],
  visibleZombies: [
    { distanceM: 3.1, distanceBand: 'proche', horizontalPos: 'left' },
    { distanceM: 7.4, distanceBand: 'moyen', horizontalPos: 'right' },
  ],
  equippedWeaponLabel: 'Fusil à pompe',
};

describe('nanoBananaPrompt', () => {
  it('exposes exact HD resolutions for each export aspect preset', () => {
    expect(EXPORT_ASPECT_RESOLUTIONS['16:9']).toEqual({ width: 1920, height: 1080 });
    expect(EXPORT_ASPECT_RESOLUTIONS['4:3']).toEqual({ width: 1440, height: 1080 });
    expect(EXPORT_ASPECT_RESOLUTIONS['9:16']).toEqual({ width: 1080, height: 1920 });
  });

  it('returns distinct non-empty style lists for visit and zombie modes', () => {
    const visitStyles = getAvailableStylesForMode('visit');
    const zombieStyles = getAvailableStylesForMode('zombie');

    expect(visitStyles.length).toBeGreaterThan(0);
    expect(zombieStyles.length).toBeGreaterThan(0);

    const visitIds = new Set(visitStyles.map((s) => s.id));
    for (const style of zombieStyles) {
      expect(visitIds.has(style.id)).toBe(false);
    }
  });

  it('builds visit prompts in FR and EN with room, lighting preset, and visible items', () => {
    const nightFr = buildNanoBananaPrompt(
      { ...VISIT_SNAPSHOT_BASE, lightingPreset: 'starry_night' },
      { styleId: 'arch_photo', language: 'fr' }
    );
    expect(nightFr).toContain('Salon / Séjour');
    expect(nightFr).toContain('2800K');
    expect(nightFr).toContain('piscine');
    expect(nightFr).toContain('Canapé angle');
    expect(nightFr).toContain('260×165×82 cm');
    expect(nightFr).toContain('Gris tissu');
    expect(nightFr).toContain('à gauche');

    const duskEn = buildNanoBananaPrompt(
      { ...VISIT_SNAPSHOT_BASE, lightingPreset: 'dusk' },
      { styleId: 'warm_scandi', language: 'en' }
    );
    expect(duskEn).toContain('Salon / Séjour');
    expect(duskEn).toContain('2800K');
    expect(duskEn).toContain('pool');
    expect(duskEn).toContain('260×165×82 cm');
    expect(duskEn).toContain('left');

    const sunnyFr = buildNanoBananaPrompt(
      { ...VISIT_SNAPSHOT_BASE, lightingPreset: 'sunny' },
      { styleId: 'arch_photo', language: 'fr' }
    );
    expect(sunnyFr.toLowerCase()).toContain('ensoleillé');
    expect(sunnyFr).not.toContain('2800K');
    expect(sunnyFr.toLowerCase()).not.toContain('clair de lune');
    expect(sunnyFr.toLowerCase()).not.toContain('éclairage de nuit');
  });

  it('builds zombie prompts with flashlight, weapon, and realistic visible zombies in FR and EN', () => {
    const frPrompt = buildNanoBananaPrompt(ZOMBIE_SNAPSHOT_WITH_ENEMIES, {
      styleId: 'horror_cinema',
      language: 'fr',
    });
    expect(frPrompt.toLowerCase()).toContain('lampe torche');
    expect(frPrompt).toContain('Fusil à pompe');
    expect(frPrompt).toContain('2 zombies visibles');
    expect(frPrompt).toContain('à gauche');
    expect(frPrompt).toContain('à droite');
    expect(frPrompt).toContain('proche');
    expect(frPrompt).toContain('peau blafarde texturée');
    expect(frPrompt).toContain('vêtements déchirés');

    const enPrompt = buildNanoBananaPrompt(ZOMBIE_SNAPSHOT_WITH_ENEMIES, {
      styleId: 'survival_game',
      language: 'en',
    });
    expect(enPrompt.toLowerCase()).toContain('flashlight');
    expect(enPrompt).toContain('Fusil à pompe');
    expect(enPrompt).toContain('2 zombies visible');
    expect(enPrompt).toContain('left');
    expect(enPrompt).toContain('right');
    expect(enPrompt).toContain('close');
    expect(enPrompt).toContain('pale textured skin');
    expect(enPrompt).toContain('torn dusty clothing');
  });

  it('handles zero visible zombies cleanly without broken text', () => {
    const emptySnapshot: SceneExportSnapshot = {
      ...ZOMBIE_SNAPSHOT_WITH_ENEMIES,
      visibleZombies: [],
    };
    const frPrompt = buildNanoBananaPrompt(emptySnapshot, {
      styleId: 'horror_cinema',
      language: 'fr',
    });
    expect(frPrompt.toLowerCase()).toContain('lampe torche');
    expect(frPrompt.toLowerCase()).toContain('tension nocturne');
    expect(frPrompt).not.toContain('undefined');
    expect(frPrompt).not.toContain('NaN');
    expect(frPrompt.toLowerCase()).not.toContain('0 zombie');
  });

  it('falls back gracefully on unknown styleId and contains zero protected IP terms', () => {
    expect(() =>
      buildNanoBananaPrompt(VISIT_SNAPSHOT_BASE, {
        styleId: 'unknown_style_xyz',
        language: 'fr',
      })
    ).not.toThrow();

    const visitFallback = buildNanoBananaPrompt(VISIT_SNAPSHOT_BASE, {
      styleId: 'unknown_style_xyz',
      language: 'fr',
    });
    const visitDefault = buildNanoBananaPrompt(VISIT_SNAPSHOT_BASE, {
      styleId: 'arch_photo',
      language: 'fr',
    });
    expect(visitFallback).toBe(visitDefault);

    const zombieFallback = buildNanoBananaPrompt(ZOMBIE_SNAPSHOT_WITH_ENEMIES, {
      styleId: 'arch_watercolor',
      language: 'en',
    });
    const zombieDefault = buildNanoBananaPrompt(ZOMBIE_SNAPSHOT_WITH_ENEMIES, {
      styleId: 'horror_cinema',
      language: 'en',
    });
    expect(zombieFallback).toBe(zombieDefault);

    // Exhaustive IP-neutrality check across modes, styles, lighting presets and languages
    for (const language of ['fr', 'en'] as const) {
      for (const style of getAvailableStylesForMode('visit')) {
        for (const preset of LIGHTING_PRESET_ORDER) {
          const text = buildNanoBananaPrompt(
            { ...VISIT_SNAPSHOT_BASE, lightingPreset: preset },
            { styleId: style.id, language }
          ).toLowerCase();
          for (const term of FORBIDDEN_BRAND_OR_FRANCHISE_TERMS) {
            expect(text).not.toContain(term);
          }
        }
      }
      for (const style of getAvailableStylesForMode('zombie')) {
        const text = buildNanoBananaPrompt(ZOMBIE_SNAPSHOT_WITH_ENEMIES, {
          styleId: style.id,
          language,
        }).toLowerCase();
        for (const term of FORBIDDEN_BRAND_OR_FRANCHISE_TERMS) {
          expect(text).not.toContain(term);
        }
      }
    }
  });
});
