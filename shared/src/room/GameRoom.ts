import {
  CRATE_DROP_CHANCE,
  CRATE_MAX_HP,
  GAME_EVENTS,
  CLOUD_EFFECTS,
  GRENADE,
  BANK_SCORE,
  MAX_TEAM_SIZE,
  MoneyRun,
  PICKUP_LIFETIME,
  PICKUP_MAX_COUNT,
  STASH_HEIGHT,
  STASH_REFILL_SECONDS,
  PICKUP_SPAWN_INTERVAL,
  PLAYER_MAX_HP,
  PLAYER_SIZE,
  Rng,
  NavGrid,
  pavementOf,
  TICK_RATE,
  WEAPONS,
  aabbFromCenterSize,
  aabbIntersects,
  carBox,
  cloudContains,
  combatAllowed,
  crateBox,
  deriveMoneyRunLayout,
  emptyTeamScores,
  findPickupSpawnPosition,
  facingCenterYaw,
  generateMap,
  initialMatchState,
  integrateGrenade,
  integrateProjectile,
  isGrenadeKind,
  isWeaponId,
  isWithinPickupReach,
  matchRulesFor,
  movementAllowed,
  pickSpawnPoint,
  pickTeam,
  playerCollider,
  rollCrateDrop,
  rollPickupContents,
  rollStash,
  sanitizeNickname,
  shattersOnImpact,
  solidColliders,
  spawnCloud,
  spawnGrenade,
  spawnPellets,
  spawnPointsFor,
  stepMatch,
  type ClientEventName,
  type ClientPayload,
  type ServerPayload,
  type ChatMessageIntent,
  type Cloud,
  type CloudSnapshot,
  type Collider,
  type CrateSpec,
  type CrateState,
  type DamageSource,
  type GameStateEvent,
  type Grenade,
  type GrenadeSnapshot,
  type GrenadeThrowEvent,
  type Leaderboard,
  type LeaderboardResponse,
  type MapLayout,
  type MatchMode,
  type MatchPhaseEvent,
  type MatchRules,
  type MatchSnapshot,
  type MatchState,
  type MatchTransition,
  type MoneyClaimEvent,
  type MoneyDropReason,
  type MoneyEvent,
  type MoneyPlayer,
  type MoneyRunState,
  type PickupClaimEvent,
  type PickupSpec,
  type PlayerPositionEvent,
  type PlayerSnapshot,
  type Projectile,
  type PropSpec,
  type RespawnRequestEvent,
  type RoomSummary,
  type Team,
  type TeamCounts,
  type TeamScores,
  type UserJoinedEvent,
  type Vec3,
  type WeaponEvent,
} from "@threejs-shooter/shared";
import type { RoomTransport } from "./transport";
import type { BotObservation } from "./botObservation";
import { InteractiveWorld, SightLines, interactionBoxes } from "@threejs-shooter/shared";
import { Footsteps, heardBy, lookAround, type Footstep, type Sightings } from "./sightings";
import {
  planChangesGeometry,
  resolveArcHit,
  resolveGrenadeExplosion,
  resolveProjectileHit,
  resolveRocketBlast,
  type CombatColliderTag,
  type CombatResolutionPlan,
  type CombatWorldView,
} from "./outcomeResolution";

/** The slice of a player the money world reasons about. */
const moneyPlayer = (player: PlayerSnapshot): MoneyPlayer => ({
  id: player.id,
  team: player.team,
  alive: player.status === "alive",
  position: player.position,
});

interface ServerPlayer extends PlayerSnapshot {
  /** Scheduled server time (ms) of the last accepted shot; see `FIRE_JITTER_MS`. */
  lastShotAt: number;
  /** Server clock (ms) of the last accepted grenade throw. */
  lastThrowAt: number;
  /** Server clock (ms) of the last accepted chat message. */
  lastChatAt: number;
  /** Fractional hazard damage not yet applied (see stepCarContact). */
  pendingHazardDamage: number;
  /** Fractional gas or fire damage not yet applied (see stepClouds). */
  pendingCloudDamage: number;
  /**
   * Smoothed `serverArrival - clientTimestamp` of this player's position
   * reports (clock difference plus mean one-way latency). Null until the
   * first report. See `handlePosition`.
   */
  clockOffset: number | null;
}

interface ServerCrate {
  spec: CrateSpec;
  hp: number;
}

interface ServerPickup {
  spec: PickupSpec;
  /** Server clock (ms) at which the pickup disappears. */
  expiresAt: number;
  /** The stash it is the contents of, if any; those stay until somebody takes them. */
  stash?: string;
}

/** Points awarded to the killer per kill. */
const KILL_SCORE = 100;
/** Damage per second while overlapping a car. */
const CAR_CONTACT_DPS = 20;
/**
 * How early (ms) a shot may arrive relative to the weapon's schedule, to absorb
 * network jitter. The schedule itself still advances by the full fire interval,
 * so arriving early never raises the sustained rate of fire.
 */
const FIRE_JITTER_MS = 50;
const CHAT_MESSAGE_MAX_LENGTH = 128;
const CHAT_RATE_LIMIT_MS = 500;
/** Smoothing factor for a player's clock offset estimate (see handlePosition). */
const CLOCK_OFFSET_SMOOTHING = 0.1;
/**
 * How far past its arrival a position report may be stamped. The offset is a
 * mean, so about half of all reports map slightly past their arrival; one
 * tick of slack keeps that jitter out of the keyframes while still bounding
 * the damage a client clock jump can do.
 */
const POSITION_STAMP_SLACK_MS = 1000 / TICK_RATE;

/** Id and name a room gets when its owner does not name it. */
export const DEFAULT_ROOM_ID = "room";
export const DEFAULT_ROOM_NAME = "Deathmatch";

export interface GameRoomOptions {
  /**
   * Unique among the rooms one server runs; clients name it on `user:joined`
   * and in the leaderboard URL. Routing by it is the adapter's job.
   */
  id?: string;
  /** Human-readable, for room lists. */
  name?: string;
  /** Server clock in ms. Injected for tests. */
  clock?: () => number;
  map?: MapLayout;
  /** Seed for the room's own randomness (pickup rolls). Injected for tests. */
  seed?: number;
  /** What the room's rounds are decided on; picks the default `matchRules`. Deathmatch if absent. */
  mode?: MatchMode;
  /** Mode, round length, score limit and phase durations. Overrides `mode`; overridden in tests. */
  matchRules?: MatchRules;
}

