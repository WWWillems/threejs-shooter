import { PLAYER_SPEED } from "./spawnPoints";

/**
 * How a player's velocity answers input: momentum, direction- and
 * action-dependent speed, and the dodge roll. Pure state and maths on the XZ
 * plane; `PlayerController` resolves the resulting motion against the world.
 * Bots walk by the same speeds (`BotBody`).
 */

export interface PlanarVector {
  x: number;
  z: number;
}

export interface LocomotionInput {
  /** Wanted direction in world space; unit length, or zero for no input. */
  move: PlanarVector;
  /** Unit vector the player is facing. */
  facing: PlanarVector;
  sprint: boolean;
  crouch: boolean;
  /** Shot recently enough that the weapon is still up. */
  firing: boolean;
}

/** Metres, seconds. The player is two metres tall. */
export const LOCOMOTION = {
  runSpeed: PLAYER_SPEED,
  sprintSpeed: 10,
  crouchSpeed: 3.5,
  /** Standing start to run speed in 0.1 s. */
  acceleration: 60,
  /** Slightly quicker than the start, so letting go feels like planting a foot. */
  deceleration: 75,
  /** Speed kept while stepping sideways and straight back. */
  strafeFactor: 0.9,
  backpedalFactor: 0.72,
  firingFactor: 0.8,
} as const;

export const ROLL = {
  duration: 0.42,
  startSpeed: 13,
  endSpeed: 6,
  /** Seconds after a roll ends before the next can start. */
  cooldown: 0.8,
} as const;

const smoothstep = (value: number, from: number, to: number): number => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Top speed for this input, before acceleration. */
export function targetSpeed(input: LocomotionInput): number {
  const { move, facing } = input;
  // 1 moving where we look, 0 sideways, -1 straight back.
  const alignment = move.x * facing.x + move.z * facing.z;
  const directional =
    alignment >= 0
      ? LOCOMOTION.strafeFactor + (1 - LOCOMOTION.strafeFactor) * alignment
      : LOCOMOTION.strafeFactor + (LOCOMOTION.strafeFactor - LOCOMOTION.backpedalFactor) * alignment;

  if (input.crouch) return LOCOMOTION.crouchSpeed * directional;

  // Sprint is a forward gait. It fades in with alignment rather than switching,
  // so sweeping the crosshair sideways does not make the speed jump.
  const sprint = input.sprint && !input.firing ? smoothstep(alignment, 0.1, 0.6) : 0;
  const base = LOCOMOTION.runSpeed + (LOCOMOTION.sprintSpeed - LOCOMOTION.runSpeed) * sprint;
  return base * directional * (input.firing ? LOCOMOTION.firingFactor : 1);
}

export class Locomotion {
  readonly velocity: PlanarVector = { x: 0, z: 0 };
  private rollElapsed: number | null = null;
  private rollDirection: PlanarVector = { x: 0, z: 0 };
  private cooldown = 0;

  get speed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  get isRolling(): boolean {
    return this.rollElapsed !== null;
  }

  /** 0 when not rolling, otherwise progress in (0, 1]. */
  get rollProgress(): number {
    if (this.rollElapsed === null) return 0;
    return Math.min(1, Math.max(0.001, this.rollElapsed / ROLL.duration));
  }

  /** Start a roll along `direction` (unit length). False while rolling or on cooldown. */
  tryRoll(direction: PlanarVector): boolean {
    if (this.isRolling || this.cooldown > 0) return false;
    if (Math.hypot(direction.x, direction.z) < 1e-6) return false;
    this.rollElapsed = 0;
    this.rollDirection = { x: direction.x, z: direction.z };
    return true;
  }

  /** Advance by `dt` and return the velocity to move with this frame. */
  step(dt: number, input: LocomotionInput): PlanarVector {
    this.cooldown = Math.max(0, this.cooldown - dt);

    if (this.rollElapsed !== null) {
      this.rollElapsed += dt;
      const t = Math.min(1, this.rollElapsed / ROLL.duration);
      const speed = ROLL.startSpeed + (ROLL.endSpeed - ROLL.startSpeed) * t;
      this.velocity.x = this.rollDirection.x * speed;
      this.velocity.z = this.rollDirection.z * speed;
      if (t >= 1) {
        this.rollElapsed = null;
        this.cooldown = ROLL.cooldown;
      }
      return this.velocity;
    }

    const speed = targetSpeed(input);
    const dx = input.move.x * speed - this.velocity.x;
    const dz = input.move.z * speed - this.velocity.z;
    const gap = Math.hypot(dx, dz);
    const moving = input.move.x !== 0 || input.move.z !== 0;
    const step = (moving ? LOCOMOTION.acceleration : LOCOMOTION.deceleration) * dt;
    if (gap <= step) {
      this.velocity.x += dx;
      this.velocity.z += dz;
    } else {
      this.velocity.x += (dx / gap) * step;
      this.velocity.z += (dz / gap) * step;
    }
    return this.velocity;
  }

  /** The world stopped us along one axis; do not keep pushing into it. */
  blocked(axis: "x" | "z"): void {
    this.velocity[axis] = 0;
  }

  /** Stand still and forget any roll (spawn, death, controls taken away). */
  halt(): void {
    this.velocity.x = this.velocity.z = 0;
    this.rollElapsed = null;
    this.cooldown = 0;
  }
}
