// =========================================================================
// ZombieModeStub — Phase 2 placeholder (implemented in Lots 2A/2B)
// =========================================================================
import type { GameModeContext, IGameMode } from './IGameMode.ts';

export class ZombieModeStub implements IGameMode {
  public readonly id = 'zombie' as const;
  public readonly label = 'Mode Zombie — Nuit';
  public readonly available = false;

  public onEnter(_ctx: GameModeContext): void {
    // Reserved for Lot 2A (night lighting, flashlight, 10 zombies blocked by closed doors).
  }

  public onUpdate(_dt: number, _ctx: GameModeContext): void {
    // Reserved for Lot 2A/2B.
  }

  public onExit(_ctx: GameModeContext): void {
    // Reserved for Lot 2A/2B.
  }
}
