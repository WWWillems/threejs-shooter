import type { Vec3 } from "../types";
import type { MapLayout } from "./mapLayout";
import type { NavGrid } from "./navGrid";
import { PICKUP_REACH } from "./pickups";
import type { Rng } from "./rng";
import { spawnPointsFor } from "./spawnPoints";
import { TEAMS, emptyTeamScores, type Team, type TeamScores } from "./teams";
import { vec3 } from "./vec3";

/**
 * Money Run: bags of money appear mid-map on a fixed cadence; a player who
 * picks one up carries it (one at a time) and banks it by walking into their
 * own team's bank zone. Dropped on death, on leaving, or on request. The
 * team with the most money banked when the clock runs out wins.
 *
 * Everything here is server-owned and deterministic; `GameRoom` drives the
 * `MoneyRun` world once per tick and broadcasts the events it returns.
 */

/** Seconds between bag spawns, counted from the round start. */
export const MONEY_SPAWN_INTERVAL = 60;
/** Seconds a dropped bag lies around before it vanishes. Untouched bags wait. */
export const MONEY_BAG_LIFETIME = 45;
/** In the last part of the round every new bag is worth double. */
export const MONEY_LATE_ROUND_MS = 2 * 60_000;
/** How close (XZ) a player must be to pick a bag up. Same as pickups. */
export const MONEY_BAG_REACH = PICKUP_REACH;
/** Height at which a loose bag rests. */
export const MONEY_BAG_HEIGHT = 0.5;
/** Radius (XZ) of a bank zone when the level does not say. */
export const BANK_ZONE_RADIUS = 3;
/** Leaderboard score a player earns for banking a bag. */
export const BANK_SCORE = 250;
/** Base bag values and how often each is rolled. */
export const MONEY_BAG_VALUES: readonly { value: number; weight: number }[] = [
  { value: 250, weight: 0.5 },
  { value: 500, weight: 0.35 },
  { value: 1000, weight: 0.15 },
];

/** Where bags appear. */
export interface MoneySpawn {
  id: string;
  position: Vec3;
}

/** Where a team banks. Players inside `radius` (XZ) of `position` bank at once. */
export interface BankZone {
  team: Team;
  position: Vec3;
  radius: number;
}

/** The mode's places on a map. Authored in the level or derived from it. */
export interface MoneyRunLayout {
  spawns: MoneySpawn[];
  bankZones: Record<Team, BankZone>;
}

export type MoneyBagState =
  | {
      kind: "loose";
      position: Vec3;
      /** Server clock at which a dropped bag vanishes; `null` for a bag nobody has touched. */
      expiresAt: number | null;
    }
  | { kind: "carried"; carrierId: string };

export interface MoneyBag {
  id: string;
  value: number;
  state: MoneyBagState;
}

/** A bag as the wire carries it. */
export type MoneyBagSnapshot = MoneyBag;

export type MoneyDropReason = "death" | "drop" | "leave";

/** What one step of the money world did; the room turns these into broadcasts. */
export type MoneyEvent =
  | { type: "spawned"; bag: MoneyBag }
  | { type: "taken"; bagId: string; playerId: string; value: number }
  | { type: "dropped"; bagId: string; playerId: string; position: Vec3; reason: MoneyDropReason }
  | { type: "banked"; bagId: string; playerId: string; team: Team; value: number; banked: TeamScores }
  | { type: "expired"; bagId: string };

/** What the money world needs to know about a player. */
export interface MoneyPlayer {
  id: string;
  team: Team;
  alive: boolean;
  position: Vec3 | undefined;
}

/** Roll a bag's value: one of `MONEY_BAG_VALUES` by weight, doubled late in the round. */
export function rollBagValue(rng: Rng, lateRound: boolean): number {
  const total = MONEY_BAG_VALUES.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = rng.next() * total;
  let value = MONEY_BAG_VALUES[MONEY_BAG_VALUES.length - 1].value;
  for (const entry of MONEY_BAG_VALUES) {
    roll -= entry.weight;
    if (roll < 0) {
      value = entry.value;
      break;
    }
  }
  return lateRound ? value * 2 : value;
}

const distanceXZ = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.z - b.z);

export const inBankZone = (position: Vec3, zone: BankZone): boolean =>
  distanceXZ(position, zone.position) <= zone.radius;

export const isWithinBagReach = (playerPosition: Vec3, bagPosition: Vec3): boolean =>
  distanceXZ(playerPosition, bagPosition) <= MONEY_BAG_REACH;

/** Whether the round is in its doubled last stretch. */
export const isLateRound = (now: number, roundEndsAt: number | null): boolean =>
  roundEndsAt !== null && roundEndsAt - now <= MONEY_LATE_ROUND_MS;

