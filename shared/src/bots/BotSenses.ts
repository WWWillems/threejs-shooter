import type { PickupSpec, PlayerSnapshot, Vec3 } from "../types";
import {
  cloudObscures,
  crateBox,
  distance,
  interactionBoxes,
  smokeObscures,
  solidColliders,
  sweepSegmentRotatedAABB,
  type Cloud,
  type Collider,
  type CrateSpec,
  type InteractiveWorld,
  type MapLayout,
  type MatchState,
} from "../sim";

/**
 * What a bot may look at: the room's live state, read directly. Bots are
 * clients in every way except this one: they do not wait for snapshots. The
 * room satisfies this structurally, so no adapter is needed.
 */
export interface BotWorld {
  readonly players: ReadonlyMap<string, PlayerSnapshot>;
  readonly pickups: ReadonlyMap<string, { readonly spec: PickupSpec }>;
  readonly crates: ReadonlyMap<string, { readonly spec: CrateSpec }>;
  readonly clouds: ReadonlyMap<string, Cloud>;
  readonly interactions: InteractiveWorld;
  readonly map: MapLayout;
  readonly match: MatchState;
}

export interface SeenEnemy {
  player: PlayerSnapshot;
  position: Vec3;
  distance: number;
}

export interface SeenPickup {
  spec: PickupSpec;
  distance: number;
}

/** Everything one think of the brain is based on. */
export interface BotView {
  self: PlayerSnapshot;
  position: Vec3;
  /** Living enemies with a clear line of sight, nearest first. */
  enemies: SeenEnemy[];
  /** Pickups lying around, nearest first. */
  pickups: SeenPickup[];
  /** Living teammates, excluding ourselves. */
  teammates: PlayerSnapshot[];
}

/** Eye height above the player centre for line-of-sight checks. */
const EYE_OFFSET = 0.6;

/**
 * Sight-blocking geometry, refreshed per think: the map's solids, live
 * crates, and interactive props other than gates (which are see-through).
 * Kept as a class so the static part is built once.
 */
export class BotSenses {
  private readonly statics: Collider<unknown>[];
  /** Occluders built this frame, shared by every bot that looks during it. */
  private frameOccluders: Collider<unknown>[] | null = null;

  constructor(map: MapLayout) {
    this.statics = solidColliders(map);
  }

  /** A new tick: crates and props may have changed, so the occluder cache is dropped. */
  beginFrame(): void {
    this.frameOccluders = null;
  }

  /** What blocks a bullet or a look right now. Cached until `beginFrame`. */
  occluders(world: BotWorld): Collider<unknown>[] {
    if (this.frameOccluders) return this.frameOccluders;
    const dynamic: Collider<unknown>[] = [];
    for (const crate of world.crates.values()) dynamic.push({ box: crateBox(crate.spec), tag: crate.spec.id });
    for (const state of world.interactions.states.values()) {
      const prop = world.interactions.specs.get(state.id);
      if (!prop || prop.type === "fence-gate") continue;
      for (const box of interactionBoxes(prop, state)) dynamic.push({ box, tag: state.id });
    }
    this.frameOccluders = [...this.statics, ...dynamic];
    return this.frameOccluders;
  }

  /** True when nothing solid and no smoke lies between `from` and `to`. */
  canSee(world: BotWorld, from: Vec3, to: Vec3, occluders = this.occluders(world)): boolean {
    for (const collider of occluders) {
      if (sweepSegmentRotatedAABB(from, to, collider.box, collider.yaw ?? 0) !== null) return false;
    }
    for (const cloud of world.clouds.values()) {
      if (cloudObscures(from, to, cloud)) return false;
    }
    for (const state of world.interactions.states.values()) {
      const prop = world.interactions.specs.get(state.id);
      if (prop && smokeObscures(from, to, prop, state)) return false;
    }
    return true;
  }

  /** Build the view for `selfId`; null if the bot is not in the room or has no position. */
  look(world: BotWorld, selfId: string, viewDistance: number): BotView | null {
    const self = world.players.get(selfId);
    if (!self || !self.position) return null;
    const position = self.position;
    const eye = { x: position.x, y: position.y + EYE_OFFSET, z: position.z };
    const occluders = this.occluders(world);

    const enemies: SeenEnemy[] = [];
    const teammates: PlayerSnapshot[] = [];
    for (const other of world.players.values()) {
      if (other.id === selfId || other.status !== "alive" || !other.position) continue;
      if (other.team === self.team) {
        teammates.push(other);
        continue;
      }
      const d = distance(position, other.position);
      if (d > viewDistance) continue;
      const target = { x: other.position.x, y: other.position.y + EYE_OFFSET, z: other.position.z };
      if (!this.canSee(world, eye, target, occluders)) continue;
      enemies.push({ player: other, position: other.position, distance: d });
    }
    enemies.sort((a, b) => a.distance - b.distance);

    const pickups: SeenPickup[] = [];
    for (const pickup of world.pickups.values()) {
      pickups.push({ spec: pickup.spec, distance: distance(position, pickup.spec.position) });
    }
    pickups.sort((a, b) => a.distance - b.distance);

    return { self, position, enemies, pickups, teammates };
  }
}
