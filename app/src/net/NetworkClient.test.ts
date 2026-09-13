import { describe, expect, it, vi } from "vitest";
import { GAME_EVENTS } from "@threejs-shooter/shared";
import { NetworkClient } from "./NetworkClient";
import { FakeSocket } from "./FakeSocket";

const setup = () => {
  const socket = new FakeSocket();
  const net = new NetworkClient(socket, "http://test");
  return { socket, net };
};

describe("NetworkClient", () => {
  it("stamps outgoing events with a timestamp", () => {
    const { socket, net } = setup();
    net.send(GAME_EVENTS.PLAYER.POSITION, {
      position: { x: 1, y: 2, z: 3 },
      rotation: 0.5,
    });

    const [[payload]] = socket.emittedOf(GAME_EVENTS.PLAYER.POSITION);
    expect(payload).toMatchObject({ position: { x: 1, y: 2, z: 3 } });
    expect(typeof (payload as { timestamp: number }).timestamp).toBe("number");
  });

  it("sends chat messages through the shared event contract", () => {
    const { socket, net } = setup();
    net.send(GAME_EVENTS.CHAT.MESSAGE, { text: "hello" });

    const [[payload]] = socket.emittedOf(GAME_EVENTS.CHAT.MESSAGE);
    expect(payload).toMatchObject({ text: "hello" });
    expect(typeof (payload as { timestamp: number }).timestamp).toBe("number");
  });

  it("delivers server events to typed handlers and supports unsubscribe", () => {
    const { socket, net } = setup();
    const handler = vi.fn();
    const off = net.on(GAME_EVENTS.USER.JOINED, handler);

    const payload = {
      id: "a",
      userId: "a",
      name: "Alice",
      team: "blue" as const,
      position: { x: 0, y: 0, z: 0 },
      rotation: 0,
      timestamp: 1,
    };
    socket.receive(GAME_EVENTS.USER.JOINED, payload);
    expect(handler).toHaveBeenCalledWith(payload);

    off();
    socket.receive(GAME_EVENTS.USER.JOINED, payload);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("delivers canonical chat messages to subscribers", () => {
    const { socket, net } = setup();
    const handler = vi.fn();
    net.on(GAME_EVENTS.CHAT.MESSAGE, handler);
    const payload = {
      messageId: "alice-1",
      senderId: "alice",
      senderName: "Alice",
      text: "Hello",
      serverTime: 1,
    };

    socket.receive(GAME_EVENTS.CHAT.MESSAGE, payload);

    expect(handler).toHaveBeenCalledWith(payload);
  });

  it("re-joins by name after a reconnect; the server picks the spawn", () => {
    const { socket, net } = setup();
    socket.connect();
    net.join("Alice", "deathmatch");
    expect(socket.emittedOf(GAME_EVENTS.USER.JOINED)).toHaveLength(1);

    socket.disconnect();
    socket.connect();

    const joins = socket.emittedOf(GAME_EVENTS.USER.JOINED);
    expect(joins).toHaveLength(2);
    expect(joins[1][0]).toMatchObject({ name: "Alice", roomId: "deathmatch" });
    expect(joins[1][0]).not.toHaveProperty("position");
  });

  it("learns its own id and team from game:state", () => {
    const { socket, net } = setup();
    expect(net.selfTeam).toBeNull();
    socket.receive(GAME_EVENTS.GAME.STATE, {
      selfId: "me",
      players: [
        { id: "other", userId: "other", name: "O", team: "blue", bot: false, status: "alive", hp: 100, rotation: 0, positionAt: 0 },
        { id: "me", userId: "me", name: "Me", team: "red", bot: false, status: "alive", hp: 100, rotation: 0, positionAt: 0 },
      ],
      crates: [],
      pickups: [],
      match: {
        mode: "deathmatch",
        phase: "warmup",
        phaseEndsAt: null,
        teamScores: { blue: 0, red: 0 },
        objectiveScores: { blue: 0, red: 0 },
        result: null,
      },
    });
    expect(net.selfId).toBe("me");
    expect(net.selfTeam).toBe("red");
  });

  it("stops re-joining once the server has refused the join", () => {
    const { socket, net } = setup();
    socket.connect();
    net.join("Alice", "deathmatch");
    socket.receive(GAME_EVENTS.USER.JOIN_REJECTED, { reason: "room-full" });

    socket.disconnect();
    socket.connect();
    expect(socket.emittedOf(GAME_EVENTS.USER.JOINED)).toHaveLength(1);
  });

  it("stops re-joining once the player has left for the lobby", () => {
    const { socket, net } = setup();
    socket.connect();
    net.join("Alice", "deathmatch");

    net.leave();
    expect(socket.emittedOf(GAME_EVENTS.USER.LEAVE)).toHaveLength(1);

    socket.disconnect();
    socket.connect();
    expect(socket.emittedOf(GAME_EVENTS.USER.JOINED)).toHaveLength(1);
  });

  it("says nothing when leaving without having joined", () => {
    const { socket, net } = setup();
    socket.connect();

    net.leave();

    expect(socket.emittedOf(GAME_EVENTS.USER.LEAVE)).toHaveLength(0);
  });

  it("does not join on connect before the player has started the game", () => {
    const { socket } = setup();
    socket.connect();
    expect(socket.emittedOf(GAME_EVENTS.USER.JOINED)).toHaveLength(0);
  });

  it("fetches the board of the room it joined, from the normalized server URL", async () => {
    const socket = new FakeSocket();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        players: {},
        teams: { blue: 0, red: 0 },
        match: {
          mode: "deathmatch",
          phase: "warmup",
          phaseEndsAt: null,
          teamScores: { blue: 0, red: 0 },
          objectiveScores: { blue: 0, red: 0 },
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const net = new NetworkClient(socket, "https://bang-bang-api.dapps.be///");
      // Before any join there is no room to ask about.
      await net.getLeaderboard();
      expect(fetchMock).not.toHaveBeenCalled();

      net.join("Alice", "money run");
      await net.getLeaderboard();
      expect(fetchMock).toHaveBeenCalledWith(
        "https://bang-bang-api.dapps.be/leaderboard/money%20run",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("lists the server's rooms over HTTP without needing a socket", async () => {
    const rooms = [
      { id: "deathmatch", name: "Deathmatch", mode: "deathmatch", players: { blue: 1, red: 0 }, teamSize: 5, phase: "warmup" },
    ];
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ rooms }) });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const net = new NetworkClient(null, "http://test/");
      expect(await net.fetchRemoteRooms()).toEqual(rooms);
      expect(fetchMock).toHaveBeenCalledWith("http://test/rooms");
      // Detached, the backend has no rooms to offer.
      expect(await net.getRooms()).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
