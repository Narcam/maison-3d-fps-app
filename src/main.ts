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
import {
  DriveApiError,
  disconnectDrive,
  fetchPlanFromDrive,
  getDriveEnvConfig,
  getValidDriveToken,
  requestDriveAccessToken,
  resolveDriveFolderId,
  resolveDriveScoresFileId,
  resolveRequiredDriveScope,
} from './data/drivePlanLoader.ts';
import { DriveScoreSync } from './data/driveScoreSync.ts';
import { saveCachedPlan } from './data/planCache.ts';
import { persistHighScore, resolveHighScores } from './data/scoreStore.ts';
import { CoreEngine } from './engine/CoreEngine.ts';
import {
  STORAGE_MOBILE_ECO_KEY,
  resolveInitialEcoMode,
} from './engine/graphicsProfile.ts';
import { SoundEngine } from './audio/SoundEngine.ts';
import { HudManager } from './ui/HudManager.ts';
import {
  DEFAULT_LIGHTING_PRESET,
  getNextLightingPreset,
  isValidLightingPreset,
  type LightingPresetId,
} from './world/lightingPresets.ts';
import {
  buildNanoBananaPrompt,
  getAvailableStylesForMode,
  type ExportAspectPreset,
  type ExportLanguage,
  type SceneExportSnapshot,
} from './export/nanoBananaPrompt.ts';
import {
  isNativeShareAvailable,
  shareNanoBananaExport,
} from './export/nativeShare.ts';
import {
  isFullscreenSupported,
  isTouchMobileDevice,
} from './input/touchCapabilities.ts';
import { TouchControls } from './input/touchControls.ts';

ensureZodJitless();

const STORAGE_PLAYER_NAME_KEY = 'maison3d_player_name';
const STORAGE_ADVANCED_FX_KEY = 'maison3d_advanced_fx';
const STORAGE_VISIT_LIGHTING_KEY = 'maison3d_visit_lighting';

type AppPhase = 'welcome' | 'playing' | 'paused' | 'export' | 'defeated' | 'victory';

function formatExportTimestamp(date: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

function dataUrlToBlob(dataUrl: string): Blob | null {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(0, commaIdx);
  const mimeMatch = /^data:([^;,]+)/i.exec(header);
  const mime = mimeMatch ? mimeMatch[1] : 'image/png';
  const base64 = dataUrl.slice(commaIdx + 1);
  try {
    const binary = window.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below.
    }
  }
  const helper = document.createElement('textarea');
  helper.value = text;
  helper.setAttribute('readonly', '');
  helper.style.position = 'fixed';
  helper.style.left = '-9999px';
  helper.style.top = '0';
  document.body.appendChild(helper);
  helper.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  helper.remove();
  return ok;
}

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

function loadSavedMobileEcoPreference(): boolean | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_MOBILE_ECO_KEY);
    if (raw === null) return null;
    if (raw === '1' || raw === 'true') return true;
    if (raw === '0' || raw === 'false') return false;
    return null;
  } catch {
    return null;
  }
}

function saveMobileEcoPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_MOBILE_ECO_KEY, enabled ? '1' : '0');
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
  const touchMobileMode = isTouchMobileDevice();
  const loadedConfig = await loadGameConfigResult();
  const gameConfig: GameConfig = loadedConfig.config;
  let scoresFromServer = loadedConfig.fromServer;
  gameConfig.highScores = resolveHighScores(gameConfig.highScores, scoresFromServer);
  let playerName = loadSavedPlayerName();
  let advancedFxEnabled = loadAdvancedFxEnabled();
  const ecoResolution = resolveInitialEcoMode({
    isTouchMobile: touchMobileMode,
    savedPreference: loadSavedMobileEcoPreference(),
    search: window.location.search,
  });
  let mobileEcoEnabled = ecoResolution.ecoMode;
  let visitLightingPreset = loadVisitLightingPreset();
  let exportAspect: ExportAspectPreset = '16:9';
  let exportLanguage: ExportLanguage = 'fr';
  const exportStyleByMode: Record<GameModeId, string> = {
    visit: getAvailableStylesForMode('visit')[0]?.id ?? 'arch_photo',
    zombie: getAvailableStylesForMode('zombie')[0]?.id ?? 'horror_cinema',
  };
  let exportSnapshot: SceneExportSnapshot | null = null;
  let exportDataUrl: string | null = null;
  const soundEngine = new SoundEngine();
  let engine: CoreEngine | null = null;
  let touchControls: TouchControls | null = null;
  let saveTimeout: number | null = null;
  let driveSyncBusy = false;
  let scoreSyncBusy = false;
  let lastScoresSyncStatus: 'local' | 'synced' | 'error' = 'local';
  let lastScoresSyncMessage: string | undefined;
  const driveEnv = getDriveEnvConfig();
  const isProd = import.meta.env.PROD;
  const driveConfigured = driveEnv.clientId.length > 0;
  const scoresFileId = resolveDriveScoresFileId({ envFileId: driveEnv.scoresFileId });
  const requiredDriveScope = resolveRequiredDriveScope(scoresFileId);
  const scoresDriveConfigured = driveConfigured && scoresFileId !== null;

  const getScopedDriveToken = () =>
    getValidDriveToken(Date.now(), undefined, requiredDriveScope);

  const driveScoreSync =
    scoresDriveConfigured && scoresFileId
      ? new DriveScoreSync({
          fileId: scoresFileId,
          requiredScope: requiredDriveScope,
          onExternalUpdate: (scores) => {
            gameConfig.highScores = scores;
            hud.setWelcomeScores(scores);
            if (phase === 'victory') {
              hud.updateVictoryScores(scores);
            }
          },
        })
      : null;

  const refreshScoresSyncUi = (): void => {
    const hasToken = getScopedDriveToken() !== null;
    hud.setScoresSyncState({
      configured: scoresDriveConfigured,
      connected: hasToken,
      status: scoreSyncBusy ? 'syncing' : hasToken ? lastScoresSyncStatus : 'local',
      message: hasToken ? lastScoresSyncMessage : undefined,
    });
  };

  const refreshDriveUi = (): void => {
    const hasToken = getScopedDriveToken() !== null;
    hud.setDriveUiState({
      configured: driveConfigured,
      connected: hasToken,
      busy: driveSyncBusy,
      isProd,
    });
    refreshScoresSyncUi();
  };

  const pullSharedScoresFromDrive = async (showToastOnError = false): Promise<void> => {
    if (!driveScoreSync || scoreSyncBusy) return;
    if (!getScopedDriveToken()) {
      refreshScoresSyncUi();
      return;
    }

    scoreSyncBusy = true;
    refreshScoresSyncUi();
    try {
      const pulled = await driveScoreSync.pullSharedScores(gameConfig.highScores);
      if (pulled.synced) {
        gameConfig.highScores = pulled.scores;
        lastScoresSyncStatus = 'synced';
        lastScoresSyncMessage = undefined;
        hud.setWelcomeScores(pulled.scores);
        if (phase === 'victory') {
          hud.updateVictoryScores(pulled.scores);
        }
      } else {
        lastScoresSyncStatus = 'error';
        lastScoresSyncMessage = pulled.errorMessage;
        if (showToastOnError && pulled.errorMessage) {
          hud.showToast(pulled.errorMessage);
        }
      }
    } finally {
      scoreSyncBusy = false;
      refreshScoresSyncUi();
    }
  };

  const syncPlanFromDrive = async (interactive: boolean): Promise<void> => {
    if (!engine || driveSyncBusy) return;
    if (!driveConfigured) {
      if (interactive) {
        hud.showError('Connexion Google Drive non configurée (VITE_GOOGLE_CLIENT_ID manquant).');
      }
      return;
    }

    const folderId = resolveDriveFolderId({ envFolderId: driveEnv.defaultFolderId });
    if (!folderId) {
      if (interactive) {
        hud.showError('Dossier Google Drive non configuré (VITE_DRIVE_FOLDER_ID manquant ou invalide).');
      }
      return;
    }

    driveSyncBusy = true;
    refreshDriveUi();
    try {
      let token = getScopedDriveToken();
      if (!token) {
        if (!interactive) return;
        token = await requestDriveAccessToken(driveEnv.clientId, {
          scope: requiredDriveScope,
        });
      }

      const fetched = await fetchPlanFromDrive({
        accessToken: token.accessToken,
        folderId,
      });
      const syncedAt = fetched.modifiedTime ?? new Date().toISOString();
      saveCachedPlan(fetched.plan, {
        source: 'drive',
        driveModifiedTime: fetched.modifiedTime,
      });
      engine.loadPlan(fetched.plan, gameConfig.settings.defaultSpawn, false);
      hud.setPlanStatus(fetched.plan.metadata.name, 'drive', undefined, syncedAt);
      hud.showToast(`Plan synchronisé depuis Drive : ${fetched.plan.metadata.name}`);
      void pullSharedScoresFromDrive(false);
    } catch (err) {
      if (err instanceof DriveApiError && err.requiresReauth) {
        hud.showError(err.message);
      } else if (interactive) {
        const msg =
          err instanceof Error
            ? err.message
            : 'Erreur lors de la synchronisation avec Google Drive.';
        hud.showError(msg);
      }
    } finally {
      driveSyncBusy = false;
      refreshDriveUi();
    }
  };

  const rebuildExportPrompt = (): string => {
    if (!exportSnapshot) return '';
    const styleId = exportStyleByMode[exportSnapshot.mode];
    return buildNanoBananaPrompt(exportSnapshot, {
      styleId,
      language: exportLanguage,
    });
  };

  const openExportModal = (fromPlaying: boolean): void => {
    if (!engine) return;
    if (fromPlaying && phase !== 'playing') return;
    if (!fromPlaying && phase !== 'paused') return;

    // Capturer l'état et l'image AVANT toute modification d'overlay ou sortie du Pointer Lock.
    const snapshot = engine.inspectSceneForExport();
    if (!snapshot) {
      hud.showToast('Impossible de capturer la scène pour le moment.');
      return;
    }
    const dataUrl = engine.captureCleanFrameDataUrl(exportAspect);
    exportSnapshot = snapshot;
    exportDataUrl = dataUrl;

    const styles = getAvailableStylesForMode(snapshot.mode);
    if (!styles.some((s) => s.id === exportStyleByMode[snapshot.mode])) {
      exportStyleByMode[snapshot.mode] = styles[0]?.id ?? '';
    }

    phase = 'export';
    touchControls?.setEnabled(false);
    if (fromPlaying) {
      engine.pauseForExport();
    }
    hud.showExportModal(
      snapshot,
      dataUrl,
      exportAspect,
      exportLanguage,
      exportStyleByMode[snapshot.mode],
      rebuildExportPrompt()
    );
  };

  const closeExportModal = (): void => {
    if (phase !== 'export') return;
    phase = 'paused';
    exportSnapshot = null;
    exportDataUrl = null;
    hud.showPause(activeMode);
  };

  window.addEventListener('keydown', (ev) => {
    if (ev.code === 'Escape' && phase === 'export') {
      ev.preventDefault();
      closeExportModal();
    }
  });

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
    const effectiveSpawn: SpawnPreference = mode === 'zombie' ? 'interior' : spawn;
    if (mode !== 'zombie') {
      gameConfig.settings.defaultSpawn = spawn;
      scheduleConfigSave();
    }
    const pt = engine.startSession(mode, effectiveSpawn);
    touchControls?.setEnabled(true);
    hud.showPlaying(mode);
    hud.showToast(
      mode === 'zombie'
        ? `Bonne chance ${playerName} — 10 zombies rôdent !`
        : `Bienvenue ${playerName} — ${pt.label}`
    );
  };

  const downloadCurrentExportPng = (): void => {
    if (!exportSnapshot || !exportDataUrl) return;
    const blob = dataUrlToBlob(exportDataUrl);
    if (!blob) {
      hud.showToast('Erreur lors de la préparation du fichier PNG.');
      return;
    }
    const aspectSlug = exportAspect.replace(':', 'x');
    const filename = `maison3d_capture_${exportSnapshot.mode}_${aspectSlug}_${formatExportTimestamp()}.png`;
    triggerBlobDownload(blob, filename);
  };

  const handleTouchPause = (): void => {
    if (!engine || phase !== 'playing') return;
    phase = 'paused';
    touchControls?.setEnabled(false);
    engine.pauseSession();
    hud.showPause(activeMode);
  };

  const handleTouchFullscreenToggle = (): void => {
    if (!isFullscreenSupported()) return;
    void (async () => {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        } else {
          await document.documentElement.requestFullscreen();
        }
      } catch {
        // Ignore fullscreen rejection (e.g. browser policy).
      }
    })();
  };

  const hud = new HudManager({
    onStart: startModeSession,
    onRetryZombie: () => {
      startModeSession('zombie', 'interior');
    },
    onResume: () => {
      if (!engine) return;
      phase = 'playing';
      soundEngine.unlock();
      hud.showPlaying(activeMode);
      touchControls?.setEnabled(true);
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
    onToggleMobileEco: () => {
      mobileEcoEnabled = !mobileEcoEnabled;
      saveMobileEcoPreference(mobileEcoEnabled);
      engine?.setMobileEcoEnabled(mobileEcoEnabled);
      hud.setMobileEcoState(mobileEcoEnabled);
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
    onOpenExport: () => {
      openExportModal(false);
    },
    onCloseExport: () => {
      closeExportModal();
    },
    onExportAspectChange: (aspect: ExportAspectPreset) => {
      exportAspect = aspect;
      if (!engine || phase !== 'export') return;
      exportDataUrl = engine.captureCleanFrameDataUrl(aspect);
      hud.setExportCapture(exportDataUrl, aspect);
    },
    onExportLanguageChange: (language: ExportLanguage) => {
      exportLanguage = language;
      if (phase !== 'export' || !exportSnapshot) return;
      hud.setExportPrompt(rebuildExportPrompt());
    },
    onExportStyleChange: (styleId: string) => {
      if (!exportSnapshot) return;
      exportStyleByMode[exportSnapshot.mode] = styleId;
      if (phase !== 'export') return;
      hud.setExportPrompt(rebuildExportPrompt());
    },
    onRegenerateExportPrompt: () => {
      if (phase !== 'export' || !exportSnapshot) return;
      hud.setExportPrompt(rebuildExportPrompt());
    },
    onDownloadExportTxt: (text: string) => {
      if (!exportSnapshot) return;
      const filename = `maison3d_prompt_${exportSnapshot.mode}_${formatExportTimestamp()}.txt`;
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      triggerBlobDownload(blob, filename);
    },
    onCopyExportPrompt: (text: string) => {
      void (async () => {
        const ok = await copyTextToClipboard(text);
        if (ok) {
          hud.triggerCopyButtonFeedback();
        } else {
          hud.showToast('Impossible de copier automatiquement.');
        }
      })();
    },
    onShareExport: (text: string) => {
      if (!exportSnapshot || !exportDataUrl) return;
      const blob = dataUrlToBlob(exportDataUrl);
      const aspectSlug = exportAspect.replace(':', 'x');
      const filename = `maison3d_capture_${exportSnapshot.mode}_${aspectSlug}_${formatExportTimestamp()}.png`;
      void shareNanoBananaExport({
        pngBlob: blob,
        filename,
        promptText: text,
        onFallback: async () => {
          downloadCurrentExportPng();
          const copied = await copyTextToClipboard(text);
          hud.showToast(
            copied
              ? 'Partage indisponible : PNG téléchargé et prompt copié.'
              : 'Partage indisponible : PNG téléchargé.'
          );
        },
      });
    },
    onDownloadExportPng: () => {
      downloadCurrentExportPng();
    },
    onTouchPause: () => {
      handleTouchPause();
    },
    onTouchLightingCycle: () => {
      if (phase !== 'playing' || activeMode !== 'visit') return;
      applyVisitLightingPreset(getNextLightingPreset(visitLightingPreset), true);
    },
    onTouchExport: () => {
      openExportModal(true);
    },
    onTouchFullscreenToggle: () => {
      handleTouchFullscreenToggle();
    },
    onTouchDoorInteract: () => {
      if (phase !== 'playing') return;
      engine?.interactWithTargetedDoor();
    },
    onTouchFireStart: () => {
      if (phase !== 'playing') return;
      engine?.triggerPrimaryAction();
    },
    onTouchFireEnd: () => {
      engine?.triggerPrimaryRelease();
    },
    onTouchWeaponSlot: (slot: number) => {
      if (phase !== 'playing') return;
      engine?.selectWeaponSlot(slot);
    },
    onBackHome: () => {
      if (!engine) return;
      phase = 'welcome';
      activeMode = 'visit';
      exportSnapshot = null;
      exportDataUrl = null;
      touchControls?.setEnabled(false);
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
        hud.setPlanStatus(
          loaded.plan.metadata.name,
          loaded.source,
          loaded.warning,
          loaded.syncedAt
        );
        const toastLabel =
          loaded.source === 'live'
            ? 'Plan local rechargé.'
            : loaded.source === 'cache'
              ? 'Plan chargé depuis le cache local.'
              : 'Plan de démonstration rechargé.';
        hud.showToast(toastLabel);
      })();
    },
    onImportPlanFile: (file: File) => {
      void (async () => {
        if (!engine) return;
        try {
          const loaded = await parsePlanFile(file);
          engine.loadPlan(loaded.plan, gameConfig.settings.defaultSpawn, false);
          hud.setPlanStatus(loaded.plan.metadata.name, loaded.source, undefined, loaded.syncedAt);
          hud.showToast(`Plan importé : ${loaded.plan.metadata.name}`);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Fichier invalide.';
          hud.showError(msg);
        }
      })();
    },
    onDriveSync: () => {
      void syncPlanFromDrive(true);
    },
    onDriveDisconnect: () => {
      disconnectDrive();
      lastScoresSyncStatus = 'local';
      lastScoresSyncMessage = undefined;
      refreshDriveUi();
      hud.showToast('Déconnecté de Google Drive.');
    },
    onOpenScores: () => {
      if (driveScoreSync && getScopedDriveToken()) {
        void pullSharedScoresFromDrive(false);
      } else {
        refreshScoresSyncUi();
      }
    },
    onRefreshScores: () => {
      void pullSharedScoresFromDrive(true);
    },
  });

  refreshDriveUi();

  hud.setTouchMobileMode(touchMobileMode);
  hud.setNativeShareAvailable(isNativeShareAvailable());
  hud.setFullscreenActive(Boolean(document.fullscreenElement));
  document.addEventListener('fullscreenchange', () => {
    hud.setFullscreenActive(Boolean(document.fullscreenElement));
  });

  if (touchMobileMode) {
    const joystickZone = document.getElementById('touch-joystick-zone');
    const joystickBase = document.getElementById('touch-joystick-base');
    const joystickKnob = document.getElementById('touch-joystick-knob');
    const lookZone = document.getElementById('touch-look-zone');
    if (joystickZone && joystickBase && joystickKnob && lookZone) {
      touchControls = new TouchControls({
        joystickZone,
        joystickBase,
        joystickKnob,
        lookZone,
        onMoveChange: (vector) => {
          engine?.setTouchMoveInput(vector.x, vector.y);
        },
        onLookDelta: (deltaX, deltaY) => {
          engine?.applyTouchLookDelta(deltaX, deltaY);
        },
        onJump: () => {
          if (phase === 'playing') {
            engine?.triggerTouchJump();
          }
        },
      });
    }
  }

  hud.setPlayerName(playerName);
  hud.setSelectedSpawn(gameConfig.settings.defaultSpawn);
  hud.setSensitivity(gameConfig.settings.mouseSensitivity);
  hud.setAudioState(soundEngine.getVolume(), soundEngine.isMuted(), soundEngine.isMusicMuted());
  hud.setAdvancedEffectsState(advancedFxEnabled);
  hud.setMobileEcoState(mobileEcoEnabled);
  hud.setLightingPreset(visitLightingPreset);
  hud.setWelcomeScores(gameConfig.highScores);

  try {
    const initialPlan = await loadInitialPlan();
    hud.setPlanStatus(
      initialPlan.plan.metadata.name,
      initialPlan.source,
      initialPlan.warning,
      initialPlan.syncedAt
    );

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
            touchControls?.setEnabled(false);
            engine?.setSessionPaused(true);
            hud.showPause(activeMode);
          }
        },
        onDoorTargetChange: (target) => {
          hud.setDoorTarget(target);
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
        onExportCapture: () => {
          openExportModal(true);
        },
        onZombieDefeat: (snapshot) => {
          phase = 'defeated';
          touchControls?.setEnabled(false);
          engine?.pauseForDefeat();
          hud.showDefeat(snapshot);
        },
        onZombieVictory: (snapshot) => {
          phase = 'victory';
          touchControls?.setEnabled(false);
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
                platform: touchMobileMode ? 'mobile' : 'desktop',
              },
              scoresFromServer
            );
            if (res.savedToServer) {
              scoresFromServer = true;
            }
            hud.setWelcomeScores(res.scores);
            hud.showVictory(snapshot, res.scores, res.isNewRecord, res.entry.id);

            if (driveScoreSync && getScopedDriveToken()) {
              scoreSyncBusy = true;
              refreshScoresSyncUi();
              const pushed = await driveScoreSync.pushMergedScore(res.entry, res.scores);
              scoreSyncBusy = false;
              if (pushed.pushed) {
                gameConfig.highScores = pushed.scores;
                lastScoresSyncStatus = 'synced';
                lastScoresSyncMessage = undefined;
                hud.setWelcomeScores(pushed.scores);
                hud.updateVictoryScores(pushed.scores, res.entry.id);
              } else {
                lastScoresSyncStatus = 'error';
                lastScoresSyncMessage = pushed.errorMessage;
              }
              refreshScoresSyncUi();
            } else {
              driveScoreSync?.broadcastScores(res.scores);
            }
          })();
        },
      },
      touchMobileMode,
      mobileEcoEnabled
    );
    engine.setPlayerName(playerName);
    engine.setMouseSensitivity(gameConfig.settings.mouseSensitivity);
    engine.setAdvancedEffectsEnabled(advancedFxEnabled);
    engine.setVisitLightingPreset(visitLightingPreset);
    engine.teleportToSpawn(gameConfig.settings.defaultSpawn);
    engine.startLoop();
    hud.setReady(true);

    if (
      driveConfigured &&
      getScopedDriveToken() !== null &&
      resolveDriveFolderId({ envFolderId: driveEnv.defaultFolderId }) !== null
    ) {
      void syncPlanFromDrive(false);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Erreur d\'initialisation 3D ou physique.';
    hud.showFatalError(msg);
  }
}

void bootstrap();
