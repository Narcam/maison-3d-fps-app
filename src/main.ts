// =========================================================================
// Application Bootstrap — Maison_3D_FPS (Lot 2B)
// =========================================================================
import './contracts/zodBootstrap.ts';
import './styles.css';
import { ensureZodJitless } from './contracts/zodBootstrap.ts';
import type { GameConfig, SpawnPreference } from './contracts/gameConfigSchema.ts';
import type { GameModeId } from './modes/IGameMode.ts';
import {
  loadGameConfigResult,
  loadInitialPlan,
  parsePlanFile,
  saveGameConfig,
} from './data/planLoader.ts';
import { persistHighScore, resolveHighScores } from './data/scoreStore.ts';
import { CoreEngine } from './engine/CoreEngine.ts';
import { SoundEngine } from './audio/SoundEngine.ts';
import { HudManager } from './ui/HudManager.ts';
import {
  DEFAULT_LIGHTING_PRESET,
  getNextLightingPreset,
  isValidLightingPreset,
  type LightingPresetId,
} from './world/lightingPresets.ts';

ensureZodJitless();

const STORAGE_PLAYER_NAME_KEY = 'maison3d_player_name';
const STORAGE_ADVANCED_FX_KEY = 'maison3d_advanced_fx';
const STORAGE_VISIT_LIGHTING_KEY = 'maison3d_visit_lighting';

type AppPhase = 'welcome' | 'playing' | 'paused' | 'defeated' | 'victory';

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

function loadAdvancedFxEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(STORAGE_ADVANCED_FX_KEY);
    if (raw === null) return true;
    return raw !== '0';
  } catch {
    return true;
  }
}

function saveAdvancedFxEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_ADVANCED_FX_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors.
  }
}

function loadVisitLightingPreset(): LightingPresetId {
  try {
    const raw = window.localStorage.getItem(STORAGE_VISIT_LIGHTING_KEY);
    return isValidLightingPreset(raw) ? raw : DEFAULT_LIGHTING_PRESET;
  } catch {
    return DEFAULT_LIGHTING_PRESET;
  }
}

