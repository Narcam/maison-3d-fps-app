// =========================================================================
// IGameMode — Contract for pluggable gameplay modes (visit, zombie)
// =========================================================================
import type * as THREE from 'three';
import type { PlanMaison } from '../contracts/planSchema.ts';
import type { BuiltWorld } from '../world/WorldBuilder.ts';
import type { PhysicsWorld } from '../physics/PhysicsWorld.ts';
import type { DoorSystem } from '../world/DoorSystem.ts';
import type { SoundEngine } from '../audio/SoundEngine.ts';
import type { WeaponHudState } from '../combat/WeaponSystem.ts';

export type GameModeId = 'visit' | 'zombie';

export interface ZombieHudSnapshot {
  hp: number;
  maxHp: number;
  zombiesRemaining: number;
  zombiesTotal: number;
  elapsedSec: number;
  elapsedMs: number;
  flashlightOn: boolean;
  playerName: string;
  weapons?: WeaponHudState;
}

export interface GameModeContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  plan: PlanMaison;
  world: BuiltWorld;
  physics: PhysicsWorld;
  doorSystem: DoorSystem;
  soundEngine: SoundEngine;
  playerName: string;
  isPlaying: boolean;
  isMoving: boolean;
  isSprinting: boolean;
  touchMode: boolean;
  mobileEcoEnabled: boolean;
  onZombieHudUpdate?: (snapshot: ZombieHudSnapshot) => void;
  onPlayerHit?: (damage: number, hpRemaining: number) => void;
  onZombieDefeat?: (snapshot: ZombieHudSnapshot) => void;
  onZombieVictory?: (snapshot: ZombieHudSnapshot) => void;
  onHitConfirm?: () => void;
  onPickupToast?: (message: string) => void;
}

export interface IGameMode {
  readonly id: GameModeId;
  readonly label: string;
  readonly available: boolean;
  onEnter(ctx: GameModeContext): void;
  onUpdate(dt: number, ctx: GameModeContext): void;
  onExit(ctx: GameModeContext): void;
  onPauseChange?(paused: boolean, ctx: GameModeContext): void;
  onFlashlightToggle?(ctx: GameModeContext): void;
  onPrimaryAction?(ctx: GameModeContext): void;
  onPrimaryRelease?(ctx: GameModeContext): void;
  onWeaponSlot?(slot: number, ctx: GameModeContext): void;
  onWeaponCycle?(delta: number, ctx: GameModeContext): void;
  tryManualPickup?(ctx: GameModeContext): boolean;
  getPickupPrompt?(ctx: GameModeContext): string | null;
  onGraphicsProfileChange?(ecoMode: boolean): void;
}