/**
 * The single source of truth for one game session.
 *
 * Pure TypeScript: no sockets, no timers. Inbound messages arrive through
 * `connect` / `applyIntent` / `leave`; outbound messages go through the
 * injected `RoomTransport`. `tick` advances the simulation by a fixed step.
 *
 * Authority: clients own their own movement (reported via `player:position`);
 * the server owns everything that affects others: team assignment, spawns,
 * bullets, HP, deaths, respawns, the leaderboard, crate HP, pickups and the
 * match phase (see `shared/sim/match.ts`).
 */
export class GameRoom {
  readonly id: string;
  readonly name: string;
  private pickupNavigation?: NavGrid;
  /** Last known state of every player who has joined, keyed by player id. */
  readonly players = new Map<string, ServerPlayer>();
  /** This round's per-player rows; zeroed on every round reset. */
  readonly leaderBoard: Leaderboard = {};
  /**
   * Kills per team this round. Kept apart from the per-player rows so a
   * leaver's kills stay on the board until the reset.
   */
  readonly teamScores: TeamScores = emptyTeamScores();
  /** Where the round loop stands. Advanced once per tick by `stepMatch`. */
  match: MatchState = initialMatchState();
  readonly map: MapLayout;
  readonly interactions: InteractiveWorld;
  /** Bullets in flight. */
  readonly projectiles: Projectile[] = [];
  /** Grenades in flight or resting, keyed by grenade id. */
  readonly grenades = new Map<string, Grenade>();
  /** Smoke and gas clouds left by grenades, keyed by cloud id. */
  readonly clouds = new Map<string, Cloud>();
  /** Surviving crates keyed by crate id. */
  readonly crates = new Map<string, ServerCrate>();
  /** Pickups lying in the world keyed by pickup id. */
  readonly pickups = new Map<string, ServerPickup>();
  /** The bags and banks; only a Money Run room has one. */
  readonly money: MoneyRun | null;

  private readonly clock: () => number;
  private readonly rng: Rng;
  private readonly matchRules: MatchRules;
  /** Shared solid geometry; crates and players are added per query. */
  private readonly staticColliders: Collider<CombatColliderTag>[];
  /** What stands between players; decides what each of them is told. */
  private readonly sightLines: SightLines;
  private readonly footsteps = new Footsteps();
  /** The feet that landed last tick. */
  private landed: Footstep[] = [];
  private tickCount = 0;
  private nextProjectileId = 1;
  private nextBotId = 1;
  private nextPickupId = 1;
  private nextGrenadeId = 1;
  private nextChatMessageId = 1;
  /** Seconds until the next random pickup spawn. */
  private pickupSpawnIn: number;
  /** The empty stashes, and the seconds until each is full again. */
  private readonly emptyStashes = new Map<PropSpec, number>();

  constructor(
    private readonly transport: RoomTransport,
    options: GameRoomOptions = {}
  ) {
    this.id = options.id ?? DEFAULT_ROOM_ID;
    this.name = options.name ?? DEFAULT_ROOM_NAME;
    this.clock = options.clock ?? Date.now;
    this.rng = new Rng(options.seed ?? (Date.now() & 0xffffffff));
    this.map = options.map ?? generateMap();
    this.matchRules = options.matchRules ?? matchRulesFor(options.mode ?? "deathmatch");
    this.staticColliders = solidColliders(this.map);
    this.sightLines = new SightLines(this.map);
    this.interactions = new InteractiveWorld(this.map.props);
    this.money = this.matchRules.mode === "money-run" ? this.createMoneyRun() : null;
    this.resetCrates();
    this.emptyStashesNow();
    this.pickupSpawnIn = this.rollPickupSpawnDelay();
  }

  /** The level's authored Money Run places, or ones derived from its spawns and nav grid. */
  private createMoneyRun(): MoneyRun {
    this.pickupNavigation ??= NavGrid.forMap(this.map);
    const layout = this.map.moneyRun ?? deriveMoneyRunLayout(this.map, this.pickupNavigation);
    return new MoneyRun(layout, this.rng);
  }

  /** What `GET /leaderboard` serves. */
  leaderboardResponse(): LeaderboardResponse {
    return {
      players: this.leaderBoard,
      teams: { ...this.teamScores },
      match: this.snapshotMatch(),
    };
  }

  /** One entry of `GET /rooms`: enough for a client to pick this room. */
  summary(): RoomSummary {
    return {
      id: this.id,
      name: this.name,
      mode: this.matchRules.mode,
      players: this.teamCounts(),
      teamSize: MAX_TEAM_SIZE,
      phase: this.match.phase,
    };
  }

  /** How many joined players each team has right now. */
  teamCounts(): TeamCounts {
    const counts: TeamCounts = { blue: 0, red: 0 };
    for (const player of this.players.values()) counts[player.team] += 1;
    return counts;
  }

  /**
   * Snapshot the state bots may observe for the next think.
   *
   * Bots are clients in authority terms, but they do not wait for a
   * serialized snapshot over a transport. This is their read-only seam:
   * every value is copied, and bot actions still return through applyIntent.
   */
  botObservation(): BotObservation {
    return {
      players: new Map(
        [...this.players.values()].map((player) => [player.id, this.snapshotPlayer(player)] as const)
      ),
      pickups: new Map(
        [...this.pickups.values()].map(({ spec, stash }) => [
          spec.id,
          { spec: { ...spec, position: { ...spec.position } }, stashed: stash !== undefined },
        ] as const)
      ),
      crates: new Map(
        [...this.crates.values()].map(({ spec }) => [
          spec.id,
          { spec: { ...spec, position: { ...spec.position } } },
        ] as const)
      ),
      clouds: new Map(
        [...this.clouds.values()].map((cloud) => [
          cloud.id,
          { ...cloud, position: { ...cloud.position } },
        ] as const)
      ),
      interactions: {
        specs: new Map(
          [...this.interactions.specs].map(([id, spec]) => [
            id,
            { ...spec, position: { ...spec.position } },
          ] as const)
        ),
        states: new Map(
          [...this.interactions.states].map(([id, state]) => [id, { ...state }] as const)
        ),
      },
      caught: this.interactions.caught,
      spawnPoints: this.map.spawnPoints.map((point) => ({
        ...point,
        position: { ...point.position },
      })),
      footsteps: this.landed.map((step) => ({ ...step })),
      match: { phase: this.match.phase },
      money: this.money ? { layout: this.money.layout, bags: this.money.snapshot() } : null,
    };
  }

  /** A transport-level connection was established; the player has not joined yet. */
  connect(playerId: string): void {
    this.transport.broadcast(
      GAME_EVENTS.USER.CONNECTED,
      { id: playerId, userId: playerId, message: "Welcome to the server" },
      playerId
    );
  }

