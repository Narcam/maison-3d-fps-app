// =========================================================================
// HudManager — Welcome screen, mode selector, player name, door prompt,
// Zombie HUD (HP, counter, timer, flashlight), damage flash, defeat & pause
// =========================================================================
import type { HighScoreEntry, SpawnPreference } from '../contracts/gameConfigSchema.ts';
import type { PlanSourceKind } from '../data/planLoader.ts';
import type { GameModeId, ZombieHudSnapshot } from '../modes/IGameMode.ts';
import type { WeaponHudState, WeaponId } from '../combat/WeaponSystem.ts';
import {
  LIGHTING_PRESETS,
  isValidLightingPreset,
  type LightingPresetId,
} from '../world/lightingPresets.ts';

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
  onToggleAdvancedEffects: () => void;
  onLightingPresetChange: (preset: LightingPresetId) => void;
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
  private readonly btnVictoryRetry = getEl<HTMLButtonElement>('btn-victory-retry');
  private readonly btnVictoryHome = getEl<HTMLButtonElement>('btn-victory-home');
  private readonly btnToggleScores = getEl<HTMLButtonElement>('btn-toggle-scores');
  private readonly welcomeScoresPanel = getEl<HTMLElement>('welcome-scores-panel');
  private readonly welcomeScoresList = getEl<HTMLElement>('welcome-scores-list');
  private readonly toast = getEl<HTMLElement>('toast');
  private readonly lightingToast = getEl<HTMLElement>('lighting-toast');
  private readonly lightingToastSwatch = getEl<HTMLElement>('lighting-toast-swatch');
  private readonly lightingToastLabel = getEl<HTMLElement>('lighting-toast-label');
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
  private readonly btnToggleFx = getEl<HTMLButtonElement>('btn-toggle-fx');
  private readonly pauseLightingSection = getEl<HTMLElement>('pause-lighting-section');
  private readonly pauseTeleportSection = getEl<HTMLElement>('pause-teleport-section');
  private readonly lightingButtons: HTMLButtonElement[];
  private readonly pauseSpawnInterior = getEl<HTMLButtonElement>('pause-spawn-interior');
  private readonly pauseSpawnTerrace = getEl<HTMLButtonElement>('pause-spawn-terrace');
  private readonly btnResume = getEl<HTMLButtonElement>('btn-resume');
  private readonly btnBackHome = getEl<HTMLButtonElement>('btn-back-home');
  private readonly fatalOverlay = getEl<HTMLElement>('fatal-error');
  private readonly fatalMessage = getEl<HTMLElement>('fatal-message');
  private readonly btnFatalReload = getEl<HTMLButtonElement>('btn-fatal-reload');

  private activeMode: GameModeId = 'visit';
  private selectedMode: GameModeId = 'visit';
  private selectedSpawn: SpawnPreference = 'interior';
  private ready = false;
  private toastTimer: number | null = null;
  private lightingToastTimer: number | null = null;
  private flashTimer: number | null = null;
  private hitmarkerTimer: number | null = null;

  constructor(callbacks: HudCallbacks) {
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
    this.btnResume.addEventListener('click', () => callbacks.onResume());
    this.btnBackHome.addEventListener('click', () => callbacks.onBackHome());
    this.btnDefeatRetry.addEventListener('click', () => callbacks.onRetryZombie());
    this.btnDefeatHome.addEventListener('click', () => callbacks.onBackHome());
    this.btnVictoryRetry.addEventListener('click', () => callbacks.onRetryZombie());
    this.btnVictoryHome.addEventListener('click', () => callbacks.onBackHome());
    this.btnToggleScores.addEventListener('click', () => {
      const hidden = this.welcomeScoresPanel.classList.toggle('hidden');
      this.btnToggleScores.textContent = hidden ? 'Meilleurs scores' : 'Masquer les scores';
    });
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

    this.btnToggleFx.addEventListener('click', () => {
      callbacks.onToggleAdvancedEffects();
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

  public setAdvancedEffectsState(enabled: boolean): void {
    this.btnToggleFx.textContent = enabled ? 'Activés' : 'Désactivés';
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

  public renderScoresInto(
    container: HTMLElement,
    scores: readonly HighScoreEntry[],
    highlightId?: string
  ): void {
    container.innerHTML = '';
    if (scores.length === 0) {
      const empty = document.createElement('p');
      empty.className = 'scores-empty';
      empty.textContent = 'Aucun score enregistré pour le moment.';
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
    scores.forEach((entry, idx) => {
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
    this.renderScoresInto(this.welcomeScoresList, scores);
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
    this.activeMode = 'visit';
    this.hideLightingToast();
    this.welcomeOverlay.classList.remove('hidden');
    this.pauseOverlay.classList.add('hidden');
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
    this.setDoorPrompt(null);
  }

  public showPlaying(mode: GameModeId): void {
    this.activeMode = mode;
    this.welcomeOverlay.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.defeatOverlay.classList.add('hidden');
    this.victoryOverlay.classList.add('hidden');
    this.crosshair.classList.remove('hidden');
    this.inGameHint.classList.remove('hidden');
    this.hudPlayerName.classList.remove('hidden');
    const isZombie = mode === 'zombie';
    this.zombieHud.classList.toggle('hidden', !isZombie);
    this.weaponBar.classList.toggle('hidden', !isZombie);
    this.hintAttack.classList.toggle('hidden', !isZombie);
    this.hintWeapons.classList.toggle('hidden', !isZombie);
    this.hintFlashlight.classList.toggle('hidden', !isZombie);
    this.hintLighting.classList.toggle('hidden', isZombie);
  }

  public showPause(mode: GameModeId = this.activeMode): void {
    this.activeMode = mode;
    this.hideLightingToast();
    this.pauseLightingSection.classList.toggle('hidden', mode !== 'visit');
    this.pauseTeleportSection.classList.toggle('hidden', mode !== 'visit');
    this.welcomeOverlay.classList.add('hidden');
    this.pauseOverlay.classList.remove('hidden');
    this.defeatOverlay.classList.add('hidden');
    this.victoryOverlay.classList.add('hidden');
    this.crosshair.classList.add('hidden');
    this.hitmarker.classList.add('hidden');
    this.inGameHint.classList.add('hidden');
    this.hudPlayerName.classList.add('hidden');
    this.setDoorPrompt(null);
  }

  public showDefeat(snapshot: ZombieHudSnapshot): void {
    this.hideLightingToast();
    this.defeatPlayerLabel.textContent = snapshot.playerName;
    this.defeatTimeValue.textContent = formatChrono(snapshot.elapsedSec);
    this.defeatZombiesValue.textContent = `${snapshot.zombiesRemaining} / ${snapshot.zombiesTotal}`;
    this.welcomeOverlay.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.defeatOverlay.classList.remove('hidden');
    this.victoryOverlay.classList.add('hidden');
    this.crosshair.classList.add('hidden');
    this.hitmarker.classList.add('hidden');
    this.weaponBar.classList.add('hidden');
    this.inGameHint.classList.add('hidden');
    this.hudPlayerName.classList.add('hidden');
    this.zombieHud.classList.add('hidden');
    this.damageFlash.classList.add('hidden');
    this.setDoorPrompt(null);
  }

  public showVictory(
    snapshot: ZombieHudSnapshot,
    scores: readonly HighScoreEntry[],
    isNewRecord: boolean,
    highlightId?: string
  ): void {
    this.hideLightingToast();
    this.victoryPlayerLabel.textContent = snapshot.playerName;
    this.victoryTimeValue.textContent = formatChrono(snapshot.elapsedSec);
    this.victoryZombiesValue.textContent = `${snapshot.zombiesTotal - snapshot.zombiesRemaining} / ${snapshot.zombiesTotal}`;
    this.victoryRecordBadge.classList.toggle('hidden', !isNewRecord);
    this.renderScoresInto(this.victoryScoresList, scores, highlightId);
    this.welcomeOverlay.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.defeatOverlay.classList.add('hidden');
    this.victoryOverlay.classList.remove('hidden');
    this.crosshair.classList.add('hidden');
    this.hitmarker.classList.add('hidden');
    this.weaponBar.classList.add('hidden');
    this.inGameHint.classList.add('hidden');
    this.hudPlayerName.classList.add('hidden');
    this.zombieHud.classList.add('hidden');
    this.damageFlash.classList.add('hidden');
    this.setDoorPrompt(null);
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
