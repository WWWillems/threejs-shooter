import type { PickupSpec, PlayerSnapshot, Vec3 } from "../types";
import type { BotObservation } from "../room/botObservation";
import { audible } from "../room/sightings";
import {
  SightLines,
  crateBox,
  distance,
  interactionBoxes,
  solidColliders,
  sweepSegmentRotatedAABB,
  type Collider,
  type MapLayout,
  type Team,
} from "../sim";

export interface SeenEnemy {
  player: Readonly<PlayerSnapshot>;
  position: Vec3;
  distance: number;
}

export interface SeenPickup {
  spec: Readonly<PickupSpec>;
  distance: number;
}

/** Everything one think of the brain is based on. */
export interface BotView {
  self: Readonly<PlayerSnapshot>;
  position: Vec3;
  /** Living enemies with a clear line of sight, nearest first. */
  enemies: SeenEnemy[];
  /** Living enemies only teammates can see: what a person reads off the minimap. */
  spotted: SeenEnemy[];
  /** Pickups lying around, nearest first. */
  pickups: SeenPickup[];
  /** Living teammates, excluding ourselves. */
  teammates: Readonly<PlayerSnapshot>[];
}

/**
 * What a bot knows about the world, and no more: it sees by the same
 * `SightLines` as a player, hears footsteps at the same distances, and is told
 * the enemies its teammates see, as a player is on the minimap.
 *
 * One instance serves every bot of a room; `beginFrame` starts a new tick.
 */
export class BotSenses {
  private readonly lines: SightLines;
  private readonly statics: Collider<unknown>[];
  private world: BotObservation | null = null;
  private refreshed = false;
  /** Who sees whom this tick, by pair of ids; worked out when first asked. */
  private readonly pairs = new Map<string, boolean>();
  /** What stops a bullet this tick; worked out when first asked. */
  private solids: Collider<unknown>[] | null = null;

  constructor(map: MapLayout) {
    this.lines = new SightLines(map);
    this.statics = solidColliders(map);
  }

  /** A new tick: crates, props, smoke and people may have changed. */
  beginFrame(world: BotObservation): void {
    this.world = world;
    this.refreshed = false;
    this.pairs.clear();
    this.solids = null;
  }

  /** Whether players at `a` and `b` could see each other. */
  between(a: Vec3, b: Vec3): boolean {
    if (!this.refreshed) {
      const { crates, clouds, interactions } = this.frame;
      this.lines.refresh({
        crates: [...crates.values()].map(({ spec }) => spec),
        props: [...interactions.states.values()].flatMap((state) => {
          const spec = interactions.specs.get(state.id);
          return spec ? [{ spec, state }] : [];
        }),
        clouds: clouds.values(),
      });
      this.refreshed = true;
    }
    return this.lines.between(a, b);
  }

  /** Whether a bullet gets from `from` to `to`: lamp posts stop it, smoke does not. */
  clearShot(from: Vec3, to: Vec3): boolean {
    if (!this.solids) {
      const { crates, interactions } = this.frame;
      this.solids = [...this.statics];
      for (const { spec } of crates.values()) this.solids.push({ box: crateBox(spec), tag: spec.id });
      for (const state of interactions.states.values()) {
        const prop = interactions.specs.get(state.id);
        if (!prop || prop.type === "fence-gate") continue;
        for (const box of interactionBoxes(prop, state)) this.solids.push({ box, tag: state.id });
      }
    }
    return !this.solids.some(({ box, yaw }) => sweepSegmentRotatedAABB(from, to, box, yaw ?? 0) !== null);
  }

  /** Build the view for `selfId`; null if the bot is not in the room or has no position. */
  look(selfId: string, viewDistance: number): BotView | null {
    const { players, pickups } = this.frame;
    const self = players.get(selfId);
    if (!self?.position) return null;
    const position = self.position;

    const enemies: SeenEnemy[] = [];
    const spotted: SeenEnemy[] = [];
    const teammates = this.living(self.team).filter(({ id }) => id !== selfId);
    for (const player of this.living(self.team === "blue" ? "red" : "blue")) {
      const seen = { player, position: player.position!, distance: distance(position, player.position!) };
      if (seen.distance <= viewDistance && this.sees(self, player)) enemies.push(seen);
      else if (teammates.some((mate) => this.sees(mate, player))) spotted.push(seen);
    }
    const nearest = (a: { distance: number }, b: { distance: number }) => a.distance - b.distance;
    return {
      self,
      position,
      enemies: enemies.sort(nearest),
      spotted: spotted.sort(nearest),
      pickups: [...pickups.values()]
        .map(({ spec }) => ({ spec, distance: distance(position, spec.position) }))
        .sort(nearest),
      teammates,
    };
  }

  /** Where `selfId` heard an enemy it cannot see put a foot down, last tick. */
  footsteps(selfId: string): Vec3[] {
    const { players, footsteps } = this.frame;
    const self = players.get(selfId);
    if (!self?.position) return [];
    return footsteps.flatMap((step) => {
      const walker = players.get(step.playerId);
      if (!walker?.position || walker.team === self.team || !audible(self.position!, step) || this.sees(self, walker)) return [];
      return [{ x: step.x, y: self.position!.y, z: step.z }];
    });
  }

  private sees(one: Readonly<PlayerSnapshot>, other: Readonly<PlayerSnapshot>): boolean {
    const key = one.id < other.id ? `${one.id} ${other.id}` : `${other.id} ${one.id}`;
    let seen = this.pairs.get(key);
    if (seen === undefined) this.pairs.set(key, (seen = this.between(one.position!, other.position!)));
    return seen;
  }

  private living(team: Team): Readonly<PlayerSnapshot>[] {
    return [...this.frame.players.values()].filter((p) => p.team === team && p.status === "alive" && p.position);
  }

  private get frame(): BotObservation {
    if (!this.world) throw new Error("BotSenses.beginFrame(world) first");
    return this.world;
  }
}