  /**
   * The player is out: they quit to the lobby (`user:leave`) or the
   * connection dropped. Remove them if they had joined.
   */
  leave(playerId: string): void {
    const leaving = this.players.get(playerId);
    if (leaving?.position) this.dropMoney(playerId, leaving.position, "leave");
    const wasPlaying = this.players.delete(playerId);
    delete this.leaderBoard[playerId];

    if (!wasPlaying) return;

    this.transport.broadcast(
      GAME_EVENTS.USER.DISCONNECTED,
      { id: playerId, userId: playerId, message: "A player left" },
      playerId
    );
  }

  /** Route a client -> server event to its handler. */
  applyIntent<E extends ClientEventName>(
    playerId: string,
    event: E,
    payload: ClientPayload<E>
  ): void {
    switch (event) {
      case GAME_EVENTS.WORLD.INTERACT: {
        const player = this.players.get(playerId);
        const id = (payload as {id?:unknown})?.id;
        if (player && typeof id === "string" && combatAllowed(this.match.phase)) this.interactions.interact(id, player, [...this.players.values()]);
        break;
      }
      case GAME_EVENTS.USER.JOINED:
        this.handleJoin(playerId, payload as UserJoinedEvent);
        break;
      case GAME_EVENTS.USER.LEAVE:
        // Quitting to the lobby is a disconnect as far as the room cares:
        // the socket stays open, but the player is gone until they join again.
        this.leave(playerId);
        break;
      case GAME_EVENTS.CHAT.MESSAGE:
        this.handleChatMessage(playerId, payload as ChatMessageIntent);
        break;
      case GAME_EVENTS.PLAYER.POSITION:
        this.handlePosition(playerId, payload as PlayerPositionEvent);
        break;
      case GAME_EVENTS.PLAYER.RESPAWN:
        this.handleRespawn(playerId, payload as RespawnRequestEvent);
        break;
      case GAME_EVENTS.WEAPON.SHOOT:
        this.handleShoot(playerId, payload as WeaponEvent);
        break;
      case GAME_EVENTS.WEAPON.SWITCH:
        this.handleWeaponSwitch(playerId, payload as WeaponEvent);
        break;
      case GAME_EVENTS.PICKUP.CLAIM:
        this.handlePickupClaim(playerId, payload as PickupClaimEvent);
        break;
      case GAME_EVENTS.GRENADE.THROW:
        this.handleGrenadeThrow(playerId, payload as GrenadeThrowEvent);
        break;
      case GAME_EVENTS.MONEY.CLAIM:
        this.handleMoneyClaim(playerId, payload as MoneyClaimEvent);
        break;
      case GAME_EVENTS.MONEY.DROP:
        this.handleMoneyDrop(playerId);
        break;
      default: {
        const unhandled: never = event;
        throw new Error(`Unhandled intent: ${String(unhandled)}`);
      }
    }
  }

  /**
   * Advance the simulation by `dt` seconds and send every player the resulting
   * world as they may know it. `now` is the server clock in ms.
   */
  tick(dt: number, now: number = this.clock()): void {
    this.tickCount += 1;
    this.interactions.tick(dt, [...this.players.values()], combatAllowed(this.match.phase));
    this.stepProjectiles(dt);
    this.stepGrenades(dt);
    this.stepClouds(dt);
    this.stepCarContact(dt);
    this.stepPickups(dt, now);
    this.stepMoney(dt, now);
    this.stepMatch(now);
    this.sendSnapshots(dt, now);
  }

  private sendSnapshots(dt: number, now: number): void {
    const world = {
      tick: this.tickCount,
      serverTime: now,
      grenades: this.snapshotGrenades(),
      clouds: this.snapshotClouds(),
      interactions: this.interactions.snapshot(),
      match: this.snapshotMatch(),
      ...(this.money ? { money: this.money.snapshot() } : {}),
    };
    this.landed = this.footsteps.step(this.players.values(), dt);
    // Bots observe the room directly (`botObservation`) and look for themselves.
    const people = [...this.players.values()].filter(({ bot }) => !bot);
    if (people.length === 0) return;
    const sightings = this.lookAround();
    for (const viewer of people) {
      const heard = heardBy(viewer, this.landed, this.players, sightings);
      this.transport.send(viewer.id, GAME_EVENTS.WORLD.SNAPSHOT, {
        ...world,
        players: this.snapshotPlayers(viewer, sightings),
        spotted: sightings.spottedFor(viewer),
        ...(heard.length > 0 ? { footsteps: heard } : {}),
      });
    }
  }

  /** Who can see whom, as things stand. */
  private lookAround(): Sightings {
    this.sightLines.refresh({
      crates: [...this.crates.values()].map(({ spec }) => spec),
      props: [...this.interactions.states.values()].map((state) => ({ spec: this.interactions.specs.get(state.id)!, state })),
      clouds: this.clouds.values(),
    });
    return lookAround([...this.players.values()], this.sightLines, this.interactions.caught);
  }

  /** Send everyone but `except` an event about `subject`, without the place for those who cannot see them there. */
  private announce<E extends typeof GAME_EVENTS.PLAYER.RESPAWN | typeof GAME_EVENTS.USER.JOINED>(
    event: E,
    subject: ServerPlayer,
    payload: ServerPayload<E>,
    except?: string
  ): void {
    const sightings = this.lookAround();
    for (const viewer of this.players.values()) {
      if (viewer.id === except) continue;
      this.transport.send(viewer.id, event, sightings.knows(viewer, subject) ? payload : { ...payload, position: undefined });
    }
  }

  // ---- money run ---------------------------------------------------------

  /** Spawn, bank and expire bags for this tick, and tell everyone what happened. */
  private stepMoney(dt: number, now: number): void {
    if (!this.money) return;
    const active = this.match.phase === "active";
    const events = this.money.tick(dt, {
      now,
      active,
      roundEndsAt: active ? this.match.phaseEndsAt : null,
      players: [...this.players.values()].map(moneyPlayer),
    });
    for (const event of events) this.publishMoney(event);
  }

  private handleMoneyClaim(playerId: string, payload: MoneyClaimEvent): void {
    if (!this.money || !combatAllowed(this.match.phase)) return;
    const player = this.players.get(playerId);
    if (!player || typeof payload?.bagId !== "string") return;
    const event = this.money.claim(moneyPlayer(player), payload.bagId);
    if (event) this.publishMoney(event);
  }

  private handleMoneyDrop(playerId: string): void {
    const player = this.players.get(playerId);
    if (!player || player.status !== "alive" || !player.position) return;
    this.dropMoney(playerId, player.position, "drop");
  }

  /** Whatever `playerId` carries falls where they are. No-op outside Money Run or empty-handed. */
  private dropMoney(playerId: string, position: Vec3, reason: MoneyDropReason): void {
    if (!this.money) return;
    const event = this.money.drop(playerId, position, this.clock(), reason, this.groundAt(position));
    if (event) this.publishMoney(event);
  }

