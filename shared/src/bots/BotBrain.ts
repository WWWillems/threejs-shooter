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
  WEAPONS,
  combatAllowed,
  isWithinBagReach,
  isWithinPickupReach,
  movementAllowed,
  normalize,
  otherTeam,
  rotateY,
  spawnPointsFor,
  type GrenadeKind,
  type MoneyBagSnapshot,
  type NavGrid,
  type Rng,
} from "../sim";
import type { BotObservation } from "../room/botObservation";
import { BotAim } from "./BotAim";
import { BotBody, flatDistance, turnBetween, yawTowards, type Gate, type PathBudget } from "./BotBody";
import { BotHands, propsOfType } from "./BotHands";
import { BotMemory, type Contact } from "./BotMemory";
import type { BotProfile, BotStyle } from "./BotProfile";
import type { BotSenses, BotView, SeenEnemy } from "./BotSenses";
import { ROCKET_MIN_RANGE, endangersMate, findCover, pickWeapon, sideRoute, sidestep, standingAt, type Ground, type Shelter } from "./BotTactics";

/**
 * How a bot talks to the room: the `MemoryClient` shape. `send` stamps the
 * payload with the room clock and calls `room.applyIntent`.
 */
export interface BotClient {
  readonly id: string;
  send<E extends ClientEventName>(event: E, payload: OutgoingPayload<E>): void;
}

/** What the bots of one room share. */
export interface BotSquad {
  readonly senses: BotSenses;
  readonly nav: NavGrid;
  readonly paths: PathBudget;
  /** Where each bot is patrolling to, by id, so teammates pick somewhere else. */
  readonly patrols: Map<string, Vec3>;
  /** Whom each bot last fired at, and when, so that they take turns. */
  readonly shooting: Map<string, { at: string; time: number }>;
}

/**
 * `investigate`: go and look where an enemy was last seen, heard or reported.
 * `cover`: get out of sight to reload or catch a breath. `fetch`, `carry`,
 * `intercept` and `escort` are Money Run only: walk to a loose bag and claim
 * it, run the one we hold to our bank, cut off an enemy carrier, walk along
 * with a teammate who carries.
 */
export type BotState =
  | "dead"
  | "wait"
  | "patrol"
  | "investigate"
  | "engage"
  | "cover"
  | "retreat"
  | "loot"
  | "fetch"
  | "carry"
  | "intercept"
  | "escort";

/** Only a rival state this much better than the current one wins; keeps bots from dithering. */
const HYSTERESIS = 0.15;
/** Re-ask to respawn this often while still dead, ms. */
const RESPAWN_RETRY_MS = 1000;
/** A thrown grenade lands roughly this far away (throwSpeed and lift over gravity), metres. */
const GRENADE_RANGE: readonly [number, number] = [6, 16];
/** Anything that hurts splashes: never lob it at something closer than this, metres. */
const GRENADE_SELF_SAFE = 5.5;
/** Reload when quiet once the magazine is below this fraction. */
const TOPUP_FRACTION = 0.5;
/** A loose bag further than this is somebody else's job, metres. */
const FETCH_RANGE = 70;
/** This many go for one bag; the others keep an eye on it. */
const FETCHERS = 2;
/** Chase an enemy carrier we know of within this range, metres. */
const INTERCEPT_RANGE = 45;
/** This many teammates, within this range in metres, walk along with a carrier. */
const ESCORTS = 2;
const ESCORT_RANGE = 30;
/** Chance that the next patrol is an errand, if there is one to run. */
const ERRAND = 0.45;
/** A gate this close to a stash is one to get at it by, metres. */
const YARD_SIZE = 12;
/** A gunshot carries this far, metres. */
const GUNSHOT_RANGE = 40;
/** Where a sound or a bullet came from is off by up to this share of the distance. */
const GUESSWORK = 0.12;
/** Past this distance it takes longer to notice somebody, ms per metre. */
const NOTICE_FROM = 15;
const NOTICE_MS_PER_METRE = 40;
/** And this much longer when they are behind us, ms. */
const NOTICE_BEHIND_MS = 500;
/** Someone who ducked away for less than this is not a surprise when they come back, ms. */
const FAMILIAR_MS = 2500;
/** A weapon only goes off when pointing this close to where it should, radians. */
const ON_TARGET = 0.25;
/** The gun stays up this long after a shot, ms; slows a player down as well. */
const FIRING_MS = 250;
/** Do not juggle weapons more often than this, ms. */
const SWITCH_MS = 1500;
/** Give up on a place to hide after this long, ms, and do not look for another right away. */
const COVER_MS = 5000;
const COVER_AGAIN_MS = 3000;
/** A bot that has not fired for this long leaves its turn to somebody else, ms. */
const TURN_MS = 1500;
/** A shot has been in the way this long: find another angle, ms. */
const BLOCKED_MS = 350;

interface Target {
  id: string;
  position: Vec3;
  distance: number;
}

/**
 * One bot's mind. A utility-scored state machine that thinks at `thinkHz` and
 * acts on the room only through `client.send` like any other player.
 * Everything it knows comes from `BotSenses` and the outbound events the
 * driver relays to it; `BotMemory` keeps what it can no longer see, `BotBody`
 * walks and `BotAim` holds the gun.
 *
 * Deterministic given the same room, seed and tick sequence.
 */
export class BotBrain {
  state: BotState = "wait";
  readonly inventory = new Inventory();

  private body: BotBody | null = null;
  private readonly aim: BotAim;
  private readonly memory = new BotMemory();
  private readonly hands: BotHands;
  private readonly ground: Ground;
  /** The room state of the tick in progress. */
  private world!: BotObservation;
  private nextThinkAt = -Infinity;

  // ---- Dying ----
  private deadAt: number | null = null;
  private respawnAskedAt = -Infinity;