const centroid = (points: readonly Vec3[]): Vec3 => {
  const sum = points.reduce((acc, p) => vec3(acc.x + p.x, acc.y + p.y, acc.z + p.z), vec3(0, 0, 0));
  const n = Math.max(1, points.length);
  return vec3(sum.x / n, sum.y / n, sum.z / n);
};

/** Fractions along the bank-to-bank line, and sideways offsets, tried for spawns. */
const SPAWN_CANDIDATES: readonly { along: number; across: number }[] = [
  { along: 0.5, across: 0 },
  { along: 0.5, across: 8 },
  { along: 0.5, across: -8 },
  { along: 0.35, across: 4 },
  { along: 0.65, across: -4 },
  { along: 0.35, across: -4 },
  { along: 0.65, across: 4 },
];
/** Keep derived spawns at least this far from either bank. */
const SPAWN_BANK_CLEARANCE = 12;
/** Derived spawns no closer than this to each other. */
const SPAWN_SPACING = 5;

/**
 * The mode's places for a map that does not author them: each team banks at
 * the centre of its own spawn pocket, and bags appear on walkable ground
 * along the route between the two banks, reachable from both, well away
 * from either. Deterministic for a map, so both ends and every test agree.
 * Returns a layout with at least one spawn as long as the map is connected.
 */
export function deriveMoneyRunLayout(map: MapLayout, nav: NavGrid): MoneyRunLayout {
  const bankZones = {} as Record<Team, BankZone>;
  for (const team of TEAMS) {
    const points = spawnPointsFor(team, map.spawnPoints).map((p) => p.position);
    const centre = centroid(points);
    const cell = nav.nearestWalkable(centre);
    const position = cell ? nav.toWorld(cell, MONEY_BAG_HEIGHT) : vec3(centre.x, MONEY_BAG_HEIGHT, centre.z);
    bankZones[team] = { team, position, radius: BANK_ZONE_RADIUS };
  }

  const blue = bankZones.blue.position;
  const red = bankZones.red.position;
  const dx = red.x - blue.x;
  const dz = red.z - blue.z;
  const length = Math.hypot(dx, dz) || 1;
  const side = vec3(-dz / length, 0, dx / length);

  const spawns: MoneySpawn[] = [];
  for (const { along, across } of SPAWN_CANDIDATES) {
    const guess = vec3(
      blue.x + dx * along + side.x * across,
      MONEY_BAG_HEIGHT,
      blue.z + dz * along + side.z * across
    );
    const cell = nav.nearestWalkable(guess);
    if (!cell) continue;
    const position = nav.toWorld(cell, MONEY_BAG_HEIGHT);
    if (distanceXZ(position, blue) < SPAWN_BANK_CLEARANCE) continue;
    if (distanceXZ(position, red) < SPAWN_BANK_CLEARANCE) continue;
    if (spawns.some((s) => distanceXZ(s.position, position) < SPAWN_SPACING)) continue;
    if (!nav.findPath(blue, position) || !nav.findPath(red, position)) continue;
    spawns.push({ id: `money-spawn-${spawns.length}`, position });
  }
  // A map so cramped that nothing qualifies still gets the midpoint, so the
  // mode is playable rather than silently bagless.
  if (spawns.length === 0) {
    const mid = vec3(blue.x + dx / 2, MONEY_BAG_HEIGHT, blue.z + dz / 2);
    const cell = nav.nearestWalkable(mid);
    spawns.push({ id: "money-spawn-0", position: cell ? nav.toWorld(cell, MONEY_BAG_HEIGHT) : mid });
  }
  return { spawns, bankZones };
}

export interface MoneyTickContext {
  /** Server clock, ms. */
  now: number;
  /** Bags spawn and bank only while the round is active. */
  active: boolean;
  /** When the active round ends; drives late-round doubling. `null` outside it. */
  roundEndsAt: number | null;
  players: Iterable<MoneyPlayer>;
}

/**
 * The bags, who holds them and what each team has banked this round. Pure
 * state and rules; no transport, no clock of its own.
 */
export class MoneyRun {
  readonly bags = new Map<string, MoneyBag>();
  /** Money banked per team this round: the mode's objective score. */
  readonly banked: TeamScores = emptyTeamScores();
  private nextBagId = 1;
  /** Seconds until the next spawn attempt. */
  private spawnIn = MONEY_SPAWN_INTERVAL;
  /** Spawns each holding a bag nobody has touched yet, by spawn id. */
  private readonly untouched = new Map<string, string>();

  constructor(
    readonly layout: MoneyRunLayout,
    private readonly rng: Rng
  ) {}

  /** A new round: no bags, nothing banked, the cadence starts over. */
  reset(): void {
    this.bags.clear();
    this.untouched.clear();
    this.banked.blue = 0;
    this.banked.red = 0;
    this.spawnIn = MONEY_SPAWN_INTERVAL;
  }