  /** Turn a money world event into its broadcast, and score the banker. */
  private publishMoney(event: MoneyEvent): void {
    switch (event.type) {
      case "spawned":
        this.transport.broadcast(GAME_EVENTS.MONEY.SPAWNED, { bag: event.bag });
        break;
      case "taken":
        this.transport.broadcast(GAME_EVENTS.MONEY.TAKEN, {
          bagId: event.bagId,
          playerId: event.playerId,
          value: event.value,
        });
        break;
      case "dropped":
        this.transport.broadcast(GAME_EVENTS.MONEY.DROPPED, {
          bagId: event.bagId,
          playerId: event.playerId,
          position: event.position,
          reason: event.reason,
        });
        break;
      case "banked": {
        const row = this.leaderBoard[event.playerId];
        if (row) {
          row.banked += event.value;
          row.score += BANK_SCORE;
        }
        this.transport.broadcast(GAME_EVENTS.MONEY.BANKED, {
          bagId: event.bagId,
          playerId: event.playerId,
          team: event.team,
          value: event.value,
          banked: event.banked,
        });
        break;
      }
      case "expired":
        this.transport.broadcast(GAME_EVENTS.MONEY.EXPIRED, { bagId: event.bagId });
        break;
      default: {
        const unhandled: never = event;
        throw new Error(`Unhandled money event: ${String(unhandled)}`);
      }
    }
  }

  private moneyState(): MoneyRunState | undefined {
    if (!this.money) return undefined;
    return { layout: this.money.layout, bags: this.money.snapshot() };
  }

  // ---- match pacing ------------------------------------------------------

  /** Advance the round loop and carry out whatever transition it reports. */
  private stepMatch(now: number): void {
    const { state, transition } = stepMatch(
      this.match,
      {
        now,
        teamCounts: this.teamCounts(),
        teamScores: this.teamScores,
        objectiveScores: this.objectiveScores(),
      },
      this.matchRules
    );
    this.match = state;
    if (!transition) return;
    if (transition.reset) this.resetWorld();
    this.transport.broadcast(GAME_EVENTS.MATCH.PHASE, this.matchPhaseEvent(transition));
  }

  private matchPhaseEvent(transition: MatchTransition): MatchPhaseEvent {
    const base = this.snapshotMatch();
    const result = this.match.result;
    if (transition.to !== "round-end" || !result) return base;
    return {
      ...base,
      result: { ...result, leaderboard: Object.values(this.leaderBoard) },
    };
  }

  /**
   * A new round starts: scores, players, crates, pickups, grenades and
   * bullets all go back to their initial state, then every player gets an
   * authoritative full sync to rebuild their world from.
   */
  private resetWorld(): void {
    this.interactions.reset();
    this.teamScores.blue = 0;
    this.teamScores.red = 0;
    for (const row of Object.values(this.leaderBoard)) {
      row.kills = 0;
      row.deaths = 0;
      row.score = 0;
      row.banked = 0;
    }

    this.projectiles.length = 0;
    this.grenades.clear();
    this.clouds.clear();
    this.pickups.clear();
    this.emptyStashesNow();
    this.pickupSpawnIn = this.rollPickupSpawnDelay();
    this.money?.reset();
    this.resetCrates();

    for (const player of this.players.values()) {
      this.placeAtSpawn(player);
      player.lastShotAt = -Infinity;
      player.lastThrowAt = -Infinity;
      player.pendingHazardDamage = 0;
      player.pendingCloudDamage = 0;
    }

    for (const player of this.players.values()) {
      this.transport.send(player.id, GAME_EVENTS.GAME.STATE, this.gameStateFor(player));
    }
  }

  private resetCrates(): void {
    this.crates.clear();
    for (const spec of this.map.crates) {
      this.crates.set(spec.id, { spec, hp: CRATE_MAX_HP });
    }
  }

  /** Stand `player` up, alive with full HP, on their team's spawn street. */
  private placeAtSpawn(player: ServerPlayer): Vec3 {
    const position = this.pickSpawnFor(player.team, player.id);
    player.status = "alive";
    player.pose = undefined;
    player.hp = PLAYER_MAX_HP;
    player.armor = 0;
    player.position = { ...position };
    player.rotation = facingCenterYaw(position);
    player.positionAt = this.clock();
    return position;
  }

  private gameStateFor(viewer: ServerPlayer): GameStateEvent {
    return {
      selfId: viewer.id,
      interactions: this.interactions.snapshot(),
      players: this.snapshotPlayers(viewer, this.lookAround()),
      crates: this.snapshotCrates(),
      pickups: [...this.pickups.values()].map((p) => p.spec),
      match: { ...this.snapshotMatch(), result: this.match.result },
      ...(this.money ? { money: this.moneyState() } : {}),
    };
  }

  private snapshotMatch(): MatchSnapshot {
    return {
      mode: this.matchRules.mode,
      phase: this.match.phase,
      phaseEndsAt: this.match.phaseEndsAt,
      teamScores: { ...this.teamScores },
      objectiveScores: { ...this.objectiveScores() },
    };
  }

  /** What this room's rounds are decided on (see `MatchInput.objectiveScores`). */
  private objectiveScores(): TeamScores {
    switch (this.matchRules.mode) {
      case "deathmatch":
        return this.teamScores;
      case "money-run":
        return this.money!.banked;
      default: {
        const unhandled: never = this.matchRules.mode;
        throw new Error(`Unhandled match mode: ${String(unhandled)}`);
      }
    }
  }

  // ---- intents -----------------------------------------------------------

  private handleJoin(playerId: string, payload: UserJoinedEvent): void {
    // Intents never carry the bot flag; only `addBot` sets it.
    this.admit(playerId, sanitizeNickname(payload.name), false, payload.timestamp);
  }

  /**
   * Seat a room-driven bot. Bots never arrive through an intent: the room
   * (or whoever owns it, such as the single player match) adds them, so the
   * `bot` flag is trustworthy. Returns the bot's player id, or null when both
   * teams are full.
   */
  addBot(name: string): string | null {
    const playerId = `bot-${this.nextBotId++}`;
    return this.admit(playerId, sanitizeNickname(name), true, this.clock()) ? playerId : null;
  }

  /** Remove a bot seated with `addBot`. */
  removeBot(playerId: string): void {
    this.leave(playerId);
  }

