import type {
  ClientEventName,
  ClientPayload,
  OutgoingPayload,
  ServerEventName,
  ServerPayload,
} from "../contract";
import type { GameRoom } from "../room/GameRoom";
import type { RoomTransport } from "../room/transport";
import type { Tickable } from "../room/tickLoop";
import type { BotObservation } from "../room/botObservation";
import {
  CLOUD_EFFECTS,
  NavGrid,
  Rng,
  aabbFromCenterSize,
  crateBox,
  interactionBoxes,
  type CrateSpec,
  type Team,
} from "../sim";
import { PathBudget } from "./BotBody";
import { BotBrain, type BotClient, type BotSquad } from "./BotBrain";
import { BOT_NAMES, BOT_STYLES, profileFor, type BotDifficulty, type BotProfile, type BotStyle } from "./BotProfile";
import { BotSenses } from "./BotSenses";

/** How many players each team is filled up to. */
export const BOT_FILL_PER_TEAM = 5;

/** Paths planned per tick over all bots; the rest wait for the next one. */
const PATHS_PER_TICK = 2;

export interface BotDriverOptions {
  /** How good the bots are; each plays in a style of its own. "normal" unless told otherwise. */
  difficulty?: BotDifficulty;
  /** Give every bot exactly this profile instead, for tests. */
  profile?: BotProfile;
  /** Seed for every bot's randomness. Injected for tests. */
  seed?: number;
}

/**
 * Owns the bots of one room. Sits between the room and its real transport as
 * a tee: every outbound message still reaches the real transport, and the
 * ones addressed to (or broadcast to) a bot reach that bot's brain too. Bots
 * act on the room through `applyIntent`, stamped with the room's clock,
 * exactly like a `MemoryClient`.
 *
 * Wiring: `const driver = new BotDriver(realTransport); const room = new
 * GameRoom(driver, ...); driver.bind(room, clock);`. Tick the driver before
 * the room each step (`driver.tickable(room)` bundles both).
 */
export class BotDriver implements RoomTransport {
  private readonly bots = new Map<string, BotBrain>();
  private room: GameRoom | null = null;
  private clock: () => number = Date.now;
  private squad: BotSquad | null = null;
  private mapCrates: readonly CrateSpec[] = [];
  private readonly rng: Rng;
  private readonly difficulty: BotDifficulty;
  private readonly profile: BotProfile | null;
  /** The styles each team still has to hand out before it starts over. */
  private readonly styles: Record<Team, BotStyle[]> = { blue: [], red: [] };
  private readonly names: string[];
  /** Live crate ids and gate openness as last marked into the nav grid. */
  private readonly markedCrates = new Set<string>();
  private readonly markedGateOpen = new Map<string, number>();
  /** Gas and fire clouds currently marked as no-go ground. */
  private readonly markedClouds = new Set<string>();

  constructor(
    private readonly inner: RoomTransport,
    options: BotDriverOptions = {}
  ) {
    this.rng = new Rng(options.seed ?? (Date.now() & 0xffffffff));
    this.difficulty = options.difficulty ?? "normal";
    this.profile = options.profile ?? null;
    this.names = shuffled(BOT_NAMES, this.rng);
  }

  /** Attach to the room built on this driver. Must run before `addBot`. */
  bind(room: GameRoom, clock: () => number): void {
    this.room = room;
    this.clock = clock;
    this.squad = {
      nav: NavGrid.forMap(room.map),
      senses: new BotSenses(room.map),
      paths: new PathBudget(PATHS_PER_TICK),
      patrols: new Map(),
      shooting: new Map(),
    };
    this.mapCrates = room.map.crates;
    for (const crate of this.mapCrates) this.markedCrates.add(crate.id);
    this.syncDynamic(room.botObservation());
  }

  get ids(): string[] {
    return [...this.bots.keys()];
  }

  get size(): number {
    return this.bots.size;
  }

  brain(id: string): BotBrain | undefined {
    return this.bots.get(id);
  }

  /** Seat one bot. Returns its player id, or null when the room is full. */
  addBot(name?: string): string | null {
    const { room, squad } = this.bound();
    const id = room.addBot(name ?? this.nextName());
    if (id === null) return null;
    const client: BotClient = {
      id,
      send: <E extends ClientEventName>(event: E, payload: OutgoingPayload<E>) => {
        const stamped = { ...payload, timestamp: this.clock() } as ClientPayload<E>;
        room.applyIntent(id, event, stamped);
      },
    };
    const me = room.botObservation().players.get(id);
    const style = this.nextStyle(me?.team ?? "blue");
    const profile = this.profile ?? profileFor(this.difficulty, style);
    const brain = new BotBrain(client, profile, squad, new Rng(this.rng.int(0x7fffffff)), style);
    this.bots.set(id, brain);
    // The room announced the seat before the brain existed; seed it from room state.
    if (me?.position) brain.placeAt(me.position, me.rotation);
    return id;
  }

