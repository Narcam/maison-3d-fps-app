// =========================================================================
// HudManager — Welcome screen, mode selector, player name, door prompt,
// Zombie HUD (HP, counter, timer, flashlight), damage flash, defeat & pause
// =========================================================================
import type {
  HighScoreEntry,
  ScorePlatform,
  SpawnPreference,
} from '../contracts/gameConfigSchema.ts';
import { filterHighScoresByPlatform } from '../data/scoreStore.ts';
import type { ScoreSyncState } from '../data/driveScoreSync.ts';
import type { PlanSourceKind } from '../data/planLoader.ts';
import type { GameModeId, ZombieHudSnapshot } from '../modes/IGameMode.ts';
import type { WeaponHudState, WeaponId } from '../combat/WeaponSystem.ts';
import {
  LIGHTING_PRESETS,
  isValidLightingPreset,
  type LightingPresetId,
} from '../world/lightingPresets.ts';
import {
  EXPORT_ASPECT_RESOLUTIONS,
  getAvailableStylesForMode,
  type ExportAspectPreset,
  type ExportLanguage,
  type SceneExportSnapshot,
} from '../export/nanoBananaPrompt.ts';
import { isFullscreenSupported } from '../input/touchCapabilities.ts';

export interface HudCallbacks {
  onStart: (mode: GameModeId, spawn: SpawnPreference) => void;
  onResume: () => void;
  onRetryZombie: () => void;
  onTeleportSpawn: (spawn: SpawnPreference) => void;
  onSensitivityChange: (value: number) => void;
  onPlayerNameChange: (name: string) => void;
  onVolumeChange: (volume: number) => void;
  onToggleMute: () => void;
  onToggleMusicMute: () => void;
  onToggleMobileEco: () => void;
  onToggleAdvancedEffects: () => void;
  onLightingPresetChange: (preset: LightingPresetId) => void;
  onOpenExport: () => void;
  onCloseExport: () => void;
  onExportAspectChange: (aspect: ExportAspectPreset) => void;
  onExportLanguageChange: (language: ExportLanguage) => void;
  onExportStyleChange: (styleId: string) => void;
  onRegenerateExportPrompt: () => void;
  onDownloadExportTxt: (text: string) => void;
  onCopyExportPrompt: (text: string) => void;
  onShareExport?: (text: string) => void;
  onDownloadExportPng: () => void;
  onTouchPause?: () => void;
  onTouchLightingCycle?: () => void;
  onTouchExport?: () => void;
  onTouchFullscreenToggle?: () => void;
  onTouchDoorInteract?: () => void;
  onTouchFireStart?: () => void;
  onTouchFireEnd?: () => void;
  onTouchWeaponSlot?: (slot: number) => void;
  onBackHome: () => void;
  onReloadPlan: () => void;
  onImportPlanFile: (file: File) => void;
  onDriveSync?: () => void;
  onDriveDisconnect?: () => void;
  onOpenScores?: () => void;
  onRefreshScores?: () => void;
}

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Élément d'interface introuvable : #${id}`);
  }
  return el as T;
}

export function formatChrono(elapsedSec: number): string {
  const safe = Math.max(0, elapsedSec);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe * 10) % 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function formatSceneSummary(snapshot: SceneExportSnapshot): string {
  const parts: string[] = [];
  const location = snapshot.currentRoomLabel ?? snapshot.visibleZones[0] ?? 'Vue générale';
  parts.push(location);

  const itemCount = snapshot.visibleItems.length;
  const zombieCount = snapshot.visibleZombies.length;

  if (itemCount === 0) {
    parts.push('aucun élément visible');
  } else if (zombieCount > 0) {
    parts.push(`${itemCount} élément${itemCount > 1 ? 's' : ''}`);
  } else {
    parts.push(`${itemCount} élément${itemCount > 1 ? 's' : ''} visible${itemCount > 1 ? 's' : ''}`);
  }

  if (zombieCount > 0) {
    parts.push(`${zombieCount} zombie${zombieCount > 1 ? 's' : ''} dans le cadre`);
  }

  return parts.join(' · ');
}

function isExportAspectPreset(value: string): value is ExportAspectPreset {
  return value === '16:9' || value === '4:3' || value === '9:16';
}

function isExportLanguage(value: string): value is ExportLanguage {
  return value === 'fr' || value === 'en';
}

