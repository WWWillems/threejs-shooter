import { GAME_EVENTS } from "../events";
import type {
  ClientEventName,
  OutgoingPayload,
  ServerEventName,
  ServerPayload,
} from "../contract";
import type { PickupSpec, PlayerSnapshot, Vec3 } from "../types";
import {
  GRENADE_KINDS,
  Inventory,
  PLAYER_MAX_HP,
  PLAYER_SIZE,
  PLAYER_SPEED,
  WEAPONS,
  aabbFromCenterSize,
  sweepSegmentAABB,
  combatAllowed,
  interactionBoxes,
  interactionDistance,
  isWithinBagReach,
  movementAllowed,
  normalize,
  rotateY,
  spawnPointsFor,
  type GrenadeKind,
  type InteractionState,
  type MoneyBagSnapshot,
  type NavGrid,
  type PropSpec,
  type Rng,
  type WeaponId,
} from "../sim";
import type { BotObservation } from "../room/botObservation";
import type { BotProfile } from "./BotProfile";
import type { BotSenses, BotView, SeenEnemy } from "./BotSenses";

/**
 * How a bot talks to the room: the `MemoryClient` shape. `send` stamps the
 * payload with the room clock and calls `room.applyIntent`.
 */
export interface BotClient {
  readonly id: string;
  send<E extends ClientEventName>(event: E, payload: OutgoingPayload<E>): void;
}

/**
 * `fetch`, `carry` and `intercept` are Money Run only: walk to a loose bag
 * and claim it, run the one we hold to our bank, chase an enemy carrier.
 */
export type BotState =
  | "dead"
  | "wait"
  | "patrol"
  | "engage"
  | "retreat"
  | "loot"
  | "fetch"
  | "carry"
  | "intercept";

/** Barrel offset ahead of the player centre. */
const BARREL_FORWARD = 0.7;
/** Barrel height above the player centre. */
const BARREL_UP = 0.3;
/** Height of a player's centre above the ground. */
const STANDING_HEIGHT = PLAYER_SIZE.y / 2;
/** How fast a bot steps up or down a kerb, metres per second. */
const CLIMB_SPEED = 1.5;
/** Only a rival state this much better than the current one wins; keeps bots from dithering. */
const HYSTERESIS = 0.15;
/** Re-ask to respawn this often while still dead, ms. */
const RESPAWN_RETRY_MS = 1000;
/** A path older than this is replanned even if not exhausted, ms. */
const PATH_TTL_MS = 2500;
/** Arrival radius for waypoints and destinations, metres. */
const ARRIVE = 0.3;
/** A thrown grenade lands roughly this far away (throwSpeed and lift over gravity), metres. */
const GRENADE_RANGE: readonly [number, number] = [6, 16];
/** Gas and fire splash: never lob one at something closer than this. */
const GRENADE_SELF_SAFE = 5.5;
/** Rockets hurt the shooter too inside the blast radius; keep them for range. */
const ROCKET_MIN_RANGE = 8;
/** Reload when quiet once the magazine is below this fraction. */
const TOPUP_FRACTION = 0.5;
/** Wait for a gate this long before giving up on the route, ms. */
const GATE_PATIENCE_MS = 3000;
/** A loose bag further than this is somebody else's job, metres. */
const FETCH_RANGE = 70;
/** Chase an enemy carrier we know of within this range, metres. */
const INTERCEPT_RANGE = 45;

const flat = (v: Vec3): Vec3 => ({ x: v.x, y: 0, z: v.z });
const dist2 = (a: Vec3, b: Vec3): number => Math.hypot(a.x - b.x, a.z - b.z);
/** Mesh yaw for facing along `d` (see PlayerController: atan2 + PI). */
const yawFacing = (d: Vec3): number => Math.atan2(d.x, d.z) + Math.PI;
const facingOf = (yaw: number): Vec3 => ({ x: -Math.sin(yaw), y: 0, z: -Math.cos(yaw) });

/**
 * One bot's mind. A utility-scored state machine that thinks at `thinkHz`
 * and steers along its path every tick, acting on the room only through
 * `client.send` like any other player. Everything it knows comes from
 * `BotSenses.look` plus the outbound events the driver relays to it.
 *
 * Deterministic given the same room, seed and tick sequence.
 */
export class BotBrain {
  state: BotState = "wait";
  readonly inventory = new Inventory();
  /** Where the bot believes it stands; the room takes our word for it. */
  position: Vec3 | null = null;
  rotation = 0;

