import type { WeaponId } from "@threejs-shooter/shared";

/**
 * How each weapon handles, as opposed to what it does (`WEAPONS` in shared).
 * Spread is applied by the shooter before the shot intent is sent, so the server
 * and every other client simulate the direction that was actually fired.
 */
export interface WeaponFeel {
  /** Half-angle of the cone when standing still and rested, radians. */
  baseSpread: number;
  /** Added per shot, up to `maxBloom`. */
  bloomPerShot: number;
  maxBloom: number;
  /** Added at full sprint, proportionally less when slower. */
  moveSpread: number;
  /** How far the camera is shoved back per shot, metres. */
  kick: number;
}

export const WEAPON_FEEL: Record<WeaponId, WeaponFeel> = {
  pistol: { baseSpread: 0.004, bloomPerShot: 0.014, maxBloom: 0.04, moveSpread: 0.03, kick: 0.1 },
  rifle: { baseSpread: 0.006, bloomPerShot: 0.007, maxBloom: 0.05, moveSpread: 0.045, kick: 0.07 },
  shotgun: { baseSpread: 0.01, bloomPerShot: 0.02, maxBloom: 0.03, moveSpread: 0.03, kick: 0.32 },
  rocket: { baseSpread: 0.002, bloomPerShot: 0, maxBloom: 0, moveSpread: 0.04, kick: 0.5 },
  flamethrower: { baseSpread: 0.03, bloomPerShot: 0, maxBloom: 0, moveSpread: 0.02, kick: 0.012 },
  precision: { baseSpread: 0, bloomPerShot: 0.03, maxBloom: 0.03, moveSpread: 0.09, kick: 0.42 },
  arc: { baseSpread: 0.004, bloomPerShot: 0.012, maxBloom: 0.03, moveSpread: 0.03, kick: 0.14 },
};

/** Speed at which `moveSpread` applies in full. */
const FULL_MOVE_SPEED = 10;
const CROUCH_FACTOR = 0.6;
/** Exponential recovery rate once the trigger has rested, per second. */
const RECOVERY = 8;
/** Recovery waits this long past the weapon's own fire interval, so holding the trigger keeps blooming. */
const REST = 0.04;

/** The growing and settling part of a weapon's inaccuracy. */
export class SpreadState {
  private bloom = 0;
  private sinceShot = Infinity;
  private speed = 0;
  private crouched = false;

  setStance(speed: number, crouched: boolean): void {
    this.speed = speed;
    this.crouched = crouched;
  }

  shot(id: WeaponId): void {
    const feel = WEAPON_FEEL[id];
    this.bloom = Math.min(feel.maxBloom, this.bloom + feel.bloomPerShot);
    this.sinceShot = 0;
  }

  update(dt: number, fireRate: number): void {
    this.sinceShot += dt;
    if (this.sinceShot > fireRate + REST) this.bloom *= Math.exp(-dt * RECOVERY);
  }

  reset(): void {
    this.bloom = 0;
    this.sinceShot = Infinity;
  }

  /** Current half-angle of the cone, radians. */
  angle(id: WeaponId): number {
    const feel = WEAPON_FEEL[id];
    const move = feel.moveSpread * Math.min(1, this.speed / FULL_MOVE_SPEED);
    return (feel.baseSpread + this.bloom + move) * (this.crouched ? CROUCH_FACTOR : 1);
  }
}
