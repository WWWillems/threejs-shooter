import { profiling, recordSimulation } from '../core/FrameStats';
import { TICK_RATE, type MapLayout, type MatchMode } from "@threejs-shooter/shared";
import {
  BOT_FILL_PER_TEAM,
  BotDriver,
  type BotDifficulty,
} from "@threejs-shooter/shared/bots";
import {
  GameRoom,
  LocalTransport,
  PausableClock,
  startTickLoop,
  type TickLoop,
} from "@threejs-shooter/shared/room";
import type { NetworkClient } from "../net/NetworkClient";

/** The id of the offline room; the local client joins it by this name. */
export const LOCAL_ROOM_ID = "local";

export interface LocalMatchOptions {
  /** How the offline round is won. Deathmatch unless the menu says otherwise. */
  mode?: MatchMode;
  /** How good the bots are. Normal unless the menu says otherwise. */
  difficulty?: BotDifficulty;
}

/**
 * A single player match: the authoritative `GameRoom` running in this tab,
 * ticked at `TICK_RATE` on a pausable clock, with the local client attached
 * through a loopback socket and bots filling both teams. Owns the room's
 * lifecycle: `pause` really halts the simulation (round clock, grenades,
 * hazards, bots), `dispose` stops it for good.
 */
export class LocalMatch {
  readonly room: GameRoom;
  readonly transport: LocalTransport;
  readonly bots: BotDriver;
  readonly clock: PausableClock;
  private readonly loop: TickLoop;

  constructor(map: MapLayout, seed: number = Date.now() & 0xffffffff, options: LocalMatchOptions = {}) {
    this.clock = new PausableClock();
    this.transport = new LocalTransport();
    const now = () => this.clock.now();
    // The driver tees room output to the bots and hands the rest to the loopback.
    this.bots = new BotDriver(this.transport, {
      difficulty: options.difficulty,
      seed,
    });
    this.room = new GameRoom(this.bots, {
      id: LOCAL_ROOM_ID,
      name: "Single Player",
      mode: options.mode ?? "deathmatch",
      map,
      clock: now,
      seed,
    });
    this.bots.bind(this.room, now);
    const simulation = this.bots.tickable(this.room);
    this.loop = startTickLoop(profiling ? { tick: (dt: number, time: number) => {
      const start = performance.now();
      simulation.tick(dt, time);
      recordSimulation(performance.now() - start);
    } } : simulation, TICK_RATE, { now });
  }

  /** Point the client at this room. */
  attach(net: NetworkClient): void {
    net.useLocal(this.room, this.transport, () => this.clock.now());
  }

  /**
   * Seat bots until both teams are full. Call after the local player has
   * joined so they take the first seat and the bots balance around them.
   */
  fillWithBots(perTeam = BOT_FILL_PER_TEAM): void {
    this.bots.fill(perTeam);
  }

  get paused(): boolean {
    return this.clock.paused;
  }

  pause(): void {
    if (this.clock.paused) return;
    this.clock.pause();
    this.loop.stop();
  }

  resume(): void {
    if (!this.clock.paused) return;
    this.clock.resume();
    this.loop.start();
  }

  dispose(): void {
    this.loop.stop();
    this.bots.clear();
  }
}
