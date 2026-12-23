import { beforeEach, describe, expect, it } from "vitest";
import {
  BANK_SCORE,
  BANK_ZONE_RADIUS,
  GAME_EVENTS,
  MONEY_BAG_LIFETIME,
  MONEY_SPAWN_INTERVAL,
  WEAPONS,
  generateMap,
  vec3,
  type MapLayout,
  type MatchRules,
  type MoneyRunLayout,
} from "@threejs-shooter/shared";
import { GameRoom } from "./GameRoom";
import { MemoryClient, MemoryTransport } from "./memoryTransport";

const DT = 1 / 20;

const RULES: MatchRules = {
  mode: "money-run",
  scoreLimit: null,
  roundMs: 10 * 60_000,
  roundEndMs: 2_000,
  countdownMs: 0,
};

/** Authored places on open ground: one spawn on the origin, banks far to either side. */
const LAYOUT: MoneyRunLayout = {
  spawns: [{ id: "mid", position: vec3(0, 0.5, 0) }],
  bankZones: {
    blue: { team: "blue", position: vec3(-20, 0.5, 0), radius: BANK_ZONE_RADIUS },
    red: { team: "red", position: vec3(20, 0.5, 0), radius: BANK_ZONE_RADIUS },
  },
};

/** The seeded arena emptied of everything that could block a shot or a walk. */
function openMap(moneyRun: MoneyRunLayout | undefined = LAYOUT): MapLayout {
  const map = generateMap(1);
  return {
    ...map,
    props: [],
    cars: [],
    crates: [],
    streetLights: [],
    trees: [],
    bushes: [],
    cones: [],
    buildings: [],
    shop: { ...map.shop, position: vec3(100, 0, 100) },
    moneyRun,
  };
}

