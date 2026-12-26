// =========================================================================
// CoreEngine — Orchestrates Three.js renderer, WorldBuilder, PhysicsWorld,
// ModeManager and FpsController.
// =========================================================================
import * as THREE from 'three';
import type { PlanMaison } from '../contracts/planSchema.ts';
import type { SpawnPreference } from '../contracts/gameConfigSchema.ts';
import { buildWorld, type BuiltWorld } from '../world/WorldBuilder.ts';
import { PhysicsWorld, type SafeSpawnPoint } from '../physics/PhysicsWorld.ts';
import { FpsController } from '../player/FpsController.ts';
import { ModeManager } from '../modes/ModeManager.ts';
import { VisitMode } from '../modes/VisitMode.ts';
import { ZombieModeStub } from '../modes/ZombieModeStub.ts';
import type { GameModeId } from '../modes/IGameMode.ts';

export interface CoreEngineCallbacks {
  onLockChange?: (locked: boolean) => void;
}

export class CoreEngine {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly physics: PhysicsWorld;
  private readonly controller: FpsController;
  private readonly modeManager: ModeManager;

  private world: BuiltWorld;
  private activePlan: PlanMaison;
  private rafId: number | null = null;
  private lastTimestamp = 0;

  private readonly handleResize = (): void => {
    const w = this.container.clientWidth || window.innerWidth;
    const h = this.container.clientHeight || window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  };

  private constructor(
    container: HTMLElement,
    initialPlan: PlanMaison,
    physics: PhysicsWorld,
    fov: number,
    callbacks: CoreEngineCallbacks
  ) {
    this.container = container;
    this.activePlan = initialPlan;
    this.physics = physics;

    this.scene = new THREE.Scene();
    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    this.camera = new THREE.PerspectiveCamera(fov, width / height, 0.08, 180);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    container.appendChild(this.renderer.domElement);

    this.world = buildWorld(this.scene, this.activePlan);
    this.physics.buildFromPlan(this.activePlan, this.world.itemGroups);

    this.modeManager = new ModeManager();
    this.modeManager.register(new VisitMode());
    this.modeManager.register(new ZombieModeStub());
    this.modeManager.activate('visit', { world: this.world, physics: this.physics });

    this.controller = new FpsController(this.camera, this.renderer.domElement, {
      onLockChange: (locked) => callbacks.onLockChange?.(locked),
    });

    window.addEventListener('resize', this.handleResize);
  }

  public static async create(
    container: HTMLElement,
    initialPlan: PlanMaison,
    fov: number,
    callbacks: CoreEngineCallbacks = {}
  ): Promise<CoreEngine> {
    const physics = await PhysicsWorld.create();
    return new CoreEngine(container, initialPlan, physics, fov, callbacks);
  }

  public loadPlan(plan: PlanMaison, spawnPreference: SpawnPreference): SafeSpawnPoint {
    this.activePlan = plan;
    this.world.dispose();
    this.world = buildWorld(this.scene, plan);
    this.physics.buildFromPlan(plan, this.world.itemGroups);
    const activeMode = this.modeManager.getActiveMode();
    if (activeMode) {
      this.modeManager.activate(activeMode.id, { world: this.world, physics: this.physics });
    }
    return this.teleportToSpawn(spawnPreference);
  }

  public startSession(modeId: GameModeId, spawnPreference: SpawnPreference): SafeSpawnPoint {
    this.modeManager.activate(modeId, { world: this.world, physics: this.physics });
    const spawn = this.teleportToSpawn(spawnPreference);
    this.controller.setActive(true);
    this.controller.requestPointerLock();
    return spawn;
  }

  public resumeSession(): void {
    this.controller.setActive(true);
    this.controller.requestPointerLock();
  }

  public stopSession(): void {
    this.controller.setActive(false);
    this.controller.exitPointerLock();
  }

  public teleportToSpawn(preference: SpawnPreference): SafeSpawnPoint {
    const spawn = this.physics.findSafeSpawn(this.activePlan, preference);
    this.physics.setPlayerFeetPosition(spawn.x, spawn.y, spawn.z);
    this.controller.resetPose(spawn.x, spawn.y, spawn.z, spawn.yawRad);
    return spawn;
  }

  public setMouseSensitivity(value: number): void {
    this.controller.setSensitivity(value);
  }

  public getOpeningsCount(): number {
    return this.world.openings.size;
  }

  public startLoop(): void {
    if (this.rafId !== null) return;
    this.lastTimestamp = performance.now();
    const tick = (now: number): void => {
      this.rafId = window.requestAnimationFrame(tick);
      const dt = Math.min(Math.max((now - this.lastTimestamp) / 1000, 0), 0.05);
      this.lastTimestamp = now;
      this.controller.update(dt, this.physics);
      this.modeManager.update(dt, { world: this.world, physics: this.physics });
      this.renderer.render(this.scene, this.camera);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  public dispose(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.handleResize);
    this.controller.dispose();
    this.world.dispose();
    this.physics.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
