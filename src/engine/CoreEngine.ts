// =========================================================================
// CoreEngine — Orchestrates Three.js renderer, RoomEnvironment PMREM,
// WorldBuilder, PhysicsWorld, DoorSystem, SoundEngine, ModeManager
// and FpsController.
// =========================================================================
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { PlanMaison } from '../contracts/planSchema.ts';
import type { GameConfig, SpawnPreference } from '../contracts/gameConfigSchema.ts';
import { buildWorld, type BuiltWorld } from '../world/WorldBuilder.ts';
import {
  DEFAULT_LIGHTING_PRESET,
  type LightingPresetId,
} from '../world/lightingPresets.ts';
import { DoorSystem, type DoorTargetInfo } from '../world/DoorSystem.ts';
import { PhysicsWorld, type SafeSpawnPoint } from '../physics/PhysicsWorld.ts';
import type { PlayableBounds } from '../physics/colliderFilter.ts';
import { FpsController } from '../player/FpsController.ts';
import { ModeManager } from '../modes/ModeManager.ts';
import { VisitMode } from '../modes/VisitMode.ts';
import { ZombieMode } from '../modes/ZombieMode.ts';
import type { GameModeContext, GameModeId, ZombieHudSnapshot } from '../modes/IGameMode.ts';
import type { SoundEngine } from '../audio/SoundEngine.ts';
import {
  EXPORT_ASPECT_RESOLUTIONS,
  type ExportAspectPreset,
  type SceneExportSnapshot,
} from '../export/nanoBananaPrompt.ts';
import { inspectVisibleScene } from '../export/sceneInspector.ts';
import {
  applyShadowCastBudget,
  computeGraphicsRenderSettings,
} from './graphicsProfile.ts';

export interface CoreEngineCallbacks {
  onLockChange?: (locked: boolean) => void;
  onDoorTargetChange?: (target: DoorTargetInfo | null) => void;
  onZombieHudUpdate?: (snapshot: ZombieHudSnapshot) => void;
  onPlayerHit?: (damage: number, hpRemaining: number) => void;
  onZombieDefeat?: (snapshot: ZombieHudSnapshot) => void;
  onZombieVictory?: (snapshot: ZombieHudSnapshot) => void;
  onHitConfirm?: () => void;
  onPickupToast?: (message: string) => void;
  onLightingCycle?: () => void;
  onExportCapture?: () => void;
}

export class CoreEngine {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly bloomPass: UnrealBloomPass;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly envRenderTarget: THREE.WebGLRenderTarget;
  private readonly physics: PhysicsWorld;
  private readonly controller: FpsController;
  private readonly modeManager: ModeManager;
  private readonly zombieMode: ZombieMode;
  private readonly soundEngine: SoundEngine;
  private readonly callbacks: CoreEngineCallbacks;
  private readonly touchMode: boolean;

  private advancedEffectsEnabled = true;
  private mobileEcoEnabled = false;
  private visitLightingPreset: LightingPresetId = DEFAULT_LIGHTING_PRESET;

  private world: BuiltWorld;
  private doorSystem: DoorSystem;
  private activePlan: PlanMaison;
  private gameConfig: GameConfig;
  private isDemoPlan: boolean;
  private lastDoorTargetKey: string | null = null;
  private rafId: number | null = null;
  private lastTimestamp = 0;
  private sessionPlaying = false;

