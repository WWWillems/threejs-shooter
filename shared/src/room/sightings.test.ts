import { beforeEach, describe, expect, it } from "vitest";
import { GAME_EVENTS, aabbFromCenterSize, vec3, type MapLayout, type MatchRules, type Team, type Vec3 } from "@threejs-shooter/shared";
import { GameRoom } from "./GameRoom";
import { MemoryClient, MemoryTransport } from "./memoryTransport";

const DT = 1 / 20, ROOM = "test-room";
const RULES: MatchRules = { mode: "deathmatch", scoreLimit: 1_000, roundMs: 3_600_000, roundEndMs: 2_000, countdownMs: 0 };

/** Two halves of a yard with a wall between them (z = 0) that is open at x = 20 and beyond. */
const map: MapLayout = {
  seed: 1,
  walls: [{ id: "wall", box: aabbFromCenterSize(vec3(-20, 1.5, 0), vec3(80, 3, .4)) }],
  shop: { id: "shop", position: vec3(0, 0, -300), size: vec3(10, 5, 8) },
  buildings: [], cars: [], streetLights: [], crates: [], cones: [], trees: [], bushes: [], props: [],
  spawnPoints: [
    { position: vec3(0, 1, 10), team: "blue" }, { position: vec3(3, 1, 10), team: "blue" },
    { position: vec3(0, 1, -10), team: "red" }, { position: vec3(3, 1, -10), team: "red" },
  ],
};