function saveVisitLightingPreset(preset: LightingPresetId): void {
  try {
    window.localStorage.setItem(STORAGE_VISIT_LIGHTING_KEY, preset);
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
  let activeMode: GameModeId = 'visit';
  const loadedConfig = await loadGameConfigResult();
  const gameConfig: GameConfig = loadedConfig.config;
  let scoresFromServer = loadedConfig.fromServer;
  gameConfig.highScores = resolveHighScores(gameConfig.highScores, scoresFromServer);
  let playerName = loadSavedPlayerName();
  let advancedFxEnabled = loadAdvancedFxEnabled();
  let visitLightingPreset = loadVisitLightingPreset();
  const soundEngine = new SoundEngine();
  let engine: CoreEngine | null = null;
  let saveTimeout: number | null = null;

  const applyVisitLightingPreset = (preset: LightingPresetId, showToastFeedback: boolean): void => {
    visitLightingPreset = preset;
    saveVisitLightingPreset(preset);
    engine?.setVisitLightingPreset(preset);
    hud.setLightingPreset(preset);
    if (showToastFeedback) {
      hud.showLightingToast(preset);
    }
  };

  const scheduleConfigSave = (): void => {
    if (saveTimeout !== null) {
      window.clearTimeout(saveTimeout);
    }
    saveTimeout = window.setTimeout(() => {
      saveTimeout = null;
      void saveGameConfig(gameConfig);
    }, 350);
  };

  const startModeSession = (mode: GameModeId, spawn: SpawnPreference): void => {
    if (!engine) return;
    activeMode = mode;
    phase = 'playing';
    soundEngine.unlock();
    gameConfig.settings.defaultSpawn = spawn;
    scheduleConfigSave();
    const pt = engine.startSession(mode, spawn);
    hud.showPlaying(mode);
    hud.showToast(
      mode === 'zombie'
        ? `Bonne chance ${playerName} — 10 zombies rôdent !`
        : `Bienvenue ${playerName} — ${pt.label}`
    );
  };

  const hud = new HudManager({
    onStart: startModeSession,
    onRetryZombie: () => {
      startModeSession('zombie', gameConfig.settings.defaultSpawn);
    },
    onResume: () => {
      if (!engine) return;
      phase = 'playing';
      soundEngine.unlock();
      hud.showPlaying(activeMode);
      engine.resumeSession();
    },
    onTeleportSpawn: (spawn: SpawnPreference) => {
      if (!engine || activeMode !== 'visit') return;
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
      hud.setAudioState(soundEngine.getVolume(), soundEngine.isMuted(), soundEngine.isMusicMuted());
    },
    onToggleMute: () => {
      soundEngine.unlock();
      soundEngine.toggleMute();
      hud.setAudioState(soundEngine.getVolume(), soundEngine.isMuted(), soundEngine.isMusicMuted());
    },
    onToggleMusicMute: () => {
      soundEngine.unlock();
      soundEngine.toggleMusicMute();
      hud.setAudioState(soundEngine.getVolume(), soundEngine.isMuted(), soundEngine.isMusicMuted());
    },
    onToggleAdvancedEffects: () => {
      advancedFxEnabled = !advancedFxEnabled;
      saveAdvancedFxEnabled(advancedFxEnabled);
      engine?.setAdvancedEffectsEnabled(advancedFxEnabled);
      hud.setAdvancedEffectsState(advancedFxEnabled);
    },
    onLightingPresetChange: (preset: LightingPresetId) => {
      applyVisitLightingPreset(preset, false);
    },
    onBackHome: () => {
      if (!engine) return;
      phase = 'welcome';
      activeMode = 'visit';
      engine.stopSession();
      hud.setWelcomeScores(resolveHighScores(gameConfig.highScores, scoresFromServer));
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
  hud.setAudioState(soundEngine.getVolume(), soundEngine.isMuted(), soundEngine.isMusicMuted());
  hud.setAdvancedEffectsState(advancedFxEnabled);
  hud.setLightingPreset(visitLightingPreset);
  hud.setWelcomeScores(gameConfig.highScores);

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
            engine?.setSessionPaused(true);
            hud.showPause(activeMode);
          }
        },
        onDoorTargetChange: (target) => {
          hud.setDoorPrompt(target ? target.promptText : null);
        },
        onZombieHudUpdate: (snapshot) => {
          hud.updateZombieHud(snapshot);
        },
        onPlayerHit: () => {
          hud.triggerDamageFlash();
        },
        onHitConfirm: () => {
          hud.triggerHitmarker();
        },
        onPickupToast: (message) => {
          hud.showToast(message);
        },
        onLightingCycle: () => {
          if (phase !== 'playing' || activeMode !== 'visit') return;
          applyVisitLightingPreset(getNextLightingPreset(visitLightingPreset), true);
        },
        onZombieDefeat: (snapshot) => {
          phase = 'defeated';
          engine?.pauseForDefeat();
          hud.showDefeat(snapshot);
        },
        onZombieVictory: (snapshot) => {
          phase = 'victory';
          engine?.pauseForVictory();
          void (async () => {
            const res = await persistHighScore(
              gameConfig,
              {
                playerName: snapshot.playerName,
                timeMs: snapshot.elapsedMs,
                dateIso: new Date().toISOString(),
                hpRemaining: snapshot.hp,
                zombiesEliminated: snapshot.zombiesTotal,
              },
              scoresFromServer
            );
            if (res.savedToServer) {
              scoresFromServer = true;
            }
            hud.setWelcomeScores(res.scores);
            hud.showVictory(snapshot, res.scores, res.isNewRecord, res.entry.id);
          })();
        },
      }
    );
    engine.setPlayerName(playerName);
    engine.setMouseSensitivity(gameConfig.settings.mouseSensitivity);
    engine.setAdvancedEffectsEnabled(advancedFxEnabled);
    engine.setVisitLightingPreset(visitLightingPreset);
    engine.teleportToSpawn(gameConfig.settings.defaultSpawn);
    engine.startLoop();
    hud.setReady(true);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur d\'initialisation 3D ou physique.';
    hud.showFatalError(msg);
  }
}

void bootstrap();
