import { describe, expect, it } from "vitest";
import { GAME_EVENTS, generateMap } from "@threejs-shooter/shared";
import { GameRoom } from "./GameRoom";
import { MemoryClient, MemoryTransport } from "./memoryTransport";
import { RoomRegistry } from "./RoomRegistry";

describe("RoomRegistry", () => {
  const map = generateMap();
  const setup = () => {
    const a = new MemoryTransport();
    const b = new MemoryTransport();
    const deathmatch = new GameRoom(a, { id: "deathmatch", name: "Deathmatch", map, seed: 1 });
    const moneyRun = new GameRoom(b, { id: "money-run", name: "Money Run", mode: "money-run", map, seed: 2 });
    return { a, b, deathmatch, moneyRun, registry: new RoomRegistry([deathmatch, moneyRun]) };
  };

  it("finds rooms by id and lists a summary of each", () => {
    const { registry, deathmatch, a } = setup();
    new MemoryClient("alice", deathmatch, a).connect().send(GAME_EVENTS.USER.JOINED, {
      name: "Alice",
      roomId: "deathmatch",
    });

    expect(registry.get("deathmatch")).toBe(deathmatch);
    expect(registry.get("nope")).toBeUndefined();
    expect(registry.list()).toEqual({
      rooms: [
        { id: "deathmatch", name: "Deathmatch", mode: "deathmatch", players: { blue: 1, red: 0 }, teamSize: 5, phase: "warmup" },
        { id: "money-run", name: "Money Run", mode: "money-run", players: { blue: 0, red: 0 }, teamSize: 5, phase: "warmup" },
      ],
    });
  });

  it("refuses two rooms with the same id", () => {
    const { registry } = setup();
    expect(() => registry.add(new GameRoom(new MemoryTransport(), { id: "deathmatch", map }))).toThrow(
      /Duplicate room id/
    );
  });

  it("keeps rooms apart: a join in one is invisible to the other", () => {
    const { deathmatch, moneyRun, a, b } = setup();
    const alice = new MemoryClient("alice", deathmatch, a).connect();
    const bob = new MemoryClient("bob", moneyRun, b).connect();
    alice.send(GAME_EVENTS.USER.JOINED, { name: "Alice", roomId: "deathmatch" });

    expect(deathmatch.players.has("alice")).toBe(true);
    expect(moneyRun.players.has("alice")).toBe(false);
    expect(bob.received(GAME_EVENTS.USER.JOINED)).toHaveLength(0);
  });
});