describe("GameRoom in Money Run", () => {
  let transport: MemoryTransport;
  let room: GameRoom;
  let now: number;
  let alice: MemoryClient;
  let bob: MemoryClient;

  const runTicks = (n: number) => {
    for (let i = 0; i < n; i++) {
      now += DT * 1000;
      room.tick(DT, now);
    }
  };
  const seconds = (s: number) => runTicks(Math.round(s / DT));
  const moveTo = (who: MemoryClient, x: number, z: number) =>
    who.send(GAME_EVENTS.PLAYER.POSITION, { position: vec3(x, 1, z), rotation: 0 });

  /** Wait for the first bag and return its id (it lands on the only spawn, the origin). */
  const firstBag = (): string => {
    seconds(MONEY_SPAWN_INTERVAL + 1); // float dt accumulates; the beat may land a tick late
    const [spawned] = alice.received(GAME_EVENTS.MONEY.SPAWNED);
    expect(spawned).toBeDefined();
    return spawned.payload.bag.id;
  };

  /** `who` walks onto the origin and picks up `bagId`. */
  const pickUp = (who: MemoryClient, bagId: string) => {
    moveTo(who, 0, 0);
    who.send(GAME_EVENTS.MONEY.CLAIM, { bagId });
    expect(room.money!.carriedBy(who.id)?.id).toBe(bagId);
  };

  /** Alice, at the origin, shoots whoever stands 10 units down -Z until they die. */
  const aliceKillsDownRange = () => {
    moveTo(alice, 0, 0);
    for (let shot = 0; shot < 2; shot++) {
      now += WEAPONS.precision.fireRate * 1000;
      alice.send(GAME_EVENTS.WEAPON.SHOOT, {
        weaponType: "precision",
        action: "shoot",
        data: { position: vec3(0, 1, -0.6), direction: vec3(0, 0, -1) },
      });
      runTicks(5);
    }
    expect(room.players.get("bob")!.status).toBe("dead");
  };

  beforeEach(() => {
    transport = new MemoryTransport();
    now = 10_000;
    room = new GameRoom(transport, { clock: () => now, seed: 1, map: openMap(), matchRules: RULES });
    alice = new MemoryClient("alice", room, transport, () => now).connect();
    bob = new MemoryClient("bob", room, transport, () => now).connect();
    alice.send(GAME_EVENTS.USER.JOINED, { name: "Alice", roomId: "money" });
    bob.send(GAME_EVENTS.USER.JOINED, { name: "Bob", roomId: "money" });
    runTicks(2);
    expect(room.match.phase).toBe("active");
    expect(room.players.get("alice")!.team).toBe("blue");
    expect(room.players.get("bob")!.team).toBe("red");
    transport.clear();
  });

  it("a deathmatch room has no money world and says nothing about money", () => {
    const dm = new GameRoom(new MemoryTransport(), { map: openMap(), mode: "deathmatch" });
    expect(dm.money).toBeNull();
    const t = new MemoryTransport();
    const dmRoom = new GameRoom(t, { map: openMap(), mode: "deathmatch" });
    const c = new MemoryClient("c", dmRoom, t).connect();
    c.send(GAME_EVENTS.USER.JOINED, { name: "C", roomId: "dm" });
    dmRoom.tick(DT);
    expect(c.received(GAME_EVENTS.GAME.STATE)[0].payload.money).toBeUndefined();
    expect(c.received(GAME_EVENTS.WORLD.SNAPSHOT)[0].payload.money).toBeUndefined();
  });

  it("uses the level's authored layout, or derives one when the level has none", () => {
    expect(room.money!.layout).toEqual(LAYOUT);
    const derived = new GameRoom(new MemoryTransport(), { map: openMap(undefined), mode: "money-run" });
    expect(derived.money!.layout.spawns.length).toBeGreaterThan(0);
    expect(derived.money!.layout.bankZones.blue.team).toBe("blue");
  });

  it("tells a joiner the layout and the bags in play, and every snapshot carries the bags", () => {
    const bagId = firstBag();
    const late = new MemoryClient("late", room, transport, () => now).connect();
    late.send(GAME_EVENTS.USER.JOINED, { name: "Late", roomId: "money" });
    const [state] = late.received(GAME_EVENTS.GAME.STATE);
    expect(state.payload.money).toEqual({
      layout: LAYOUT,
      bags: [{ id: bagId, value: expect.any(Number), state: { kind: "loose", position: vec3(0, 0.5, 0), expiresAt: null } }],
    });
    expect(state.payload.match.objectiveScores).toEqual({ blue: 0, red: 0 });

    transport.clear();
    runTicks(1);
    const [snapshot] = alice.received(GAME_EVENTS.WORLD.SNAPSHOT);
    expect(snapshot.payload.money).toEqual(state.payload.money!.bags);
  });

  it("claim within reach takes the bag; out of reach or between rounds it does not", () => {
    const bagId = firstBag();
    transport.clear();

    moveTo(bob, 5, 0);
    bob.send(GAME_EVENTS.MONEY.CLAIM, { bagId });
    expect(room.money!.carriedBy("bob")).toBeUndefined();
    expect(alice.received(GAME_EVENTS.MONEY.TAKEN)).toHaveLength(0);

    pickUp(bob, bagId);
    const [taken] = alice.received(GAME_EVENTS.MONEY.TAKEN);
    expect(taken.payload).toEqual({ bagId, playerId: "bob", value: expect.any(Number) });
    runTicks(1);
    const [snapshot] = alice.received(GAME_EVENTS.WORLD.SNAPSHOT);
    expect(snapshot.payload.money).toEqual([{ id: bagId, value: taken.payload.value, state: { kind: "carried", carrierId: "bob" } }]);
  });

  it("banks when the carrier walks into their own zone: objective score, leaderboard and broadcast", () => {
    const bagId = firstBag();
    pickUp(bob, bagId);
    transport.clear();

    moveTo(bob, LAYOUT.bankZones.blue.position.x, 0); // the enemy bank does nothing
    runTicks(1);
    expect(alice.received(GAME_EVENTS.MONEY.BANKED)).toHaveLength(0);

    moveTo(bob, LAYOUT.bankZones.red.position.x + 1, 0);
    runTicks(1);
    const [banked] = alice.received(GAME_EVENTS.MONEY.BANKED);
    const value = banked.payload.value;
    expect(banked.payload).toEqual({ bagId, playerId: "bob", team: "red", value, banked: { blue: 0, red: value } });
    expect(room.leaderBoard.bob).toMatchObject({ banked: value, score: BANK_SCORE, kills: 0 });
    expect(room.leaderBoard.alice.banked).toBe(0);

    const snapshots = alice.received(GAME_EVENTS.WORLD.SNAPSHOT);
    const last = snapshots[snapshots.length - 1].payload;
    expect(last.match.objectiveScores).toEqual({ blue: 0, red: value });
    expect(last.match.teamScores).toEqual({ blue: 0, red: 0 });
    expect(last.money).toEqual([]);
    expect(room.leaderboardResponse().match.objectiveScores).toEqual({ blue: 0, red: value });
  });

  it("a carrier who dies drops the bag where they fell, and it expires if nobody takes it", () => {
    const bagId = firstBag();
    pickUp(bob, bagId);
    moveTo(bob, 0, -10);
    transport.clear();

    aliceKillsDownRange();

    const [dropped] = alice.received(GAME_EVENTS.MONEY.DROPPED);
    expect(dropped.payload).toEqual({ bagId, playerId: "bob", position: vec3(0, 0.5, -10), reason: "death" });
    expect(room.money!.carriedBy("bob")).toBeUndefined();

    transport.clear();
    seconds(MONEY_BAG_LIFETIME + 1);
    expect(alice.received(GAME_EVENTS.MONEY.EXPIRED).map((m) => m.payload)).toEqual([{ bagId }]);
    expect(room.money!.bags.has(bagId)).toBe(false);
  });

  it("the enemy can take a dropped bag and bank it for their side", () => {
    const bagId = firstBag();
    pickUp(bob, bagId);
    moveTo(bob, 0, -10);
    aliceKillsDownRange();
    transport.clear();

    moveTo(alice, 0, -10);
    alice.send(GAME_EVENTS.MONEY.CLAIM, { bagId });
    expect(room.money!.carriedBy("alice")?.id).toBe(bagId);
    moveTo(alice, LAYOUT.bankZones.blue.position.x, 0);
    runTicks(1);
    const [banked] = bob.received(GAME_EVENTS.MONEY.BANKED);
    expect(banked.payload).toMatchObject({ playerId: "alice", team: "blue" });
    expect(room.money!.banked.blue).toBe(banked.payload.value);
  });

  it("money:drop puts the bag down on request; leaving the room drops it too", () => {
    const bagId = firstBag();
    pickUp(bob, bagId);
    moveTo(bob, 3, 4);
    transport.clear();

    bob.send(GAME_EVENTS.MONEY.DROP, {});
    const [dropped] = alice.received(GAME_EVENTS.MONEY.DROPPED);
    expect(dropped.payload).toEqual({ bagId, playerId: "bob", position: vec3(3, 0.5, 4), reason: "drop" });
    // Empty-handed drop is a no-op.
    bob.send(GAME_EVENTS.MONEY.DROP, {});
    expect(alice.received(GAME_EVENTS.MONEY.DROPPED)).toHaveLength(1);

    // Bob picks it back up where it fell, then quits: it drops again.
    bob.send(GAME_EVENTS.MONEY.CLAIM, { bagId });
    expect(room.money!.carriedBy("bob")?.id).toBe(bagId);
    moveTo(bob, -2, 6);
    transport.clear();
    bob.send(GAME_EVENTS.USER.LEAVE, {});
    const [onLeave] = alice.received(GAME_EVENTS.MONEY.DROPPED);
    expect(onLeave.payload).toEqual({ bagId, playerId: "bob", position: vec3(-2, 0.5, 6), reason: "leave" });
  });

  it("decides the round on banked money, kills only breaking ties, and a new round starts clean", () => {
    const bagId = firstBag();
    pickUp(bob, bagId);
    moveTo(bob, LAYOUT.bankZones.red.position.x, 0);
    runTicks(1);
    const red = room.money!.banked.red;
    expect(red).toBeGreaterThan(0);
    // Alice out-kills Bob but banks nothing.
    bob.send(GAME_EVENTS.PLAYER.RESPAWN, {});
    moveTo(bob, 0, -10);
    aliceKillsDownRange();
    expect(room.teamScores.blue).toBe(1);
    transport.clear();

    now = room.match.phaseEndsAt! - 1;
    runTicks(2);
    expect(room.match.phase).toBe("round-end");
    const [phase] = alice.received(GAME_EVENTS.MATCH.PHASE);
    expect(phase.payload.result).toMatchObject({
      winner: "red",
      objectiveScores: { blue: 0, red },
      teamScores: { blue: 1, red: 0 },
    });
    expect(phase.payload.result!.leaderboard.find((r) => r.id === "bob")).toMatchObject({ banked: red });

    transport.clear();
    seconds(RULES.roundEndMs / 1000 + 0.1);
    runTicks(2);
    expect(room.match.phase).toBe("active");
    expect(room.money!.banked).toEqual({ blue: 0, red: 0 });
    expect(room.money!.bags.size).toBe(0);
    expect(room.leaderBoard.bob.banked).toBe(0);
    const [state] = alice.received(GAME_EVENTS.GAME.STATE);
    expect(state.payload.money).toEqual({ layout: LAYOUT, bags: [] });
    expect(state.payload.match.objectiveScores).toEqual({ blue: 0, red: 0 });
  });
});
