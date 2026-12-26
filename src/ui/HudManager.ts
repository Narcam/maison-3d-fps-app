// =========================================================================
// HudManager — Welcome screen, mode selector, player name, door prompt,
// Zombie HUD (HP, counter, timer, flashlight), damage flash, defeat & pause
// =========================================================================
import type { SpawnPreference } from '../contracts/gameConfigSchema.ts';
import type { PlanSourceKind } from '../data/planLoader.ts';
import type { GameModeId, ZombieHudSnapshot } from '../modes/IGameMode.ts';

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
  onBackHome: () => void;
  onReloadPlan: () => void;
  onImportPlanFile: (file: File) => void;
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

export class HudManager {
  private readonly welcomeOverlay = getEl<HTMLElement>('welcome-overlay');
  private readonly pauseOverlay = getEl<HTMLElement>('pause-overlay');
  private readonly defeatOverlay = getEl<HTMLElement>('defeat-overlay');
  private readonly crosshair = getEl<HTMLElement>('crosshair');
  private readonly inGameHint = getEl<HTMLElement>('in-game-hint');
  private readonly hintFlashlight = getEl<HTMLElement>('hint-flashlight');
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
  private readonly toast = getEl<HTMLElement>('toast');
  private readonly planStatusBadge = getEl<HTMLElement>('plan-status-badge');
  private readonly planNameLabel = getEl<HTMLElement>('plan-name-label');
  private readonly welcomeError = getEl<HTMLElement>('welcome-error');
  private readonly modeVisitBtn = getEl<HTMLButtonElement>('mode-visit-btn');
  private readonly modeZombieBtn = getEl<HTMLButtonElement>('mode-zombie-btn');
  private readonly btnStart = getEl<HTMLButtonElement>('btn-start');
  private readonly btnReloadPlan = getEl<HTMLButtonElement>('btn-reload-plan');
  private readonly btnImportPlan = getEl<HTMLButtonElement>('btn-import-plan');
  private readonly planFileInput = getEl<HTMLInputElement>('plan-file-input');
  private readonly spawnInteriorBtn = getEl<HTMLButtonElement>('spawn-interior-btn');
  private readonly spawnTerraceBtn = getEl<HTMLButtonElement>('spawn-terrace-btn');
  private readonly sensitivitySlider = getEl<HTMLInputElement>('sensitivity-slider');
  private readonly sensitivityValue = getEl<HTMLElement>('sensitivity-value');
  private readonly volumeSlider = getEl<HTMLInputElement>('volume-slider');
  private readonly volumeValue = getEl<HTMLElement>('volume-value');
  private readonly btnToggleMute = getEl<HTMLButtonElement>('btn-toggle-mute');
  private readonly btnToggleMusicMute = getEl<HTMLButtonElement>('btn-toggle-music-mute');
  private readonly pauseSpawnInterior = getEl<HTMLButtonElement>('pause-spawn-interior');
  private readonly pauseSpawnTerrace = getEl<HTMLButtonElement>('pause-spawn-terrace');
  private readonly btnResume = getEl<HTMLButtonElement>('btn-resume');
  private readonly btnBackHome = getEl<HTMLButtonElement>('btn-back-home');
  private readonly fatalOverlay = getEl<HTMLElement>('fatal-error');
  private readonly fatalMessage = getEl<HTMLElement>('fatal-message');
  private readonly btnFatalReload = getEl<HTMLButtonElement>('btn-fatal-reload');

  private selectedMode: GameModeId = 'visit';
  private selectedSpawn: SpawnPreference = 'interior';
  private ready = false;
  private toastTimer: number | null = null;
  private flashTimer: number | null = null;

  constructor(callbacks: HudCallbacks) {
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
    this.btnResume.addEventListener('click', () => callbacks.onResume());
    this.btnBackHome.addEventListener('click', () => callbacks.onBackHome());
    this.btnDefeatRetry.addEventListener('click', () => callbacks.onRetryZombie());
    this.btnDefeatHome.addEventListener('click', () => callbacks.onBackHome());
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

    this.btnFatalReload.addEventListener('click', () => {
      window.location.reload();
    });
  }