  removeBot(id: string): void {
    const brain = this.bots.get(id);
    if (!brain) return;
    this.bots.delete(id);
    this.squad?.patrols.delete(id);
    this.squad?.shooting.delete(id);
    this.room?.removeBot(id);
  }

  /** Add bots until both teams have `perTeam` players (humans included). */
  fill(perTeam = BOT_FILL_PER_TEAM): void {
    const { room } = this.bound();
    let guard = perTeam * 2;
    while (guard-- > 0) {
      const counts = room.teamCounts();
      if (counts.blue >= perTeam && counts.red >= perTeam) return;
      if (this.addBot() === null) return;
    }
  }

  /** Remove every bot. */
  clear(): void {
    for (const id of this.ids) this.removeBot(id);
  }

  /** Advance every bot by one room tick. Call before `room.tick`. */
  tick(dt: number, now: number = this.clock()): void {
    const { room, squad } = this.bound();
    const observation = room.botObservation();
    this.syncDynamic(observation);
    squad.senses.beginFrame(observation);
    squad.paths.refill();
    for (const brain of this.bots.values()) brain.tick(observation, dt, now);
  }

  /** Bots then room, as one `Tickable` for the tick loop. */
  tickable(room: GameRoom): Tickable {
    return {
      tick: (dt, now) => {
        this.tick(dt, now);
        room.tick(dt, now);
      },
    };
  }

  // ---- RoomTransport -----------------------------------------------------

  send<E extends ServerEventName>(playerId: string, event: E, payload: ServerPayload<E>): void {
    this.inner.send(playerId, event, payload);
    this.bots.get(playerId)?.receive(event, payload);
  }

  broadcast<E extends ServerEventName>(event: E, payload: ServerPayload<E>, exceptPlayerId?: string): void {
    this.inner.broadcast(event, payload, exceptPlayerId);
    for (const [id, brain] of this.bots) {
      if (id !== exceptPlayerId) brain.receive(event, payload);
    }
  }

  // ---- Internals ---------------------------------------------------------

  private bound(): { room: GameRoom; squad: BotSquad } {
    if (!this.room || !this.squad) throw new Error("BotDriver.bind(room) first");
    return { room: this.room, squad: this.squad };
  }

  /** Every bot of a team is different until the styles run out. */
  private nextStyle(team: Team): BotStyle {
    if (this.styles[team].length === 0) this.styles[team] = shuffled(BOT_STYLES, this.rng);
    return this.styles[team].shift()!;
  }

  private nextName(): string {
    const name = this.names.shift() ?? `Bot ${this.bots.size + 1}`;
    this.names.push(name);
    return name;
  }

  /** Re-mark crates that died or came back and gates that opened or closed. */
  private syncDynamic(observation: BotObservation): void {
    const { nav } = this.bound().squad;
    for (const crate of this.mapCrates) {
      const alive = observation.crates.has(crate.id);
      const marked = this.markedCrates.has(crate.id);
      if (alive && !marked) {
        nav.setDynamic(crate.id, [crateBox(crate)]);
        this.markedCrates.add(crate.id);
      } else if (!alive && marked) {
        nav.clearDynamic(crate.id);
        this.markedCrates.delete(crate.id);
      }
    }
    for (const state of observation.interactions.states.values()) {
      const prop = observation.interactions.specs.get(state.id);
      if (!prop) continue;
      // Gates slide up; barrels and stacks vanish at 0 HP. Either changes the walkable set.
      const key = prop.type === "fence-gate" ? Math.round(state.open * 4) / 4 : state.hp > 0 ? 1 : 0;
      if (this.markedGateOpen.get(state.id) === key) continue;
      this.markedGateOpen.set(state.id, key);
      nav.setDynamic(state.id, interactionBoxes(prop, state));
    }
    // Nobody walks into gas or fire on purpose: harmful clouds are ground to route around.
    const harmful = new Set<string>();
    for (const cloud of observation.clouds.values()) {
      if (cloud.kind === "smoke" || cloud.remaining <= 0) continue;
      harmful.add(cloud.id);
      if (this.markedClouds.has(cloud.id)) continue;
      const r = CLOUD_EFFECTS[cloud.kind].radius;
      nav.setDynamic(`cloud:${cloud.id}`, [
        aabbFromCenterSize({ x: cloud.position.x, y: 1, z: cloud.position.z }, { x: 2 * r, y: 2, z: 2 * r }),
      ]);
      this.markedClouds.add(cloud.id);
    }
    for (const id of [...this.markedClouds]) {
      if (harmful.has(id)) continue;
      nav.clearDynamic(`cloud:${id}`);
      this.markedClouds.delete(id);
    }
  }
}

function shuffled<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
