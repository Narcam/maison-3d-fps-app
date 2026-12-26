// =========================================================================
// PlayerHealth — Pure player HP model for Zombie Mode (100 PV, medkit +20)
// =========================================================================

export const PLAYER_MAX_HP = 100;

export interface DamageResult {
  applied: number;
  hp: number;
  defeated: boolean;
}

export interface HealResult {
  healed: number;
  hp: number;
}

export class PlayerHealth {
  public readonly maxHp: number;
  private currentHp: number;

  constructor(maxHp = PLAYER_MAX_HP) {
    this.maxHp = Math.max(1, Math.round(maxHp));
    this.currentHp = this.maxHp;
  }

  public get hp(): number {
    return this.currentHp;
  }

  public get isDead(): boolean {
    return this.currentHp <= 0;
  }

  public applyDamage(amount: number): DamageResult {
    if (!Number.isFinite(amount) || amount <= 0 || this.currentHp <= 0) {
      return {
        applied: 0,
        hp: this.currentHp,
        defeated: this.currentHp <= 0,
      };
    }

    const prev = this.currentHp;
    const next = Math.max(0, Math.round(prev - amount));
    this.currentHp = next;
    return {
      applied: prev - next,
      hp: this.currentHp,
      defeated: this.currentHp === 0,
    };
  }

  public heal(amount: number): HealResult {
    if (!Number.isFinite(amount) || amount <= 0 || this.currentHp <= 0 || this.currentHp >= this.maxHp) {
      return { healed: 0, hp: this.currentHp };
    }
    const prev = this.currentHp;
    const next = Math.min(this.maxHp, Math.round(prev + amount));
    this.currentHp = next;
    return {
      healed: next - prev,
      hp: this.currentHp,
    };
  }

  public reset(): void {
    this.currentHp = this.maxHp;
  }
}