  public setSelectedMode(mode: GameModeId): void {
    this.selectedMode = mode;
    this.modeVisitBtn.classList.toggle('active', mode === 'visit');
    this.modeZombieBtn.classList.toggle('active', mode === 'zombie');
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

  public setDoorPrompt(text: string | null): void {
    if (!text) {
      this.doorPrompt.textContent = '';
      this.doorPrompt.classList.add('hidden');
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

  public setPlanStatus(planName: string, source: PlanSourceKind, warning?: string): void {
    this.planNameLabel.textContent = planName;
    if (source === 'live') {
      this.planStatusBadge.textContent = 'Plan réel chargé';
      this.planStatusBadge.className = 'badge badge-live';
    } else if (source === 'file') {
      this.planStatusBadge.textContent = 'Fichier importé';
      this.planStatusBadge.className = 'badge badge-file';
    } else {
      this.planStatusBadge.textContent = 'Plan de démonstration';
      this.planStatusBadge.className = 'badge badge-demo';
    }

    if (warning) {
      this.welcomeError.textContent = warning;
      this.welcomeError.classList.remove('hidden');
    } else {
      this.welcomeError.textContent = '';
      this.welcomeError.classList.add('hidden');
    }
  }

  public setReady(ready: boolean): void {
    this.ready = ready;
    this.btnStart.disabled = !ready;
    this.updateStartButtonLabel();
  }

  public showWelcome(): void {
    this.welcomeOverlay.classList.remove('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.defeatOverlay.classList.add('hidden');
    this.crosshair.classList.add('hidden');
    this.inGameHint.classList.add('hidden');
    this.hintFlashlight.classList.add('hidden');
    this.hudPlayerName.classList.add('hidden');
    this.zombieHud.classList.add('hidden');
    this.damageFlash.classList.add('hidden');
    this.setDoorPrompt(null);
  }

  public showPlaying(mode: GameModeId): void {
    this.welcomeOverlay.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.defeatOverlay.classList.add('hidden');
    this.crosshair.classList.remove('hidden');
    this.inGameHint.classList.remove('hidden');
    this.hudPlayerName.classList.remove('hidden');
    const isZombie = mode === 'zombie';
    this.zombieHud.classList.toggle('hidden', !isZombie);
    this.hintFlashlight.classList.toggle('hidden', !isZombie);
  }

  public showPause(): void {
    this.welcomeOverlay.classList.add('hidden');
    this.pauseOverlay.classList.remove('hidden');
    this.defeatOverlay.classList.add('hidden');
    this.crosshair.classList.add('hidden');
    this.inGameHint.classList.add('hidden');
    this.hudPlayerName.classList.add('hidden');
    this.setDoorPrompt(null);
  }

  public showDefeat(snapshot: ZombieHudSnapshot): void {
    this.defeatPlayerLabel.textContent = snapshot.playerName;
    this.defeatTimeValue.textContent = formatChrono(snapshot.elapsedSec);
    this.defeatZombiesValue.textContent = `${snapshot.zombiesRemaining} / ${snapshot.zombiesTotal}`;
    this.welcomeOverlay.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.defeatOverlay.classList.remove('hidden');
    this.crosshair.classList.add('hidden');
    this.inGameHint.classList.add('hidden');
    this.hudPlayerName.classList.add('hidden');
    this.zombieHud.classList.add('hidden');
    this.damageFlash.classList.add('hidden');
    this.setDoorPrompt(null);
  }

  public showToast(message: string): void {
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
    this.fatalMessage.textContent = message;
    this.fatalOverlay.classList.remove('hidden');
    this.welcomeOverlay.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.defeatOverlay.classList.add('hidden');
    this.hudPlayerName.classList.add('hidden');
    this.zombieHud.classList.add('hidden');
    this.setDoorPrompt(null);
  }
}
