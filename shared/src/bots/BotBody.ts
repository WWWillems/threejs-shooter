import type { PlayerPose, Vec3 } from "../types";
import {
  CROUCH_CENTER_HEIGHT,
  LOCOMOTION,
  PLAYER_SIZE,
  interactionBoxes,
  interactionDistance,
  targetSpeed,
  type InteractionState,
  type NavGrid,
  type PropSpec,
} from "../sim";

export interface Gate {
  prop: PropSpec;
  state: InteractionState;
}

/** What the body needs to know to take one step. */
export interface StepInput {
  /** Look this way; along the way we walk when absent. */
  lookAt?: Vec3 | null;
  firing: boolean;
  sprint: boolean;
  /** Teammates to keep out of the way of. */
  mates: readonly Vec3[];
  gates: readonly Gate[];
}

/** Barrel offset ahead of the player centre. */
const BARREL_FORWARD = 0.7;
/** Barrel height above the player centre. */
const BARREL_UP = 0.3;
/** Height of a player's centre above the ground. */
const STANDING_HEIGHT = PLAYER_SIZE.y / 2;
/** How fast a bot steps up or down a kerb, metres per second. */
const CLIMB_SPEED = 1.5;
/** A path older than this is replanned even if not exhausted, ms. */
const PATH_TTL_MS = 2500;
/** A destination on the move is not worth a new path more often than this, ms. */
const REPLAN_MS = 500;
/** Arrival radius for waypoints and destinations, metres. */
const ARRIVE = 0.3;
/** Wait for a gate this long before giving up on the route, ms. */
const GATE_PATIENCE_MS = 3000;
/** Shoulder room between teammates, metres, and how fast they make it, metres per second. */
const ELBOW_ROOM = 1.3;
const MAKE_ROOM_SPEED = 2.5;

export const flatDistance = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.z - b.z);
/** Mesh yaw for facing from `a` to `b` (see PlayerController: atan2 + PI). */
export const yawTowards = (a: Vec3, b: Vec3): number => Math.atan2(b.x - a.x, b.z - a.z) + Math.PI;
/** `angle` brought into -PI..PI. */
export const turnBetween = (from: number, to: number): number => {
  const turn = (to - from) % (2 * Math.PI);
  return turn > Math.PI ? turn - 2 * Math.PI : turn < -Math.PI ? turn + 2 * Math.PI : turn;
};

/** Paths a room full of bots may plan per tick, so that a busy moment does not become a hitch. */
export class PathBudget {
  private left = 0;
  constructor(private readonly perTick: number) {}
  refill(): void {
    this.left = this.perTick;
  }
  take(): boolean {
    if (this.left <= 0) return false;
    this.left -= 1;
    return true;
  }
}

/**
 * A bot's body: where it stands, which way it looks and how it gets about.
 * Follows a path at the speeds a player has (slower sideways, backwards,
 * crouched and while shooting), turns at a human rate, opens the gates in its
 * way and does not stand in its teammates.
 */
export class BotBody {
  position: Vec3;
  rotation: number;
  crouched = false;
  /** Metres per second over the last step. */
  speed = 0;

  private path: Vec3[] | null = null;
  private pathAt = -Infinity;
  private destination: Vec3 | null = null;
  /** Height of the ground under our feet. */
  private footing: number;
  private pace = 0;
  private heading = { x: 0, z: 0 };
  /** The gate we asked to open and are waiting at, if any. */
  private waitingGate: { id: string; since: number } | null = null;

  constructor(
    position: Vec3,
    rotation: number,
    private readonly nav: NavGrid,
    private readonly budget: PathBudget,
    private readonly turnRate: number,
    private readonly openGate: (id: string) => void
  ) {
    this.position = { ...position };
    this.rotation = rotation;
    this.footing = position.y - STANDING_HEIGHT;
  }

  get facing(): { x: number; z: number } {
    return { x: -Math.sin(this.rotation), z: -Math.cos(this.rotation) };
  }

  /** On its way somewhere. */
  get walking(): boolean {
    return this.destination !== null;
  }

  get goal(): Vec3 | null {
    return this.destination;
  }

  barrel(): Vec3 {
    const { x, z } = this.facing;
    const { position: p } = this;
    return { x: p.x + x * BARREL_FORWARD, y: p.y + BARREL_UP, z: p.z + z * BARREL_FORWARD };
  }

  pose(reload: number): PlayerPose {
    return { crouched: this.crouched, grounded: true, reload };
  }

  stop(): void {
    this.path = null;
    this.destination = null;
  }

  /** A few steps straight there; the caller made sure nothing is in the way. */
  stepTo(goal: Vec3, now: number): void {
    this.destination = goal;
    this.path = [goal];
    this.pathAt = now;
  }

  /** Keep a path to `goal`. Returns false when there is no way there. */
  walkTo(goal: Vec3, gates: readonly Gate[], now: number): boolean {
    const end = this.path?.[this.path.length - 1];
    const moved = !end || flatDistance(end, goal) > 1;
    this.destination = goal;
    if (this.path && !(moved && now - this.pathAt > REPLAN_MS) && now - this.pathAt < PATH_TTL_MS) return true;
    if (!this.budget.take()) return true; // a busy tick: carry on, plan at the next think
    this.path = this.nav.findPath(this.position, goal) ?? this.pathThroughGates(goal, gates);
    this.pathAt = now;
    if (!this.path) this.destination = null;
    return this.path !== null;
  }

  /**
   * Closed gates block the grid, so a route through one comes back null.
   * Plan again with the gates lifted; the bot opens them on the way (see
   * `step`). The grid is restored before returning.
   */
  private pathThroughGates(goal: Vec3, gates: readonly Gate[]): Vec3[] | null {
    if (gates.length === 0) return null;
    for (const { prop } of gates) this.nav.clearDynamic(prop.id);
    const path = this.nav.findPath(this.position, goal);
    for (const { prop, state } of gates) this.nav.setDynamic(prop.id, interactionBoxes(prop, state));
    return path;
  }

