// =========================================================================
// ZombieMode — Phase 2 Lot 2A: dark night, unique flashlight, spooky-fun
// music, 2.5D NavGrid blocked by closed doors, 10 animated zombies, 100 HP.
// =========================================================================
import type { GameModeContext, IGameMode, ZombieHudSnapshot } from './IGameMode.ts';
import { Flashlight } from '../player/Flashlight.ts';
import { NavGrid } from '../ai/NavGrid.ts';
import { ZombieManager } from '../ai/ZombieManager.ts';
import { PlayerHealth, PLAYER_MAX_HP } from '../ai/PlayerHealth.ts';

export class ZombieMode implements IGameMode {
  public readonly id = 'zombie' as const;
  public readonly label = 'Mode Zombie — Nuit';
  public readonly available = true;

  private readonly health = new PlayerHealth(PLAYER_MAX_HP);
  private flashlight: Flashlight | null = null;
  private navGrid: NavGrid | null = null;
  private zombieManager: ZombieManager | null = null;
  private elapsedSec = 0;
  private hudEmitAccum = 0;

  public onEnter(ctx: GameModeContext): void {
    this.cleanup(ctx);
    ctx.world.applyNightLighting();

    this.health.reset();
    this.elapsedSec = 0;
    this.hudEmitAccum = 0;

    this.flashlight = new Flashlight(ctx.scene, ctx.camera);

    const playerPos = ctx.physics.getPlayerFeetPosition();
    this.navGrid = new NavGrid(ctx.plan, ctx.physics.playableBounds, ctx.doorSystem, {
      cellSize: 0.36,
      sampleGroundY: (x, z, fallbackY) => ctx.physics.raycastGroundY(x, z, fallbackY + 1.8),
    });

    this.zombieManager = new ZombieManager(
      ctx.scene,
      this.navGrid,
      ctx.doorSystem,
      ctx.soundEngine,
      playerPos,
      {
        onPlayerDamaged: (damage) => {
          const result = this.health.applyDamage(damage);
          if (result.applied <= 0) return;
          ctx.soundEngine.playPlayerHit();
          ctx.onPlayerHit?.(result.applied, result.hp);
          const snap = this.buildSnapshot(ctx);
          ctx.onZombieHudUpdate?.(snap);
          if (result.defeated) {
            ctx.soundEngine.stopZombieMusic();
            ctx.onZombieDefeat?.(snap);
          }
        },
      }
    );

    ctx.soundEngine.startZombieMusic();
    ctx.onZombieHudUpdate?.(this.buildSnapshot(ctx));
  }

  public onUpdate(dt: number, ctx: GameModeContext): void {
    this.flashlight?.update(dt, ctx.isMoving && ctx.isPlaying, ctx.isSprinting && ctx.isPlaying);

    if (!ctx.isPlaying || this.health.isDead) {
      return;
    }

    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    this.elapsedSec += safeDt;

    const playerPos = ctx.physics.getPlayerFeetPosition();
    this.zombieManager?.update(safeDt, playerPos, ctx.camera.rotation.y, true);

    this.hudEmitAccum += safeDt;
    if (this.hudEmitAccum >= 0.08) {
      this.hudEmitAccum = 0;
      ctx.onZombieHudUpdate?.(this.buildSnapshot(ctx));
    }
  }

  public onPauseChange(paused: boolean, ctx: GameModeContext): void {
    if (paused) {
      ctx.soundEngine.pauseZombieMusic();
    } else if (!this.health.isDead) {
      ctx.soundEngine.startZombieMusic();
    }
  }

  public onFlashlightToggle(ctx: GameModeContext): void {
    if (!this.flashlight) return;
    const on = this.flashlight.toggle();
    ctx.soundEngine.playFlashlightClick(on);
    ctx.onZombieHudUpdate?.(this.buildSnapshot(ctx));
  }

  public onExit(ctx: GameModeContext): void {
    this.cleanup(ctx);
    ctx.world.applyDayLighting();
  }

  private buildSnapshot(ctx: GameModeContext): ZombieHudSnapshot {
    return {
      hp: this.health.hp,
      maxHp: this.health.maxHp,
      zombiesRemaining: this.zombieManager ? this.zombieManager.getAliveCount() : 0,
      zombiesTotal: this.zombieManager ? this.zombieManager.getTotalCount() : 10,
      elapsedSec: this.elapsedSec,
      flashlightOn: this.flashlight ? this.flashlight.isEnabled() : false,
      playerName: ctx.playerName,
    };
  }

  private cleanup(ctx: GameModeContext): void {
    ctx.soundEngine.stopZombieMusic();
    if (this.zombieManager) {
      this.zombieManager.dispose();
      this.zombieManager = null;
    }
    this.navGrid = null;
    if (this.flashlight) {
      this.flashlight.dispose();
      this.flashlight = null;
    }
  }
}