  private path: Vec3[] | null = null;
  private pathAt = -Infinity;
  private destination: Vec3 | null = null;
  private nextThinkAt = -Infinity;
  private target: SeenEnemy | null = null;
  private targetSeenAt = -Infinity;
  private targetLostAt = -Infinity;
  private deadAt: number | null = null;
  private respawnAskedAt = -Infinity;
  /** Who last hurt us, so a bot shot in the back turns round. */
  private lastAttackerId: string | null = null;
  private lastShotAt = -Infinity;
  private lootId: string | null = null;
  /** The bag we are walking to in `fetch`. */
  private fetchId: string | null = null;
  /** The gate we asked to open and are waiting at, if any. */
  private waitingGate: { id: string; since: number } | null = null;
  /** The room state of the tick in progress, for helpers that run from `steer`. */
  private world: BotObservation | null = null;

  constructor(
    readonly client: BotClient,
    private readonly profile: BotProfile,
    private readonly senses: BotSenses,
    private readonly nav: NavGrid,
    private readonly rng: Rng
  ) {}

  get id(): string {
    return this.client.id;
  }

  // ---- Inbound -----------------------------------------------------------

  /** An outbound room event addressed to (or broadcast to) this bot. */
  receive<E extends ServerEventName>(event: E, payload: ServerPayload<E>): void {
    switch (event) {
      case GAME_EVENTS.GAME.STATE: {
        const state = payload as ServerPayload<typeof GAME_EVENTS.GAME.STATE>;
        const me = state.players.find((p) => p.id === this.id);
        if (me?.position) this.resetPose(me.position, me.rotation);
        this.inventory.respawn();
        break;
      }
      case GAME_EVENTS.PLAYER.RESPAWN: {
        const respawn = payload as ServerPayload<typeof GAME_EVENTS.PLAYER.RESPAWN>;
        if (respawn.playerId !== this.id || !respawn.position) break;
        this.resetPose(respawn.position, respawn.rotation);
        this.inventory.respawn();
        this.deadAt = null;
        this.state = "wait";
        break;
      }
      case GAME_EVENTS.COMBAT.KILL: {
        const kill = payload as ServerPayload<typeof GAME_EVENTS.COMBAT.KILL>;
        if (kill.victimId === this.id) this.inventory.die();
        if (this.target && kill.victimId === this.target.player.id) this.target = null;
        break;
      }
      case GAME_EVENTS.COMBAT.HIT: {
        const hit = payload as ServerPayload<typeof GAME_EVENTS.COMBAT.HIT>;
        if (hit.targetId === this.id && hit.shooterId !== this.id) this.lastAttackerId = hit.shooterId;
        break;
      }
      case GAME_EVENTS.PICKUP.TAKEN: {
        const taken = payload as ServerPayload<typeof GAME_EVENTS.PICKUP.TAKEN>;
        if (taken.playerId === this.id) this.applyPickup(taken.pickup);
        if (this.lootId === taken.pickup.id) this.lootId = null;
        break;
      }
      default:
        break;
    }
  }

  private resetPose(position: Vec3, rotation: number): void {
    this.position = { ...position };
    this.rotation = rotation;
    this.path = null;
    this.destination = null;
    this.target = null;
    this.lootId = null;
    this.fetchId = null;
  }

  private applyPickup(pickup: PickupSpec): void {
    switch (pickup.kind) {
      case "weapon":
        this.inventory.grantWeapon(pickup.weaponId, pickup.amount, false);
        break;
      case "ammo":
        this.inventory.addAmmo(pickup.weaponId, pickup.amount);
        break;
      case "throwable":
        this.inventory.addThrowables(pickup.grenadeKind, pickup.amount);
        break;
      case "health":
      case "armor":
        break;
      default: {
        const unhandled: never = pickup;
        throw new Error(`Unhandled pickup kind: ${String(unhandled)}`);
      }
    }
  }

  // ---- Ticking -----------------------------------------------------------