  /** The bag `playerId` carries, if any. */
  carriedBy(playerId: string): MoneyBag | undefined {
    for (const bag of this.bags.values()) {
      if (bag.state.kind === "carried" && bag.state.carrierId === playerId) return bag;
    }
    return undefined;
  }

  snapshot(): MoneyBagSnapshot[] {
    return [...this.bags.values()].map(cloneBag);
  }

  /** Advance by `dt` seconds: spawn on cadence, bank carriers in their zone, expire dropped bags. */
  tick(dt: number, ctx: MoneyTickContext): MoneyEvent[] {
    const events: MoneyEvent[] = [];
    if (ctx.active) {
      this.spawnIn -= dt;
      if (this.spawnIn <= 0) {
        this.spawnIn += MONEY_SPAWN_INTERVAL;
        const spawned = this.spawn(ctx.now, ctx.roundEndsAt);
        if (spawned) events.push(spawned);
      }
      for (const player of ctx.players) {
        if (!player.alive || !player.position) continue;
        const bag = this.carriedBy(player.id);
        if (!bag) continue;
        if (inBankZone(player.position, this.layout.bankZones[player.team])) {
          events.push(this.bank(bag, player));
        }
      }
    }
    for (const bag of this.bags.values()) {
      if (bag.state.kind === "loose" && bag.state.expiresAt !== null && ctx.now >= bag.state.expiresAt) {
        this.bags.delete(bag.id);
        events.push({ type: "expired", bagId: bag.id });
      }
    }
    return events;
  }

  /**
   * `player` wants bag `bagId`. Granted when the bag is loose and within
   * reach, the player is alive and carrying nothing. Either team may take
   * any loose bag.
   */
  claim(player: MoneyPlayer, bagId: string): MoneyEvent | null {
    const bag = this.bags.get(bagId);
    if (!bag || bag.state.kind !== "loose") return null;
    if (!player.alive || !player.position) return null;
    if (this.carriedBy(player.id)) return null;
    if (!isWithinBagReach(player.position, bag.state.position)) return null;
    this.forgetUntouched(bag.id);
    bag.state = { kind: "carried", carrierId: player.id };
    return { type: "taken", bagId: bag.id, playerId: player.id, value: bag.value };
  }

  /**
   * The bag `playerId` carries (if any) falls to the ground (`ground` metres high there) at `position`
   * and starts its lifetime. Death, leaving and the drop intent all land here.
   */
  drop(playerId: string, position: Vec3, now: number, reason: MoneyDropReason, ground = 0): MoneyEvent | null {
    const bag = this.carriedBy(playerId);
    if (!bag) return null;
    const resting = vec3(position.x, ground + MONEY_BAG_HEIGHT, position.z);
    bag.state = { kind: "loose", position: resting, expiresAt: now + MONEY_BAG_LIFETIME * 1000 };
    return { type: "dropped", bagId: bag.id, playerId, position: { ...resting }, reason };
  }

  /**
   * Put a bag on a free spawn: one with no untouched bag on it. Skips the
   * beat (returns null) when every spawn is still holding its last bag.
   */
  private spawn(now: number, roundEndsAt: number | null): MoneyEvent | null {
    const free = this.layout.spawns.filter((s) => !this.untouched.has(s.id));
    if (free.length === 0) return null;
    const spawn = free[this.rng.int(free.length)];
    const bag: MoneyBag = {
      id: `bag-${this.nextBagId++}`,
      value: rollBagValue(this.rng, isLateRound(now, roundEndsAt)),
      state: { kind: "loose", position: { ...spawn.position }, expiresAt: null },
    };
    this.bags.set(bag.id, bag);
    this.untouched.set(spawn.id, bag.id);
    return { type: "spawned", bag: cloneBag(bag) };
  }

  private bank(bag: MoneyBag, player: MoneyPlayer): MoneyEvent {
    this.bags.delete(bag.id);
    this.banked[player.team] += bag.value;
    return {
      type: "banked",
      bagId: bag.id,
      playerId: player.id,
      team: player.team,
      value: bag.value,
      banked: { ...this.banked },
    };
  }

  private forgetUntouched(bagId: string): void {
    for (const [spawnId, id] of this.untouched) {
      if (id === bagId) this.untouched.delete(spawnId);
    }
  }
}

const cloneBag = (bag: MoneyBag): MoneyBag => ({
  id: bag.id,
  value: bag.value,
  state:
    bag.state.kind === "loose"
      ? { kind: "loose", position: { ...bag.state.position }, expiresAt: bag.state.expiresAt }
      : { kind: "carried", carrierId: bag.state.carrierId },
});
