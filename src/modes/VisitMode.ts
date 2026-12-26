// =========================================================================
// VisitMode — Phase 1 calm daylight exploration mode
// =========================================================================
import type { GameModeContext, IGameMode } from './IGameMode.ts';

export class VisitMode implements IGameMode {
  public readonly id = 'visit' as const;
  public readonly label = 'Visite libre — Jour';
  public readonly available = true;

  public onEnter(ctx: GameModeContext): void {
    ctx.doorSystem.resetAllDoors();
    ctx.world.applyDayLighting();
  }

  public onUpdate(_dt: number, _ctx: GameModeContext): void {
    // Visit mode has no periodic threats or timers in Lot 1A.
  }

  public onExit(_ctx: GameModeContext): void {
    // Nothing to clean up in Lot 1A.
  }
}
