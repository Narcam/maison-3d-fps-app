// =========================================================================
// VisitMode — Phase 1 calm daylight exploration mode
// =========================================================================
import type { GameModeContext, IGameMode } from './IGameMode.ts';

export class VisitMode implements IGameMode {
  public readonly id = 'visit' as const;
  public readonly label = 'Visite libre';
  public readonly available = true;

  public onEnter(ctx: GameModeContext): void {
    ctx.doorSystem.resetAllDoors();
    ctx.world.applyDayLighting();
    if (ctx.isPlaying) {
      ctx.soundEngine.startVisitMusic();
    } else {
      ctx.soundEngine.stopVisitMusic();
    }
  }

  public onUpdate(_dt: number, _ctx: GameModeContext): void {
    // Visit mode has no periodic threats or timers.
  }

  public onPauseChange(paused: boolean, ctx: GameModeContext): void {
    if (paused) {
      ctx.soundEngine.pauseVisitMusic();
    } else {
      ctx.soundEngine.startVisitMusic();
    }
  }

  public onExit(ctx: GameModeContext): void {
    ctx.soundEngine.stopVisitMusic();
  }
}