  private readonly handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    const settings = computeGraphicsRenderSettings(
      this.mobileEcoEnabled,
      window.devicePixelRatio,
      this.advancedEffectsEnabled
    );
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(settings.pixelRatio);
    this.renderer.setSize(w, h);
    this.composer.setPixelRatio(settings.pixelRatio);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
  };

  private constructor(
    container: HTMLElement,
    initialPlan: PlanMaison,
    physics: PhysicsWorld,
    gameConfig: GameConfig,
    isDemoPlan: boolean,
    soundEngine: SoundEngine,
    callbacks: CoreEngineCallbacks,
    touchMode: boolean,
    mobileEcoMode: boolean
  ) {
    this.container = container;
    this.activePlan = initialPlan;
    this.gameConfig = gameConfig;
    this.isDemoPlan = isDemoPlan;
    this.physics = physics;
    this.soundEngine = soundEngine;
    this.callbacks = callbacks;
    this.touchMode = touchMode;
    this.mobileEcoEnabled = mobileEcoMode;

    this.scene = new THREE.Scene();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(gameConfig.settings.fov, width / height, 0.08, 180);
    this.scene.add(this.camera);

    const initialRenderSettings = computeGraphicsRenderSettings(
      this.mobileEcoEnabled,
      window.devicePixelRatio,
      this.advancedEffectsEnabled
    );

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(initialRenderSettings.pixelRatio);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    container.appendChild(this.renderer.domElement);

    // Subtle procedural post-processing pipeline (RTX 5060 friendly)
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      0.30, // gentle bloom strength
      0.45, // soft radius
      0.86  // high threshold so daylight never washes out
    );
    this.composer.addPass(this.bloomPass);
    this.composer.addPass(new OutputPass());

    // Lightweight procedural environment map for realistic glass, metal & water reflections
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmremGenerator.fromScene(roomEnv, 0.04);
    this.scene.environment = this.envRenderTarget.texture;
    this.scene.environmentIntensity = 0.40;
    roomEnv.dispose();
    pmremGenerator.dispose();

    this.world = buildWorld(this.scene, this.activePlan);
    this.physics.buildFromPlan(this.activePlan, this.world.itemGroups);
    this.doorSystem = new DoorSystem(
      this.world.itemsRoot,
      this.physics,
      this.activePlan,
      this.gameConfig,
      this.isDemoPlan,
      this.physics.playableBounds
    );

    this.modeManager = new ModeManager();
    this.modeManager.setTouchMobileMode(touchMode);
    this.zombieMode = new ZombieMode();
    this.modeManager.register(new VisitMode());
    this.modeManager.register(this.zombieMode);
    this.modeManager.activate('visit', this.createModeContext());

    const tryInteractDoor = (): void => {
      const state = this.doorSystem.interactWithTarget(this.camera);
      if (state) {
        this.soundEngine.playDoorSound(state.type, state.isOpen);
        this.emitDoorTarget();
      }
    };

    this.controller = new FpsController(this.camera, this.renderer.domElement, {
      onLockChange: (locked) => {
        if (!locked) {
          this.clearDoorTarget();
        }
        callbacks.onLockChange?.(locked);
      },
      onActionKey: () => {
        const mode = this.modeManager.getActiveMode();
        if (mode?.tryManualPickup?.(this.createModeContext())) {
          this.emitDoorTarget();
          return;
        }
        tryInteractDoor();
      },
      onPrimaryClick: () => {
        const mode = this.modeManager.getActiveMode();
        if (mode?.id === 'visit') {
          tryInteractDoor();
        } else {
          mode?.onPrimaryAction?.(this.createModeContext());
        }
      },
      onPrimaryRelease: () => {
        this.modeManager.getActiveMode()?.onPrimaryRelease?.(this.createModeContext());
      },
      onWeaponSlot: (slot) => {
        this.modeManager.getActiveMode()?.onWeaponSlot?.(slot, this.createModeContext());
      },
      onWeaponCycle: (delta) => {
        this.modeManager.getActiveMode()?.onWeaponCycle?.(delta, this.createModeContext());
      },
      onFlashlightToggle: () => {
        this.modeManager.getActiveMode()?.onFlashlightToggle?.(this.createModeContext());
      },
      onLightingCycle: () => {
        if (this.sessionPlaying && this.modeManager.getActiveMode()?.id === 'visit') {
          this.callbacks.onLightingCycle?.();
        }
      },
      onExportCapture: () => {
        if (this.sessionPlaying) {
          this.callbacks.onExportCapture?.();
        }
      },
      onFootstep: (sprinting) => {
        this.soundEngine.playFootstep(sprinting);
      },
    });
    this.controller.setTouchMode(touchMode);
    this.applyGraphicsProfile();

    window.addEventListener('resize', this.handleResize);
  }

  private isEffectiveBloomEnabled(): boolean {
    return !this.mobileEcoEnabled && this.advancedEffectsEnabled;
  }

  private applyGraphicsProfile(): void {
    const settings = computeGraphicsRenderSettings(
      this.mobileEcoEnabled,
      window.devicePixelRatio,
      this.advancedEffectsEnabled
    );
    this.renderer.setPixelRatio(settings.pixelRatio);
    this.composer.setPixelRatio(settings.pixelRatio);
    this.world.setShadowMapSize(settings.shadowMapSize);
    applyShadowCastBudget(this.world.itemsRoot, settings.ecoMode);
    this.world.setNightLightBudget(settings.maxNightPointLights, this.camera.position);
    this.modeManager.getActiveMode()?.onGraphicsProfileChange?.(settings.ecoMode);
  }

  private createModeContext(): GameModeContext {
    const movement = this.controller
      ? this.controller.getMovementState()
      : { isMoving: false, isSprinting: false };
    return {
      scene: this.scene,
      camera: this.camera,
      plan: this.activePlan,
      world: this.world,
      physics: this.physics,
      doorSystem: this.doorSystem,
      soundEngine: this.soundEngine,
      playerName: this.modeManager.getPlayerName(),
      isPlaying: this.sessionPlaying,
      isMoving: movement.isMoving,
      isSprinting: movement.isSprinting,
      touchMode: this.touchMode,
      mobileEcoEnabled: this.mobileEcoEnabled,
      onZombieHudUpdate: this.callbacks.onZombieHudUpdate,
      onPlayerHit: this.callbacks.onPlayerHit,
      onZombieDefeat: this.callbacks.onZombieDefeat,
      onZombieVictory: this.callbacks.onZombieVictory,
      onHitConfirm: this.callbacks.onHitConfirm,
      onPickupToast: this.callbacks.onPickupToast,
    };
  }

  private clearDoorTarget(): void {
    if (this.lastDoorTargetKey !== null) {
      this.lastDoorTargetKey = null;
      this.callbacks.onDoorTargetChange?.(null);
    }
  }

  private emitDoorTarget(): void {
    if (!this.controller.isControlReady()) {
      this.clearDoorTarget();
      return;
    }
    const mode = this.modeManager.getActiveMode();
    const pickupPrompt = mode?.getPickupPrompt?.(this.createModeContext()) ?? null;
    if (pickupPrompt) {
      const key = `pickup:${pickupPrompt}`;
      if (key !== this.lastDoorTargetKey) {
        this.lastDoorTargetKey = key;
        this.callbacks.onDoorTargetChange?.({
          id: 'pickup',
          label: pickupPrompt,
          isOpen: false,
          promptText: pickupPrompt,
        });
      }
      return;
    }
    const target = this.doorSystem.getTargetedDoor(this.camera);
    const key = target ? `${target.id}:${target.isOpen ? 1 : 0}` : null;
    if (key !== this.lastDoorTargetKey) {
      this.lastDoorTargetKey = key;
      this.callbacks.onDoorTargetChange?.(target);
    }
  }

  public static async create(
    container: HTMLElement,
    initialPlan: PlanMaison,
    gameConfig: GameConfig,
    isDemoPlan: boolean,
    soundEngine: SoundEngine,
    callbacks: CoreEngineCallbacks = {},
    touchMode = false,
    mobileEcoMode = false
  ): Promise<CoreEngine> {
    const physics = await PhysicsWorld.create();
    return new CoreEngine(
      container,
      initialPlan,
      physics,
      gameConfig,
      isDemoPlan,
      soundEngine,
      callbacks,
      touchMode,
      mobileEcoMode
    );
  }

  public loadPlan(
    plan: PlanMaison,
    spawnPreference: SpawnPreference,
    isDemoPlan: boolean
  ): SafeSpawnPoint {
    this.activePlan = plan;
    this.isDemoPlan = isDemoPlan;
    this.clearDoorTarget();
    this.doorSystem.dispose();
    this.world.dispose();

    this.world = buildWorld(this.scene, plan);
    this.world.applyLightingPreset(this.visitLightingPreset);
    this.physics.buildFromPlan(plan, this.world.itemGroups);
    this.doorSystem = new DoorSystem(
      this.world.itemsRoot,
      this.physics,
      plan,
      this.gameConfig,
      isDemoPlan,
      this.physics.playableBounds
    );
    this.applyGraphicsProfile();

    const activeMode = this.modeManager.getActiveMode();
    if (activeMode) {
      this.modeManager.activate(activeMode.id, this.createModeContext());
    }
    return this.teleportToSpawn(spawnPreference);
  }

  public startSession(modeId: GameModeId, spawnPreference: SpawnPreference): SafeSpawnPoint {
    const effectiveMode: GameModeId = this.modeManager.isModeAllowed(modeId) ? modeId : 'visit';
    const effectiveSpawn: SpawnPreference = effectiveMode === 'zombie' ? 'interior' : spawnPreference;
    this.soundEngine.unlock();
    this.doorSystem.resetAllDoors();
    this.clearDoorTarget();
    const spawn = this.teleportToSpawn(effectiveSpawn);
    this.sessionPlaying = true;
    this.modeManager.activate(effectiveMode, this.createModeContext());
    if (effectiveMode === 'visit' && this.world.getLightingPreset() !== this.visitLightingPreset) {
      this.world.applyLightingPreset(this.visitLightingPreset);
    }
    this.controller.setActive(true);
    this.controller.requestPointerLock();
    return spawn;
  }

  public pauseSession(): void {
    this.sessionPlaying = false;
    this.modeManager.getActiveMode()?.onPauseChange?.(true, this.createModeContext());
    this.controller.setActive(false);
    this.controller.exitPointerLock();
    this.clearDoorTarget();
  }

  public setTouchMoveInput(right: number, forward: number): void {
    this.controller.setTouchMoveInput(right, forward);
  }

  public applyTouchLookDelta(deltaX: number, deltaY: number): void {
    this.controller.applyTouchLookDelta(deltaX, deltaY);
  }

  public triggerTouchJump(): void {
    if (!this.sessionPlaying) {
      return;
    }
    this.controller.triggerJump();
  }

  public triggerPrimaryAction(): void {
    if (!this.sessionPlaying) {
      return;
    }
    this.modeManager.getActiveMode()?.onPrimaryAction?.(this.createModeContext());
  }

  public triggerPrimaryRelease(): void {
    this.modeManager.getActiveMode()?.onPrimaryRelease?.(this.createModeContext());
  }

  public selectWeaponSlot(slot: number): void {
    if (!this.sessionPlaying) {
      return;
    }
    this.modeManager.getActiveMode()?.onWeaponSlot?.(slot, this.createModeContext());
  }

  public interactWithTargetedDoor(): void {
    if (!this.sessionPlaying) {
      return;
    }
    const mode = this.modeManager.getActiveMode();
    if (mode?.tryManualPickup?.(this.createModeContext())) {
      this.emitDoorTarget();
      return;
    }
    const state = this.doorSystem.interactWithTarget(this.camera);
    if (state) {
      this.soundEngine.playDoorSound(state.type, state.isOpen);
      this.emitDoorTarget();
    }
  }

  public resumeSession(): void {
    this.soundEngine.unlock();
    this.sessionPlaying = true;
    this.modeManager.getActiveMode()?.onPauseChange?.(false, this.createModeContext());
    this.controller.setActive(true);
    this.controller.requestPointerLock();
  }

  public setSessionPaused(paused: boolean): void {
    this.sessionPlaying = !paused;
    this.modeManager.getActiveMode()?.onPauseChange?.(paused, this.createModeContext());
  }

  public pauseForExport(): void {
    this.sessionPlaying = false;
    this.modeManager.getActiveMode()?.onPauseChange?.(true, this.createModeContext());
    this.controller.setActive(false);
    this.controller.exitPointerLock();
    this.clearDoorTarget();
  }

  public pauseForDefeat(): void {
    this.sessionPlaying = false;
    this.controller.setActive(false);
    this.controller.exitPointerLock();
    this.clearDoorTarget();
  }

  public pauseForVictory(): void {
    this.sessionPlaying = false;
    this.controller.setActive(false);
    this.controller.exitPointerLock();
    this.clearDoorTarget();
  }

  public stopSession(): void {
    this.sessionPlaying = false;
    this.controller.setActive(false);
    this.controller.exitPointerLock();
    this.clearDoorTarget();
    this.doorSystem.resetAllDoors();
    this.modeManager.activate('visit', this.createModeContext());
    if (this.world.getLightingPreset() !== this.visitLightingPreset) {
      this.world.applyLightingPreset(this.visitLightingPreset);
    }
  }

  public teleportToSpawn(preference: SpawnPreference): SafeSpawnPoint {
    const spawn = this.physics.findSafeSpawn(this.activePlan, preference);
    this.physics.setPlayerFeetPosition(spawn.x, spawn.y, spawn.z);
    this.controller.resetPose(spawn.x, spawn.y, spawn.z, spawn.yawRad);
    this.world.updateNightLightsForPlayer(this.camera.position, true);
    return spawn;
  }

  public setMouseSensitivity(value: number): void {
    this.controller.setSensitivity(value);
  }

  public setAdvancedEffectsEnabled(enabled: boolean): void {
    this.advancedEffectsEnabled = enabled;
  }

  public isAdvancedEffectsEnabled(): boolean {
    return this.advancedEffectsEnabled;
  }

  public setMobileEcoEnabled(enabled: boolean): void {
    this.mobileEcoEnabled = enabled;
    this.applyGraphicsProfile();
  }

  public isMobileEcoEnabled(): boolean {
    return this.mobileEcoEnabled;
  }

  public setVisitLightingPreset(id: LightingPresetId): void {
    this.visitLightingPreset = id;
    if (this.modeManager.getActiveMode()?.id === 'visit') {
      this.world.applyLightingPreset(id);
    }
  }

  public getVisitLightingPreset(): LightingPresetId {
    return this.visitLightingPreset;
  }

  public setPlayerName(name: string): void {
    this.modeManager.setPlayerName(name);
  }

  public getPlayerName(): string {
    return this.modeManager.getPlayerName();
  }

  public getDoorSystem(): DoorSystem {
    return this.doorSystem;
  }

  public getOpeningsCount(): number {
    return this.doorSystem.getDoorCount();
  }

  public getPlayableBounds(): PlayableBounds {
    return { ...this.physics.playableBounds };
  }

  public inspectSceneForExport(): SceneExportSnapshot | null {
    const activeModeId: GameModeId = this.modeManager.getActiveMode()?.id ?? 'visit';
    const isZombie = activeModeId === 'zombie';
    const zombies = isZombie
      ? this.zombieMode.getZombies().map((z) => ({
          alive: z.alive,
          x: z.x,
          y: z.y,
          z: z.z,
          hitboxHeight: z.hitbox.height,
        }))
      : undefined;
    const equippedWeaponLabel = isZombie ? this.zombieMode.getEquippedWeaponLabel() : null;

    return inspectVisibleScene({
      camera: this.camera,
      activePlan: this.activePlan,
      world: this.world,
      doorSystem: this.doorSystem,
      mode: activeModeId,
      lightingPreset: this.visitLightingPreset,
      zombies,
      equippedWeaponLabel,
    });
  }

  public captureCleanFrameDataUrl(aspect: ExportAspectPreset): string | null {
    const { width, height } = EXPORT_ASPECT_RESOLUTIONS[aspect];
    const prevSize = this.renderer.getSize(new THREE.Vector2());
    const prevPixelRatio = this.renderer.getPixelRatio();
    const prevAspect = this.camera.aspect;

    try {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(width, height, false);
      this.composer.setPixelRatio(1);
      this.composer.setSize(width, height);
      this.bloomPass.setSize(width, height);
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      this.world.updateSkyPosition(this.camera.position);

      if (this.isEffectiveBloomEnabled()) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }

      return this.renderer.domElement.toDataURL('image/png');
    } catch {
      return null;
    } finally {
      this.renderer.setPixelRatio(prevPixelRatio);
      this.renderer.setSize(prevSize.x, prevSize.y, false);
      this.composer.setPixelRatio(prevPixelRatio);
      this.composer.setSize(prevSize.x, prevSize.y);
      this.bloomPass.setSize(prevSize.x, prevSize.y);
      this.camera.aspect = prevAspect;
      this.camera.updateProjectionMatrix();
      this.world.updateSkyPosition(this.camera.position);

      if (this.isEffectiveBloomEnabled()) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }
    }
  }

  public startLoop(): void {
    if (this.rafId !== null) return;
    this.lastTimestamp = performance.now();
    const tick = (now: number): void => {
      this.rafId = window.requestAnimationFrame(tick);
      const dt = Math.min(Math.max((now - this.lastTimestamp) / 1000, 0), 0.05);
      this.lastTimestamp = now;
      this.doorSystem.update(dt);
      this.world.update(dt);
      this.controller.update(dt, this.physics);
      this.modeManager.update(dt, this.createModeContext());
      this.world.updateNightLightsForPlayer(this.camera.position);
      this.emitDoorTarget();
      this.world.updateSkyPosition(this.camera.position);
      if (this.isEffectiveBloomEnabled()) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  public dispose(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.handleResize);
    this.soundEngine.stopVisitMusic();
    this.soundEngine.stopZombieMusic();
    this.controller.dispose();
    this.doorSystem.dispose();
    this.world.dispose();
    this.physics.dispose();
    this.envRenderTarget.dispose();
    this.bloomPass.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