export class HudManager {
  private readonly welcomeOverlay = getEl<HTMLElement>('welcome-overlay');
  private readonly pauseOverlay = getEl<HTMLElement>('pause-overlay');
  private readonly exportOverlay = getEl<HTMLElement>('export-overlay');
  private readonly defeatOverlay = getEl<HTMLElement>('defeat-overlay');
  private readonly victoryOverlay = getEl<HTMLElement>('victory-overlay');
  private readonly crosshair = getEl<HTMLElement>('crosshair');
  private readonly hitmarker = getEl<HTMLElement>('hitmarker');
  private readonly weaponBar = getEl<HTMLElement>('weapon-bar');
  private readonly weaponSlots: Record<WeaponId, HTMLElement> = {
    knife: getEl<HTMLElement>('weapon-slot-knife'),
    pistol: getEl<HTMLElement>('weapon-slot-pistol'),
    shotgun: getEl<HTMLElement>('weapon-slot-shotgun'),
    chainsaw: getEl<HTMLElement>('weapon-slot-chainsaw'),
  };
  private readonly inGameHint = getEl<HTMLElement>('in-game-hint');
  private readonly hintAttack = getEl<HTMLElement>('hint-attack');
  private readonly hintWeapons = getEl<HTMLElement>('hint-weapons');
  private readonly hintFlashlight = getEl<HTMLElement>('hint-flashlight');
  private readonly hintLighting = getEl<HTMLElement>('hint-lighting');
  private readonly doorPrompt = getEl<HTMLElement>('door-prompt');
  private readonly hudPlayerName = getEl<HTMLElement>('hud-player-name');
  private readonly pausePlayerName = getEl<HTMLElement>('pause-player-name');
  private readonly playerNameInput = getEl<HTMLInputElement>('player-name-input');
  private readonly zombieHud = getEl<HTMLElement>('zombie-hud');
  private readonly zombieHpText = getEl<HTMLElement>('zombie-hp-text');
  private readonly zombieHpFill = getEl<HTMLElement>('zombie-hp-fill');
  private readonly zombieCountText = getEl<HTMLElement>('zombie-count-text');
  private readonly zombieTimerText = getEl<HTMLElement>('zombie-timer-text');
  private readonly zombieFlashlightText = getEl<HTMLElement>('zombie-flashlight-text');
  private readonly damageFlash = getEl<HTMLElement>('damage-flash');
  private readonly defeatPlayerLabel = getEl<HTMLElement>('defeat-player-label');
  private readonly defeatTimeValue = getEl<HTMLElement>('defeat-time-value');
  private readonly defeatZombiesValue = getEl<HTMLElement>('defeat-zombies-value');
  private readonly btnDefeatRetry = getEl<HTMLButtonElement>('btn-defeat-retry');
  private readonly btnDefeatHome = getEl<HTMLButtonElement>('btn-defeat-home');
  private readonly victoryRecordBadge = getEl<HTMLElement>('victory-record-badge');
  private readonly victoryPlayerLabel = getEl<HTMLElement>('victory-player-label');
  private readonly victoryTimeValue = getEl<HTMLElement>('victory-time-value');
  private readonly victoryZombiesValue = getEl<HTMLElement>('victory-zombies-value');
  private readonly victoryScoresList = getEl<HTMLElement>('victory-scores-list');
  private readonly victoryScoresTabDesktop = getEl<HTMLButtonElement>('victory-scores-tab-desktop');
  private readonly victoryScoresTabMobile = getEl<HTMLButtonElement>('victory-scores-tab-mobile');
  private readonly victoryScoresSyncBadge = getEl<HTMLElement>('victory-scores-sync-badge');
  private readonly victoryScoresSyncHint = getEl<HTMLElement>('victory-scores-sync-hint');
  private readonly btnVictoryRetry = getEl<HTMLButtonElement>('btn-victory-retry');
  private readonly btnVictoryHome = getEl<HTMLButtonElement>('btn-victory-home');
  private readonly btnToggleScores = getEl<HTMLButtonElement>('btn-toggle-scores');
  private readonly welcomeScoresPanel = getEl<HTMLElement>('welcome-scores-panel');
  private readonly welcomeScoresList = getEl<HTMLElement>('welcome-scores-list');
  private readonly welcomeScoresTabDesktop = getEl<HTMLButtonElement>('welcome-scores-tab-desktop');
  private readonly welcomeScoresTabMobile = getEl<HTMLButtonElement>('welcome-scores-tab-mobile');
  private readonly welcomeScoresSyncBadge = getEl<HTMLElement>('welcome-scores-sync-badge');
  private readonly welcomeScoresSyncHint = getEl<HTMLElement>('welcome-scores-sync-hint');
  private readonly btnRefreshScores = getEl<HTMLButtonElement>('btn-refresh-scores');
  private readonly toast = getEl<HTMLElement>('toast');
  private readonly lightingToast = getEl<HTMLElement>('lighting-toast');
  private readonly lightingToastSwatch = getEl<HTMLElement>('lighting-toast-swatch');
  private readonly lightingToastLabel = getEl<HTMLElement>('lighting-toast-label');
  private readonly planStatusBadge = getEl<HTMLElement>('plan-status-badge');
  private readonly planNameLabel = getEl<HTMLElement>('plan-name-label');
  private readonly planSyncMeta = getEl<HTMLElement>('plan-sync-meta');
  private readonly driveConfigHint = getEl<HTMLElement>('drive-config-hint');
  private readonly welcomeError = getEl<HTMLElement>('welcome-error');
  private readonly modeVisitBtn = getEl<HTMLButtonElement>('mode-visit-btn');
  private readonly modeZombieBtn = getEl<HTMLButtonElement>('mode-zombie-btn');
  private readonly btnStart = getEl<HTMLButtonElement>('btn-start');
  private readonly btnDriveSync = getEl<HTMLButtonElement>('btn-drive-sync');
  private readonly btnDriveDisconnect = getEl<HTMLButtonElement>('btn-drive-disconnect');
  private readonly btnReloadPlan = getEl<HTMLButtonElement>('btn-reload-plan');
  private readonly btnImportPlan = getEl<HTMLButtonElement>('btn-import-plan');
  private readonly planFileInput = getEl<HTMLInputElement>('plan-file-input');
  private readonly welcomeSpawnSection = getEl<HTMLElement>('welcome-spawn-section');
  private readonly spawnInteriorBtn = getEl<HTMLButtonElement>('spawn-interior-btn');
  private readonly spawnTerraceBtn = getEl<HTMLButtonElement>('spawn-terrace-btn');
  private readonly sensitivitySlider = getEl<HTMLInputElement>('sensitivity-slider');
  private readonly sensitivityValue = getEl<HTMLElement>('sensitivity-value');
  private readonly volumeSlider = getEl<HTMLInputElement>('volume-slider');
  private readonly volumeValue = getEl<HTMLElement>('volume-value');
  private readonly btnToggleMute = getEl<HTMLButtonElement>('btn-toggle-mute');
  private readonly btnToggleMusicMute = getEl<HTMLButtonElement>('btn-toggle-music-mute');
  private readonly btnToggleEco = getEl<HTMLButtonElement>('btn-toggle-eco');
  private readonly ecoProfileHint = getEl<HTMLElement>('eco-profile-hint');
  private readonly btnToggleFx = getEl<HTMLButtonElement>('btn-toggle-fx');
  private readonly pauseLightingSection = getEl<HTMLElement>('pause-lighting-section');
  private readonly pauseTeleportSection = getEl<HTMLElement>('pause-teleport-section');
  private readonly lightingButtons: HTMLButtonElement[];
  private readonly pauseSpawnInterior = getEl<HTMLButtonElement>('pause-spawn-interior');
  private readonly pauseSpawnTerrace = getEl<HTMLButtonElement>('pause-spawn-terrace');
  private readonly btnOpenExport = getEl<HTMLButtonElement>('btn-open-export');
  private readonly btnResume = getEl<HTMLButtonElement>('btn-resume');
  private readonly btnBackHome = getEl<HTMLButtonElement>('btn-back-home');
  private readonly exportModeBadge = getEl<HTMLElement>('export-mode-badge');
  private readonly btnCloseExport = getEl<HTMLButtonElement>('btn-close-export');
  private readonly exportPreviewImg = getEl<HTMLImageElement>('export-preview-img');
  private readonly exportPreviewEmpty = getEl<HTMLElement>('export-preview-empty');
  private readonly exportSceneSummary = getEl<HTMLElement>('export-scene-summary');
  private readonly exportResolutionLabel = getEl<HTMLElement>('export-resolution-label');
  private readonly exportAspectSelect = getEl<HTMLSelectElement>('export-aspect-select');
  private readonly exportLangSelect = getEl<HTMLSelectElement>('export-lang-select');
  private readonly exportStyleSelect = getEl<HTMLSelectElement>('export-style-select');
  private readonly exportPromptTextarea = getEl<HTMLTextAreaElement>('export-prompt-textarea');
  private readonly btnRegeneratePrompt = getEl<HTMLButtonElement>('btn-regenerate-prompt');
  private readonly btnExportTxt = getEl<HTMLButtonElement>('btn-export-txt');
  private readonly btnExportCopy = getEl<HTMLButtonElement>('btn-export-copy');
  private readonly btnExportShare = getEl<HTMLButtonElement>('btn-export-share');
  private readonly btnExportPng = getEl<HTMLButtonElement>('btn-export-png');
  private readonly touchControlsLayer = getEl<HTMLElement>('touch-controls-layer');
  private readonly btnTouchPause = getEl<HTMLButtonElement>('btn-touch-pause');
  private readonly btnTouchLighting = getEl<HTMLButtonElement>('btn-touch-lighting');
  private readonly btnTouchExport = getEl<HTMLButtonElement>('btn-touch-export');
  private readonly btnTouchFullscreen = getEl<HTMLButtonElement>('btn-touch-fullscreen');
  private readonly btnTouchFullscreenLabel = getEl<HTMLElement>('btn-touch-fullscreen-label');
  private readonly btnTouchDoor = getEl<HTMLButtonElement>('btn-touch-door');
  private readonly touchWeaponBar = getEl<HTMLElement>('touch-weapon-bar');
  private readonly touchWeaponButtons: Record<WeaponId, HTMLButtonElement> = {
    knife: getEl<HTMLButtonElement>('touch-weapon-knife'),
    pistol: getEl<HTMLButtonElement>('touch-weapon-pistol'),
    shotgun: getEl<HTMLButtonElement>('touch-weapon-shotgun'),
    chainsaw: getEl<HTMLButtonElement>('touch-weapon-chainsaw'),
  };
  private readonly btnTouchFire = getEl<HTMLButtonElement>('btn-touch-fire');
  private readonly welcomeControlsNote = getEl<HTMLElement>('welcome-controls-note');
  private readonly sensitivityLabel = getEl<HTMLElement>('sensitivity-label');
  private readonly choiceGrid: HTMLElement | null;
  private readonly fatalOverlay = getEl<HTMLElement>('fatal-error');
  private readonly fatalMessage = getEl<HTMLElement>('fatal-message');
  private readonly btnFatalReload = getEl<HTMLButtonElement>('btn-fatal-reload');

