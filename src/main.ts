// =========================================================================
// Application Bootstrap — Maison_3D_FPS (Lot 1A)
// =========================================================================
import './contracts/zodBootstrap.ts';
import './styles.css';
import { ensureZodJitless } from './contracts/zodBootstrap.ts';
import type { GameConfig, SpawnPreference } from './contracts/gameConfigSchema.ts';
import {
  loadGameConfig,
  loadInitialPlan,
  parsePlanFile,
  saveGameConfig,
} from './data/planLoader.ts';
import { CoreEngine } from './engine/CoreEngine.ts';
import { HudManager } from './ui/HudManager.ts';

ensureZodJitless();

type AppPhase = 'welcome' | 'playing' | 'paused';

async function bootstrap(): Promise<void> {
  const container = document.getElementById('canvas-container');
  if (!container) {
    throw new Error('Conteneur 3D introuvable.');
  }

  let phase: AppPhase = 'welcome';
  let gameConfig: GameConfig = await loadGameConfig();
  let engine: CoreEngine | null = null;
  let saveTimeout: number | null = null;

  const scheduleConfigSave = (): void => {
    if (saveTimeout !== null) {
      window.clearTimeout(saveTimeout);
    }
    saveTimeout = window.setTimeout(() => {
      saveTimeout = null;
      void saveGameConfig(gameConfig);
    }, 350);
  };

  const hud = new HudManager({
    onStart: (spawn: SpawnPreference) => {
      if (!engine) return;
      phase = 'playing';
      gameConfig.settings.defaultSpawn = spawn;
      scheduleConfigSave();
      const pt = engine.startSession('visit', spawn);
      hud.showPlaying();
      hud.showToast(`Départ : ${pt.label}`);
    },
    onResume: () => {
      if (!engine) return;
      phase = 'playing';
      hud.showPlaying();
      engine.resumeSession();
    },
    onTeleportSpawn: (spawn: SpawnPreference) => {
      if (!engine) return;
      const pt = engine.teleportToSpawn(spawn);
      gameConfig.settings.defaultSpawn = spawn;
      scheduleConfigSave();
      hud.showToast(`Déplacé vers : ${pt.label}`);
    },
    onSensitivityChange: (value: number) => {
      gameConfig.settings.mouseSensitivity = value;
      engine?.setMouseSensitivity(value);
      scheduleConfigSave();
    },
    onBackHome: () => {
      if (!engine) return;
      phase = 'welcome';
      engine.stopSession();
      hud.showWelcome();
    },
    onReloadPlan: () => {
      void (async () => {
        if (!engine) return;
        const loaded = await loadInitialPlan();
        engine.loadPlan(loaded.plan, gameConfig.settings.defaultSpawn);
        hud.setPlanStatus(loaded.plan.metadata.name, loaded.source, loaded.warning);
        hud.showToast(
          loaded.source === 'live'
            ? 'Plan réel rechargé.'
            : 'Plan de démonstration rechargé.'
        );
      })();
    },
    onImportPlanFile: (file: File) => {
      void (async () => {
        if (!engine) return;
        try {
          const loaded = await parsePlanFile(file);
          engine.loadPlan(loaded.plan, gameConfig.settings.defaultSpawn);
          hud.setPlanStatus(loaded.plan.metadata.name, loaded.source);
          hud.showToast(`Plan importé : ${loaded.plan.metadata.name}`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Fichier invalide.';
          hud.showError(msg);
        }
      })();
    },
  });

  hud.setSelectedSpawn(gameConfig.settings.defaultSpawn);
  hud.setSensitivity(gameConfig.settings.mouseSensitivity);

  try {
    const initialPlan = await loadInitialPlan();
    hud.setPlanStatus(initialPlan.plan.metadata.name, initialPlan.source, initialPlan.warning);

    engine = await CoreEngine.create(
      container,
      initialPlan.plan,
      gameConfig.settings.fov,
      {
        onLockChange: (locked) => {
          if (phase === 'playing' && !locked) {
            phase = 'paused';
            hud.showPause();
          }
        },
      }
    );
    engine.setMouseSensitivity(gameConfig.settings.mouseSensitivity);
    engine.teleportToSpawn(gameConfig.settings.defaultSpawn);
    engine.startLoop();
    hud.setReady(true);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur d\'initialisation 3D ou physique.';
    hud.showFatalError(msg);
  }
}

void bootstrap();