  /** Advance one room tick. `now` is the room clock in ms. */
  tick(world: BotObservation, dt: number, now: number): void {
    this.world = world;
    const self = world.players.get(this.id);
    if (!self) return;

    if (self.status === "dead") {
      this.tickDead(now);
      return;
    }
    if (!this.position) {
      if (!self.position) return;
      this.resetPose(self.position, self.rotation);
    }

    this.inventory.updateReload(now);

    if (now >= this.nextThinkAt) {
      this.nextThinkAt = now + 1000 / this.profile.thinkHz;
      this.think(world, now);
    }

    const canMove = movementAllowed(world.match.phase);
    if (canMove) this.steer(now, dt);
    this.face(world);
    if (combatAllowed(world.match.phase)) {
      if (this.target && this.targetLostAt === Infinity) this.fight(world, now);
      else this.topUp(now);
    }

    if (canMove) this.reportPosition(now);
  }

  /** Nobody in sight: a good moment to fill the magazine. */
  private topUp(now: number): void {
    const weapon = this.inventory.current;
    if (weapon.id === null || weapon.isReloading) return;
    if (weapon.bulletsInMagazine >= weapon.maxMagazineSize * TOPUP_FRACTION) return;
    this.inventory.startReload(now);
  }

  /**
   * The next step is blocked. If a closed gate is within reach, ask it to
   * open and hold position (the grid frees up as it lifts). Returns whether
   * we are waiting rather than blocked for good.
   */
  private waitAtGate(position: Vec3, now: number): boolean {
    for (const { prop, state } of this.gates()) {
      if (interactionDistance(prop.position, position) > 3 * prop.scale) continue;
      if (this.waitingGate?.id === prop.id && now - this.waitingGate.since > GATE_PATIENCE_MS) {
        this.waitingGate = null;
        return false;
      }
      if (!this.waitingGate || this.waitingGate.id !== prop.id) this.waitingGate = { id: prop.id, since: now };
      if (state.open < 1 && state.cooldown === 0 && !state.targetOpen) {
        this.client.send(GAME_EVENTS.WORLD.INTERACT, { id: prop.id });
      }
      return true;
    }
    return false;
  }

  // ---- Throwables and props ---------------------------------------------

  /**
   * One roll per think for a grenade. Which kind depends on the moment:
   * frag, gas or molotov at a visible enemy or at where one just vanished
   * (a chokepoint as far as we can tell), flash before pushing after losing
   * sight, smoke between us and them while retreating or when shot from
   * somewhere unseen.
   */
  private considerGrenade(view: BotView, world: BotObservation, now: number): void {
    if (!this.position || !this.inventory.canThrow(now)) return;
    if (!GRENADE_KINDS.some((kind) => this.inventory.throwables[kind] > 0)) return;
    const target = this.target;
    if (!target) return;
    const range = dist2(this.position, target.position);
    if (range < GRENADE_RANGE[0] || range > GRENADE_RANGE[1]) return;
    const visible = view.enemies.some((e) => e.player.id === target.player.id);

    let kinds: GrenadeKind[];
    let chance = this.profile.grenadeChance;
    if (this.state === "retreat") {
      kinds = ["smoke", "flash", "gas"];
      chance *= 2;
    } else if (visible) {
      kinds = ["frag", "gas", "molotov", "flash"];
    } else if (now - this.targetLostAt < 3000) {
      // They ducked behind something: flash and go in, or make the spot unpleasant.
      kinds = ["flash", "gas", "molotov", "frag"];
      chance *= 1.5;
    } else {
      return;
    }
    if (this.rng.next() >= chance) return;

    const kind = kinds.find((k) => this.inventory.throwables[k] > 0);
    if (!kind) return;
    // Gas and fire spread; do not lay them on our own feet or a teammate's.
    if ((kind === "gas" || kind === "molotov") && this.splashesFriends(view, target.position)) return;
    if (range < GRENADE_SELF_SAFE && kind !== "smoke" && kind !== "flash") return;

    this.inventory.grenadeKind = kind;
    const thrown = this.inventory.throwGrenade(now);
    if (!thrown) return;
    const barrel = this.barrel();
    const direction = normalize({
      x: target.position.x - barrel.x,
      y: 0.15,
      z: target.position.z - barrel.z,
    });
    this.client.send(GAME_EVENTS.GRENADE.THROW, { kind: thrown, position: barrel, direction });
    void world;
  }

  private splashesFriends(view: BotView, at: Vec3): boolean {
    if (this.position && dist2(this.position, at) < GRENADE_SELF_SAFE) return true;
    return view.teammates.some((mate) => mate.position && dist2(mate.position, at) < GRENADE_SELF_SAFE);
  }

