import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CLIENT_EVENT_NAMES, GAME_EVENTS } from "@threejs-shooter/shared";
import type { GameRoom, RoomRegistry } from "@threejs-shooter/shared/room";
import { attachSocketIO, type GameServer } from "./socketio";

afterEach(() => { vi.restoreAllMocks(); });

function setup() {
  vi.spyOn(console, "log").mockImplementation(() => {});
  const applyIntent = vi.fn(), players = new Set<string>();
  const room = { id: "yard", players, applyIntent, connect: (id: string) => players.add(id), leave: (id: string) => players.delete(id) };
  const registry = { get: (id: string) => (id === room.id ? room as unknown as GameRoom : undefined) } as unknown as RoomRegistry;
  const io = new EventEmitter();
  attachSocketIO(io as unknown as GameServer, registry);
  const socket = Object.assign(new EventEmitter(), { id: "ann", join: vi.fn(), leave: vi.fn() });
  io.emit("connection", socket);
  return { socket, applyIntent };
}

describe("attachSocketIO", () => {
  it("passes every intent in the contract on to the room the player is in", () => {
    const { socket, applyIntent } = setup();
    socket.emit(GAME_EVENTS.USER.JOINED, { name: "Ann", roomId: "yard" });
    const intents = CLIENT_EVENT_NAMES.filter((name) => name !== GAME_EVENTS.USER.JOINED && name !== GAME_EVENTS.USER.LEAVE);
    for (const event of intents) {
      const payload = { about: event };
      socket.emit(event, payload);
      expect(applyIntent).toHaveBeenLastCalledWith("ann", event, payload);
    }
    expect(applyIntent).toHaveBeenCalledTimes(intents.length + 1);
  });

  it("drops intents from someone who has not joined a room, or has left it", () => {
    const { socket, applyIntent } = setup();
    socket.emit(GAME_EVENTS.PLAYER.POSITION, {});
    expect(applyIntent).not.toHaveBeenCalled();
    socket.emit(GAME_EVENTS.USER.JOINED, { name: "Ann", roomId: "yard" });
    socket.emit(GAME_EVENTS.USER.LEAVE, {});
    applyIntent.mockClear();
    socket.emit(GAME_EVENTS.PLAYER.POSITION, {});
    expect(applyIntent).not.toHaveBeenCalled();
  });
});
