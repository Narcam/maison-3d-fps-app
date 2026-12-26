// =========================================================================
// Application Bootstrap — Maison_3D_FPS (Lot 1B)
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
import { SoundEngine } from './audio/SoundEngine.ts';
import { HudManager } from './ui/HudManager.ts';

ensureZodJitless();

const STORAGE_PLAYER_NAME_KEY = 'maison3d_player_name';

type AppPhase = 'welcome' | 'playing' | 'paused';

function loadSavedPlayerName(): string {
  try {
    const raw = window.localStorage.getItem(STORAGE_PLAYER_NAME_KEY);
    if (!raw) return 'Joueur';
    const trimmed = raw.trim().slice(0, 24);
    return trimmed.length > 0 ? trimmed : 'Joueur';
  } catch {
    return 'Joueur';
  }
}

function savePlayerName(name: string): void {
  try {
    window.localStorage.setItem(STORAGE_PLAYER_NAME_KEY, name);
  } catch {
    // Ignore storage errors.
  }
}

async function bootstrap(): Promise<void> {
  const container = document.getElementById('canvas-container');
  if (!container) {
    throw new Error('Conteneur 3D introuvable.');
  }

  let phase: AppPhase = 'welcome';
  let gameConfig: GameConfig = await loadGameConfig();
  let playerName = loadSavedPlayerName();
  const soundEngine = new SoundEngine();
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
      soundEngine.unlock();
      gameConfig.settings.defaultSpawn = spawn;
      scheduleConfigSave();
      const pt = engine.startSession('visit', spawn);
      hud.showPlaying();
      hud.showToast(`Bienvenue ${playerName} — ${pt.label}`);
    },
    onResume: () => {
      if (!engine) return;
      phase = 'playing';
      soundEngine.unlock();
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
    onPlayerNameChange: (name: string) => {
      playerName = name.trim().slice(0, 24) || 'Joueur';
      savePlayerName(playerName);
      engine?.setPlayerName(playerName);
    },
    onVolumeChange: (volume: number) => {
      soundEngine.unlock();
      soundEngine.setVolume(volume);
      if (volume > 0 && soundEngine.isMuted()) {
        soundEngine.setMuted(false);
      }
      hud.setAudioState(soundEngine.getVolume(), soundEngine.isMuted());
    },
    onToggleMute: () => {
      soundEngine.unlock();
      soundEngine.toggleMute();
      hud.setAudioState(soundEngine.getVolume(), soundEngine.isMuted());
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
        engine.loadPlan(
          loaded.plan,
          gameConfig.settings.defaultSpawn,
          loaded.source === 'demo'
        );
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
          engine.loadPlan(loaded.plan, gameConfig.settings.defaultSpawn, false);
          hud.setPlanStatus(loaded.plan.metadata.name, loaded.source);
          hud.showToast(`Plan importé : ${loaded.plan.metadata.name}`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Fichier invalide.';
          hud.showError(msg);
        }
      })();
    },
  });

  hud.setPlayerName(playerName);
  hud.setSelectedSpawn(gameConfig.settings.defaultSpawn);
  hud.setSensitivity(gameConfig.settings.mouseSensitivity);
  hud.setAudioState(soundEngine.getVolume(), soundEngine.isMuted());

  try {
    const initialPlan = await loadInitialPlan();
    hud.setPlanStatus(initialPlan.plan.metadata.name, initialPlan.source, initialPlan.warning);

    engine = await CoreEngine.create(
      container,
      initialPlan.plan,
      gameConfig,
      initialPlan.source === 'demo',
      soundEngine,
      {
        onLockChange: (locked) => {
          if (phase === 'playing' && !locked) {
            phase = 'paused';
            hud.showPause();
          }
        },
        onDoorTargetChange: (target) => {
          hud.setDoorPrompt(target ? target.promptText : null);
        },
      }
    );
    engine.setPlayerName(playerName);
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