  /** Smoke generators nearby are worth a pull when we are in a fight or leaving one. */
  private considerProps(view: BotView, world: BotObservation): void {
    if (!this.position) return;
    const underFire = view.enemies.length > 0 || this.state === "retreat";
    if (!underFire) return;
    for (const state of world.interactions.states.values()) {
      const prop = world.interactions.specs.get(state.id);
      if (!prop || prop.type !== "smoke-zone" || state.cooldown > 0) continue;
      if (interactionDistance(prop.position, this.position) > 3 * prop.scale) continue;
      if (this.rng.next() < 0.5) this.client.send(GAME_EVENTS.WORLD.INTERACT, { id: prop.id });
      return;
    }
  }

  private tickDead(now: number): void {
    if (this.deadAt === null) {
      this.deadAt = now;
      this.state = "dead";
      this.path = null;
      this.target = null;
    }
    if (now - this.deadAt < this.profile.respawnDelayMs) return;
    if (now - this.respawnAskedAt < RESPAWN_RETRY_MS) return;
    this.respawnAskedAt = now;
    this.client.send(GAME_EVENTS.PLAYER.RESPAWN, {});
  }

  // ---- Thinking ----------------------------------------------------------

  private think(world: BotObservation, now: number): void {
    const view = this.senses.look(world, this.id, this.profile.viewDistance);
    if (!view) return;

    this.updateTarget(view, now);
    const next = this.chooseState(view);
    if (next !== this.state) this.enter(next, view, world);
    this.pursue(view, world, now);
    this.chooseWeapon();
    if (combatAllowed(world.match.phase)) {
      this.considerGrenade(view, world, now);
      this.considerProps(view, world);
    }
  }

  private updateTarget(view: BotView, now: number): void {
    const visible = view.enemies[0] ?? null;
    if (visible) {
      const same = this.target && this.target.player.id === visible.player.id;
      // Reaction time restarts for a new face, not for the same one re-emerging.
      if (!same) this.targetSeenAt = now;
      this.target = visible;
      this.targetLostAt = Infinity;
      return;
    }
    if (this.target) {
      if (this.targetLostAt === Infinity) this.targetLostAt = now;
      // Remember the last sighting briefly, then forget.
      if (now - this.targetLostAt > 1500) this.target = null;
    }
  }

  /** Score every state and keep the current one unless another is clearly better. */
  private chooseState(view: BotView): BotState {
    const hpFraction = view.self.hp / PLAYER_MAX_HP;
    const low = hpFraction < this.profile.lowHealthFraction;
    const healthNearby = view.pickups.find(
      (p) => p.spec.kind === "health" && p.distance <= this.profile.lootDetour
    );
    const armed = this.inventory.slots.some(
      (s) => s.id !== null && s.bulletsInMagazine + s.totalBullets > 0
    );

    const scores: Record<BotState, number> = {
      dead: -Infinity,
      wait: 0.05,
      patrol: 0.3,
      engage: 0,
      retreat: 0,
      loot: 0,
      fetch: 0,
      carry: 0,
      intercept: 0,
    };

    if (this.target && view.enemies.length > 0) {
      scores.engage = armed ? 1 : 0.2;
      if (low || !armed) scores.retreat = healthNearby ? 1.3 : 1.1;
    } else if (this.target) {
      // Lost sight recently: go look where they were.
      scores.engage = armed ? 0.6 : 0;
    }

    const want = this.wantedPickup(view);
    if (want) {
      scores.loot = want.spec.kind === "health" && low ? 1.2 : 0.55;
    }

    // Money Run: the bag is the objective. A carrier runs for the bank over
    // everything (it still shoots on the way); a loose bag nearby beats
    // patrolling and looting but not a firefight; a known enemy carrier is
    // worth a chase until they come into view, when engage takes over.
    if (this.world?.money) {
      if (this.carriedBag(view.self.id)) scores.carry = 1.5;
      const bag = this.nearestLooseBag(view.position);
      if (bag) scores.fetch = Math.max(0.5, 0.95 - bag.distance / 150);
      const carrier = this.enemyCarrier(view);
      if (carrier) scores.intercept = 0.7;
    }

    const current = scores[this.state];
    let best: BotState = this.state;
    let bestScore = current;
    for (const state of Object.keys(scores) as BotState[]) {
      if (scores[state] > bestScore + (state === this.state ? 0 : HYSTERESIS)) {
        best = state;
        bestScore = scores[state];
      }
    }
    return best;
  }

