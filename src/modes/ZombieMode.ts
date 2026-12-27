// =========================================================================
// ZombieMode — Phase 2 Lot 2B: dark night, unique flashlight, spooky-fun
// music, 2.5D NavGrid blocked by closed doors, 10 animated zombies with
// strict bilateral combat occlusion, 4 unlimited-ammo weapons, random
// interior pickups, greenish blood & persistent corpses, victory & scores.
// =========================================================================
import type { GameModeContext, IGameMode, ZombieHudSnapshot } from './IGameMode.ts';
import { Flashlight } from '../player/Flashlight.ts';
import { NavGrid } from '../ai/NavGrid.ts';
import { ZombieManager, type ZombieEntity } from '../ai/ZombieManager.ts';
import { PlayerHealth, PLAYER_MAX_HP } from '../ai/PlayerHealth.ts';
import { BloodEffect } from '../combat/BloodEffect.ts';
import { WeaponSystem, WEAPON_SPECS } from '../combat/WeaponSystem.ts';
import { WeaponPickups } from '../combat/WeaponPickups.ts';
import { MedkitPickup } from '../combat/MedkitPickup.ts';

export class ZombieMode implements IGameMode {
  public readonly id = 'zombie' as const;
  public readonly label = 'Mode Zombie — Nuit';
  public readonly available = true;

  private readonly health = new PlayerHealth(PLAYER_MAX_HP);
  private flashlight: Flashlight | null = null;
  private navGrid: NavGrid | null = null;
  private zombieManager: ZombieManager | null = null;
  private bloodEffect: BloodEffect | null = null;
  private weaponSystem: WeaponSystem | null = null;
  private weaponPickups: WeaponPickups | null = null;
  private medkitPickup: MedkitPickup | null = null;
  private elapsedSec = 0;
  private hudEmitAccum = 0;
  private victoryTriggered = false;

  public onEnter(ctx: GameModeContext): void {
    this.cleanup(ctx);
    ctx.doorSystem.resetAllDoors();
    ctx.world.applyNightLighting();

    this.health.reset();
    this.elapsedSec = 0;
    this.hudEmitAccum = 0;
    this.victoryTriggered = false;

    this.flashlight = new Flashlight(ctx.scene, ctx.camera, ctx.mobileEcoEnabled);
    this.bloodEffect = new BloodEffect(ctx.scene);

    const playerPos = ctx.physics.getPlayerFeetPosition();
    this.navGrid = new NavGrid(ctx.plan, ctx.physics.playableBounds, ctx.doorSystem, {
      cellSize: 0.36,
      sampleGroundY: (x, z, fallbackY) => ctx.physics.raycastGroundY(x, z, fallbackY + 1.8),
    });

    this.weaponPickups = new WeaponPickups(ctx.scene, this.navGrid, {
      x: playerPos.x,
      z: playerPos.z,
    });

    this.medkitPickup = new MedkitPickup(
      ctx.scene,
      this.navGrid,
      { x: playerPos.x, z: playerPos.z },
      this.weaponPickups.getSpawnPoints()
    );

    this.weaponSystem = new WeaponSystem(ctx.camera, ctx.soundEngine, {
      onHudChange: () => {
        ctx.onZombieHudUpdate?.(this.buildSnapshot(ctx));
      },
      onHitConfirm: () => {
        ctx.onHitConfirm?.();
      },
    });

    this.zombieManager = new ZombieManager(
      ctx.scene,
      this.navGrid,
      ctx.doorSystem,
      ctx.soundEngine,
      playerPos,
      {
        onPlayerDamaged: (damage) => {
          if (this.victoryTriggered) return;
          const result = this.health.applyDamage(damage);
          if (result.applied <= 0) return;
          ctx.soundEngine.playPlayerHit();
          ctx.onPlayerHit?.(result.applied, result.hp);
          const snap = this.buildSnapshot(ctx);
          ctx.onZombieHudUpdate?.(snap);
          if (result.defeated) {
            this.weaponSystem?.setPrimaryHeld(false);
            ctx.soundEngine.stopZombieMusic();
            ctx.onZombieDefeat?.(snap);
          }
        },
        onZombieHit: (_id, point, groundY, killed) => {
          this.bloodEffect?.spawnHitBurst(point, groundY, killed);
        },
        onZombieKilled: (_id, aliveRemaining) => {
          const snap = this.buildSnapshot(ctx);
          ctx.onZombieHudUpdate?.(snap);
          if (aliveRemaining === 0 && !this.victoryTriggered && !this.health.isDead) {
            this.victoryTriggered = true;
            this.weaponSystem?.setPrimaryHeld(false);
            ctx.soundEngine.stopZombieMusic();
            ctx.soundEngine.playVictoryFanfare();
            ctx.onZombieVictory?.(this.buildSnapshot(ctx));
          }
        },
      },
      ctx.mobileEcoEnabled
    );

    // Register solid world roots so walls, partitions, furniture, windows & closed doors occlude combat
    this.zombieManager.setObstacleRoots([
      ctx.world.itemsRoot,
      ctx.world.structure.fullOnlyGroup,
      ctx.world.structure.fullOnlyRearGroup,
      ctx.world.structure.rearHouseGroup,
      ctx.world.structure.ceilingGroup,
      ctx.world.structure.staticFloorsGroup,
      ctx.world.structure.terraceGardenGroup,
    ]);

    ctx.soundEngine.startZombieMusic();
    ctx.onZombieHudUpdate?.(this.buildSnapshot(ctx));
  }