describe("what each player is told", () => {
  let transport: MemoryTransport, room: GameRoom, now: number;
  const clients = new Map<string, MemoryClient>();
  const tick = (times = 1) => { for (let i = 0; i < times; i++) { now += DT * 1000; room.tick(DT, now); } };
  const join = (id: string) => {
    const client = new MemoryClient(id, room, transport, () => now).connect();
    clients.set(id, client);
    client.send(GAME_EVENTS.USER.JOINED, { name: id, roomId: ROOM });
  };
  /** Put someone somewhere, whatever the rules on movement say. */
  const put = (id: string, position: Vec3) => { room.players.get(id)!.position = { ...position }; };
  const latest = (id: string) => transport.received(id, GAME_EVENTS.WORLD.SNAPSHOT).slice(-1)[0].payload;
  const told = (viewer: string, about: string) => latest(viewer).players.find(({ id }) => id === about)!;
  const team = (id: string): Team => room.players.get(id)!.team;

  beforeEach(() => {
    transport = new MemoryTransport();
    now = 10_000;
    room = new GameRoom(transport, { clock: () => now, seed: 1, map, matchRules: RULES });
    ["ann", "rob", "bea", "ray"].forEach(join);
    tick(2);
    expect([team("ann"), team("bea"), team("rob"), team("ray")]).toEqual(["blue", "blue", "red", "red"]);
  });

  it("keeps the whereabouts of an enemy behind a wall to itself", () => {
    put("ann", vec3(0, 1, 10));
    put("rob", vec3(0, 1, -10));
    tick();
    const rob = told("ann", "rob");
    expect(rob).toMatchObject({ name: "rob", team: "red", status: "alive", hp: 100, rotation: 0, positionAt: 0 });
    expect(rob.position).toBeUndefined();
    expect(rob.pose).toBeUndefined();
    expect(told("rob", "ann").position).toBeUndefined();
  });

  it("always says where teammates and the player themselves are", () => {
    put("ann", vec3(0, 1, 10));
    put("bea", vec3(5, 1, -12));
    tick();
    expect(told("ann", "bea").position).toEqual(vec3(5, 1, -12));
    expect(told("ann", "ann").position).toEqual(vec3(0, 1, 10));
  });

  it("shows an enemy in the open, and already when they are about to step out", () => {
    put("ann", vec3(22, 1, 10));
    put("rob", vec3(22, 1, -10));
    tick();
    expect(told("ann", "rob").position).toEqual(vec3(22, 1, -10));

    put("ann", vec3(18.5, 1, 10));
    put("rob", vec3(18.5, 1, -10));
    tick();
    expect(told("ann", "rob").position).toBeDefined();
    expect(latest("bea").spotted).toEqual([]); // not seen yet, though
  });

  it("tells a team which enemies its living members see", () => {
    put("ann", vec3(0, 1, 10));
    put("bea", vec3(25, 1, 10));
    put("rob", vec3(25, 1, -10));
    put("ray", vec3(-10, 1, -10));
    tick();
    expect(latest("ann").spotted).toEqual([{ id: "rob", x: 25, z: -10 }]);
    expect(told("ann", "rob").position).toBeUndefined();
    expect(latest("ray").spotted).toEqual([{ id: "bea", x: 25, z: 10 }]);

    room.players.get("bea")!.status = "dead";
    tick();
    expect(latest("ann").spotted).toEqual([]);
  });

  it("shows a whole team whoever sets off their alarm, wall or no wall, until it is over", () => {
    room = new GameRoom(transport, { clock: () => now, seed: 1, matchRules: RULES, map: { ...map, props: [
      { id: "alarm", type: "alarm-zone", position: vec3(-20, 0, -10), rotation: 0, scale: 1, team: "blue" },
    ] } });
    ["ann", "rob", "bea", "ray"].forEach(join);
    tick(2);
    put("ann", vec3(0, 1, 10));
    put("bea", vec3(-20, 1, 10));
    put("ray", vec3(0, 1, -10));
    put("rob", vec3(-20, 1, -15));
    tick();
    expect(latest("ann").spotted ?? []).toEqual([]);
    put("rob", vec3(-20, 1, -12));
    tick();
    for (const viewer of ["ann", "bea"]) expect(latest(viewer).spotted).toEqual([{ id: "rob", x: -20, z: -12 }]);
    expect(latest("ray").spotted ?? []).toEqual([]);
    // On the minimap; not where to aim through the wall.
    expect(told("ann", "rob").position).toBeUndefined();
    put("rob", vec3(-10, 1, -15));
    tick(80);
    expect(latest("ann").spotted).toEqual([{ id: "rob", x: -10, z: -15 }]);
    tick(25);
    expect(latest("ann").spotted ?? []).toEqual([]);
  });

  it("lets an unseen enemy be heard, roughly and only nearby", () => {
    put("ann", vec3(0, 1, 6));
    put("bea", vec3(0, 1, 60));
    put("rob", vec3(0, 1, -6));
    put("ray", vec3(-40, 1, -40));
    tick();
    const heard: { x: number; z: number; loudness: number }[] = [];
    for (let i = 1; i <= 20; i++) {
      put("rob", vec3(i * .3, 1, -6));
      tick();
      heard.push(...latest("ann").footsteps ?? []);
      expect(latest("bea").footsteps).toBeUndefined();
      expect(latest("ray").footsteps).toBeUndefined(); // a teammate: seen, so animated and heard by the client
    }
    expect(heard).toHaveLength(4); // 6 m at a walk
    for (const step of heard) expect(Object.values(step).slice(0, 2).every(Number.isInteger)).toBe(true);
  });

  it("does not turn someone appearing elsewhere into a footstep", () => {
    put("ann", vec3(0, 1, 6));
    put("rob", vec3(0, 1, -6));
    tick();
    put("rob", vec3(8, 1, -6));
    tick();
    expect(latest("ann").footsteps).toBeUndefined();
  });

  it("does not give away where someone joins or comes back", () => {
    put("ann", vec3(-20, 1, 10));
    put("bea", vec3(-20, 1, 12));
    transport.clear();
    join("abe");
    join("rex");
    const joined = (to: string, id: string) =>
      transport.received(to, GAME_EVENTS.USER.JOINED).find(({ payload }) => payload.id === id)!.payload;
    const [mate, enemy] = team("rex") === "red" ? ["abe", "rex"] : ["rex", "abe"];
    expect(joined("ann", mate).position).toBeDefined();
    expect(joined("ann", enemy).position).toBeUndefined();
    expect(joined("ann", enemy).name).toBe(enemy);

    const state = transport.received(enemy, GAME_EVENTS.GAME.STATE)[0].payload;
    expect(state.players.find(({ id }) => id === "ann")!.position).toBeUndefined();
    expect(state.players.find(({ id }) => id === enemy)!.position).toBeDefined();
  });

  it("sends nothing to people who are only looking at the lobby", () => {
    new MemoryClient("visitor", room, transport, () => now).connect();
    tick();
    expect(transport.received("visitor", GAME_EVENTS.WORLD.SNAPSHOT)).toEqual([]);
  });
});
