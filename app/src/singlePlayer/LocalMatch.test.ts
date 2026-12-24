import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GAME_EVENTS, generateMap, type WorldSnapshot } from "@threejs-shooter/shared";
import { profileFor, type BotDifficulty } from "@threejs-shooter/shared/bots";
import { NetworkClient } from "../net/NetworkClient";
import { LOCAL_PLAYER_ID } from "../net/LoopbackSocket";
import { LOCAL_ROOM_ID, LocalMatch } from "./LocalMatch";

const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));

describe("LocalMatch", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("fills to 5v5 around the local player and streams bots to the client", async () => {
    const match = new LocalMatch(generateMap(), 3);
    const net = new NetworkClient(null, "local://room");
    match.attach(net);
    const snapshots: WorldSnapshot[] = [];
    net.on(GAME_EVENTS.WORLD.SNAPSHOT, (snapshot) => snapshots.push(snapshot));

    net.join("Solo", LOCAL_ROOM_ID);
    match.fillWithBots();
    expect(match.room.teamCounts()).toEqual({ blue: 5, red: 5 });
    expect(match.room.players.get(LOCAL_PLAYER_ID)?.bot).toBe(false);
    expect(match.bots.size).toBe(9);

    await vi.advanceTimersByTimeAsync(2_000);
    await flush();

    expect(snapshots.length).toBeGreaterThan(10);
    const last = snapshots[snapshots.length - 1];
    expect(last.players).toHaveLength(10);
    expect(last.players.filter((p) => p.bot)).toHaveLength(9);
    expect(last.players.find((p) => p.id === LOCAL_PLAYER_ID)?.bot).toBe(false);
    // Both teams are present, so the round loop has left warmup.
    expect(last.match.phase).not.toBe("warmup");

    match.dispose();
    expect(match.room.players.size).toBe(1);
  });

  it("builds the offline room in the match mode the menu picked", async () => {
    const match = new LocalMatch(generateMap(), 3, { mode: "money-run" });
    const net = new NetworkClient(null, "local://room");
    match.attach(net);
    expect(match.room.summary().mode).toBe("money-run");
    expect(match.room.money).not.toBeNull();

    const states: unknown[] = [];
    net.on(GAME_EVENTS.GAME.STATE, (state) => states.push(state.money));
    net.join("Solo", LOCAL_ROOM_ID);
    await flush();
    expect(states[0]).toMatchObject({ bags: [], layout: { bankZones: { blue: { team: "blue" } } } });

    match.dispose();
    expect(new LocalMatch(generateMap(), 3).room.money).toBeNull();
  });

  it("seats bots of the difficulty the menu picked", () => {
    const seated = (difficulty?: BotDifficulty) => {
      const match = new LocalMatch(generateMap(), 3, { difficulty });
      match.fillWithBots();
      const bots = match.bots.ids.map((id) => match.bots.brain(id)!);
      match.dispose();
      return bots.map(({ style, profile }) => [style, profile] as const);
    };
    for (const [style, profile] of seated("hard")) expect(profile).toEqual(profileFor("hard", style));
    for (const [style, profile] of seated()) expect(profile).toEqual(profileFor("normal", style));
  });

  it("pausing halts the bots along with the room", async () => {
    const match = new LocalMatch(generateMap(), 3);
    const net = new NetworkClient(null, "local://room");
    match.attach(net);
    net.join("Solo", LOCAL_ROOM_ID);
    match.fillWithBots();
    // Let the countdown pass so the bots are free to move.
    await vi.advanceTimersByTimeAsync(6_000);
    const before = [...match.room.players.values()].map((p) => ({ ...p.position! }));

    match.pause();
    await vi.advanceTimersByTimeAsync(3_000);
    const during = [...match.room.players.values()].map((p) => ({ ...p.position! }));
    expect(during).toEqual(before);

    match.resume();
    await vi.advanceTimersByTimeAsync(3_000);
    const after = [...match.room.players.values()].map((p) => ({ ...p.position! }));
    expect(after).not.toEqual(before);
    match.dispose();
  });
});