  public onUpdate(dt: number, ctx: GameModeContext): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    this.flashlight?.update(safeDt, ctx.isMoving && ctx.isPlaying, ctx.isSprinting && ctx.isPlaying);
    this.bloodEffect?.update(safeDt);

    const playerPos = ctx.physics.getPlayerFeetPosition();
    const isActiveMatch = ctx.isPlaying && !this.health.isDead && !this.victoryTriggered;

    // Keep animating falling corpses even after final kill
    this.zombieManager?.update(safeDt, playerPos, ctx.camera.rotation.y, isActiveMatch);

    if (this.zombieManager && this.weaponSystem) {
      this.weaponSystem.update(
        safeDt,
        isActiveMatch,
        ctx.isMoving,
        ctx.isSprinting,
        this.zombieManager.getOcclusionQuery(),
        this.zombieManager,
        ctx.touchMode
      );
    }

    if (!isActiveMatch) {
      return;
    }

    this.elapsedSec += safeDt;

    // Auto-collect weapon pickups within 1.3 m
    const collected = this.weaponPickups?.updateAndCollect(safeDt, playerPos, false);
    if (collected) {
      this.weaponSystem?.unlockAndEquip(collected.weaponId);
      ctx.soundEngine.playWeaponPickup();
      ctx.onPickupToast?.(collected.toast);
      ctx.onZombieHudUpdate?.(this.buildSnapshot(ctx));
    }

    // Auto-collect medkit (+20 PV) within 1.3 m only if HP < maxHP
    const healed = this.medkitPickup?.updateAndCollect(
      safeDt,
      playerPos,
      this.health.hp,
      this.health.maxHp,
      false
    );
    if (healed) {
      const res = this.health.heal(healed.healAmount);
      if (res.healed > 0) {
        ctx.soundEngine.playMedkitHeal();
        ctx.onPickupToast?.(healed.toast);
        ctx.onZombieHudUpdate?.(this.buildSnapshot(ctx));
      }
    }