  private activeMode: GameModeId = 'visit';
  private selectedMode: GameModeId = 'visit';
  private selectedSpawn: SpawnPreference = 'interior';
  private ready = false;
  private touchMobileMode = false;
  private mobileEcoEnabled = false;
  private activeScorePlatform: ScorePlatform = 'desktop';
  private welcomeScoresCache: readonly HighScoreEntry[] = [];
  private victoryScoresCache: readonly HighScoreEntry[] = [];
  private victoryHighlightId: string | undefined;
  private advancedEffectsPreference = true;
  private nativeShareAvailable = false;
  private toastTimer: number | null = null;
  private lightingToastTimer: number | null = null;
  private flashTimer: number | null = null;
  private hitmarkerTimer: number | null = null;
  private copyFeedbackTimer: number | null = null;
  private activeFirePointerId: number | null = null;
  private onTouchFireEndCb: (() => void) | undefined;

  constructor(callbacks: HudCallbacks) {
    this.choiceGrid = this.welcomeOverlay.querySelector<HTMLElement>('.choice-grid');
    this.lightingButtons = Array.from(
      this.pauseLightingSection.querySelectorAll<HTMLButtonElement>('button[data-lighting-preset]')
    );
    for (const btn of this.lightingButtons) {
      btn.addEventListener('click', () => {
        const raw = btn.dataset.lightingPreset;
        if (isValidLightingPreset(raw)) {
          this.setLightingPreset(raw);
          callbacks.onLightingPresetChange(raw);
        }
      });
    }

    this.modeVisitBtn.addEventListener('click', () => this.setSelectedMode('visit'));
    this.modeZombieBtn.addEventListener('click', () => this.setSelectedMode('zombie'));
    this.spawnInteriorBtn.addEventListener('click', () => this.setSelectedSpawn('interior'));
    this.spawnTerraceBtn.addEventListener('click', () => this.setSelectedSpawn('terrace'));

    this.playerNameInput.addEventListener('input', () => {
      const cleaned = this.playerNameInput.value.trim().slice(0, 24) || 'Joueur';
      this.hudPlayerName.textContent = cleaned;
      this.pausePlayerName.textContent = cleaned;
      callbacks.onPlayerNameChange(cleaned);
    });

    this.btnStart.addEventListener('click', () => {
      const cleaned = this.playerNameInput.value.trim().slice(0, 24) || 'Joueur';
      this.setPlayerName(cleaned);
      callbacks.onPlayerNameChange(cleaned);
      callbacks.onStart(this.selectedMode, this.selectedSpawn);
    });
    this.btnOpenExport.addEventListener('click', () => callbacks.onOpenExport());
    this.btnResume.addEventListener('click', () => callbacks.onResume());
    this.btnBackHome.addEventListener('click', () => callbacks.onBackHome());
    this.btnCloseExport.addEventListener('click', () => callbacks.onCloseExport());
    this.exportOverlay.addEventListener('click', (ev) => {
      if (ev.target === this.exportOverlay) {
        callbacks.onCloseExport();
      }
    });
    this.exportAspectSelect.addEventListener('change', () => {
      if (isExportAspectPreset(this.exportAspectSelect.value)) {
        callbacks.onExportAspectChange(this.exportAspectSelect.value);
      }
    });
    this.exportLangSelect.addEventListener('change', () => {
      if (isExportLanguage(this.exportLangSelect.value)) {
        callbacks.onExportLanguageChange(this.exportLangSelect.value);
      }
    });
    this.exportStyleSelect.addEventListener('change', () => {
      callbacks.onExportStyleChange(this.exportStyleSelect.value);
    });
    this.btnRegeneratePrompt.addEventListener('click', () => callbacks.onRegenerateExportPrompt());
    this.btnExportTxt.addEventListener('click', () => {
      callbacks.onDownloadExportTxt(this.exportPromptTextarea.value);
    });
    this.btnExportCopy.addEventListener('click', () => {
      callbacks.onCopyExportPrompt(this.exportPromptTextarea.value);
    });
    this.btnExportShare.addEventListener('click', () => {
      callbacks.onShareExport?.(this.exportPromptTextarea.value);
    });
    this.btnExportPng.addEventListener('click', () => callbacks.onDownloadExportPng());
    this.btnTouchPause.addEventListener('click', () => callbacks.onTouchPause?.());
    this.btnTouchLighting.addEventListener('click', () => callbacks.onTouchLightingCycle?.());
    this.btnTouchExport.addEventListener('click', () => callbacks.onTouchExport?.());
    this.btnTouchFullscreen.addEventListener('click', () => callbacks.onTouchFullscreenToggle?.());
    this.btnTouchDoor.addEventListener('click', () => callbacks.onTouchDoorInteract?.());
    this.onTouchFireEndCb = callbacks.onTouchFireEnd;

    const releaseFirePointer = (ev?: PointerEvent): void => {
      if (ev && this.activeFirePointerId !== null && ev.pointerId !== this.activeFirePointerId) {
        return;
      }
      if (this.activeFirePointerId === null) {
        return;
      }
      this.activeFirePointerId = null;
      this.btnTouchFire.classList.remove('is-firing');
      callbacks.onTouchFireEnd?.();
    };

    this.btnTouchFire.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (this.activeFirePointerId !== null) return;
      this.activeFirePointerId = ev.pointerId;
      if (typeof this.btnTouchFire.setPointerCapture === 'function') {
        try {
          this.btnTouchFire.setPointerCapture(ev.pointerId);
        } catch {
          // Ignore capture errors on synthetic pointers.
        }
      }
      this.btnTouchFire.classList.add('is-firing');
      callbacks.onTouchFireStart?.();
    });
    this.btnTouchFire.addEventListener('pointerup', releaseFirePointer);
    this.btnTouchFire.addEventListener('pointercancel', releaseFirePointer);
    this.btnTouchFire.addEventListener('lostpointercapture', releaseFirePointer);

    const weaponIds: WeaponId[] = ['knife', 'pistol', 'shotgun', 'chainsaw'];
    for (let idx = 0; idx < weaponIds.length; idx++) {
      const slotNum = idx + 1;
      const btn = this.touchWeaponButtons[weaponIds[idx]];
      btn.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
      });
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (!btn.disabled) {
          callbacks.onTouchWeaponSlot?.(slotNum);
        }
      });
    }
    this.btnDefeatRetry.addEventListener('click', () => callbacks.onRetryZombie());
    this.btnDefeatHome.addEventListener('click', () => callbacks.onBackHome());
    this.btnVictoryRetry.addEventListener('click', () => callbacks.onRetryZombie());
    this.btnVictoryHome.addEventListener('click', () => callbacks.onBackHome());
    this.btnToggleScores.addEventListener('click', () => {
      const hidden = this.welcomeScoresPanel.classList.toggle('hidden');
      this.btnToggleScores.textContent = hidden ? 'Meilleurs scores' : 'Masquer les scores';
      if (!hidden) {
        callbacks.onOpenScores?.();
      }
    });
    this.btnRefreshScores.addEventListener('click', () => {
      callbacks.onRefreshScores?.();
    });
    this.welcomeScoresTabDesktop.addEventListener('click', () => this.setScorePlatformTab('desktop'));
    this.welcomeScoresTabMobile.addEventListener('click', () => this.setScorePlatformTab('mobile'));
    this.victoryScoresTabDesktop.addEventListener('click', () => this.setScorePlatformTab('desktop'));
    this.victoryScoresTabMobile.addEventListener('click', () => this.setScorePlatformTab('mobile'));
    this.btnDriveSync.addEventListener('click', () => callbacks.onDriveSync?.());
    this.btnDriveDisconnect.addEventListener('click', () => callbacks.onDriveDisconnect?.());
    this.btnReloadPlan.addEventListener('click', () => callbacks.onReloadPlan());
    this.btnImportPlan.addEventListener('click', () => this.planFileInput.click());

    this.planFileInput.addEventListener('change', () => {
      const file = this.planFileInput.files?.[0];
      if (file) {
        callbacks.onImportPlanFile(file);
        this.planFileInput.value = '';
      }
    });

    this.pauseSpawnInterior.addEventListener('click', () => {
      this.setSelectedSpawn('interior');
      callbacks.onTeleportSpawn('interior');
    });
    this.pauseSpawnTerrace.addEventListener('click', () => {
      this.setSelectedSpawn('terrace');
      callbacks.onTeleportSpawn('terrace');
    });

    this.sensitivitySlider.addEventListener('input', () => {
      const value = Number.parseFloat(this.sensitivitySlider.value);
      this.sensitivityValue.textContent = value.toFixed(1).replace('.', ',');
      callbacks.onSensitivityChange(value);
    });

    this.volumeSlider.addEventListener('input', () => {
      const pct = Number.parseInt(this.volumeSlider.value, 10);
      this.volumeValue.textContent = `${pct} %`;
      callbacks.onVolumeChange(pct / 100);
    });

    this.btnToggleMute.addEventListener('click', () => {
      callbacks.onToggleMute();
    });

    this.btnToggleMusicMute.addEventListener('click', () => {
      callbacks.onToggleMusicMute();
    });

    this.btnToggleEco.addEventListener('click', () => {
      callbacks.onToggleMobileEco();
    });

    this.btnToggleFx.addEventListener('click', () => {
      if (this.mobileEcoEnabled) {
        return;
      }
      callbacks.onToggleAdvancedEffects();
    });

    this.btnFatalReload.addEventListener('click', () => {
      window.location.reload();
    });
  }

  public setTouchMobileMode(enabled: boolean): void {
    this.touchMobileMode = enabled;
    document.body.classList.toggle('touch-mobile', enabled);
    this.modeZombieBtn.classList.remove('hidden');
    this.modeZombieBtn.disabled = false;
    this.choiceGrid?.classList.remove('choice-grid-single');
    this.btnToggleScores.classList.remove('hidden');
    this.setScorePlatformTab(enabled ? 'mobile' : 'desktop');
    if (enabled) {
      this.welcomeControlsNote.innerHTML =
        'Déplacement : <strong>Joystick gauche</strong> (sprint auto à fond) · Caméra : <strong>Glisser</strong> · Sauter : <strong>Double-tap</strong> · Portes &amp; combat : boutons à droite';
      this.sensitivityLabel.textContent = 'Sensibilité tactile';
      const fsSupported = isFullscreenSupported();
      this.btnTouchFullscreen.classList.toggle('hidden', !fsSupported);
    } else {
      document.body.classList.remove('touch-zombie-active');
      this.welcomeControlsNote.innerHTML =
        'Déplacement : <strong>ZQSD</strong> ou flèches · Courir : <strong>Shift</strong> · Sauter : <strong>Espace</strong> · Ouvrir : <strong>E</strong> · Pause : <strong>Échap</strong>';
      this.sensitivityLabel.textContent = 'Sensibilité de la souris';
      this.touchControlsLayer.classList.add('hidden');
      this.btnTouchFire.classList.add('hidden');
      this.touchWeaponBar.classList.add('hidden');
    }
  }

  public setNativeShareAvailable(available: boolean): void {
    this.nativeShareAvailable = available;
    this.btnExportShare.classList.toggle('hidden', !available);
  }

  public setFullscreenActive(active: boolean): void {
    this.btnTouchFullscreenLabel.textContent = active ? 'Quitter' : 'Plein écran';
    this.btnTouchFullscreen.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  public setSelectedMode(mode: GameModeId): void {
    this.selectedMode = mode;
    this.modeVisitBtn.classList.toggle('active', mode === 'visit');
    this.modeZombieBtn.classList.toggle('active', mode === 'zombie');
    this.welcomeSpawnSection.classList.toggle('hidden', mode !== 'visit');
    this.updateStartButtonLabel();
  }

  private updateStartButtonLabel(): void {
    if (!this.ready) {
      this.btnStart.textContent = 'Préparation de la maison…';
      return;
    }
    this.btnStart.textContent =
      this.selectedMode === 'zombie' ? 'Lancer le Mode Zombie' : 'Commencer la visite';
  }

  public setPlayerName(name: string): void {
    const cleaned = name.trim().slice(0, 24) || 'Joueur';
    this.playerNameInput.value = cleaned;
    this.hudPlayerName.textContent = cleaned;
    this.pausePlayerName.textContent = cleaned;
  }

  public setSelectedSpawn(spawn: SpawnPreference): void {
    this.selectedSpawn = spawn;
    this.spawnInteriorBtn.classList.toggle('active', spawn === 'interior');
    this.spawnTerraceBtn.classList.toggle('active', spawn === 'terrace');
  }

  public setSensitivity(value: number): void {
    this.sensitivitySlider.value = value.toFixed(1);
    this.sensitivityValue.textContent = value.toFixed(1).replace('.', ',');
  }

  public setAudioState(volume: number, muted: boolean, musicMuted: boolean): void {
    const pct = Math.round(Math.min(1, Math.max(0, volume)) * 100);
    this.volumeSlider.value = String(pct);
    this.volumeValue.textContent = muted ? 'Muet' : `${pct} %`;
    this.btnToggleMute.textContent = muted ? 'Activer le son' : 'Muet';
    this.btnToggleMusicMute.textContent = musicMuted ? 'Musique OFF' : 'Musique ON';
  }

  private syncGraphicsControls(): void {
    this.btnToggleEco.textContent = this.mobileEcoEnabled ? 'Activé' : 'Désactivé';
    this.btnToggleEco.setAttribute('aria-pressed', this.mobileEcoEnabled ? 'true' : 'false');
    this.ecoProfileHint.classList.toggle('hidden', !this.mobileEcoEnabled);

    if (this.mobileEcoEnabled) {
      this.btnToggleFx.textContent = 'Auto OFF (Éco)';
      this.btnToggleFx.disabled = true;
      this.btnToggleFx.setAttribute('aria-disabled', 'true');
    } else {
      this.btnToggleFx.textContent = this.advancedEffectsPreference ? 'Activés' : 'Désactivés';
      this.btnToggleFx.disabled = false;
      this.btnToggleFx.removeAttribute('aria-disabled');
    }
  }

  public setMobileEcoState(enabled: boolean): void {
    this.mobileEcoEnabled = enabled;
    this.syncGraphicsControls();
  }

  public setAdvancedEffectsState(enabled: boolean): void {
    this.advancedEffectsPreference = enabled;
    this.syncGraphicsControls();
  }

  public setLightingPreset(preset: LightingPresetId): void {
    for (const btn of this.lightingButtons) {
      const isActive = btn.dataset.lightingPreset === preset;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }
  }

  private hideLightingToast(): void {
    if (this.lightingToastTimer !== null) {
      window.clearTimeout(this.lightingToastTimer);
      this.lightingToastTimer = null;
    }
    this.lightingToast.classList.remove('visible');
    this.lightingToast.setAttribute('aria-hidden', 'true');
  }

  public showLightingToast(preset: LightingPresetId): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }
    this.toast.classList.add('hidden');

    if (this.lightingToastTimer !== null) {
      window.clearTimeout(this.lightingToastTimer);
    }
    this.lightingToastSwatch.className = `lighting-swatch lighting-swatch-${preset}`;
    this.lightingToastLabel.textContent = LIGHTING_PRESETS[preset].label;
    this.lightingToast.setAttribute('aria-hidden', 'false');
    this.lightingToast.classList.add('visible');

    this.lightingToastTimer = window.setTimeout(() => {
      this.lightingToast.classList.remove('visible');
      this.lightingToast.setAttribute('aria-hidden', 'true');
      this.lightingToastTimer = null;
    }, 1500);
  }

  public setDoorTarget(
    target: { label: string; isOpen: boolean; promptText: string } | null
  ): void {
    if (!target) {
      this.doorPrompt.textContent = '';
      this.doorPrompt.classList.add('hidden');
      this.btnTouchDoor.classList.add('hidden');
      return;
    }
    if (this.touchMobileMode) {
      this.doorPrompt.textContent = '';
      this.doorPrompt.classList.add('hidden');
      const action = target.isOpen ? 'Fermer' : 'Ouvrir';
      this.btnTouchDoor.textContent = `${action} · ${target.label}`;
      this.btnTouchDoor.setAttribute('aria-label', `${action} ${target.label}`);
      this.btnTouchDoor.classList.remove('hidden');
      return;
    }
    this.btnTouchDoor.classList.add('hidden');
    this.doorPrompt.textContent = target.promptText;
    this.doorPrompt.classList.remove('hidden');
  }

  public setDoorPrompt(text: string | null): void {
    if (!text) {
      this.doorPrompt.textContent = '';
      this.doorPrompt.classList.add('hidden');
      this.btnTouchDoor.classList.add('hidden');
      return;
    }
    this.doorPrompt.textContent = text;
    this.doorPrompt.classList.remove('hidden');
  }

  public updateZombieHud(snapshot: ZombieHudSnapshot): void {
    const pct = Math.max(0, Math.min(100, (snapshot.hp / Math.max(1, snapshot.maxHp)) * 100));
    this.zombieHpText.textContent = `${snapshot.hp} / ${snapshot.maxHp} PV`;
    this.zombieHpFill.style.width = `${pct.toFixed(1)}%`;
    this.zombieCountText.textContent = `Zombies : ${snapshot.zombiesRemaining} / ${snapshot.zombiesTotal}`;
    this.zombieTimerText.textContent = formatChrono(snapshot.elapsedSec);
    this.zombieFlashlightText.textContent = `Lampe [F] : ${snapshot.flashlightOn ? 'ON' : 'OFF'}`;
    if (snapshot.weapons) {
      this.updateWeaponBar(snapshot.weapons);
    }
  }

  public updateWeaponBar(weapons: WeaponHudState): void {
    const ids: WeaponId[] = ['knife', 'pistol', 'shotgun', 'chainsaw'];
    for (const id of ids) {
      const slot = this.weaponSlots[id];
      const unlocked = weapons.unlocked[id];
      const active = weapons.active === id;
      slot.classList.toggle('locked', !unlocked);
      slot.classList.toggle('active', active);

      const touchBtn = this.touchWeaponButtons[id];
      touchBtn.classList.toggle('locked', !unlocked);
      touchBtn.classList.toggle('active', active);
      touchBtn.disabled = !unlocked;
      touchBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
    const isMelee = weapons.active === 'knife' || weapons.active === 'chainsaw';
    this.btnTouchFire.textContent = isMelee ? 'Frapper' : 'Tirer';
  }

  private releaseTouchFire(): void {
    if (this.activeFirePointerId !== null) {
      this.activeFirePointerId = null;
      this.btnTouchFire.classList.remove('is-firing');
      this.onTouchFireEndCb?.();
    } else {
      this.btnTouchFire.classList.remove('is-firing');
    }
  }

  public triggerHitmarker(): void {
    this.hitmarker.classList.remove('hidden');
    if (this.hitmarkerTimer !== null) {
      window.clearTimeout(this.hitmarkerTimer);
    }
    this.hitmarkerTimer = window.setTimeout(() => {
      this.hitmarker.classList.add('hidden');
      this.hitmarkerTimer = null;
    }, 130);
  }

  private setScorePlatformTab(platform: ScorePlatform): void {
    this.activeScorePlatform = platform;
    const isDesktop = platform === 'desktop';
    const pairs: Array<[HTMLButtonElement, boolean]> = [
      [this.welcomeScoresTabDesktop, isDesktop],
      [this.welcomeScoresTabMobile, !isDesktop],
      [this.victoryScoresTabDesktop, isDesktop],
      [this.victoryScoresTabMobile, !isDesktop],
    ];
    for (const [btn, active] of pairs) {
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    this.renderScoresInto(this.welcomeScoresList, this.welcomeScoresCache, undefined, platform);
    this.renderScoresInto(
      this.victoryScoresList,
      this.victoryScoresCache,
      this.victoryHighlightId,
      platform
    );
  }

  public renderScoresInto(
    container: HTMLElement,
    scores: readonly HighScoreEntry[],
    highlightId?: string,
    platform: ScorePlatform = this.activeScorePlatform
  ): void {
    const filtered = filterHighScoresByPlatform(scores, platform);
    container.innerHTML = '';
    if (filtered.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'scores-empty';
      empty.textContent =
        platform === 'mobile'
          ? 'Aucun score Mobile enregistré pour le moment. Terminez une partie Zombie sur mobile pour ouvrir le classement.'
          : 'Aucun score Desktop enregistré pour le moment. Terminez une partie Zombie sur ordinateur pour ouvrir le classement.';
      container.appendChild(empty);
      return;
    }

    const table = document.createElement('table');
    table.className = 'scores-table';

    const thead = document.createElement('thead');
    const headRow = document.createElement('tr');
    for (const label of ['#', 'Joueur', 'Temps', 'Date']) {
      const th = document.createElement('th');
      th.textContent = label;
      headRow.appendChild(th);
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    filtered.forEach((entry, idx) => {
      const tr = document.createElement('tr');
      if (highlightId && entry.id === highlightId) {
        tr.className = 'is-current';
      }

      const tdRank = document.createElement('td');
      tdRank.textContent = String(idx + 1);

      const tdName = document.createElement('td');
      tdName.textContent = entry.playerName;

      const tdTime = document.createElement('td');
      tdTime.textContent = formatChrono(entry.durationSec);

      const tdDate = document.createElement('td');
      const d = new Date(entry.achievedAt);
      tdDate.textContent = Number.isNaN(d.getTime())
        ? '-'
        : d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' });

      tr.append(tdRank, tdName, tdTime, tdDate);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    container.appendChild(table);
  }

  public setWelcomeScores(scores: readonly HighScoreEntry[]): void {
    this.welcomeScoresCache = scores;
    this.renderScoresInto(
      this.welcomeScoresList,
      scores,
      undefined,
      this.activeScorePlatform
    );
  }

  public updateVictoryScores(scores: readonly HighScoreEntry[], highlightId?: string): void {
    this.victoryScoresCache = scores;
    if (highlightId !== undefined) {
      this.victoryHighlightId = highlightId;
    }
    this.renderScoresInto(
      this.victoryScoresList,
      scores,
      this.victoryHighlightId,
      this.activeScorePlatform
    );
  }

  public setScoresSyncState(state: ScoreSyncState): void {
    const badges = [this.welcomeScoresSyncBadge, this.victoryScoresSyncBadge];
    const hints = [this.welcomeScoresSyncHint, this.victoryScoresSyncHint];

    let badgeText = 'Classement local';
    let badgeClass = 'scores-sync-badge is-local';
    let hintText = '';

    if (state.configured && state.connected) {
      if (state.status === 'syncing') {
        badgeText = 'Synchronisation Drive…';
        badgeClass = 'scores-sync-badge is-syncing';
      } else if (state.status === 'error') {
        badgeText = 'Classement local';
        badgeClass = 'scores-sync-badge is-local';
        hintText = state.message ?? 'Synchronisation Drive indisponible.';
      } else {
        badgeText = 'Classement partagé Google Drive';
        badgeClass = 'scores-sync-badge is-drive';
        if (state.message) {
          hintText = state.message;
        }
      }
      this.btnRefreshScores.classList.remove('hidden');
      this.btnRefreshScores.disabled = state.status === 'syncing';
    } else {
      this.btnRefreshScores.classList.add('hidden');
      this.btnRefreshScores.disabled = false;
      if (state.configured) {
        hintText = 'Connectez-vous à Google Drive sur l’accueil pour partager votre score.';
      }
    }

    for (const badge of badges) {
      badge.textContent = badgeText;
      badge.className = badgeClass;
    }
    for (const hint of hints) {
      hint.textContent = hintText;
      hint.classList.toggle('hidden', hintText.length === 0);
    }
  }

  public triggerDamageFlash(): void {
    this.damageFlash.classList.remove('hidden');
    if (this.flashTimer !== null) {
      window.clearTimeout(this.flashTimer);
    }
    this.flashTimer = window.setTimeout(() => {
      this.damageFlash.classList.add('hidden');
      this.flashTimer = null;
    }, 240);
  }

  public setPlanStatus(
    planName: string,
    source: PlanSourceKind,
    warning?: string,
    syncedAt?: string
  ): void {
    this.planNameLabel.textContent = planName;
    if (source === 'live') {
      this.planStatusBadge.textContent = 'Plan local';
      this.planStatusBadge.className = 'badge badge-live';
    } else if (source === 'drive') {
      this.planStatusBadge.textContent = 'Google Drive';
      this.planStatusBadge.className = 'badge badge-drive';
    } else if (source === 'cache') {
      this.planStatusBadge.textContent = 'Cache local';
      this.planStatusBadge.className = 'badge badge-cache';
    } else if (source === 'file') {
      this.planStatusBadge.textContent = 'Import manuel';
      this.planStatusBadge.className = 'badge badge-file';
    } else {
      this.planStatusBadge.textContent = 'Plan démo';
      this.planStatusBadge.className = 'badge badge-demo';
    }

    if (syncedAt) {
      const parsedDate = new Date(syncedAt);
      if (!Number.isNaN(parsedDate.getTime())) {
        const formatted = parsedDate.toLocaleString('fr-FR', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });
        this.planSyncMeta.textContent = `Synchronisé le ${formatted}`;
        this.planSyncMeta.classList.remove('hidden');
      } else {
        this.planSyncMeta.textContent = '';
        this.planSyncMeta.classList.add('hidden');
      }
    } else {
      this.planSyncMeta.textContent = '';
      this.planSyncMeta.classList.add('hidden');
    }

    if (warning) {
      this.welcomeError.textContent = warning;
      this.welcomeError.classList.remove('hidden');
    } else {
      this.welcomeError.textContent = '';
      this.welcomeError.classList.add('hidden');
    }
  }

  public setDriveUiState(state: {
    configured: boolean;
    connected: boolean;
    busy?: boolean;
    isProd: boolean;
  }): void {
    const busy = Boolean(state.busy);
    this.btnReloadPlan.classList.toggle('hidden', state.isProd);

    if (!state.configured) {
      this.btnDriveSync.classList.add('hidden');
      this.btnDriveDisconnect.classList.add('hidden');
      this.driveConfigHint.textContent =
        'Google Drive non configuré (import manuel ou plan local disponible).';
      this.driveConfigHint.classList.remove('hidden');
      return;
    }

    this.driveConfigHint.textContent = '';
    this.driveConfigHint.classList.add('hidden');
    this.btnDriveSync.classList.remove('hidden');
    this.btnDriveSync.disabled = busy;
    if (busy) {
      this.btnDriveSync.textContent = 'Synchronisation…';
    } else {
      this.btnDriveSync.textContent = state.connected
        ? 'Synchroniser Drive'
        : 'Connexion Google Drive';
    }
    this.btnDriveDisconnect.classList.toggle('hidden', !state.connected || busy);
  }

  public setReady(ready: boolean): void {
    this.ready = ready;
    this.btnStart.disabled = !ready;
    this.updateStartButtonLabel();
  }

  public showWelcome(): void {
    this.activeMode = 'visit';
    this.releaseTouchFire();
    document.body.classList.remove('touch-zombie-active');
    this.hideLightingToast();
    this.welcomeOverlay.classList.remove('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.exportOverlay.classList.add('hidden');
    this.defeatOverlay.classList.add('hidden');
    this.victoryOverlay.classList.add('hidden');
    this.crosshair.classList.add('hidden');
    this.hitmarker.classList.add('hidden');
    this.weaponBar.classList.add('hidden');
    this.inGameHint.classList.add('hidden');
    this.hintAttack.classList.add('hidden');
    this.hintWeapons.classList.add('hidden');
    this.hintFlashlight.classList.add('hidden');
    this.hintLighting.classList.add('hidden');
    this.hudPlayerName.classList.add('hidden');
    this.zombieHud.classList.add('hidden');
    this.damageFlash.classList.add('hidden');
    this.touchControlsLayer.classList.add('hidden');
    this.btnTouchFire.classList.add('hidden');
    this.touchWeaponBar.classList.add('hidden');
    this.setDoorTarget(null);
  }

  public showPlaying(mode: GameModeId): void {
    this.activeMode = mode;
    const isZombie = mode === 'zombie';
    const isTouchZombie = this.touchMobileMode && isZombie;
    document.body.classList.toggle('touch-zombie-active', isTouchZombie);
    this.welcomeOverlay.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.exportOverlay.classList.add('hidden');
    this.defeatOverlay.classList.add('hidden');
    this.victoryOverlay.classList.add('hidden');
    this.crosshair.classList.remove('hidden');
    this.inGameHint.classList.toggle('hidden', this.touchMobileMode);
    this.touchControlsLayer.classList.toggle('hidden', !this.touchMobileMode);
    this.hudPlayerName.classList.toggle('hidden', this.touchMobileMode);
    this.zombieHud.classList.toggle('hidden', !isZombie);
    this.weaponBar.classList.toggle('hidden', !isZombie || this.touchMobileMode);
    this.btnTouchFire.classList.toggle('hidden', !isTouchZombie);
    this.touchWeaponBar.classList.toggle('hidden', !isTouchZombie);
    this.btnTouchLighting.classList.toggle('hidden', isZombie);
    this.hintAttack.classList.toggle('hidden', !isZombie);
    this.hintWeapons.classList.toggle('hidden', !isZombie);
    this.hintFlashlight.classList.toggle('hidden', !isZombie);
    this.hintLighting.classList.toggle('hidden', isZombie);
  }

  public showPause(mode: GameModeId = this.activeMode): void {
    this.activeMode = mode;
    this.releaseTouchFire();
    document.body.classList.remove('touch-zombie-active');
    this.hideLightingToast();
    this.pauseLightingSection.classList.toggle('hidden', mode !== 'visit');
    this.pauseTeleportSection.classList.toggle('hidden', mode !== 'visit');
    this.welcomeOverlay.classList.add('hidden');
    this.pauseOverlay.classList.remove('hidden');
    this.exportOverlay.classList.add('hidden');
    this.defeatOverlay.classList.add('hidden');
    this.victoryOverlay.classList.add('hidden');
    this.crosshair.classList.add('hidden');
    this.hitmarker.classList.add('hidden');
    this.inGameHint.classList.add('hidden');
    this.touchControlsLayer.classList.add('hidden');
    this.btnTouchFire.classList.add('hidden');
    this.touchWeaponBar.classList.add('hidden');
    this.hudPlayerName.classList.add('hidden');
    this.setDoorTarget(null);
  }

  public showExportModal(
    snapshot: SceneExportSnapshot,
    dataUrl: string | null,
    aspect: ExportAspectPreset,
    language: ExportLanguage,
    styleId: string,
    promptText: string
  ): void {
    this.releaseTouchFire();
    document.body.classList.remove('touch-zombie-active');
    this.hideLightingToast();
    this.resetCopyButtonFeedback();

    const isZombie = snapshot.mode === 'zombie';
    this.exportModeBadge.textContent = isZombie ? 'Mode Zombie' : 'Visite libre';
    this.exportModeBadge.className = isZombie ? 'badge badge-zombie' : 'badge badge-file';

    this.exportAspectSelect.value = aspect;
    this.exportLangSelect.value = language;

    const styles = getAvailableStylesForMode(snapshot.mode);
    this.exportStyleSelect.innerHTML = '';
    for (const style of styles) {
      const opt = document.createElement('option');
      opt.value = style.id;
      opt.textContent = style.label;
      this.exportStyleSelect.appendChild(opt);
    }
    const matchingStyle = styles.find((s) => s.id === styleId);
    this.exportStyleSelect.value = matchingStyle ? matchingStyle.id : (styles[0]?.id ?? '');

    this.exportSceneSummary.textContent = formatSceneSummary(snapshot);
    this.setExportCapture(dataUrl, aspect);
    this.setExportPrompt(promptText);

    this.welcomeOverlay.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.exportOverlay.classList.remove('hidden');
    this.defeatOverlay.classList.add('hidden');
    this.victoryOverlay.classList.add('hidden');
    this.crosshair.classList.add('hidden');
    this.hitmarker.classList.add('hidden');
    this.inGameHint.classList.add('hidden');
    this.touchControlsLayer.classList.add('hidden');
    this.hudPlayerName.classList.add('hidden');
    this.setDoorTarget(null);
  }

  public setExportCapture(dataUrl: string | null, aspect: ExportAspectPreset): void {
    const res = EXPORT_ASPECT_RESOLUTIONS[aspect];
    this.exportResolutionLabel.textContent = `${res.width} × ${res.height}`;
    if (dataUrl) {
      this.exportPreviewImg.src = dataUrl;
      this.exportPreviewImg.classList.remove('hidden');
      this.exportPreviewEmpty.classList.add('hidden');
      this.btnExportPng.disabled = false;
      this.btnExportShare.disabled = !this.nativeShareAvailable;
    } else {
      this.exportPreviewImg.removeAttribute('src');
      this.exportPreviewImg.classList.add('hidden');
      this.exportPreviewEmpty.classList.remove('hidden');
      this.btnExportPng.disabled = true;
      this.btnExportShare.disabled = true;
    }
  }

  public setExportPrompt(promptText: string): void {
    this.exportPromptTextarea.value = promptText;
  }

  public triggerCopyButtonFeedback(): void {
    if (this.copyFeedbackTimer !== null) {
      window.clearTimeout(this.copyFeedbackTimer);
    }
    this.btnExportCopy.textContent = 'Copié ✓';
    this.copyFeedbackTimer = window.setTimeout(() => {
      this.btnExportCopy.textContent = 'Copier le prompt';
      this.copyFeedbackTimer = null;
    }, 1500);
  }

  private resetCopyButtonFeedback(): void {
    if (this.copyFeedbackTimer !== null) {
      window.clearTimeout(this.copyFeedbackTimer);
      this.copyFeedbackTimer = null;
    }
    this.btnExportCopy.textContent = 'Copier le prompt';
  }

  public showDefeat(snapshot: ZombieHudSnapshot): void {
    this.releaseTouchFire();
    document.body.classList.remove('touch-zombie-active');
    this.hideLightingToast();
    this.defeatPlayerLabel.textContent = snapshot.playerName;
    this.defeatTimeValue.textContent = formatChrono(snapshot.elapsedSec);
    this.defeatZombiesValue.textContent = `${snapshot.zombiesRemaining} / ${snapshot.zombiesTotal}`;
    this.welcomeOverlay.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.exportOverlay.classList.add('hidden');
    this.defeatOverlay.classList.remove('hidden');
    this.victoryOverlay.classList.add('hidden');
    this.crosshair.classList.add('hidden');
    this.hitmarker.classList.add('hidden');
    this.weaponBar.classList.add('hidden');
    this.inGameHint.classList.add('hidden');
    this.touchControlsLayer.classList.add('hidden');
    this.btnTouchFire.classList.add('hidden');
    this.touchWeaponBar.classList.add('hidden');
    this.hudPlayerName.classList.add('hidden');
    this.zombieHud.classList.add('hidden');
    this.damageFlash.classList.add('hidden');
    this.setDoorTarget(null);
  }

  public showVictory(
    snapshot: ZombieHudSnapshot,
    scores: readonly HighScoreEntry[],
    isNewRecord: boolean,
    highlightId?: string
  ): void {
    this.releaseTouchFire();
    document.body.classList.remove('touch-zombie-active');
    this.hideLightingToast();
    this.victoryPlayerLabel.textContent = snapshot.playerName;
    this.victoryTimeValue.textContent = formatChrono(snapshot.elapsedSec);
    this.victoryZombiesValue.textContent = `${snapshot.zombiesTotal - snapshot.zombiesRemaining} / ${snapshot.zombiesTotal}`;
    this.victoryRecordBadge.classList.toggle('hidden', !isNewRecord);
    this.victoryScoresCache = scores;
    this.victoryHighlightId = highlightId;
    this.setScorePlatformTab(this.touchMobileMode ? 'mobile' : 'desktop');
    this.welcomeOverlay.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.exportOverlay.classList.add('hidden');
    this.defeatOverlay.classList.add('hidden');
    this.victoryOverlay.classList.remove('hidden');
    this.crosshair.classList.add('hidden');
    this.hitmarker.classList.add('hidden');
    this.weaponBar.classList.add('hidden');
    this.inGameHint.classList.add('hidden');
    this.touchControlsLayer.classList.add('hidden');
    this.btnTouchFire.classList.add('hidden');
    this.touchWeaponBar.classList.add('hidden');
    this.hudPlayerName.classList.add('hidden');
    this.zombieHud.classList.add('hidden');
    this.damageFlash.classList.add('hidden');
    this.setDoorTarget(null);
  }

  public showToast(message: string): void {
    this.hideLightingToast();
    this.toast.textContent = message;
    this.toast.classList.remove('hidden');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toast.classList.add('hidden');
      this.toastTimer = null;
    }, 2800);
  }

  public showError(message: string): void {
    this.welcomeError.textContent = message;
    this.welcomeError.classList.remove('hidden');
  }

  public showFatalError(message: string): void {
    this.releaseTouchFire();
    document.body.classList.remove('touch-zombie-active');
    this.fatalMessage.textContent = message;
    this.fatalOverlay.classList.remove('hidden');
    this.welcomeOverlay.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.exportOverlay.classList.add('hidden');
    this.defeatOverlay.classList.add('hidden');
    this.touchControlsLayer.classList.add('hidden');
    this.btnTouchFire.classList.add('hidden');
    this.touchWeaponBar.classList.add('hidden');
    this.hudPlayerName.classList.add('hidden');
    this.zombieHud.classList.add('hidden');
    this.setDoorTarget(null);
  }
}
