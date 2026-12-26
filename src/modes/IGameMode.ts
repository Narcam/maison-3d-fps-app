// =========================================================================
// IGameMode — Contract for pluggable gameplay modes (visit, zombie)
// =========================================================================
import type { BuiltWorld } from '../world/WorldBuilder.ts';
import type { PhysicsWorld } from '../physics/PhysicsWorld.ts';

export type GameModeId = 'visit' | 'zombie';

export interface GameModeContext {
  world: BuiltWorld;
  physics: PhysicsWorld;
}

export interface IGameMode {
  readonly id: GameModeId;
  readonly label: string;
  readonly available: boolean;
  onEnter(ctx: GameModeContext): void;
  onUpdate(dt: number, ctx: GameModeContext): void;
  onExit(ctx: GameModeContext): void;
}