    this.hudEmitAccum += safeDt;
    if (this.hudEmitAccum >= 0.08) {
      this.hudEmitAccum = 0;
      ctx.onZombieHudUpdate?.(this.buildSnapshot(ctx));
    }
  }

  public onPauseChange(paused: boolean, ctx: GameModeContext): void {
    if (paused) {
      this.weaponSystem?.setPrimaryHeld(false);
      ctx.soundEngine.pauseZombieMusic();
    } else if (!this.health.isDead && !this.victoryTriggered) {
      ctx.soundEngine.startZombieMusic();
    }
  }

  public onFlashlightToggle(ctx: GameModeContext): void {
    if (!this.flashlight) return;
    const on = this.flashlight.toggle();
    ctx.soundEngine.playFlashlightClick(on);
    ctx.onZombieHudUpdate?.(this.buildSnapshot(ctx));
  }

  public onPrimaryAction(ctx: GameModeContext): void {
    if (!ctx.isPlaying || this.health.isDead || this.victoryTriggered) return;
    if (!this.weaponSystem || !this.zombieManager) return;
    this.weaponSystem.setPrimaryHeld(true);
    this.weaponSystem.tryFire(
      this.zombieManager.getOcclusionQuery(),
      this.zombieManager,
      ctx.touchMode
    );
  }

  public onGraphicsProfileChange(ecoMode: boolean): void {
    this.flashlight?.setEcoMode(ecoMode);
    this.zombieManager?.setEcoMode(ecoMode);
  }

  public onPrimaryRelease(_ctx: GameModeContext): void {
    this.weaponSystem?.setPrimaryHeld(false);
  }

  public onWeaponSlot(slot: number, _ctx: GameModeContext): void {
    this.weaponSystem?.equipBySlot(slot);
  }

  public onWeaponCycle(delta: number, _ctx: GameModeContext): void {
    this.weaponSystem?.cycleWeapon(delta);
  }

  public tryManualPickup(ctx: GameModeContext): boolean {
    if (!ctx.isPlaying || this.health.isDead || this.victoryTriggered) return false;
    const playerPos = ctx.physics.getPlayerFeetPosition();
    if (this.weaponPickups && this.weaponSystem) {
      const collected = this.weaponPickups.updateAndCollect(0, playerPos, true);
      if (collected) {
        this.weaponSystem.unlockAndEquip(collected.weaponId);
        ctx.soundEngine.playWeaponPickup();
        ctx.onPickupToast?.(collected.toast);
        ctx.onZombieHudUpdate?.(this.buildSnapshot(ctx));
        return true;
      }
    }
    if (this.medkitPickup) {
      const healed = this.medkitPickup.updateAndCollect(
        0,
        playerPos,
        this.health.hp,
        this.health.maxHp,
        true
      );
      if (healed) {
        const res = this.health.heal(healed.healAmount);
        if (res.healed > 0) {
          ctx.soundEngine.playMedkitHeal();
          ctx.onPickupToast?.(healed.toast);
          ctx.onZombieHudUpdate?.(this.buildSnapshot(ctx));
          return true;
        }
      }
    }
    return false;
  }

  public getPickupPrompt(ctx: GameModeContext): string | null {
    if (!ctx.isPlaying || this.health.isDead || this.victoryTriggered) return null;
    const playerPos = ctx.physics.getPlayerFeetPosition();
    const weaponPrompt = this.weaponPickups?.getNearbyPrompt(playerPos) ?? null;
    if (weaponPrompt) return weaponPrompt;
    return this.medkitPickup?.getNearbyPrompt(playerPos, this.health.hp, this.health.maxHp) ?? null;
  }

  public getZombies(): readonly ZombieEntity[] {
    return this.zombieManager ? this.zombieManager.getZombies() : [];
  }

  public getEquippedWeaponLabel(): string | null {
    return this.weaponSystem ? WEAPON_SPECS[this.weaponSystem.getActiveWeapon()].label : null;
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
      elapsedMs: Math.round(this.elapsedSec * 1000),
      flashlightOn: this.flashlight ? this.flashlight.isEnabled() : false,
      playerName: ctx.playerName,
      weapons: this.weaponSystem ? this.weaponSystem.getHudState() : undefined,
    };
  }

  private cleanup(ctx: GameModeContext): void {
    ctx.soundEngine.setChainsawActive(false);
    ctx.soundEngine.stopZombieMusic();
    if (this.weaponSystem) {
      this.weaponSystem.dispose();
      this.weaponSystem = null;
    }
    if (this.weaponPickups) {
      this.weaponPickups.dispose();
      this.weaponPickups = null;
    }
    if (this.medkitPickup) {
      this.medkitPickup.dispose();
      this.medkitPickup = null;
    }
    if (this.bloodEffect) {
      this.bloodEffect.dispose();
      this.bloodEffect = null;
    }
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