  /** The nearest pickup worth walking to, if any. */
  private wantedPickup(view: BotView): { spec: PickupSpec; distance: number } | null {
    for (const pickup of view.pickups) {
      if (pickup.distance > this.profile.lootDetour) break;
      if (this.wants(pickup.spec, view.self, pickup.distance)) return pickup;
    }
    return null;
  }

  private wants(spec: PickupSpec, self: PlayerSnapshot, distance: number): boolean {
    switch (spec.kind) {
      case "health":
        return self.hp < PLAYER_MAX_HP - 10;
      case "armor":
        return (self.armor ?? 0) < 50;
      case "weapon":
        return !this.inventory.has(spec.weaponId);
      case "ammo": {
        const index = this.inventory.indexOf(spec.weaponId);
        // Ammo for a gun we lack is banked for later; worth a step aside, not a walk.
        if (index < 0) return distance <= 4;
        const slot = this.inventory.slots[index];
        return slot.totalBullets < WEAPONS[spec.weaponId].reserveAmmo;
      }
      case "throwable":
        return this.inventory.throwables[spec.grenadeKind] < 2;
      default: {
        const unhandled: never = spec;
        throw new Error(`Unhandled pickup kind: ${String(unhandled)}`);
      }
    }
  }

  private enter(state: BotState, view: BotView, world: BotObservation): void {
    this.state = state;
    this.path = null;
    this.destination = null;
    this.lootId = state === "loot" ? this.wantedPickup(view)?.spec.id ?? null : null;
    this.fetchId = state === "fetch" ? this.nearestLooseBag(view.position)?.bag.id ?? null : null;
    if (state === "patrol") this.destination = this.pickPatrolPoint(view, world);
  }

  // ---- Money Run ---------------------------------------------------------

  /** The bag `playerId` carries, per the last observation. */
  private carriedBag(playerId: string): MoneyBagSnapshot | null {
    for (const bag of this.world?.money?.bags ?? []) {
      if (bag.state.kind === "carried" && bag.state.carrierId === playerId) return bag;
    }
    return null;
  }

  /** The closest loose bag within `FETCH_RANGE` of `from`, if any. */
  private nearestLooseBag(from: Vec3): { bag: MoneyBagSnapshot; position: Vec3; distance: number } | null {
    let best: { bag: MoneyBagSnapshot; position: Vec3; distance: number } | null = null;
    for (const bag of this.world?.money?.bags ?? []) {
      if (bag.state.kind !== "loose") continue;
      const distance = dist2(from, bag.state.position);
      if (distance > FETCH_RANGE) continue;
      if (!best || distance < best.distance) best = { bag, position: bag.state.position, distance };
    }
    return best;
  }

  /** A living enemy holding a bag within `INTERCEPT_RANGE`, nearest first. */
  private enemyCarrier(view: BotView): PlayerSnapshot | null {
    let best: { player: PlayerSnapshot; distance: number } | null = null;
    for (const bag of this.world?.money?.bags ?? []) {
      if (bag.state.kind !== "carried") continue;
      const player = this.world?.players.get(bag.state.carrierId);
      if (!player || player.team === view.self.team || player.status !== "alive" || !player.position) continue;
      const distance = dist2(view.position, player.position);
      if (distance > INTERCEPT_RANGE) continue;
      if (!best || distance < best.distance) best = { player, distance };
    }
    return best?.player ?? null;
  }

  private ownBank(view: BotView): Vec3 | null {
    return this.world?.money?.layout.bankZones[view.self.team].position ?? null;
  }

