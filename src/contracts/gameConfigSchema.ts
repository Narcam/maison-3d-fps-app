// =========================================================================
// Zod Schema Contract CD-02 — Game configuration (schemaVersion: 1)
// Stored outside Git in D:\Antigravity_Hub\Maison_3D_FPS\Données\game_config.json
// =========================================================================
import { z } from 'zod';
import { ensureZodJitless } from './zodBootstrap.ts';

ensureZodJitless();

export const SpawnPreferenceSchema = z.enum(['interior', 'terrace']);

export const SwingSignSchema = z.union([z.literal(1), z.literal(-1)]);

export const GameSettingsSchema = z.object({
  mouseSensitivity: z.number().finite().min(0.1).max(4.0).default(1.0),
  fov: z.number().finite().min(55).max(95).default(72),
  defaultSpawn: SpawnPreferenceSchema.default('interior'),
});

export const OpeningOverrideSchema = z.object({
  label: z.string().min(1).max(120).optional(),
  hingeSide: z.enum(['left', 'right', 'center']).default('left'),
  swingSign: SwingSignSchema.optional(),
  openAngleDeg: z.number().finite().min(-180).max(180).default(95),
  kind: z.enum(['swing', 'double_swing', 'sliding', 'garage']).default('swing'),
  defaultOpen: z.boolean().default(false),
});

export const InteriorDoorSchema = z.object({
  id: z.string().min(1).max(80),
  label: z.string().min(1).max(120),
  x: z.number().finite(),
  y: z.number().finite(),
  z: z.number().finite(),
  rotY: z.number().finite().default(0),
  w: z.number().finite().positive().max(10),
  h: z.number().finite().positive().max(5),
  d: z.number().finite().positive().max(1),
  hingeSide: z.enum(['left', 'right']).default('left'),
  swingSign: SwingSignSchema.optional(),
  openAngleDeg: z.number().finite().min(-180).max(180).default(95),
  color: z.string().min(1).default('ceramicWhite'),
});

export const ScorePlatformSchema = z.enum(['desktop', 'mobile']);

function buildDeterministicScoreId(entry: {
  platform: 'desktop' | 'mobile';
  durationSec: number;
  achievedAt: string;
}): string {
  const timeMs = Math.max(0, Math.round(entry.durationSec * 1000));
  const dateCompact = entry.achievedAt.replace(/[^0-9A-Za-z]/g, '').slice(0, 16);
  return `legacy_${entry.platform}_${timeMs}_${dateCompact}`.slice(0, 80);
}

export const HighScoreEntrySchema = z
  .object({
    id: z.string().min(1).max(80).optional(),
    playerName: z.string().min(1).max(40),
    mode: z.literal('zombie'),
    durationSec: z.number().finite().nonnegative(),
    zombiesEliminated: z.number().int().min(0).max(10),
    hpRemaining: z.number().int().min(0).max(100),
    achievedAt: z.string().datetime(),
    platform: ScorePlatformSchema.default('desktop'),
  })
  .transform((entry) => ({
    ...entry,
    id: entry.id ?? buildDeterministicScoreId(entry),
  }));

export const GameConfigSchema = z.object({
  schemaVersion: z.literal(1),
  updatedAt: z.string().datetime(),
  settings: GameSettingsSchema,
  openingOverrides: z.record(z.string(), OpeningOverrideSchema).default({}),
  interiorDoors: z.array(InteriorDoorSchema).default([]),
  highScores: z.array(HighScoreEntrySchema).max(50).default([]),
});

export type SpawnPreference = z.infer<typeof SpawnPreferenceSchema>;
export type ScorePlatform = z.infer<typeof ScorePlatformSchema>;
export type SwingSign = z.infer<typeof SwingSignSchema>;
export type GameSettings = z.infer<typeof GameSettingsSchema>;
export type OpeningOverride = z.infer<typeof OpeningOverrideSchema>;
export type InteriorDoorConfig = z.infer<typeof InteriorDoorSchema>;
export type HighScoreEntry = z.infer<typeof HighScoreEntrySchema>;
export type GameConfig = z.infer<typeof GameConfigSchema>;

export function createDefaultGameConfig(): GameConfig {
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    settings: {
      mouseSensitivity: 1.0,
      fov: 72,
      defaultSpawn: 'interior',
    },
    openingOverrides: {},
    interiorDoors: [],
    highScores: [],
  };
}

export function parseGameConfig(raw: unknown): GameConfig {
  ensureZodJitless();
  const res = GameConfigSchema.safeParse(raw);
  if (!res.success) {
    const first = res.error.issues[0];
    const path = first ? first.path.join('.') : 'racine';
    const msg = first ? first.message : 'Configuration invalide';
    throw new Error(`Configuration jeu invalide (${path}) : ${msg}`);
  }
  return res.data;
}