  // ---- Fighting ----
  /** The enemy in view that we are dealing with. */
  private target: Target | null = null;
  private mayShootAt = -Infinity;
  /** When each enemy in view caught our eye, and when we last saw them. */
  private readonly noticed = new Map<string, { at: number; last: number }>();
  private lastShotAt = -Infinity;
  private switchedAt = -Infinity;
  /** Since when something is between the barrel and the target. */
  private blockedSince: number | null = null;
  /** The current sidestep, or stand to shoot, runs until then. */
  private legUntil = -Infinity;
  private standing = false;
  private crouching = false;
  private lastLeg: Vec3 | null = null;
  /** Hits and gunshots since the last tick; dealt with once we know who stands where. */
  private hurtBy: string | null = null;
  private lastHurt: { by: string; at: number } | null = null;
  private readonly gunshots: { by: string; position: Vec3 }[] = [];
  private shelter: (Shelter & { until: number; readyAt: number | null }) | null = null;
  private coverAgainAt = -Infinity;

  // ---- Getting about ----
  /** The contact we are on our way to check, a way round to it, and since when we can see there is nobody. */
  private lead: Contact | null = null;
  private detour: Vec3 | null = null;
  private emptySince: number | null = null;
  private patrolGoal: Vec3 | null = null;
  /** The stash or alarm we set out for, and the gate to get there by; a fight on the way does not make us forget it. */
  private errand: { at: Vec3; via: Vec3 | null } | null = null;
  private lingerUntil = -Infinity;
  private watch: { at: Vec3; until: number } | null = null;
  private lootId: string | null = null;
  /** The bag we are walking to in `fetch`. */
  private fetchId: string | null = null;

  constructor(
    readonly client: BotClient,
    readonly profile: BotProfile,
    private readonly squad: BotSquad,
    private readonly rng: Rng,
    readonly style: BotStyle = "steady"
  ) {
    this.aim = new BotAim(profile, rng);
    this.hands = new BotHands(client, profile, rng);
    this.ground = { nav: squad.nav, senses: squad.senses, rng };
  }

  get id(): string {
    return this.client.id;
  }

  /** Where the bot believes it stands; the room takes our word for it. */
  get position(): Vec3 | null {
    return this.body?.position ?? null;
  }

  // ---- Inbound -----------------------------------------------------------