  /** Decide where to go this think for the current state and keep a path to it. */
  private pursue(view: BotView, world: BotObservation, now: number): void {
    switch (this.state) {
      case "dead":
        return;
      case "wait":
        this.destination = null;
        // Idle bots drift off to patrol on their own.
        if (this.rng.next() < this.profile.wanderChance) this.enter("patrol", view, world);
        break;
      case "patrol":
        if (!this.destination || dist2(view.position, this.destination) < ARRIVE * 3) {
          this.destination = this.pickPatrolPoint(view, world);
        }
        break;
      case "engage": {
        if (!this.target) break;
        const d = dist2(view.position, this.target.position);
        const visible = view.enemies.some((e) => e.player.id === this.target?.player.id);
        if (!visible) {
          this.destination = this.target.position;
        } else if (d > this.profile.engageRange) {
          this.destination = this.target.position;
        } else if (d < this.profile.tooCloseRange) {
          this.destination = this.awayFrom(view.position, this.target.position, 4);
        } else {
          // In range with a clear shot: hold here.
          this.destination = null;
          this.path = null;
        }
        break;
      }
      case "retreat": {
        const health = view.pickups.find((p) => p.spec.kind === "health");
        if (health) this.destination = health.spec.position;
        else if (this.target) this.destination = this.awayFrom(view.position, this.target.position, 10);
        else this.destination = this.ownSpawn(view, world);
        break;
      }
      case "loot": {
        const pickup = this.lootId ? world.pickups.get(this.lootId) : undefined;
        if (!pickup) {
          this.enter("patrol", view, world);
          break;
        }
        this.destination = pickup.spec.position;
        if (dist2(view.position, pickup.spec.position) < 1.5) {
          this.client.send(GAME_EVENTS.PICKUP.CLAIM, { pickupId: pickup.spec.id });
        }
        break;
      }
      case "fetch": {
        const bag = world.money?.bags.find((b) => b.id === this.fetchId);
        if (!bag || bag.state.kind !== "loose") {
          // Gone, or somebody got there first: look for another or move on.
          const next = this.nearestLooseBag(view.position);
          if (next) this.fetchId = next.bag.id;
          else this.enter("patrol", view, world);
          break;
        }
        this.destination = bag.state.position;
        if (isWithinBagReach(view.position, bag.state.position)) {
          this.client.send(GAME_EVENTS.MONEY.CLAIM, { bagId: bag.id });
        }
        break;
      }
      case "carry":
        this.destination = this.ownBank(view);
        if (!this.carriedBag(view.self.id)) this.enter("patrol", view, world);
        break;
      case "intercept": {
        const carrier = this.enemyCarrier(view);
        if (!carrier?.position) {
          this.enter("patrol", view, world);
          break;
        }
        this.destination = carrier.position;
        break;
      }
      default: {
        const unhandled: never = this.state;
        throw new Error(`Unhandled bot state: ${String(unhandled)}`);
      }
    }

    // Grab a bag we happen to be standing next to, whatever we were doing.
    if (world.money && !this.carriedBag(view.self.id)) {
      for (const bag of world.money.bags) {
        if (bag.state.kind === "loose" && isWithinBagReach(view.position, bag.state.position)) {
          this.client.send(GAME_EVENTS.MONEY.CLAIM, { bagId: bag.id });
        }
      }
    }

    // Claim anything we happen to be standing on, wanted or not.
    for (const pickup of view.pickups) {
      if (pickup.distance > 1.5) break;
      if (this.wants(pickup.spec, view.self, pickup.distance)) {
        this.client.send(GAME_EVENTS.PICKUP.CLAIM, { pickupId: pickup.spec.id });
      }
    }

    if (this.destination) this.ensurePath(view.position, this.destination, now);
  }

  private ensurePath(from: Vec3, to: Vec3, now: number): void {
    const stale = now - this.pathAt > PATH_TTL_MS;
    const ends = this.path && this.path.length > 0 ? this.path[this.path.length - 1] : null;
    const moved = !ends || dist2(ends, to) > 1;
    if (this.path && !stale && !moved) return;
    this.path = this.nav.findPath(from, to);
    this.pathAt = now;
    if (!this.path) this.path = this.pathThroughGates(from, to);
    if (!this.path) {
      // Unreachable: give up on this destination.
      this.destination = null;
    }
  }

  /**
   * Closed gates block the grid, so a route through one comes back null.
   * Plan again with the gates lifted; the bot opens them on the way (see
   * `steer`). The grid is restored before returning.
   */
  private pathThroughGates(from: Vec3, to: Vec3): Vec3[] | null {
    const gates = this.gates();
    if (gates.length === 0) return null;
    for (const gate of gates) this.nav.clearDynamic(gate.prop.id);
    const path = this.nav.findPath(from, to);
    for (const gate of gates) this.nav.setDynamic(gate.prop.id, interactionBoxes(gate.prop, gate.state));
    return path;
  }

  private gates(): { prop: PropSpec; state: InteractionState }[] {
    if (!this.world) return [];
    const out: { prop: PropSpec; state: InteractionState }[] = [];
    for (const state of this.world.interactions.states.values()) {
      const prop = this.world.interactions.specs.get(state.id);
      if (prop?.type === "fence-gate" && state.hp > 0) out.push({ prop, state });
    }
    return out;
  }