  /** Turn, walk and make room for one tick. */
  step(now: number, dt: number, input: StepInput): void {
    const before = { x: this.position.x, z: this.position.z };
    this.turn(input.lookAt ?? this.path?.[0] ?? null, dt);
    this.walk(now, dt, input);
    this.makeRoom(dt, input.mates);
    this.standOnGround(dt);
    this.speed = Math.hypot(this.position.x - before.x, this.position.z - before.z) / dt;
    if (this.path?.length === 0) this.stop();
  }

  /** Turn on the spot, for when nobody may walk. */
  turn(lookAt: Vec3 | null, dt: number): void {
    if (!lookAt || flatDistance(this.position, lookAt) < 1e-3) return;
    const most = ((this.turnRate * Math.PI) / 180) * dt;
    const turn = turnBetween(this.rotation, yawTowards(this.position, lookAt));
    this.rotation += Math.max(-most, Math.min(most, turn));
  }

  private walk(now: number, dt: number, input: StepInput): void {
    if (!this.path || this.path.length === 0) {
      this.pace = 0;
      return;
    }
    let budget = this.accelerate(dt, input) * dt;
    let { x, z } = this.position;
    while (budget > 0 && this.path.length > 0) {
      const next = this.path[0];
      const d = Math.hypot(next.x - x, next.z - z);
      if (d <= ARRIVE || d <= budget) {
        ({ x, z } = next);
        this.path.shift();
        budget -= d;
        continue;
      }
      const step = { x: x + ((next.x - x) / d) * budget, y: 0, z: z + ((next.z - z) / d) * budget };
      // Caught inside something that just appeared, it may still walk out.
      if (!this.nav.isWalkable(step) && this.nav.isWalkable({ x, y: 0, z })) {
        if (!this.waitAtGate({ x, y: this.position.y, z }, now, input.gates)) {
          // Something new blocks the way (a crate appeared, gas rolled in): replan next think.
          this.path = null;
          this.pathAt = -Infinity;
        }
        this.pace = 0;
        break;
      }
      this.waitingGate = null;
      ({ x, z } = step);
      budget = 0;
    }
    this.position = { x, y: this.position.y, z };
  }

  /** The speed for this tick, by the rules a player moves by; sharp turns cost speed. */
  private accelerate(dt: number, { firing, sprint }: StepInput): number {
    const next = this.path![0];
    const d = flatDistance(this.position, next);
    if (d > 1e-3) {
      const heading = { x: (next.x - this.position.x) / d, z: (next.z - this.position.z) / d };
      this.pace *= Math.max(0, heading.x * this.heading.x + heading.z * this.heading.z);
      this.heading = heading;
    }
    const wanted = targetSpeed({ move: this.heading, facing: this.facing, sprint, crouch: this.crouched, firing });
    const change = (wanted > this.pace ? LOCOMOTION.acceleration : LOCOMOTION.deceleration) * dt;
    this.pace += Math.max(-change, Math.min(change, wanted - this.pace));
    return this.pace;
  }

  /** Drift apart from teammates standing too close, as far as there is room. */
  private makeRoom(dt: number, mates: readonly Vec3[]): void {
    let x = 0;
    let z = 0;
    for (const mate of mates) {
      const dx = this.position.x - mate.x;
      const dz = this.position.z - mate.z;
      const d = Math.hypot(dx, dz);
      if (d >= ELBOW_ROOM) continue;
      const push = 1 - d / ELBOW_ROOM;
      // Right on top of each other there is no "away": sidestep past them, each to their own right.
      const { x: fx, z: fz } = this.facing;
      x += (d > 0.05 ? dx / d : 0) * push - fz * push * 0.5;
      z += (d > 0.05 ? dz / d : 0) * push + fx * push * 0.5;
    }
    const length = Math.hypot(x, z);
    if (length < 1e-3) return;
    const metres = Math.min(1, length) * MAKE_ROOM_SPEED * dt;
    const to = { x: this.position.x + (x / length) * metres, y: this.position.y, z: this.position.z + (z / length) * metres };
    const next = this.path?.[0];
    if (!this.nav.isWalkable(to) || (next && !this.nav.hasLineOfWalk(to, next))) return;
    this.position = to;
  }

  /** Up and down kerbs without a jolt; crouching lowers the body, not the feet. */
  private standOnGround(dt: number): void {
    const { x, z } = this.position;
    const climb = CLIMB_SPEED * dt;
    this.footing += Math.max(-climb, Math.min(climb, this.nav.groundAt(x, z) - this.footing));
    this.position = { x, y: this.footing + (this.crouched ? CROUCH_CENTER_HEIGHT : STANDING_HEIGHT), z };
  }

  /**
   * The next step is blocked. If a closed gate is within reach, ask it to
   * open and hold position (the grid frees up as it lifts). Returns whether
   * we are waiting rather than blocked for good.
   */
  private waitAtGate(position: Vec3, now: number, gates: readonly Gate[]): boolean {
    for (const { prop, state } of gates) {
      if (interactionDistance(prop.position, position) > 3 * prop.scale) continue;
      if (this.waitingGate?.id === prop.id && now - this.waitingGate.since > GATE_PATIENCE_MS) {
        this.waitingGate = null;
        return false;
      }
      if (this.waitingGate?.id !== prop.id) this.waitingGate = { id: prop.id, since: now };
      if (state.open < 1 && state.cooldown === 0 && !state.targetOpen) this.openGate(prop.id);
      return true;
    }
    return false;
  }
}