  /** Put `playerId` on a team and a spawn, sync them, and announce them. */
  private admit(playerId: string, name: string, bot: boolean, timestamp: number): boolean {
    // A repeated join from the same connection starts over: fresh row, fresh team.
    this.players.delete(playerId);
    delete this.leaderBoard[playerId];

    const team = pickTeam(this.teamCounts());
    if (team === null) {
      this.transport.send(playerId, GAME_EVENTS.USER.JOIN_REJECTED, {
        reason: "room-full",
      });
      return false;
    }

    const position = this.pickSpawnFor(team, playerId);
    const rotation = facingCenterYaw(position);

    const player: ServerPlayer = {
      id: playerId,
      userId: playerId,
      name,
      team,
      bot,
      status: "alive",
      hp: PLAYER_MAX_HP,
      armor: 0,
      position,
      rotation,
      positionAt: this.clock(),
      lastShotAt: -Infinity,
      lastThrowAt: -Infinity,
      lastChatAt: -Infinity,
      pendingHazardDamage: 0,
      pendingCloudDamage: 0,
      clockOffset: null,
    };
    this.players.set(playerId, player);

    this.leaderBoard[playerId] = {
      id: playerId,
      userId: playerId,
      name,
      team,
      bot,
      kills: 0,
      deaths: 0,
      score: 0,
      banked: 0,
    };

    // Sync the joiner with everyone in the game, themselves included: their
    // own entry tells them which team and spawn the server gave them.
    this.transport.send(playerId, GAME_EVENTS.GAME.STATE, this.gameStateFor(player));

    this.announce(
      GAME_EVENTS.USER.JOINED,
      player,
      {
        id: playerId,
        userId: playerId,
        timestamp,
        name,
        team,
        position: { ...position },
        rotation,
      },
      playerId
    );
    return true;
  }

  /** A spawn in `team`'s zone, as far as possible from everyone else. */
  private pickSpawnFor(team: Team, playerId: string): Vec3 {
    const others: Vec3[] = [];
    for (const other of this.players.values()) {
      if (other.id !== playerId && other.position) others.push(other.position);
    }
    const points = spawnPointsFor(team, this.map.spawnPoints);
    return { ...pickSpawnPoint(others, points) };
  }

  private handleChatMessage(playerId: string, payload: ChatMessageIntent): void {
    const player = this.players.get(playerId);
    if (!player || player.status !== "alive") return;

    const text = payload.text.trim();
    if (!text || /[\u0000-\u001f\u007f]/u.test(text)) return;

    const now = this.clock();
    if (now - player.lastChatAt < CHAT_RATE_LIMIT_MS) return;

    player.lastChatAt = now;
    this.transport.broadcast(GAME_EVENTS.CHAT.MESSAGE, {
      messageId: `${playerId}-${this.nextChatMessageId++}`,
      senderId: playerId,
      senderName: player.name,
      text: Array.from(text).slice(0, CHAT_MESSAGE_MAX_LENGTH).join(""),
      serverTime: now,
    });
  }

  private handlePosition(playerId: string, payload: PlayerPositionEvent): void {
    const player = this.players.get(playerId);
    if (!player || player.status === "dead") return;
    // Everyone stands still at spawn during the countdown.
    if (this.match.phase === "countdown") return;

    // Ingest only; positions reach other clients through the snapshot stream.
    // At round end players hold their spot: they may still turn and crouch
    // (which changes their height), but not travel.
    const held = movementAllowed(this.match.phase) ? null : player.position;
    player.position = held
      ? { x: held.x, y: payload.position.y, z: held.z }
      : payload.position;
    player.rotation = payload.rotation;
    player.positionAt = this.stampPosition(player, payload.timestamp);
    const pose = payload.pose;
    player.pose = pose ? {
      crouched: pose.crouched === true, grounded: pose.grounded === true,
      reload: Number.isFinite(pose.reload) ? Math.min(1, Math.max(0, pose.reload)) : 0,
      roll: Number.isFinite(pose.roll) ? Math.min(1, Math.max(0, pose.roll ?? 0)) : 0,
    } : undefined;
  }

  /**
   * Server-clock time at which a position report was sampled on the client.
   *
   * Stamping with the arrival time would bake send-timer and network jitter
   * into the spacing between keyframes, which receivers render as uneven
   * speed. Instead the client's own timestamp is mapped onto the server clock
   * through a smoothed per-player offset, so the spacing reflects when the
   * client actually sampled. The result is kept strictly increasing and
   * within one tick of arrival so a client clock jump cannot push a keyframe
   * far into the future.
   */
  private stampPosition(player: ServerPlayer, clientTimestamp: number): number {
    const arrival = this.clock();
    if (!Number.isFinite(clientTimestamp)) return Math.max(arrival, player.positionAt + 1);

    const sample = arrival - clientTimestamp;
    player.clockOffset =
      player.clockOffset === null
        ? sample
        : player.clockOffset + (sample - player.clockOffset) * CLOCK_OFFSET_SMOOTHING;

    const mapped = clientTimestamp + player.clockOffset;
    const upper = arrival + POSITION_STAMP_SLACK_MS;
    return Math.max(player.positionAt + 1, Math.min(mapped, upper));
  }

  private handleRespawn(playerId: string, _payload: RespawnRequestEvent): void {
    const player = this.players.get(playerId);
    if (!player || player.status !== "dead") return;

    const position = this.placeAtSpawn(player);

    this.announce(GAME_EVENTS.PLAYER.RESPAWN, player, {
      playerId,
      position,
      hp: player.hp,
      armor: player.armor ?? 0,
      rotation: player.rotation,
    });
  }

  private handleShoot(playerId: string, payload: WeaponEvent): void {
    const player = this.players.get(playerId);
    if (!player || player.status !== "alive") return;
    if (!combatAllowed(this.match.phase)) return;
    if (!isWeaponId(payload.weaponType)) return;

    const origin = payload.data?.position;
    const direction = payload.data?.direction;
    if (!origin || !direction || ![origin.x,origin.y,origin.z,direction.x,direction.y,direction.z].every(Number.isFinite) || Math.hypot(direction.x,direction.y,direction.z)<1e-6) return;

    const weapon = WEAPONS[payload.weaponType];
    const now = this.clock();
    const due = player.lastShotAt + weapon.fireRate * 1000;
    if (now < due - FIRE_JITTER_MS) return; // firing too fast: drop
    player.lastShotAt = Math.max(due, now);

    this.projectiles.push(
      ...spawnPellets(
        () => this.nextProjectileId++,
        playerId,
        weapon,
        origin,
        direction
      )
    );

    // Others draw a cosmetic bullet; the real one lives here.
    this.transport.broadcast(
      GAME_EVENTS.WEAPON.SHOOT,
      { id: playerId, userId: playerId, ...payload },
      playerId
    );
  }

  private handleWeaponSwitch(playerId: string, payload: WeaponEvent): void {
    if (!this.players.has(playerId) || !isWeaponId(payload.weaponType)) return;

    this.transport.broadcast(
      GAME_EVENTS.WEAPON.SWITCH,
      { id: playerId, userId: playerId, ...payload },
      playerId
    );
  }

