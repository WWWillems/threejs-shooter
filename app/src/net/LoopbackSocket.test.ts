import { describe, expect, it, vi } from "vitest";
import { GAME_EVENTS, generateMap } from "@threejs-shooter/shared";
import {
  GameRoom,
  LocalTransport,
  PausableClock,
} from "@threejs-shooter/shared/room";
import { NetworkClient } from "./NetworkClient";
import { LOCAL_PLAYER_ID } from "./LoopbackSocket";
import { LOCAL_ROOM_ID } from "../singlePlayer/LocalMatch";

const flush = () => new Promise<void>((resolve) => queueMicrotask(resolve));

const setup = () => {
  const clock = new PausableClock(() => 50_000);
  const transport = new LocalTransport();
  const room = new GameRoom(transport, {
    id: LOCAL_ROOM_ID,
    map: generateMap(),
    clock: () => clock.now(),
    seed: 7,
  });
  const net = NetworkClient.connectLocal(room, transport, () => clock.now());
  return { clock, transport, room, net };
};

describe("NetworkClient.connectLocal", () => {
  it("offers the in-tab room as the only room", async () => {
    const { net } = setup();
    expect((await net.getRooms()).map((r) => r.id)).toEqual([LOCAL_ROOM_ID]);
  });

  it("joins the in-tab room and receives the full sync as the local player", async () => {
    const { room, net } = setup();
    const state = vi.fn();
    net.on(GAME_EVENTS.GAME.STATE, state);

    net.join("Solo", LOCAL_ROOM_ID);
    // The room answered synchronously; the client sees it one microtask later.
    expect(room.players.has(LOCAL_PLAYER_ID)).toBe(true);
    expect(state).not.toHaveBeenCalled();
    await flush();

    expect(state).toHaveBeenCalledTimes(1);
    expect(state.mock.calls[0][0].selfId).toBe(LOCAL_PLAYER_ID);
    expect(net.selfId).toBe(LOCAL_PLAYER_ID);
    expect(net.selfTeam).toBe("blue");
    expect(net.isConnected).toBe(true);
  });

  it("stamps intents from the room's clock, not wall time", () => {
    const { room, net, clock } = setup();
    net.join("Solo", LOCAL_ROOM_ID);
    clock.pause();
    net.send(GAME_EVENTS.PLAYER.POSITION, {
      position: { x: 1, y: 0, z: 1 },
      rotation: 0,
    });
    // The room keeps reports strictly increasing, so allow its nudge; what
    // matters is that the stamp is on the room clock, not on Date.now().
    const positionAt = room.players.get(LOCAL_PLAYER_ID)?.positionAt ?? 0;
    expect(positionAt).toBeGreaterThanOrEqual(50_000);
    expect(positionAt).toBeLessThan(50_100);
  });

  it("receives the snapshot stream from the room's ticks", async () => {
    const { room, net } = setup();
    const snapshots = vi.fn();
    net.on(GAME_EVENTS.WORLD.SNAPSHOT, snapshots);
    net.join("Solo", LOCAL_ROOM_ID);
    room.tick(0.05, 50_050);
    room.tick(0.05, 50_100);
    await flush();
    expect(snapshots).toHaveBeenCalledTimes(2);
    expect(snapshots.mock.calls[1][0].serverTime).toBe(50_100);
  });

  it("leaves the room like a lobby quit and answers the leaderboard locally", async () => {
    const { room, net } = setup();
    net.join("Solo", LOCAL_ROOM_ID);
    expect(Object.keys((await net.getLeaderboard()).players)).toEqual([
      LOCAL_PLAYER_ID,
    ]);

    net.leave();
    expect(room.players.has(LOCAL_PLAYER_ID)).toBe(false);
    expect(Object.keys((await net.getLeaderboard()).players)).toEqual([]);
  });

  it("supports unsubscribing from room events", async () => {
    const { room, net } = setup();
    const snapshots = vi.fn();
    const off = net.on(GAME_EVENTS.WORLD.SNAPSHOT, snapshots);
    net.join("Solo", LOCAL_ROOM_ID);
    room.tick(0.05, 50_050);
    await flush();
    off();
    room.tick(0.05, 50_100);
    await flush();
    expect(snapshots).toHaveBeenCalledTimes(1);
  });
});
