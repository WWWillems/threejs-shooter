import type { Vec3 } from "../types";
import type { Rng, WeaponStats } from "../sim";
import type { BotProfile } from "./BotProfile";

/** An automatic weapon in a burst goes no faster than this, ms: two bot ticks. */
const BURST_INTERVAL_MS = 100;
/** Hits knock the aim off by this share of the first error. */
const FLINCH = 0.5;
/** Extra unsteadiness at a full run. */
const RUNNING = 0.4;
const RUN_SPEED = 6;

/**
 * A bot's hands. The first shot at somebody new is well off, the aim settles
 * while it stays on them, and never gets better than the profile's steady
 * error; being hit or running makes it worse. Automatic weapons go in bursts.
 */
export class BotAim {
  private targetId: string | null = null;
  private seen: Vec3 | null = null;
  private velocity = { x: 0, z: 0 };
  /** How far off target the hands are, degrees; shrinks as they settle. */
  private off = 0;
  private roundsLeft = 0;
  private nextShotAt = -Infinity;

  constructor(private readonly profile: BotProfile, private readonly rng: Rng) {}

  /** Follow the target for one tick. */
  track(id: string, position: Vec3, dt: number): void {
    if (id !== this.targetId) {
      this.targetId = id;
      this.seen = null;
      this.velocity = { x: 0, z: 0 };
      this.off = this.profile.aimErrorDeg * this.rng.range(0.4, 1) * (this.rng.next() < 0.5 ? -1 : 1);
    }
    this.off *= Math.exp((-dt * 1000 * 2) / this.profile.settleMs);
    if (this.seen) {
      const vx = (position.x - this.seen.x) / dt, vz = (position.z - this.seen.z) / dt;
      // People take a moment to read a change of direction.
      const read = 1 - Math.exp(-dt * 8);
      if (Math.hypot(vx, vz) < 20) {
        this.velocity.x += (vx - this.velocity.x) * read;
        this.velocity.z += (vz - this.velocity.z) * read;
      }
    }
    this.seen = { ...position };
  }

  /** Out of sight: the next look has to settle again, but not from scratch. */
  lose(): void {
    if (this.targetId !== null) this.off += (this.profile.aimErrorDeg * this.rng.range(-1, 1)) / 2;
    this.seen = null;
  }

  flinch(): void {
    this.off += this.profile.aimErrorDeg * FLINCH * this.rng.range(-1, 1);
  }

  /** Where to point at so the bullet meets the target, as well as this bot can tell. */
  point(from: Vec3, target: Vec3, bulletSpeed: number): Vec3 {
    const flight = (Math.hypot(target.x - from.x, target.z - from.z) / bulletSpeed) * this.profile.lead;
    return { x: target.x + this.velocity.x * flight, y: target.y, z: target.z + this.velocity.z * flight };
  }

  /** How far off this shot goes, radians of yaw, for someone moving at `speed`. */
  error(speed: number): number {
    const steady = this.profile.steadyErrorDeg * (1 + RUNNING * Math.min(1, speed / RUN_SPEED));
    return ((this.off + this.rng.range(-steady, steady)) * Math.PI) / 180;
  }

  /** Whether the finger is ready, going by nothing but its own rhythm. */
  ready(now: number): boolean {
    return now >= this.nextShotAt;
  }

  /** A round went off: when is the next one due? */
  fired(weapon: WeaponStats, now: number): void {
    const { burst, burstPauseMs, minShotIntervalMs } = this.profile;
    if (!weapon.automatic) {
      this.nextShotAt = now + minShotIntervalMs * this.rng.range(1, 1.4);
      return;
    }
    if (this.roundsLeft <= 0) this.roundsLeft = burst[0] + this.rng.int(burst[1] - burst[0] + 1);
    this.roundsLeft -= 1;
    this.nextShotAt = now + (this.roundsLeft > 0 ? BURST_INTERVAL_MS : burstPauseMs * this.rng.range(0.7, 1.3));
  }

  reset(): void {
    this.targetId = null;
    this.seen = null;
    this.off = 0;
    this.roundsLeft = 0;
    this.nextShotAt = -Infinity;
  }
}