  private handlePickupClaim(playerId: string, payload: PickupClaimEvent): void {
    const player = this.players.get(playerId);
    if (!player || player.status !== "alive" || !player.position) return;
    if (!combatAllowed(this.match.phase)) return;

    const pickup = this.pickups.get(payload.pickupId);
    if (!pickup) return; // already taken or expired: first claim wins
    if (!isWithinPickupReach(player.position, pickup.spec.position)) return;

    this.pickups.delete(pickup.spec.id);
    const stash = this.map.props.find(({ id }) => id === pickup.stash);
    if (stash) this.emptyStashes.set(stash, STASH_REFILL_SECONDS);

    switch (pickup.spec.kind) {
      case "armor":
        player.armor = Math.min(50, (player.armor ?? 0) + pickup.spec.amount);
        break;
      case "health":
        player.hp = Math.min(PLAYER_MAX_HP, player.hp + pickup.spec.amount);
        break;
      case "weapon":
      case "ammo":
      case "throwable":
        // Ammo and throwable counts are client-trusted for now; the claimant applies them locally.
        break;
      default: {
        const unhandled: never = pickup.spec;
        throw new Error(`Unhandled pickup kind: ${String(unhandled)}`);
      }
    }

    this.transport.broadcast(GAME_EVENTS.PICKUP.TAKEN, {
      pickup: pickup.spec,
      playerId,
      hp: player.hp,
      armor: player.armor ?? 0,
    });
  }

  private handleGrenadeThrow(playerId: string, payload: GrenadeThrowEvent): void {
    const player = this.players.get(playerId);
    if (!player || player.status !== "alive") return;
    if (!combatAllowed(this.match.phase)) return;
    if (!payload.position || !payload.direction || !isGrenadeKind(payload.kind)) return;

    const now = this.clock();
    if (now - player.lastThrowAt < GRENADE.throwCooldown * 1000) return;
    player.lastThrowAt = now;

    const id = `grenade-${this.nextGrenadeId++}`;
    this.grenades.set(
      id,
      spawnGrenade(id, playerId, payload.kind, payload.position, payload.direction)
    );

    // Others play the throw animation; the grenade itself arrives via snapshots.
    this.transport.broadcast(
      GAME_EVENTS.GRENADE.THROW,
      { id: playerId, userId: playerId, ...payload },
      playerId
    );
  }

  // ---- simulation --------------------------------------------------------

  private stepGrenades(dt: number): void {
    if (this.grenades.size === 0) return;

    // Grenades bounce off the world and crates, not off players.
    const colliders = [...this.staticColliders, ...this.crateColliders(), ...this.interactionColliders()];

    for (const grenade of this.grenades.values()) {
      const bounce = integrateGrenade(grenade, dt, colliders, pavementOf(this.map).heightAt);
      const shattered = bounce !== null && shattersOnImpact(grenade.kind);
      if (grenade.fuse <= 0 || shattered) this.explodeGrenade(grenade);
    }
  }

  /**
   * The fuse ran out (or the bottle broke): resolve what this kind of grenade
   * does and tell everyone.
   */
  private explodeGrenade(grenade: Grenade): void {
    this.grenades.delete(grenade.id);
    this.applyCombatPlan(
      resolveGrenadeExplosion(this.combatWorldView(), {
        grenadeId: grenade.id,
        kind: grenade.kind,
        ownerId: grenade.ownerId,
        position: grenade.position,
      })
    );
  }

  /**
   * Clouds thin out and vanish; while a gas cloud or a fire lasts, anyone
   * standing in it takes its damage per second. Like car contact, damage
   * accumulates per player and lands in whole points so the event stream stays
   * sparse. Overlapping hazards do not stack: the worst one applies.
   */
  private stepClouds(dt: number): void {
    if (this.clouds.size === 0) return;

    for (const cloud of this.clouds.values()) {
      cloud.remaining -= dt;
      if (cloud.remaining <= 0) this.clouds.delete(cloud.id);
    }

    for (const player of this.players.values()) {
      if (player.status !== "alive" || !player.position) continue;
      const position = player.position;
      let hazard: Cloud | null = null;
      for (const cloud of this.clouds.values()) {
        if (CLOUD_EFFECTS[cloud.kind].dps <= 0 || !cloudContains(cloud, position)) continue;
        if (!hazard || CLOUD_EFFECTS[cloud.kind].dps > CLOUD_EFFECTS[hazard.kind].dps) hazard = cloud;
      }
      if (!hazard) {
        player.pendingCloudDamage = 0;
        continue;
      }

      player.pendingCloudDamage += CLOUD_EFFECTS[hazard.kind].dps * dt;
      const whole = Math.floor(player.pendingCloudDamage);
      if (whole <= 0) continue;
      player.pendingCloudDamage -= whole;
      this.applyDamage(hazard.ownerId, player.id, whole, cloudDamageSource(hazard.kind), position);
    }
  }

