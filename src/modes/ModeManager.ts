// =========================================================================
// ModeManager — Switches cleanly between registered IGameMode instances
// Stores active player name for HUD and Zombie high scores.
// =========================================================================
import type { GameModeContext, GameModeId, IGameMode } from './IGameMode.ts';

export class ModeManager {
  private readonly modes = new Map<GameModeId, IGameMode>();
  private activeMode: IGameMode | null = null;
  private playerName = 'Joueur';

  public setPlayerName(name: string): void {
    const trimmed = name.trim().slice(0, 24);
    this.playerName = trimmed.length > 0 ? trimmed : 'Joueur';
  }

  public getPlayerName(): string {
    return this.playerName;
  }

  public register(mode: IGameMode): void {
    this.modes.set(mode.id, mode);
  }

  public getActiveMode(): IGameMode | null {
    return this.activeMode;
  }

  public getMode(id: GameModeId): IGameMode | undefined {
    return this.modes.get(id);
  }

  public activate(id: GameModeId, ctx: GameModeContext): boolean {
    const next = this.modes.get(id);
    if (!next || !next.available) {
      return false;
    }
    if (this.activeMode) {
      this.activeMode.onExit(ctx);
    }
    this.activeMode = next;
    this.activeMode.onEnter(ctx);
    return true;
  }

  public update(dt: number, ctx: GameModeContext): void {
    if (this.activeMode) {
      this.activeMode.onUpdate(dt, ctx);
    }
  }
}
