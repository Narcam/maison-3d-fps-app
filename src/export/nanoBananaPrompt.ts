// =========================================================================
// nanoBananaPrompt — Pure types and positive, IP-neutral prompt generator
// for Nano Banana HD image-to-image enhancement (Visit & Zombie modes).
// =========================================================================
import type { LightingPresetId } from '../world/lightingPresets.ts';

export type ExportAspectPreset = '16:9' | '4:3' | '9:16';

export interface ExportResolution {
  readonly width: number;
  readonly height: number;
}

export const EXPORT_ASPECT_RESOLUTIONS: Readonly<Record<ExportAspectPreset, ExportResolution>> = {
  '16:9': { width: 1920, height: 1080 },
  '4:3': { width: 1440, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
};

export type ExportLanguage = 'fr' | 'en';

export type VisitStyleId = 'arch_photo' | 'warm_scandi' | 'cinema_mag' | 'arch_watercolor';

export type ZombieStyleId = 'horror_cinema' | 'survival_game' | 'dark_graphic_novel';

export type ExportStyleId = VisitStyleId | ZombieStyleId;

export interface ExportStyleOption {
  readonly id: ExportStyleId;
  readonly label: string;
}

export type HorizontalPosition = 'left' | 'center' | 'right';

export type ZombieDistanceBand = 'proche' | 'moyen' | 'eloigne';

export interface VisibleSceneItem {
  name: string;
  zone: string;
  widthCm: number;
  depthCm: number;
  heightCm: number;
  materialLabel: string;
  distanceM: number;
  horizontalPos: HorizontalPosition;
}

export interface VisibleZombieInfo {
  distanceM: number;
  distanceBand: ZombieDistanceBand;
  horizontalPos: HorizontalPosition;
}

export interface SceneExportSnapshot {
  mode: 'visit' | 'zombie';
  lightingPreset: LightingPresetId;
  currentRoomLabel: string | null;
  visibleZones: string[];
  visibleItems: VisibleSceneItem[];
  visibleZombies: VisibleZombieInfo[];
  equippedWeaponLabel: string | null;
}

export interface BuildNanoBananaPromptOptions {
  styleId: string;
  language: ExportLanguage;
}

interface StyleDefinition extends ExportStyleOption {
  readonly descriptionFr: string;
  readonly descriptionEn: string;
}

const VISIT_STYLES: readonly StyleDefinition[] = [
  {
    id: 'arch_photo',
    label: "Photographie d'architecture réaliste",
    descriptionFr:
      "Photographie d'architecture contemporaine ultra-réaliste, prise au boîtier plein format avec un objectif grand-angle rectiligne, textures PBR naturelles (bois veiné, carrelage minéral, enduit mural subtil, verre réfléchissant), grain photographique fin et équilibre tonal fidèle.",
    descriptionEn:
      'Ultra-realistic contemporary architectural photograph shot on a full-frame camera with a rectilinear wide-angle lens, natural physical textures (grained wood, mineral tile, subtle wall plaster, reflective glass), fine photographic grain, and faithful tonal balance.',
  },
  {
    id: 'warm_scandi',
    label: 'Intérieur chaleureux scandinave',
    descriptionFr:
      "Photographie éditoriale d'intérieur scandinave chaleureux, matières douces et organiques, bois clairs nuancés, textiles en lin tissé, lumière enveloppante et atmosphère sereine et accueillante.",
    descriptionEn:
      'Warm Scandinavian editorial interior photograph featuring soft organic materials, nuanced light oak woods, woven linen textiles, enveloping illumination, and a serene, welcoming atmosphere.',
  },
  {
    id: 'cinema_mag',
    label: 'Magazine déco cinématographique',
    descriptionFr:
      "Photographie de magazine de décoration à la composition cinématographique, contraste maîtrisé, profondeur de champ subtile, matières riches et mises en lumière sculpturales soulignant les volumes de la maison.",
    descriptionEn:
      'Cinematic interior design magazine photograph with controlled contrast, subtle depth of field, rich surface materials, and sculptural lighting accents emphasizing the architectural volumes of the house.',
  },
  {
    id: 'arch_watercolor',
    label: "Aquarelle d'architecture contemporaine",
    descriptionFr:
      "Illustration à l'aquarelle d'architecture contemporaine sur papier coton texturé, lavis translucides nuancés, traits fins à l'encre sépia précisant la perspective et les ouvertures, lumière poétique et touches de pigments délicates.",
    descriptionEn:
      'Contemporary architectural watercolor illustration on textured cotton paper, translucent layered washes, delicate sepia ink linework defining perspective and openings, poetic light, and refined pigment touches.',
  },
];

const ZOMBIE_STYLES: readonly StyleDefinition[] = [
  {
    id: 'horror_cinema',
    label: "Cinéma d'horreur réaliste",
    descriptionFr:
      "Image fixe de cinéma d'horreur psychologique réaliste en 35 mm, grain argentique marqué, contraste profond, ombres denses, optique anamorphique discrète et rendu photo-réaliste des textures et matières.",
    descriptionEn:
      'Realistic psychological horror film still shot on 35mm, pronounced film grain, deep contrast, dense shadows, subtle anamorphic optics, and photorealistic surface textures and materials.',
  },
  {
    id: 'survival_game',
    label: 'Rendu jeu vidéo survival moderne',
    descriptionFr:
      'Rendu temps réel photoréaliste de jeu vidéo de survie moderne, éclairage volumétrique précis dans le faisceau lumineux, micro-textures de surfaces humides et poussiéreuses, réflexions physiques subtiles et profondeur atmosphérique tendue.',
    descriptionEn:
      'Photorealistic modern survival video game render featuring precise volumetric dust in the flashlight beam, damp and dusty surface micro-textures, subtle physical reflections, and tense atmospheric depth.',
  },
  {
    id: 'dark_graphic_novel',
    label: 'Roman graphique sombre texturé',
    descriptionFr:
      "Case de roman graphique sombre hautement texturé, encrage expressif et hachures précises dans les zones d'ombre, palette nocturne désaturée rehaussée par le cône de lumière chaude de la lampe torche, matières granuleuses et cadrage dramatique.",
    descriptionEn:
      'Highly textured dark graphic novel frame with expressive inking and crisp cross-hatching in deep shadows, a desaturated nocturnal palette pierced by the warm cone of the flashlight, gritty textures, and dramatic framing.',
  },
];

const DEFAULT_STYLE_BY_MODE: Readonly<Record<'visit' | 'zombie', ExportStyleId>> = {
  visit: 'arch_photo',
  zombie: 'horror_cinema',
};

const LIGHTING_DESCRIPTIONS_FR: Readonly<Record<LightingPresetId, string>> = {
  dawn:
    "Ambiance d'aube douce : ciel pastel rosé et bleu pâle à l'horizon, lumière rasante tiède du soleil levant, ombres longues et délicates, luminosité naturelle fraîche et sereine.",
  sunny:
    'Ambiance de jour ensoleillé : ciel bleu dégagé avec nuages légers, lumière du soleil vive et naturelle pénétrant franchement par les ouvertures, ombres franches et couleurs claires et équilibrées.',
  cloudy:
    'Ambiance de jour nuageux : ciel gris clair couvert, lumière naturelle diffuse et homogène, ombres très douces, rendu minéral apaisant et lisible sur toutes les surfaces.',
  dusk:
    "Ambiance de crépuscule flamboyant : ciel orangé-cuivré à l'horizon passant au bleu profond au zénith, derniers rayons dorés rasants complétés par l'allumage progressif des éclairages chauds intérieurs (2800K) et extérieurs de la terrasse et de la façade, et reflet lumineux turquoise subtil à la surface de l'eau de la piscine.",
  starry_night:
    "Ambiance de nuit étoilée : ciel bleu nuit parsemé d'étoiles et doux clair de lune argenté à l'extérieur, contrastant avec les éclairages chauds intérieurs (2800K) et les appliques extérieures de la terrasse et de la façade qui réchauffent les volumes, et un reflet lumineux turquoise marqué à la surface de l'eau de la piscine.",
};

const LIGHTING_DESCRIPTIONS_EN: Readonly<Record<LightingPresetId, string>> = {
  dawn:
    'Soft dawn atmosphere: pastel peach and pale blue sky along the horizon, warm low raking light from the rising sun, long delicate shadows, and crisp, serene natural illumination.',
  sunny:
    'Sunny daylight atmosphere: clear blue sky with light clouds, bright natural sunlight streaming cleanly through the openings, crisp shadows, and balanced true-to-life colors.',
  cloudy:
    'Overcast daylight atmosphere: bright pale gray sky, soft diffused natural light evenly filling the space, gentle shadows, and calm, legible rendering across every surface.',
  dusk:
    'Glowing dusk atmosphere: copper-orange horizon fading into deep indigo zenith, final golden raking rays paired with warm interior lighting (2800K) and soft exterior terrace and facade lights, plus a subtle turquoise luminous reflection across the swimming pool water.',
  starry_night:
    'Starry night atmosphere: deep midnight sky filled with stars and gentle silvery moonlight outdoors, richly contrasted with warm interior lighting (2800K) and exterior terrace and facade sconces illuminating the architecture, plus a vivid turquoise luminous reflection across the swimming pool water.',
};

function getStyleDefinitionsForMode(mode: 'visit' | 'zombie'): readonly StyleDefinition[] {
  return mode === 'zombie' ? ZOMBIE_STYLES : VISIT_STYLES;
}

export function getAvailableStylesForMode(mode: 'visit' | 'zombie'): ExportStyleOption[] {
  return getStyleDefinitionsForMode(mode).map(({ id, label }) => ({ id, label }));
}

function resolveStyleDefinition(mode: 'visit' | 'zombie', styleId: string): StyleDefinition {
  const styles = getStyleDefinitionsForMode(mode);
  const found = styles.find((entry) => entry.id === styleId);
  if (found) return found;
  const defaultId = DEFAULT_STYLE_BY_MODE[mode];
  return styles.find((entry) => entry.id === defaultId) ?? styles[0]!;
}

function formatHorizontalPos(pos: HorizontalPosition, language: ExportLanguage): string {
  if (language === 'en') {
    if (pos === 'left') return 'left';
    if (pos === 'right') return 'right';
    return 'center';
  }
  if (pos === 'left') return 'à gauche';
  if (pos === 'right') return 'à droite';
  return 'au centre';
}

function formatZombieDistanceBand(band: ZombieDistanceBand, language: ExportLanguage): string {
  if (language === 'en') {
    if (band === 'proche') return 'close';
    if (band === 'moyen') return 'at medium distance';
    return 'far';
  }
  if (band === 'proche') return 'proche';
  if (band === 'moyen') return 'à distance moyenne';
  return 'éloigné';
}

function formatVisibleItemLine(item: VisibleSceneItem, language: ExportLanguage): string {
  const pos = formatHorizontalPos(item.horizontalPos, language);
  const dims = `${item.widthCm}×${item.depthCm}×${item.heightCm} cm`;
  if (language === 'en') {
    return `- ${item.name} (${item.zone}, ${pos}, ${dims}, material: ${item.materialLabel})`;
  }
  return `- ${item.name} (${item.zone}, ${pos}, ${dims}, matériau : ${item.materialLabel})`;
}

function formatVisibleZombieSummary(
  zombies: readonly VisibleZombieInfo[],
  language: ExportLanguage
): string {
  const count = zombies.length;
  const details = zombies
    .map((z) => {
      const pos = formatHorizontalPos(z.horizontalPos, language);
      const band = formatZombieDistanceBand(z.distanceBand, language);
      const dist = z.distanceM.toFixed(1);
      if (language === 'en') {
        return `${pos} (${band}, ~${dist} m)`;
      }
      return `${pos} (${band}, ~${dist} m)`;
    })
    .join('; ');

  if (language === 'en') {
    const noun = count === 1 ? '1 zombie visible in frame' : `${count} zombies visible in frame`;
    return `${noun}: ${details}. Render them as realistic, believable creatures with pale textured skin, torn dusty clothing, and natural menacing postures strictly at the exact positions shown in the 3D capture.`;
  }

  const noun = count === 1 ? '1 zombie visible dans le cadre' : `${count} zombies visibles dans le cadre`;
  return `${noun} : ${details}. Les rendre en créatures réalistes et crédibles (peau blafarde texturée, vêtements déchirés et poussiéreux, postures menaçantes naturelles) strictement aux positions exactes de la capture 3D.`;
}

export function buildNanoBananaPrompt(
  snapshot: SceneExportSnapshot,
  options: BuildNanoBananaPromptOptions
): string {
  const language: ExportLanguage = options.language === 'en' ? 'en' : 'fr';
  const style = resolveStyleDefinition(snapshot.mode, options.styleId);
  const styleText = language === 'en' ? style.descriptionEn : style.descriptionFr;

  const sections: string[] = [];

  if (snapshot.mode === 'visit') {
    if (language === 'en') {
      sections.push(
        'Enhance this 3D capture into a high-resolution image while staying strictly faithful to the eye-level viewpoint, architectural layout, proportions, perspective, openings, and exact furniture placement of the reference image.'
      );
      if (snapshot.currentRoomLabel) {
        sections.push(`Current room / vantage point: ${snapshot.currentRoomLabel}.`);
      }
      if (snapshot.visibleZones.length > 0) {
        sections.push(`Visible zones: ${snapshot.visibleZones.join(', ')}.`);
      }
      sections.push(`Lighting and atmosphere: ${LIGHTING_DESCRIPTIONS_EN[snapshot.lightingPreset]}`);
      sections.push(`Visual style: ${styleText}`);
      if (snapshot.visibleItems.length > 0) {
        const lines = snapshot.visibleItems.map((item) => formatVisibleItemLine(item, language));
        sections.push(`Key visible elements to render accurately:\n${lines.join('\n')}`);
      }
    } else {
      sections.push(
        "Sublimer cette capture 3D en image haute définition en restant strictement fidèle au point de vue à hauteur d'œil, à l'architecture, aux proportions, à la perspective, aux ouvertures et à l'emplacement exact du mobilier de l'image de référence."
      );
      if (snapshot.currentRoomLabel) {
        sections.push(`Pièce / point de vue actuel : ${snapshot.currentRoomLabel}.`);
      }
      if (snapshot.visibleZones.length > 0) {
        sections.push(`Zones visibles : ${snapshot.visibleZones.join(', ')}.`);
      }
      sections.push(`Ambiance lumineuse : ${LIGHTING_DESCRIPTIONS_FR[snapshot.lightingPreset]}`);
      sections.push(`Style visuel : ${styleText}`);
      if (snapshot.visibleItems.length > 0) {
        const lines = snapshot.visibleItems.map((item) => formatVisibleItemLine(item, language));
        sections.push(`Éléments visibles à restituer fidèlement :\n${lines.join('\n')}`);
      }
    }
    return sections.join('\n\n');
  }

  // Zombie mode
  if (language === 'en') {
    sections.push(
      'Transform this 3D capture into a high-resolution tense nocturnal scene while strictly preserving the real architecture, eye-level perspective, proportions, openings, and exact furniture positions from the reference image.'
    );
    if (snapshot.currentRoomLabel) {
      sections.push(`Current room / location: ${snapshot.currentRoomLabel}.`);
    }
    if (snapshot.visibleZones.length > 0) {
      sections.push(`Visible zones: ${snapshot.visibleZones.join(', ')}.`);
    }
    sections.push(
      'Lighting and atmosphere: tense nighttime interior and surroundings plunged in darkness, illuminated exclusively by the directional flashlight beam revealing crisp surface textures, subtle airborne dust, and dramatic deep shadows beyond the cone of light.'
    );
    if (snapshot.equippedWeaponLabel) {
      sections.push(
        `Foreground detail: keep the equipped weapon (${snapshot.equippedWeaponLabel}) held naturally in the lower-right foreground, dimly grazed by the ambient bounce of the flashlight.`
      );
    }
    if (snapshot.visibleZombies.length > 0) {
      sections.push(`Creatures present: ${formatVisibleZombieSummary(snapshot.visibleZombies, language)}`);
    } else {
      sections.push(
        'Atmosphere focus: emphasize the eerie nocturnal tension of the quiet, darkened house swept solely by the beam of the flashlight, highlighting every architectural corner and shadow.'
      );
    }
    sections.push(`Visual style: ${styleText}`);
    if (snapshot.visibleItems.length > 0) {
      const lines = snapshot.visibleItems.map((item) => formatVisibleItemLine(item, language));
      sections.push(`Key visible elements of the house to preserve:\n${lines.join('\n')}`);
    }
  } else {
    sections.push(
      "Transformer cette capture 3D en image nocturne tendue haute définition en préservant strictement l'architecture réelle, le point de vue à hauteur d'œil, les proportions, les ouvertures et les emplacements exacts du mobilier de l'image de référence."
    );
    if (snapshot.currentRoomLabel) {
      sections.push(`Pièce / emplacement actuel : ${snapshot.currentRoomLabel}.`);
    }
    if (snapshot.visibleZones.length > 0) {
      sections.push(`Zones visibles : ${snapshot.visibleZones.join(', ')}.`);
    }
    sections.push(
      "Ambiance lumineuse : atmosphère nocturne tendue dans la maison plongée dans l'obscurité, éclairée uniquement par le faisceau directionnel de la lampe torche révélant les textures, de fines poussières en suspension et des ombres marquées au-delà du cône de lumière."
    );
    if (snapshot.equippedWeaponLabel) {
      sections.push(
        `Premier plan : conserver l'arme tenue en main (${snapshot.equippedWeaponLabel}) au premier plan en bas à droite, légèrement effleurée par le reflet indirect de la lampe torche.`
      );
    }
    if (snapshot.visibleZombies.length > 0) {
      sections.push(`Créatures présentes : ${formatVisibleZombieSummary(snapshot.visibleZombies, language)}`);
    } else {
      sections.push(
        "Tension atmosphérique : mettre l'accent sur la tension nocturne de la maison plongée dans l'obscurité silencieuse sous le faisceau de la lampe torche, en soulignant les volumes, les angles et les ombres profondes."
      );
    }
    sections.push(`Style visuel : ${styleText}`);
    if (snapshot.visibleItems.length > 0) {
      const lines = snapshot.visibleItems.map((item) => formatVisibleItemLine(item, language));
      sections.push(`Éléments visibles de la maison à préserver :\n${lines.join('\n')}`);
    }
  }

  return sections.join('\n\n');
}