  private pickPatrolPoint(view: BotView, world: BotObservation): Vec3 | null {
    // Push towards the other side, with some spread so five bots take five routes.
    const enemyTeam = view.self.team === "blue" ? "red" : "blue";
    const points = spawnPointsFor(enemyTeam, world.spawnPoints);
    const roll = this.rng.next();
    if (roll < 0.5 && points.length > 0) {
      const spawn = points[this.rng.int(points.length)].position;
      const jitter = this.nav.randomWalkableNear(spawn, 6, this.rng);
      if (jitter) return jitter;
    }
    if (roll < 0.75) {
      const centre = this.nav.randomWalkableNear({ x: 0, y: 0, z: 0 }, 10, this.rng);
      if (centre) return centre;
    }
    return this.nav.randomWalkable(this.rng);
  }

  private awayFrom(position: Vec3, threat: Vec3, metres: number): Vec3 | null {
    const dir = normalize(flat({ x: position.x - threat.x, y: 0, z: position.z - threat.z }));
    if (dir.x === 0 && dir.z === 0) return this.nav.randomWalkable(this.rng);
    const goal = { x: position.x + dir.x * metres, y: position.y, z: position.z + dir.z * metres };
    const cell = this.nav.nearestWalkable(goal);
    return cell ? this.nav.toWorld(cell, position.y) : null;
  }

  private ownSpawn(view: BotView, world: BotObservation): Vec3 | null {
    const points = spawnPointsFor(view.self.team, world.spawnPoints);
    return points.length > 0 ? points[this.rng.int(points.length)].position : null;
  }

  private chooseWeapon(): void {
    const range = this.target ? this.target.distance : Infinity;
    const wanted = this.preferredWeapon(range);
    if (wanted === null) return;
    const index = this.inventory.indexOf(wanted);
    if (index < 0 || !this.inventory.select(index)) return;
    const slot = this.inventory.current;
    this.client.send(GAME_EVENTS.WEAPON.SWITCH, {
      weaponType: wanted,
      action: "switch",
      data: { ammo: slot.bulletsInMagazine, totalAmmo: slot.totalBullets },
    });
  }

  /** The best weapon we carry with ammo for this range, loot included. */
  private preferredWeapon(range: number): WeaponId | null {
    const loaded = (id: WeaponId): boolean => {
      const index = this.inventory.indexOf(id);
      if (index < 0) return false;
      const slot = this.inventory.slots[index];
      return slot.bulletsInMagazine + slot.totalBullets > 0;
    };
    let order: WeaponId[];
    if (range <= 6) order = ["flamethrower", "shotgun", "arc", "rifle", "pistol"];
    else if (range <= 16) order = ["arc", "rifle", "shotgun", "rocket", "pistol"];
    else if (range <= 40) order = ["rifle", "rocket", "precision", "pistol"];
    else order = ["precision", "rifle", "rocket", "pistol"];
    if (range < ROCKET_MIN_RANGE) order = order.filter((id) => id !== "rocket");
    for (const id of order) if (loaded(id)) return id;
    const any = this.inventory.slots.find((s) => s.id !== null && s.bulletsInMagazine + s.totalBullets > 0);
    return any?.id ?? null;
  }

  // ---- Acting ------------------------------------------------------------

  private steer(now: number, dt: number): void {
    if (!this.position || !this.path || this.path.length === 0) return;
    let position: Vec3 = this.position;
    let budget = PLAYER_SPEED * dt;
    while (budget > 0 && this.path.length > 0) {
      const next = this.path[0];
      const d = dist2(position, next);
      if (d <= ARRIVE || d <= budget) {
        position = { x: next.x, y: position.y, z: next.z };
        this.path.shift();
        budget -= d;
        continue;
      }
      const step: Vec3 = {
        x: position.x + ((next.x - position.x) / d) * budget,
        y: position.y,
        z: position.z + ((next.z - position.z) / d) * budget,
      };
      // Caught inside something that just appeared, it may still walk out.
      if (!this.nav.isWalkable(step) && this.nav.isWalkable(position)) {
        if (this.waitAtGate(position, now)) break;
        // Something new blocks the way (a crate appeared, gas rolled in): replan next think.
        this.path = null;
        this.pathAt = -Infinity;
        break;
      }
      this.waitingGate = null;
      position = step;
      budget = 0;
    }
    // Up and down kerbs without a jolt.
    const footing = STANDING_HEIGHT + this.nav.groundAt(position.x, position.z);
    const climb = CLIMB_SPEED * dt;
    this.position = { ...position, y: position.y + Math.max(-climb, Math.min(climb, footing - position.y)) };
    if (!this.path) return;
    if (this.path.length === 0) {
      this.path = null;
      this.pathAt = now;
    }
  }