  private stepProjectiles(dt: number): void {
    if (this.projectiles.length === 0) return;

    let colliders: Collider<CombatColliderTag>[] | undefined;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const projectile = this.projectiles[i];
      colliders ??= [
        ...this.staticColliders,
        ...this.crateColliders(),
        ...this.playerColliders(),
        ...this.interactionColliders(),
      ];
      const { hit, expired } = integrateProjectile(
        projectile,
        dt,
        colliders,
        (c) => c.tag.kind === "player" && c.tag.id === projectile.ownerId
      );

      let geometryChanged = false;
      if (projectile.weaponId === "rocket" && expired) {
        const center = {
          x: projectile.position.x - projectile.direction.x * 0.04,
          y: Math.max(0.04, projectile.position.y - projectile.direction.y * 0.04),
          z: projectile.position.z - projectile.direction.z * 0.04,
        };
        geometryChanged = this.applyCombatPlan(
          resolveRocketBlast(this.combatWorldView(), {
            projectileId: projectile.id,
            ownerId: projectile.ownerId,
            position: center,
          })
        );
      } else if (hit) {
        const target = hit.collider.tag;
        if (projectile.weaponId === "arc" && target.kind === "player") {
          geometryChanged = this.applyCombatPlan(
            resolveArcHit(this.combatWorldView(), {
              ownerId: projectile.ownerId,
              weaponId: projectile.weaponId,
              projectilePosition: projectile.position,
              firstTargetId: target.id,
              damage: projectile.damage,
            })
          );
        } else if (target.kind !== "static") {
          geometryChanged = this.applyCombatPlan(
            resolveProjectileHit(this.combatWorldView(), {
              ownerId: projectile.ownerId,
              weaponId: projectile.weaponId,
              position: hit.point,
              target,
              damage: projectile.damage,
            })
          );
        }
      }

      if (geometryChanged) colliders = undefined;
      if (expired) this.projectiles.splice(i, 1);
    }
  }

  /** Apply damage to a crate; destroy it and maybe drop a pickup at zero HP. */
  damageCrate(crateId: string, damage: number): boolean {
    if (!combatAllowed(this.match.phase)) return false;
    return this.applyCombatPlan(
      resolveProjectileHit(this.combatWorldView(), {
        ownerId: "",
        weaponId: "grenade",
        position: { x: 0, y: 0, z: 0 },
        target: { kind: "crate", id: crateId },
        damage,
      })
    );
  }

  /** Expire old pickups and spawn new ones on the random cadence. */
  private stepPickups(dt: number, now: number): void {
    for (const pickup of this.pickups.values()) {
      if (now < pickup.expiresAt) continue;
      this.pickups.delete(pickup.spec.id);
      this.transport.broadcast(GAME_EVENTS.PICKUP.EXPIRED, {
        pickupId: pickup.spec.id,
      });
    }

    // Nothing new appears between rounds.
    if (!combatAllowed(this.match.phase)) return;

    this.refillStashes(dt);
    this.pickupSpawnIn -= dt;
    if (this.pickupSpawnIn > 0) return;
    this.pickupSpawnIn = this.rollPickupSpawnDelay();
    if ([...this.pickups.values()].filter(({ stash }) => !stash).length >= PICKUP_MAX_COUNT) return;

    const blockers = [
      ...this.staticColliders.map((c) => c.box),
      ...this.interactionColliders().map((c) => c.box),
      ...this.crateColliders().map((c) => c.box),
    ];
    const playerPositions: Vec3[] = [];
    for (const player of this.players.values()) {
      if (player.position) playerPositions.push(player.position);
    }
    // A stepped perimeter encloses less than its bounding rectangle. Only
    // spawn loot on navigation connected to a player spawn, never outside it.
    this.pickupNavigation ??= NavGrid.forMap(this.map);
    const origin = this.map.spawnPoints[0]?.position;
    const position = findPickupSpawnPosition(this.rng, blockers, playerPositions, 30,
      candidate => !!origin && this.pickupNavigation!.isWalkable(candidate) && !!this.pickupNavigation!.findPath(origin, candidate));
    if (!position) return;

    position.y += this.groundAt(position);
    this.spawnPickup(rollPickupContents(this.rng, this.allocatePickupId(), position));
  }

  /** Every stash is due for a refill, which comes as soon as there is something to fight for. */
  private emptyStashesNow(): void {
    this.emptyStashes.clear();
    for (const prop of this.map.props) if (prop.type === "stash") this.emptyStashes.set(prop, 0);
  }

  private refillStashes(dt: number): void {
    for (const [prop, seconds] of this.emptyStashes) {
      this.emptyStashes.set(prop, seconds - dt);
      if (seconds > dt) continue;
      this.emptyStashes.delete(prop);
      const position = { ...prop.position, y: prop.position.y + STASH_HEIGHT * prop.scale };
      this.addPickup({ spec: rollStash(this.rng, this.allocatePickupId(), position), expiresAt: Infinity, stash: prop.id });
    }
  }

  /** Height of the pavement at a place, 0 on the street. */
  private groundAt({ x, z }: Vec3): number {
    return pavementOf(this.map).heightAt(x, z);
  }

  private spawnPickup(spec: PickupSpec): void {
    this.addPickup({ spec, expiresAt: this.clock() + PICKUP_LIFETIME * 1000 });
  }

  private addPickup(pickup: ServerPickup): void {
    this.pickups.set(pickup.spec.id, pickup);
    this.transport.broadcast(GAME_EVENTS.PICKUP.SPAWNED, pickup.spec);
  }

  private allocatePickupId(): string {
    return `pickup-${this.nextPickupId++}`;
  }

  private rollPickupSpawnDelay(): number {
    const [min, max] = PICKUP_SPAWN_INTERVAL;
    return this.rng.range(min, max);
  }

  /**
   * Players standing inside a car take continuous contact damage. Damage is
   * accumulated per player and applied in whole points so the event stream
   * stays sparse.
   */
  private stepCarContact(dt: number): void {
    for (const player of this.players.values()) {
      if (player.status !== "alive" || !player.position) continue;
      const box = aabbFromCenterSize(player.position, PLAYER_SIZE);

      const car = this.map.cars.find((c) => aabbIntersects(box, carBox(c)));
      if (!car) {
        player.pendingHazardDamage = 0;
        continue;
      }

      player.pendingHazardDamage += CAR_CONTACT_DPS * dt;
      const whole = Math.floor(player.pendingHazardDamage);
      if (whole <= 0) continue;
      player.pendingHazardDamage -= whole;
      this.applyDamage(car.id, player.id, whole, "car", player.position);
    }
  }

  private applyDamage(
    shooterId: string,
    targetId: string,
    damage: number,
    source: DamageSource,
    position: Vec3
  ): boolean {
    if (!combatAllowed(this.match.phase)) return false;
    return this.applyCombatPlan(
      resolveProjectileHit(this.combatWorldView(), {
        ownerId: shooterId,
        weaponId: source,
        position,
        target: { kind: "player", id: targetId },
        damage,
      })
    );
  }

  private combatWorldView(): CombatWorldView {
    return {
      players: [...this.players.values()].map((player) => ({
        id: player.id,
        team: player.team,
        status: player.status,
        hp: player.hp,
      armor: player.armor ?? 0,
        position: player.position ? { ...player.position } : undefined,
      })),
      crates: [...this.crates.values()].map((crate) => ({
        id: crate.spec.id,
        spec: crate.spec,
        hp: crate.hp,
      })),
      interactions: this.interactions.snapshot().flatMap((state) => {
        const spec = this.interactions.specs.get(state.id);
        return spec ? [{ id: state.id, spec, state }] : [];
      }),
      blockers: [
        ...this.staticColliders,
        ...this.crateColliders(),
        ...this.interactionColliders(),
      ],
    };
  }

  private applyCombatPlan(plan: CombatResolutionPlan): boolean {
    let geometryChanged = false;
    for (const operation of plan.operations) {
      switch (operation.kind) {
        case "player-damaged": {
          const target = this.players.get(operation.targetId);
          if (!target || target.status !== "alive") break;
          target.hp = operation.hp;
          target.armor = operation.armor;
          this.transport.broadcast(GAME_EVENTS.COMBAT.HIT, {
            shooterId: operation.shooterId,
            targetId: operation.targetId,
            damage: operation.damage,
            hp: operation.hp,
            armor: operation.armor,
            source: operation.source,
            position: operation.position,
          });
          break;
        }
        case "player-killed": {
          const target = this.players.get(operation.victimId);
          if (!target) break;
          target.status = "dead";
          if (target.position) this.dropMoney(target.id, target.position, "death");
          const killer = this.leaderBoard[operation.killerId];
          if (killer && operation.killerTeam) {
            const delta = operation.teamKill ? -1 : 1;
            killer.kills += delta;
            killer.score += delta * KILL_SCORE;
            this.teamScores[operation.killerTeam] += delta;
          }
          const victim = this.leaderBoard[operation.victimId];
          if (victim) victim.deaths += 1;
          this.transport.broadcast(GAME_EVENTS.COMBAT.KILL, {
            killerId: operation.killerId,
            victimId: operation.victimId,
            source: operation.source,
            teamKill: operation.teamKill,
            teamScores: { ...this.teamScores },
          });
          break;
        }
        case "crate-damaged": {
          const crate = this.crates.get(operation.crateId);
          if (!crate) break;
          crate.hp = operation.hp;
          this.transport.broadcast(GAME_EVENTS.CRATE.DAMAGED, {
            crateId: operation.crateId,
            damage: operation.damage,
            hp: operation.hp,
            maxHp: CRATE_MAX_HP,
          });
          break;
        }
        case "crate-destroyed": {
          const crate = this.crates.get(operation.crateId);
          if (!crate) break;
          this.crates.delete(operation.crateId);
          geometryChanged = true;
          this.transport.broadcast(GAME_EVENTS.CRATE.DESTROYED, {
            crateId: operation.crateId,
            position: operation.position,
          });
          break;
        }
        case "interactive-damaged": {
          const state = this.interactions.states.get(operation.interactionId);
          const wasSolid = state !== undefined && state.hp > 0;
          this.interactions.damage(operation.interactionId, operation.damage);
          geometryChanged =
            geometryChanged || (wasSolid && state !== undefined && state.hp <= 0);
          break;
        }
        case "world-blast":
          this.transport.broadcast(GAME_EVENTS.WORLD.BLAST, {
            id: operation.id,
            position: operation.position,
          });
          break;
        case "world-arc":
          this.transport.broadcast(GAME_EVENTS.WORLD.ARC, {
            points: operation.points,
          });
          break;
        case "grenade-exploded":
          this.transport.broadcast(GAME_EVENTS.GRENADE.EXPLODED, {
            grenadeId: operation.grenadeId,
            kind: operation.grenadeKind,
            ownerId: operation.ownerId,
            position: operation.position,
            hits: operation.hits,
            flashed: operation.flashed,
          });
          break;
        case "cloud-created":
          this.clouds.set(
            operation.cloudId,
            spawnCloud(
              operation.cloudId,
              { ownerId: operation.ownerId, position: operation.position },
              operation.cloudKind,
              this.groundAt(operation.position)
            )
          );
          break;
        case "pickup-drop-request":
          if (this.rng.next() < CRATE_DROP_CHANCE) {
            this.spawnPickup(
              rollCrateDrop(
                this.rng,
                this.allocatePickupId(),
                { ...operation.position, y: operation.position.y + this.groundAt(operation.position) }
              )
            );
          }
          break;
        default: {
          const unhandled: never = operation;
          throw new Error(`Unhandled combat operation: ${String(unhandled)}`);
        }
      }
    }
    return geometryChanged || planChangesGeometry(plan);
  }

  private interactionColliders(): Collider<CombatColliderTag>[] {
    return this.interactions.snapshot().flatMap(s => {
      const p=this.interactions.specs.get(s.id)!;
      return p.type === "fence-gate" ? [] : interactionBoxes(p,s).map(box=>({box,tag:{kind:"interactive" as const,id:s.id}}));
    });
  }

  /** The barrel is marked destroyed before cascading, so a chain detonates each only once. */
  damageInteraction(id: string, damage: number, ownerId: string): boolean {
    if (!combatAllowed(this.match.phase)) return false;
    return this.applyCombatPlan(
      resolveProjectileHit(this.combatWorldView(), {
        ownerId,
        weaponId: "barrel",
        position: { x: 0, y: 0, z: 0 },
        target: { kind: "interactive", id },
        damage,
      })
    );
  }

  private crateColliders(): Collider<CombatColliderTag>[] {
    return [...this.crates.values()].map(({ spec }) => ({
      box: crateBox(spec),
      tag: { kind: "crate", id: spec.id },
    }));
  }

  private snapshotGrenades(): GrenadeSnapshot[] {
    return [...this.grenades.values()].map(({ id, kind, ownerId, position }) => ({
      id,
      kind,
      ownerId,
      position,
    }));
  }

  private snapshotClouds(): CloudSnapshot[] {
    return [...this.clouds.values()].map(({ id, kind, position, remaining }) => ({
      id,
      kind,
      position,
      remaining,
    }));
  }

  private snapshotCrates(): CrateState[] {
    return [...this.crates.values()].map(({ spec, hp }) => ({
      id: spec.id,
      hp,
    }));
  }

  private playerColliders(): Collider<CombatColliderTag>[] {
    const colliders: Collider<CombatColliderTag>[] = [];
    for (const player of this.players.values()) {
      if (player.status !== "alive" || !player.position) continue;
      colliders.push(
        playerCollider(player.position, player.rotation, {
          kind: "player",
          id: player.id,
        }, player.pose?.crouched === true)
      );
    }
    return colliders;
  }

  /** Everyone in the room as `viewer` may know them: who they all are, but only where the ones in view are. */
  private snapshotPlayers(viewer: ServerPlayer, sightings: Sightings): PlayerSnapshot[] {
    return [...this.players.values()].map((player) => {
      const snapshot = this.snapshotPlayer(player);
      return sightings.knows(viewer, player)
        ? snapshot
        : { ...snapshot, position: undefined, pose: undefined, rotation: 0, positionAt: 0 };
    });
  }

  private snapshotPlayer({
    id,
    userId,
    name,
    team,
    bot,
    status,
    hp,
    armor,
    position,
    rotation,
    positionAt,
    pose,
  }: ServerPlayer): PlayerSnapshot {
    return {
      pose: pose ? { ...pose } : undefined,
      id,
      userId,
      name,
      team,
      bot,
      status,
      hp,
      armor: armor ?? 0,
      position: position ? { ...position } : undefined,
      rotation,
      positionAt,
    };
  }
}

/** What a kill inside a hazardous cloud is credited to. */
function cloudDamageSource(kind: Cloud["kind"]): DamageSource {
  switch (kind) {
    case "gas":
      return "gas";
    case "fire":
      return "fire";
    case "smoke":
      throw new Error("smoke does no damage");
    default: {
      const unhandled: never = kind;
      throw new Error(`Unhandled cloud kind: ${String(unhandled)}`);
    }
  }
}