  /** An outbound room event addressed to (or broadcast to) this bot. */
  receive<E extends ServerEventName>(event: E, payload: ServerPayload<E>): void {
    switch (event) {
      case GAME_EVENTS.GAME.STATE: {
        const state = payload as ServerPayload<typeof GAME_EVENTS.GAME.STATE>;
        const me = state.players.find((p) => p.id === this.id);
        if (me?.position) this.placeAt(me.position, me.rotation);
        this.inventory.respawn();
        break;
      }
      case GAME_EVENTS.PLAYER.RESPAWN: {
        const respawn = payload as ServerPayload<typeof GAME_EVENTS.PLAYER.RESPAWN>;
        if (respawn.playerId !== this.id || !respawn.position) break;
        this.placeAt(respawn.position, respawn.rotation);
        this.inventory.respawn();
        break;
      }
      case GAME_EVENTS.COMBAT.KILL: {
        const { victimId } = payload as ServerPayload<typeof GAME_EVENTS.COMBAT.KILL>;
        if (victimId === this.id) this.inventory.die();
        this.memory.forget({ id: victimId });
        this.noticed.delete(victimId);
        if (this.target?.id === victimId) this.target = null;
        break;
      }
      case GAME_EVENTS.COMBAT.HIT: {
        const hit = payload as ServerPayload<typeof GAME_EVENTS.COMBAT.HIT>;
        if (hit.targetId === this.id && hit.shooterId !== this.id) this.hurtBy = hit.shooterId;
        break;
      }
      case GAME_EVENTS.WEAPON.SHOOT: {
        const shot = payload as ServerPayload<typeof GAME_EVENTS.WEAPON.SHOOT>;
        if (shot.data?.position) this.gunshots.push({ by: shot.id, position: shot.data.position });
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

  /** Stand here with a clean slate: seated, respawned or a new round. */
  placeAt(position: Vec3, rotation: number): void {
    this.body = new BotBody(position, rotation, this.squad.nav, this.squad.paths, this.profile.turnRate, (id) =>
      this.client.send(GAME_EVENTS.WORLD.INTERACT, { id })
    );
    this.state = "wait";
    this.deadAt = null;
    this.memory.clear();
    this.aim.reset();
    this.hands.reset();
    this.noticed.clear();
    this.gunshots.length = 0;
    this.target = this.lead = this.detour = this.shelter = this.watch = this.patrolGoal = this.errand = null;
    this.hurtBy = this.lastHurt = this.blockedSince = this.emptySince = null;
    this.lootId = this.fetchId = null;
    this.lingerUntil = this.legUntil = this.coverAgainAt = -Infinity;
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
    if (!this.body) {
      if (!self.position) return;
      this.placeAt(self.position, self.rotation);
    }
    const body = this.body!;

    this.inventory.updateReload(now);
    this.listen(self, now);
    if (now >= this.nextThinkAt) {
      this.nextThinkAt = now + 1000 / this.profile.thinkHz;
      this.think(world, now);
    }

    const enemy = this.target && world.players.get(this.target.id);
    if (enemy?.position && enemy.status === "alive") this.aim.track(enemy.id, enemy.position, dt);

    const canFight = combatAllowed(world.match.phase);
    const lookAt = this.lookAt(now);
    if (movementAllowed(world.match.phase)) {
      body.step(now, dt, {
        lookAt,
        firing: now - this.lastShotAt < FIRING_MS,
        sprint: this.sprinting(),
        mates: this.mates(self),
        gates: this.gates(),
      });
    } else {
      body.turn(lookAt, dt);
    }
    if (canFight) {
      if (this.target) this.fight(now);
      else this.topUp(now);
    }
    if (movementAllowed(world.match.phase)) this.reportPosition(now);
  }

  private tickDead(now: number): void {
    if (this.deadAt === null) {
      this.deadAt = now;
      this.state = "dead";
      this.target = null;
      this.squad.patrols.delete(this.id);
    }
    if (now - this.deadAt < this.profile.respawnDelayMs) return;
    if (now - this.respawnAskedAt < RESPAWN_RETRY_MS) return;
    this.respawnAskedAt = now;
    this.client.send(GAME_EVENTS.PLAYER.RESPAWN, {});
  }

  /** Take in what we felt and heard since the last tick. */
  private listen(self: Readonly<PlayerSnapshot>, now: number): void {
    const { position } = this.body!;
    if (this.hurtBy !== null) {
      const by = this.world.players.get(this.hurtBy);
      this.hurtBy = null;
      if (by && by.team !== self.team) {
        this.aim.flinch();
        this.lastHurt = { by: by.id, at: now };
        if (by.position && by.status === "alive") this.memory.note("hurt", by.id, this.roughly(by.position), now);
        const unseen = this.target?.id !== by.id;
        if ((unseen || self.hp < PLAYER_MAX_HP * 0.6) && this.rng.next() < this.profile.coverChance) this.seekCover(self, now);
      }
    }
    for (const { by, position: from } of this.gunshots) {
      const shooter = this.world.players.get(by);
      if (shooter && shooter.team !== self.team && flatDistance(from, position) <= GUNSHOT_RANGE) {
        this.memory.hear(this.roughly(from), now);
      }
    }
    this.gunshots.length = 0;
    for (const step of this.squad.senses.footsteps(this.id)) this.memory.hear(step, now);
    for (const gate of this.squad.senses.gatesHeard(this.id)) this.memory.hear(gate, now);
  }

  /** A place we did not see but can tell the direction of: less exact from further away. */
  private roughly(place: Vec3): Vec3 {
    const off = flatDistance(place, this.body!.position) * GUESSWORK;
    return { x: place.x + this.rng.range(-off, off), y: this.body!.position.y, z: place.z + this.rng.range(-off, off) };
  }

  /** Nobody in sight: a good moment to fill the magazine. */
  private topUp(now: number): void {
    const weapon = this.inventory.current;
    if (weapon.id === null || weapon.isReloading) return;
    if (weapon.bulletsInMagazine >= weapon.maxMagazineSize * TOPUP_FRACTION) return;
    this.inventory.startReload(now);
  }

  private mates(self: Readonly<PlayerSnapshot>): Vec3[] {
    return [...this.world.players.values()].flatMap(({ id, team, status, position }) =>
      id !== this.id && team === self.team && status === "alive" && position ? [position] : []
    );
  }

  private gates(): Gate[] {
    return [...propsOfType(this.world, "fence-gate")];
  }

  // ---- Throwables ---------------------------------------------------------

  /**
   * One roll per think for a grenade. Which kind depends on the moment:
   * frag, gas or molotov at a visible enemy or at where one just vanished
   * (a chokepoint as far as we can tell), flash before pushing after losing
   * sight, smoke between us and them while retreating or when shot from
   * somewhere unseen.
   */
  private considerGrenade(view: BotView, now: number): void {
    if (!this.inventory.canThrow(now)) return;
    if (!GRENADE_KINDS.some((kind) => this.inventory.throwables[kind] > 0)) return;
    const vanished = this.memory.contacts(now).find(({ kind, at }) => kind === "seen" && now - at < 3000);
    const at = this.target?.position ?? vanished?.position;
    if (!at) return;
    const range = flatDistance(view.position, at);
    if (range < GRENADE_RANGE[0] || range > GRENADE_RANGE[1]) return;

    let kinds: GrenadeKind[];
    let chance = this.profile.grenadeChance;
    if (this.state === "retreat") {
      kinds = ["smoke", "flash", "gas"];
      chance *= 2;
    } else if (this.target) {
      kinds = ["frag", "gas", "molotov", "flash"];
    } else {
      // They ducked behind something: flash and go in, or make the spot unpleasant.
      kinds = ["flash", "gas", "molotov", "frag"];
      chance *= 1.5;
    }
    if (this.rng.next() >= chance) return;

    const kind = kinds.find((k) => this.inventory.throwables[k] > 0);
    if (!kind) return;
    // Not on our own feet or a teammate's.
    if (kind !== "smoke" && kind !== "flash" && this.splashesFriends(view, at)) return;

    this.inventory.grenadeKind = kind;
    const thrown = this.inventory.throwGrenade(now);
    if (!thrown) return;
    const barrel = this.body!.barrel();
    const direction = normalize({ x: at.x - barrel.x, y: 0.15, z: at.z - barrel.z });
    this.client.send(GAME_EVENTS.GRENADE.THROW, { kind: thrown, position: barrel, direction });
  }

  private splashesFriends(view: BotView, at: Vec3): boolean {
    return [view.position, ...view.teammates.map(({ position }) => position!)].some((p) => flatDistance(p, at) < GRENADE_SELF_SAFE);
  }

  // ---- Thinking ----------------------------------------------------------

  private think(world: BotObservation, now: number): void {
    const view = this.squad.senses.look(this.id, this.profile.viewDistance);
    if (!view) return;

    this.updateTarget(view, now);
    this.lead = this.pickLead(view, now);
    const next = this.chooseState(view, now);
    if (next !== this.state) this.enter(next, view, now);
    this.body!.crouched = false;
    this.pursue(view, now);
    this.grabWhatIsHere(view);
    this.chooseWeapon(now);
    if (combatAllowed(world.match.phase)) {
      this.considerGrenade(view, now);
      const fighting = view.enemies.length > 0, chased = this.state === "retreat" || this.state === "carry";
      this.hands.use(view, world, { fighting, chased });
      if (!fighting && !chased && this.hands.creeps(view, world)) this.body!.crouched = true;
    }
  }

  /** Work out who we have noticed, remember where they are, and pick one to deal with. */
  private updateTarget(view: BotView, now: number): void {
    const alertness = this.profile.reactionMs / 700;
    for (const { player, position, distance } of view.enemies) {
      const known = this.noticed.get(player.id);
      if (known && now - known.last < FAMILIAR_MS) {
        known.last = now;
      } else {
        const hurtUs = this.lastHurt?.by === player.id && now - this.lastHurt.at < FAMILIAR_MS;
        const behind = Math.abs(turnBetween(this.body!.rotation, yawTowards(view.position, position))) > Math.PI / 2;
        const late = Math.max(0, distance - NOTICE_FROM) * NOTICE_MS_PER_METRE + (behind ? NOTICE_BEHIND_MS : 0);
        this.noticed.set(player.id, { at: hurtUs ? now : now + late * alertness, last: now });
      }
    }
    for (const { player, position } of view.spotted) this.memory.note("told", player.id, position, now);

    const inView = view.enemies.filter(({ player }) => this.noticed.get(player.id)!.at <= now);
    for (const { player, position } of inView) this.memory.note("seen", player.id, position, now);
    const pull = ({ player, distance }: SeenEnemy): number =>
      distance * (player.id === this.target?.id ? 0.7 : 1) * (player.id === this.lastHurt?.by ? 0.75 : 1);
    const best = inView.reduce<SeenEnemy | null>((a, b) => (a && pull(a) <= pull(b) ? a : b), null);

    if (!best) {
      if (this.target) this.aim.lose();
      this.target = null;
      this.blockedSince = null;
      return;
    }
    if (best.player.id !== this.target?.id) {
      const { at } = this.noticed.get(best.player.id)!;
      // Reaction time is for a new face, not for the same one re-emerging.
      const reaction = this.profile.reactionMs * (now - at > FAMILIAR_MS / 2 ? 0.4 : 1);
      this.mayShootAt = now + reaction * this.rng.range(0.8, 1.2);
      this.blockedSince = null;
      this.legUntil = -Infinity;
    }
    this.target = { id: best.player.id, position: best.position, distance: best.distance };
  }

  /** The most promising trace of an enemy worth walking to, if any. */
  private pickLead(view: BotView, now: number): Contact | null {
    if (this.target) return null;
    const { curiosity, helpers } = this.profile;
    let best: Contact | null = null;
    let bestScore = 0;
    for (const contact of this.memory.contacts(now)) {
      const distance = flatDistance(view.position, contact.position);
      const ours = contact.kind === "seen" || contact.kind === "hurt";
      if (distance > curiosity * (ours ? 1.4 : 1)) continue;
      // Not everybody drops what they are doing for something they did not see themselves.
      if (!ours && this.closerMates(view, contact.position, now) >= helpers) continue;
      const score = LEAD_SCORE[contact.kind] - (distance / 100) + (this.lead && this.lead.id === contact.id ? 0.05 : 0);
      if (score > bestScore) {
        best = contact;
        bestScore = score;
      }
    }
    if (best?.id !== this.lead?.id) {
      this.detour = null;
      this.emptySince = null;
    }
    return best;
  }

  /** How many teammates with their hands free (no bag, no firefight) are closer to `place` than we are. */
  private closerMates(view: BotView, place: Vec3, now: number): number {
    const mine = flatDistance(view.position, place);
    const busy = (id: string): boolean =>
      this.carriedBag(id) !== null || now - (this.squad.shooting.get(id)?.time ?? -Infinity) < TURN_MS;
    return view.teammates.filter(({ id, position }) => !busy(id) && flatDistance(position!, place) < mine).length;
  }

  /** Score every state and keep the current one unless another is clearly better. */
  private chooseState(view: BotView, now: number): BotState {
    const hpFraction = view.self.hp / PLAYER_MAX_HP;
    const low = hpFraction < this.profile.lowHealthFraction;
    const healthNearby = view.pickups.some(
      (p) => p.spec.kind === "health" && p.distance <= this.profile.lootDetour
    );
    const armed = this.inventory.slots.some(
      (s) => s.id !== null && s.bulletsInMagazine + s.totalBullets > 0
    );

    const scores: Record<BotState, number> = {
      dead: -Infinity,
      wait: 0.05,
      // With somewhere to be, a noise is just a noise.
      patrol: this.errand ? 0.45 : 0.3,
      investigate: 0,
      engage: 0,
      cover: 0,
      retreat: 0,
      loot: 0,
      fetch: 0,
      carry: 0,
      intercept: 0,
      escort: 0,
    };

    if (this.target) {
      // Far off and not shooting at us, there may be something better to do.
      const pressing = this.target.distance <= this.profile.fireRange * 1.2 || this.provoked(now);
      scores.engage = !armed ? 0.2 : pressing ? 1 : 0.6;
      if (low || !armed) scores.retreat = healthNearby ? 1.3 : 1.1;
    } else if (this.lead && armed) {
      scores.investigate = LEAD_SCORE[this.lead.kind] * (low ? 0.6 : 1);
    }
    if (this.shelter) scores.cover = 1.25;

    const want = this.wantedPickup(view);
    if (want) scores.loot = want.spec.kind === "health" && low ? 1.2 : 0.55;

    // Money Run: the bag is the objective. A carrier runs for the bank over
    // everything (it still shoots on the way); a loose bag nearby beats
    // patrolling and looting, and a firefight if it is closer than the enemy,
    // but only the nearest go; a
    // known enemy carrier is worth a chase until they come into view, when
    // engage takes over; a teammate who carries gets company.
    if (this.world.money) {
      if (this.carriedBag(view.self.id)) scores.carry = 1.5;
      const bag = this.nearestLooseBag(view, now);
      if (bag) scores.fetch = Math.max(0.5, 0.95 - bag.distance / 150);
      if (bag && this.target && bag.distance < this.target.distance) scores.fetch += 0.35;
      if (this.enemyCarrier(view, now)) scores.intercept = 0.7;
      if (this.carrierToEscort(view, now)) scores.escort = 0.75;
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
    // Nothing left to do here (the trace went cold, the bag is gone): do not cling to it.
    return bestScore > 0 ? best : "patrol";
  }

  /** Whether whoever we are dealing with shot us a moment ago. */
  private provoked(now: number): boolean {
    return this.lastHurt !== null && this.lastHurt.by === this.target?.id && now - this.lastHurt.at < 4000;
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

  private enter(state: BotState, view: BotView, now: number): void {
    this.state = state;
    this.body!.stop();
    this.legUntil = -Infinity;
    this.lootId = state === "loot" ? this.wantedPickup(view)?.spec.id ?? null : null;
    this.fetchId = state === "fetch" ? this.nearestLooseBag(view, now)?.bag.id ?? null : null;
    this.patrolGoal = null;
    this.squad.patrols.delete(this.id);
    if (state === "investigate" && this.lead && this.rng.next() < this.profile.flank) {
      const far = flatDistance(view.position, this.lead.position) > 9;
      if (far) this.detour = sideRoute(this.ground, view.position, this.lead.position, view.teammates.map(({ position }) => position!));
    }
    if (state === "patrol") this.lingerUntil = now;
  }

  // ---- Money Run ---------------------------------------------------------

  /** The bag `playerId` carries, per the last observation. */
  private carriedBag(playerId: string): MoneyBagSnapshot | null {
    for (const bag of this.world.money?.bags ?? []) {
      if (bag.state.kind === "carried" && bag.state.carrierId === playerId) return bag;
    }
    return null;
  }

  /** The closest loose bag within `FETCH_RANGE` that is ours to get rather than a nearer teammate's, if any. */
  private nearestLooseBag(view: BotView, now: number): { bag: MoneyBagSnapshot; position: Vec3; distance: number } | null {
    let best: { bag: MoneyBagSnapshot; position: Vec3; distance: number } | null = null;
    for (const bag of this.world.money?.bags ?? []) {
      if (bag.state.kind !== "loose") continue;
      const { position } = bag.state;
      const distance = flatDistance(view.position, position);
      if (distance > FETCH_RANGE || (best && distance >= best.distance)) continue;
      if (this.closerMates(view, position, now) < FETCHERS) best = { bag, position, distance };
    }
    return best;
  }

  /** Where an enemy with a bag is, as far as we know: seen by one of us not long ago. Nearest first. */
  private enemyCarrier(view: BotView, now: number): Vec3 | null {
    let best: { position: Vec3; distance: number } | null = null;
    for (const bag of this.world.money?.bags ?? []) {
      if (bag.state.kind !== "carried") continue;
      const contact = this.memory.recall(bag.state.carrierId, now);
      if (!contact) continue;
      const distance = flatDistance(view.position, contact.position);
      if (distance > INTERCEPT_RANGE || (best && distance >= best.distance)) continue;
      best = { position: contact.position, distance };
    }
    return best?.position ?? null;
  }

  /** The teammate with a bag we should walk along with, and which side of them is ours. */
  private carrierToEscort(view: BotView, now: number): { position: Vec3; side: number } | null {
    for (const { id, position } of view.teammates) {
      if (!position || !this.carriedBag(id) || flatDistance(view.position, position) > ESCORT_RANGE) continue;
      const closer = this.closerMates(view, position, now);
      if (closer < ESCORTS) return { position, side: closer === 0 ? 1 : -1 };
    }
    return null;
  }

  // ---- Going places --------------------------------------------------------

  /** Decide where to go this think for the current state and keep a path to it. */
  private pursue(view: BotView, now: number): void {
    const body = this.body!;
    switch (this.state) {
      case "dead":
      case "wait":
        body.stop();
        return;
      case "patrol":
        return this.patrol(view, now);
      case "investigate":
        return this.investigate(view, now);
      case "engage":
        if (this.target) this.footwork(view, this.target, now);
        return;
      case "cover":
        return this.hide(view, now);
      case "retreat": {
        const health = view.pickups.find((p) => p.spec.kind === "health");
        if (health) this.goTo(health.spec.position, now);
        else if (this.target) this.goTo(this.awayFrom(view.position, this.target.position, 10), now);
        else this.goTo(this.ownSpawn(view), now);
        return;
      }
      case "loot": {
        const pickup = this.lootId ? this.world.pickups.get(this.lootId) : undefined;
        if (!pickup || !this.goTo(pickup.spec.position, now)) this.enter("patrol", view, now);
        return;
      }
      case "fetch": {
        let bag = this.world.money?.bags.find((b) => b.id === this.fetchId);
        // Gone, or somebody got there first: look for another or move on.
        if (bag?.state.kind !== "loose") bag = this.nearestLooseBag(view, now)?.bag;
        if (bag?.state.kind !== "loose") return this.enter("patrol", view, now);
        this.fetchId = bag.id;
        this.goTo(bag.state.position, now);
        return;
      }
      case "carry":
        if (!this.carriedBag(view.self.id)) this.enter("patrol", view, now);
        else this.goTo(this.world.money!.layout.bankZones[view.self.team].position, now);
        return;
      case "intercept": {
        const carrier = this.enemyCarrier(view, now);
        if (!carrier) return this.enter("patrol", view, now);
        // They are on their way to their bank: be there first.
        const bank = this.world.money!.layout.bankZones[view.self.team === "blue" ? "red" : "blue"].position;
        this.goTo(between(carrier, bank, 0.35), now);
        return;
      }
      case "escort": {
        const carrier = this.carrierToEscort(view, now);
        if (!carrier) return this.enter("patrol", view, now);
        // One a little ahead on their left, one on their right.
        const bank = this.world.money!.layout.bankZones[view.self.team].position;
        const metres = Math.max(1, flatDistance(carrier.position, bank));
        const ahead = { x: (bank.x - carrier.position.x) / metres, z: (bank.z - carrier.position.z) / metres };
        const cell = this.squad.nav.nearestWalkable({
          x: carrier.position.x + ahead.x * 3 + ahead.z * 3 * carrier.side,
          y: 0,
          z: carrier.position.z + ahead.z * 3 - ahead.x * 3 * carrier.side,
        });
        this.goTo(cell ? this.squad.nav.toWorld(cell) : carrier.position, now);
        return;
      }
      default: {
        const unhandled: never = this.state;
        throw new Error(`Unhandled bot state: ${String(unhandled)}`);
      }
    }
  }

  private goTo(goal: Vec3 | null, now: number): boolean {
    return goal !== null && this.body!.walkTo(goal, now);
  }

  /** From one corner of the map to the next, keeping watch for a moment at each. */
  private patrol(view: BotView, now: number): void {
    const body = this.body!;
    if (this.errand?.via && flatDistance(view.position, this.errand.via) < 1.5) {
      this.errand.via = null;
      this.patrolGoal = this.errand.at;
    }
    if (this.patrolGoal && flatDistance(view.position, this.patrolGoal) < 1) {
      this.patrolGoal = this.errand = null;
      this.squad.patrols.delete(this.id);
      this.lingerUntil = now + this.rng.range(...this.profile.linger);
      body.stop();
    }
    if (now < this.lingerUntil) {
      body.crouched = this.profile.crouch > 0.5;
      if (!this.watch || now > this.watch.until) this.watch = { at: this.somewhereToWatch(view), until: now + this.rng.range(900, 2000) };
      return;
    }
    this.watch = null;
    this.patrolGoal ??= this.pickPatrolPoint(view);
    if (this.patrolGoal) this.squad.patrols.set(this.id, this.patrolGoal);
    if (!this.goTo(this.patrolGoal, now)) this.patrolGoal = this.errand = null;
  }

  /** Somewhere we can see a good way, not a wall in front of our nose. */
  private somewhereToWatch(view: BotView): Vec3 {
    let at = view.position;
    for (let i = 0; i < 5; i++) {
      const angle = this.rng.next() * Math.PI * 2;
      at = { x: view.position.x + Math.cos(angle) * 12, y: view.position.y, z: view.position.z + Math.sin(angle) * 12 };
      if (this.squad.senses.between(view.position, at)) break;
    }
    return at;
  }

  /** Go and look where they were; once we can see nobody is there, have a look around and let it go. */
  private investigate(view: BotView, now: number): void {
    const lead = this.lead;
    if (!lead) return;
    if (this.detour) {
      if (flatDistance(view.position, this.detour) > 2 && this.goTo(this.detour, now)) return;
      this.detour = null;
    }
    const spot = standingAt(this.squad.nav, lead.position);
    if (flatDistance(view.position, spot) < 12 && this.squad.senses.between(view.position, spot)) {
      this.emptySince ??= now;
      if (now - this.emptySince > 700 || flatDistance(view.position, spot) < 1.5) {
        this.memory.forget(lead);
        this.lead = this.emptySince = null;
        return;
      }
    }
    if (!this.goTo(spot, now)) this.memory.forget(lead);
  }

  /** A firefight, one short leg at a time: step aside, or stand (or crouch) and shoot. */
  private footwork(view: BotView, target: Target, now: number): void {
    const body = this.body!;
    const { profile, rng } = this;
    const blocked = this.blockedSince !== null && now - this.blockedSince > BLOCKED_MS;
    if (target.distance > Math.min(profile.fireRange, profile.engageRange * 1.4) || (blocked && target.distance > 3)) {
      this.legUntil = -Infinity;
      this.goTo(target.position, now);
      return;
    }
    if (now < this.legUntil && (this.standing || body.walking)) {
      body.crouched = this.standing && this.crouching;
      return;
    }
    this.standing = target.distance > profile.tooCloseRange && rng.next() >= profile.strafe;
    if (!this.standing) {
      const goal = sidestep(this.ground, view.position, target.position, profile, view.teammates.map(({ position }) => position!), this.lastLeg);
      if (goal) {
        const metres = flatDistance(view.position, goal);
        this.lastLeg = { x: (goal.x - view.position.x) / metres, y: 0, z: (goal.z - view.position.z) / metres };
        this.legUntil = now + metres * 400;
        body.stepTo(goal, now);
        return;
      }
      this.standing = true;
    }
    body.stop();
    this.crouching = target.distance > 7 && rng.next() < profile.crouch;
    body.crouched = this.crouching;
    this.legUntil = now + rng.range(350, 900);
  }

  // ---- Cover ---------------------------------------------------------------

  /** Look for somewhere out of sight of everybody we know of. */
  private seekCover(self: Readonly<PlayerSnapshot>, now: number): void {
    if (this.shelter || now < this.coverAgainAt) return;
    this.coverAgainAt = now + COVER_AGAIN_MS;
    const { position } = this.body!;
    const threats = this.memory.contacts(now)
      .filter(({ kind, at, position: p }) => kind !== "heard" && now - at < 3000 && flatDistance(p, position) < 35)
      .map(({ position: p }) => standingAt(this.squad.nav, p));
    if (threats.length === 0) return;
    const shelter = findCover(this.ground, position, threats, this.mates(self));
    if (shelter) this.shelter = { ...shelter, until: now + COVER_MS, readyAt: null };
  }

  /** In cover: get there, reload, wait a breath, and come out. */
  private hide(view: BotView, now: number): void {
    const { shelter, inventory } = this;
    const body = this.body!;
    if (!shelter) return;
    const weapon = inventory.current;
    const there = flatDistance(view.position, shelter.position) < 0.5;
    if (!there) this.goTo(shelter.position, now);
    if (there) {
      body.stop();
      body.crouched = shelter.crouch;
      if (weapon.bulletsInMagazine < weapon.maxMagazineSize * 0.8) inventory.startReload(now);
      if (!weapon.isReloading) shelter.readyAt ??= now + this.rng.range(300, 1300);
    }
    const found = there && this.target !== null && weapon.bulletsInMagazine > 0 && !weapon.isReloading;
    if (found || now > shelter.until || (shelter.readyAt !== null && now > shelter.readyAt)) {
      this.shelter = null;
      this.coverAgainAt = now + COVER_AGAIN_MS;
    }
  }

  // ---- Places ----------------------------------------------------------------

  /** Claim anything we happen to be standing on, wanted or not. */
  private grabWhatIsHere(view: BotView): void {
    if (this.world.money && !this.carriedBag(view.self.id)) {
      for (const bag of this.world.money.bags) {
        if (bag.state.kind === "loose" && isWithinBagReach(view.position, bag.state.position)) {
          this.client.send(GAME_EVENTS.MONEY.CLAIM, { bagId: bag.id });
        }
      }
    }
    for (const pickup of view.pickups) {
      if (!isWithinPickupReach(view.position, pickup.spec.position)) continue;
      if (pickup.spec.id === this.lootId || this.wants(pickup.spec, view.self, pickup.distance)) {
        this.client.send(GAME_EVENTS.PICKUP.CLAIM, { pickupId: pickup.spec.id });
      }
    }
  }

  /**
   * Now and then something worth a walk of its own, if nobody is seeing to it
   * yet: a stash with something in it for us, on either side, or an alarm of ours
   * that they switched over. Breaking in is done by the back door.
   */
  private pickErrand(view: BotView): BotBrain["errand"] {
    const { nav, patrols } = this.squad;
    const [home, theirs] = [view.self.team, otherTeam(view.self.team)].map((team) => spawnPointsFor(team, this.world.spawnPoints)[0]?.position);
    const inOurHalf = (place: Vec3): boolean => !!home && !!theirs && flatDistance(place, home) < flatDistance(place, theirs);
    const jobs = [
      ...view.pickups.filter(({ spec, stashed, distance }) => stashed && this.wants(spec, view.self, distance)).map(({ spec }) => spec.position),
      ...[...propsOfType(this.world, "alarm-zone")]
        .filter(({ prop, state }) => state.team === otherTeam(view.self.team) && inOurHalf(prop.position)).map(({ prop }) => prop.position),
    ].filter((place) => ![...patrols.values()].some((goal) => flatDistance(goal, place) < 3));
    if (jobs.length === 0 || this.rng.next() >= ERRAND) return null;
    // Whoever likes to come from the side would rather break in over there.
    const raid = this.rng.next() < this.profile.flank;
    const liked = jobs.filter((place) => inOurHalf(place) !== raid);
    const places = liked.length > 0 ? liked : jobs;
    const place = places[this.rng.int(places.length)];
    const fromTheMiddle = ({ x, z }: Vec3): number => Math.hypot(x, z);
    const [backDoor] = inOurHalf(place) ? [] : this.gates().map(({ prop }) => prop.position)
      .filter((gate) => flatDistance(gate, place) < YARD_SIZE).sort((a, b) => fromTheMiddle(b) - fromTheMiddle(a));
    const [at, via] = [place, backDoor].map((goal) => goal && nav.nearestWalkable(goal));
    return at ? { at: nav.toWorld(at), via: via ? nav.toWorld(via) : null } : null;
  }

  /** Of a few places worth being, the one furthest from where teammates are or are going. */
  private pickPatrolPoint(view: BotView): Vec3 | null {
    const { nav, patrols } = this.squad;
    this.errand ??= this.pickErrand(view);
    if (this.errand) return this.errand.via ?? this.errand.at;
    const taken = view.teammates.flatMap(({ id, position }) => [position!, ...(patrols.has(id) ? [patrols.get(id)!] : [])]);
    let best: Vec3 | null = null;
    let bestScore = -Infinity;
    for (let i = 0; i < 4; i++) {
      const place = this.placeWorthBeing(view);
      const point = place ? nav.randomWalkableNear(place, 7, this.rng) : nav.randomWalkable(this.rng);
      if (!point) continue;
      const score = Math.min(20, ...taken.map((p) => flatDistance(p, point))) + this.rng.next() * 6;
      if (score > bestScore) {
        best = point;
        bestScore = score;
      }
    }
    return best;
  }

  /** The other side of town, the middle, the money; null for anywhere. */
  private placeWorthBeing(view: BotView): Vec3 | null {
    const centre = { x: 0, y: 0, z: 0 };
    const roll = this.rng.next();
    const { money, spawnPoints } = this.world;
    if (money && roll < 0.35) {
      const loose = money.bags.flatMap(({ state }) => (state.kind === "loose" ? [state.position] : []));
      const places = loose.length > 0 ? loose : money.layout.spawns.map(({ position }) => position);
      return places[this.rng.int(places.length)] ?? null;
    }
    if (roll < 0.65) {
      // Towards where they come from, but not onto their doorstep.
      const points = spawnPointsFor(view.self.team === "blue" ? "red" : "blue", spawnPoints);
      if (points.length > 0) return between(centre, points[this.rng.int(points.length)].position, 0.7);
    }
    return roll < 0.85 ? centre : null;
  }

  private awayFrom(position: Vec3, threat: Vec3, metres: number): Vec3 | null {
    const { nav } = this.squad;
    const d = flatDistance(position, threat);
    if (d < 1e-3) return nav.randomWalkable(this.rng);
    const cell = nav.nearestWalkable({
      x: position.x + ((position.x - threat.x) / d) * metres,
      y: 0,
      z: position.z + ((position.z - threat.z) / d) * metres,
    });
    return cell ? nav.toWorld(cell) : null;
  }

  private ownSpawn(view: BotView): Vec3 | null {
    const points = spawnPointsFor(view.self.team, this.world.spawnPoints);
    return points.length > 0 ? points[this.rng.int(points.length)].position : null;
  }

  // ---- Acting ------------------------------------------------------------

  private chooseWeapon(now: number): void {
    const { inventory } = this;
    const near = this.target ?? (this.lead && { distance: flatDistance(this.body!.position, this.lead.position) });
    const range = near?.distance ?? Infinity;
    const wanted = pickWeapon(inventory, range, this.profile.favourite);
    if (wanted === null || inventory.current.id === wanted) return;
    const { id, bulletsInMagazine, totalBullets } = inventory.current;
    const useless = id === null || bulletsInMagazine + totalBullets === 0 || (id === "rocket" && range < ROCKET_MIN_RANGE);
    if (!useless && now - this.switchedAt < SWITCH_MS) return;
    if (!inventory.select(inventory.indexOf(wanted))) return;
    this.switchedAt = now;
    const slot = inventory.current;
    this.client.send(GAME_EVENTS.WEAPON.SWITCH, {
      weaponType: wanted,
      action: "switch",
      data: { ammo: slot.bulletsInMagazine, totalAmmo: slot.totalBullets },
    });
  }

  /** Whether we keep our eyes (and gun) on the target, or have better things to do than look at them. */
  private facingTarget(): boolean {
    if (!this.target || this.state === "retreat") return false;
    // Nothing to shoot with: turn round and run for it.
    if (this.state === "cover" && this.inventory.current.isReloading) return false;
    return this.state !== "carry" || this.target.distance < 9;
  }

  /** Where to look; null for the way we are going. */
  private lookAt(now: number): Vec3 | null {
    if (this.target && this.facingTarget()) {
      const enemy = this.world.players.get(this.target.id);
      const at = enemy?.position ?? this.target.position;
      const weapon = this.inventory.current.id;
      return weapon ? this.aim.point(this.body!.position, at, WEAPONS[weapon].bulletSpeed) : at;
    }
    if (this.state === "retreat" || this.state === "carry") return null;
    // Shot at from somewhere: look there first.
    if (this.lastHurt && now - this.lastHurt.at < 1500) {
      const from = this.memory.recall(this.lastHurt.by, now);
      if (from) return from.position;
    }
    if (this.state === "patrol" && now < this.lingerUntil) return this.watch?.at ?? null;
    if (this.state === "investigate" && !this.detour) return this.lead?.position ?? null;
    if (this.state === "cover") return this.memory.contacts(now)[0]?.position ?? null;
    return null;
  }

  /** Flat out: somewhere to be, and nobody to shoot at. */
  private sprinting(): boolean {
    if (!this.profile.sprints || this.facingTarget()) return false;
    const goal = this.body!.goal;
    const metres = goal ? flatDistance(this.body!.position, goal) : 0;
    switch (this.state) {
      case "retreat":
      case "carry":
      case "cover":
      case "intercept":
        return true;
      case "fetch":
      case "escort":
      case "investigate":
        return metres > 12;
      default:
        return false;
    }
  }

  private fight(now: number): void {
    const { inventory, target } = this;
    const body = this.body!;
    if (!target || !this.facingTarget() || now < this.mayShootAt) return;
    const enemy = this.world.players.get(target.id);
    if (!enemy?.position || enemy.status !== "alive") return;

    const self = this.world.players.get(this.id);
    const weapon = inventory.current;
    if (weapon.id === null || weapon.isReloading) return;
    if (weapon.bulletsInMagazine <= 0) {
      if (!inventory.startReload(now)) return;
      if (self && this.rng.next() < this.profile.coverChance) this.seekCover(self, now);
      return;
    }
    if (!inventory.canShoot(now) || !this.aim.ready(now)) return;
    const stats = WEAPONS[weapon.id];
    const range = flatDistance(body.position, enemy.position);
    if (range > stats.range || (range > this.profile.fireRange && !this.provoked(now))) return;
    if (weapon.id === "rocket" && range < ROCKET_MIN_RANGE) return;

    const at = this.aim.point(body.position, enemy.position, stats.bulletSpeed);
    if (Math.abs(turnBetween(body.rotation, yawTowards(body.position, at))) > ON_TARGET) return;
    const barrel = body.barrel();
    if (!this.squad.senses.clearShot(barrel, enemy.position)) {
      this.blockedSince ??= now;
      return;
    }
    this.blockedSince = null;
    if (self && endangersMate(barrel, at, this.mates(self), this.profile.steadyErrorDeg)) {
      // Find a clear angle instead of standing behind them.
      if (this.standing) this.legUntil = -Infinity;
      return;
    }
    if (!this.ourTurn(target.id, now)) return;

    if (!inventory.shoot(now)) return;
    this.aim.fired(stats, now);
    this.lastShotAt = now;
    this.squad.shooting.set(this.id, { at: target.id, time: now });
    const direction = normalize({ x: at.x - barrel.x, y: at.y - barrel.y, z: at.z - barrel.z });
    this.client.send(GAME_EVENTS.WEAPON.SHOOT, {
      weaponType: weapon.id,
      action: "shoot",
      data: {
        ammo: weapon.bulletsInMagazine,
        totalAmmo: weapon.totalBullets,
        position: barrel,
        direction: rotateY(direction, this.aim.error(body.speed)),
      },
    });
  }

  /** Whether fewer teammates than this bot's profile allows are firing at `enemyId` already. */
  private ourTurn(enemyId: string, now: number): boolean {
    let others = 0;
    for (const [id, { at, time }] of this.squad.shooting) if (id !== this.id && at === enemyId && now - time < TURN_MS) others += 1;
    return others < this.profile.attackers;
  }

  private reportPosition(now: number): void {
    const { position, rotation } = this.body!;
    this.client.send(GAME_EVENTS.PLAYER.POSITION, {
      position: { ...position },
      rotation,
      pose: this.body!.pose(this.inventory.reloadFraction(now)),
    });
  }
}

/** How much going to look at a contact is worth, against the other states. */
const LEAD_SCORE: Record<Contact["kind"], number> = { seen: 0.65, hurt: 0.62, told: 0.5, heard: 0.48 };

/** The point `share` of the way from `a` to `b`. */
const between = (a: Vec3, b: Vec3, share: number): Vec3 => ({
  x: a.x + (b.x - a.x) * share,
  y: a.y,
  z: a.z + (b.z - a.z) * share,
});