  private face(world: BotObservation): void {
    if (!this.position) return;
    if (!this.target && this.lastAttackerId) {
      // Shot from somewhere we cannot see: turn to look that way.
      const attacker = world.players.get(this.lastAttackerId);
      this.lastAttackerId = null;
      if (attacker?.position) {
        const d = { x: attacker.position.x - this.position.x, y: 0, z: attacker.position.z - this.position.z };
        if (d.x !== 0 || d.z !== 0) this.rotation = yawFacing(d);
        return;
      }
    }
    if (this.target && this.state !== "retreat") {
      const d = { x: this.target.position.x - this.position.x, y: 0, z: this.target.position.z - this.position.z };
      if (d.x !== 0 || d.z !== 0) this.rotation = yawFacing(d);
      return;
    }
    if (this.path && this.path.length > 0) {
      const next = this.path[0];
      const d = { x: next.x - this.position.x, y: 0, z: next.z - this.position.z };
      if (Math.hypot(d.x, d.z) > 1e-3) this.rotation = yawFacing(d);
    }
  }

  private fight(world: BotObservation, now: number): void {
    if (!this.position || !this.target) return;
    const enemy = world.players.get(this.target.player.id);
    if (!enemy || enemy.status !== "alive" || !enemy.position) return;
    if (now - this.targetSeenAt < this.profile.reactionMs) return;
    if (this.targetLostAt !== Infinity) return; // not currently visible

    const weapon = this.inventory.current;
    if (weapon.id === null) return;
    if (weapon.isReloading) return;
    if (weapon.bulletsInMagazine <= 0) {
      if (!weapon.isReloading) this.inventory.startReload(now);
      return;
    }
    if (!this.inventory.canShoot(now)) return;
    if (now - this.lastShotAt < this.profile.minShotIntervalMs) return;
    if (this.target.distance > WEAPONS[weapon.id].range) return;

    const barrel = this.barrel();
    const aimAt = { x: enemy.position.x, y: enemy.position.y, z: enemy.position.z };
    if (this.teammateInLine(world, barrel, aimAt)) return;
    let direction = normalize({ x: aimAt.x - barrel.x, y: aimAt.y - barrel.y, z: aimAt.z - barrel.z });
    const error = ((this.rng.next() * 2 - 1) * this.profile.aimErrorDeg * Math.PI) / 180;
    direction = rotateY(direction, error);

    if (!this.inventory.shoot(now)) return;
    this.lastShotAt = now;
    this.client.send(GAME_EVENTS.WEAPON.SHOOT, {
      weaponType: weapon.id,
      action: "shoot",
      data: {
        ammo: weapon.bulletsInMagazine,
        totalAmmo: weapon.totalBullets,
        position: barrel,
        direction,
      },
    });
  }

  /** A living teammate stands between the barrel and the target: hold fire. */
  private teammateInLine(world: BotObservation, from: Vec3, to: Vec3): boolean {
    const self = world.players.get(this.id);
    if (!self) return false;
    for (const other of world.players.values()) {
      if (other.id === this.id || other.team !== self.team || other.status !== "alive" || !other.position) continue;
      if (sweepSegmentAABB(from, to, aabbFromCenterSize(other.position, PLAYER_SIZE)) !== null) return true;
    }
    return false;
  }

  private barrel(): Vec3 {
    const f = facingOf(this.rotation);
    const p = this.position ?? { x: 0, y: 1, z: 0 };
    return { x: p.x + f.x * BARREL_FORWARD, y: p.y + BARREL_UP, z: p.z + f.z * BARREL_FORWARD };
  }

  private reportPosition(now: number): void {
    if (!this.position) return;
    this.client.send(GAME_EVENTS.PLAYER.POSITION, {
      position: { ...this.position },
      rotation: this.rotation,
      pose: {
        crouched: false,
        grounded: true,
        reload: this.inventory.reloadFraction(now),
      },
    });
  }
}
