import { describe, expect, it } from "vitest";
import {
  BANK_ZONE_RADIUS,
  MONEY_BAG_LIFETIME,
  MONEY_BAG_REACH,
  MONEY_BAG_VALUES,
  MONEY_LATE_ROUND_MS,
  MONEY_SPAWN_INTERVAL,
  MoneyRun,
  deriveMoneyRunLayout,
  isLateRound,
  rollBagValue,
  type MoneyPlayer,
  type MoneyRunLayout,
} from "./moneyRun";
import { generateMap } from "./mapLayout";
import { NavGrid } from "./navGrid";
import { Rng } from "./rng";
import { spawnPointsFor } from "./spawnPoints";
import { vec3 } from "./vec3";

const layout: MoneyRunLayout = {
  spawns: [
    { id: "s0", position: vec3(0, 0.5, 0) },
    { id: "s1", position: vec3(10, 0.5, 0) },
  ],
  bankZones: {
    blue: { team: "blue", position: vec3(-30, 0.5, 0), radius: BANK_ZONE_RADIUS },
    red: { team: "red", position: vec3(30, 0.5, 0), radius: BANK_ZONE_RADIUS },
  },
};

const player = (id: string, team: "blue" | "red", x: number, z = 0, alive = true): MoneyPlayer => ({
  id,
  team,
  alive,
  position: vec3(x, 1, z),
});

const idle = { active: true, roundEndsAt: null as number | null, players: [] as MoneyPlayer[] };

describe("rollBagValue", () => {
  it("rolls only the configured values and doubles them late in the round", () => {
    const values = new Set(MONEY_BAG_VALUES.map((v) => v.value));
    const rng = new Rng(7);
    for (let i = 0; i < 200; i++) {
      expect(values.has(rollBagValue(rng, false))).toBe(true);
      expect(values.has(rollBagValue(rng, true) / 2)).toBe(true);
    }
  });

  it("is late-round only inside the final stretch of an active round", () => {
    expect(isLateRound(0, null)).toBe(false);
    expect(isLateRound(0, MONEY_LATE_ROUND_MS + 1)).toBe(false);
    expect(isLateRound(0, MONEY_LATE_ROUND_MS)).toBe(true);
  });
});

describe("deriveMoneyRunLayout", () => {
  it("banks each team near its own spawns and puts bags on walkable ground between them", () => {
    const map = generateMap(3);
    const nav = NavGrid.forMap(map);
    const derived = deriveMoneyRunLayout(map, nav);

    for (const team of ["blue", "red"] as const) {
      const zone = derived.bankZones[team];
      const own = spawnPointsFor(team, map.spawnPoints).map((p) => p.position);
      const nearestOwn = Math.min(...own.map((p) => Math.hypot(p.x - zone.position.x, p.z - zone.position.z)));
      expect(zone.team).toBe(team);
      expect(nearestOwn).toBeLessThan(20);
      expect(nav.isWalkable(zone.position)).toBe(true);
    }

    expect(derived.spawns.length).toBeGreaterThan(0);
    const ids = new Set(derived.spawns.map((s) => s.id));
    expect(ids.size).toBe(derived.spawns.length);
    for (const spawn of derived.spawns) {
      expect(nav.isWalkable(spawn.position)).toBe(true);
      expect(nav.findPath(derived.bankZones.blue.position, spawn.position)).toBeTruthy();
      expect(nav.findPath(derived.bankZones.red.position, spawn.position)).toBeTruthy();
    }
  });

  it("is deterministic for a map", () => {
    const map = generateMap(11);
    const nav = NavGrid.forMap(map);
    expect(deriveMoneyRunLayout(map, nav)).toEqual(deriveMoneyRunLayout(map, nav));
  });
});

describe("MoneyRun", () => {
  const fresh = () => new MoneyRun(layout, new Rng(1));
  /** Tick `run` forward `seconds` in whole-second steps. Returns everything it reported. */
  const advance = (run: MoneyRun, seconds: number, ctx = idle, from = 0) => {
    const events = [];
    for (let s = 1; s <= seconds; s++) {
      events.push(...run.tick(1, { ...ctx, now: from + s * 1000 }));
    }
    return events;
  };

  it("spawns a bag every interval while active, and none when not", () => {
    const run = fresh();
    expect(advance(run, MONEY_SPAWN_INTERVAL - 1)).toEqual([]);
    const [spawned] = advance(run, 1, idle, (MONEY_SPAWN_INTERVAL - 1) * 1000);
    expect(spawned).toMatchObject({ type: "spawned", bag: { state: { kind: "loose", expiresAt: null } } });
    expect(run.bags.size).toBe(1);

    const paused = fresh();
    expect(advance(paused, MONEY_SPAWN_INTERVAL * 3, { ...idle, active: false })).toEqual([]);
  });

  it("skips a beat when every spawn still holds an untouched bag", () => {
    const run = fresh();
    const events = advance(run, MONEY_SPAWN_INTERVAL * 4);
    expect(events.filter((e) => e.type === "spawned")).toHaveLength(layout.spawns.length);
    expect(run.bags.size).toBe(layout.spawns.length);
    // Untouched bags never expire.
    expect([...run.bags.values()].every((b) => b.state.kind === "loose" && b.state.expiresAt === null)).toBe(true);
  });

  it("grants a claim only to a live, empty-handed player within reach of a loose bag", () => {
    const run = fresh();
    advance(run, MONEY_SPAWN_INTERVAL);
    const bag = [...run.bags.values()][0];
    const at = bag.state.kind === "loose" ? bag.state.position : vec3(0, 0, 0);

    expect(run.claim(player("far", "blue", at.x + MONEY_BAG_REACH + 0.1, at.z), bag.id)).toBeNull();
    expect(run.claim(player("dead", "blue", at.x, at.z, false), bag.id)).toBeNull();
    expect(run.claim(player("alice", "blue", at.x, at.z), "no-such-bag")).toBeNull();

    const taken = run.claim(player("alice", "blue", at.x, at.z), bag.id);
    expect(taken).toEqual({ type: "taken", bagId: bag.id, playerId: "alice", value: bag.value });
    expect(run.carriedBy("alice")?.id).toBe(bag.id);
    // Already carried: nobody else gets it, and alice cannot take a second one.
    expect(run.claim(player("bob", "red", at.x, at.z), bag.id)).toBeNull();
    advance(run, MONEY_SPAWN_INTERVAL);
    const other = [...run.bags.values()].find((b) => b.id !== bag.id)!;
    const otherAt = other.state.kind === "loose" ? other.state.position : at;
    expect(run.claim(player("alice", "blue", otherAt.x, otherAt.z), other.id)).toBeNull();
  });

  it("banks a carried bag when the carrier stands in their own zone, not the enemy's", () => {
    const run = fresh();
    advance(run, MONEY_SPAWN_INTERVAL);
    const bag = [...run.bags.values()][0];
    const at = bag.state.kind === "loose" ? bag.state.position : vec3(0, 0, 0);
    run.claim(player("alice", "blue", at.x, at.z), bag.id);

    const wrongZone = run.tick(1, { ...idle, now: 1, players: [player("alice", "blue", layout.bankZones.red.position.x)] });
    expect(wrongZone).toEqual([]);

    const events = run.tick(1, { ...idle, now: 2, players: [player("alice", "blue", layout.bankZones.blue.position.x)] });
    expect(events).toEqual([
      {
        type: "banked",
        bagId: bag.id,
        playerId: "alice",
        team: "blue",
        value: bag.value,
        banked: { blue: bag.value, red: 0 },
      },
    ]);
    expect(run.banked).toEqual({ blue: bag.value, red: 0 });
    expect(run.bags.has(bag.id)).toBe(false);
    expect(run.carriedBy("alice")).toBeUndefined();
  });

  it("does not bank between rounds", () => {
    const run = fresh();
    advance(run, MONEY_SPAWN_INTERVAL);
    const bag = [...run.bags.values()][0];
    const at = bag.state.kind === "loose" ? bag.state.position : vec3(0, 0, 0);
    run.claim(player("alice", "blue", at.x, at.z), bag.id);
    const events = run.tick(1, {
      now: 1,
      active: false,
      roundEndsAt: null,
      players: [player("alice", "blue", layout.bankZones.blue.position.x)],
    });
    expect(events).toEqual([]);
    expect(run.carriedBy("alice")?.id).toBe(bag.id);
  });

  it("a dropped bag rests where it fell and vanishes after its lifetime", () => {
    const run = fresh();
    advance(run, MONEY_SPAWN_INTERVAL);
    const bag = [...run.bags.values()][0];
    const at = bag.state.kind === "loose" ? bag.state.position : vec3(0, 0, 0);
    run.claim(player("alice", "blue", at.x, at.z), bag.id);

    expect(run.drop("nobody", vec3(1, 1, 1), 0, "drop")).toBeNull();
    const dropped = run.drop("alice", vec3(4, 1.7, -2), 100_000, "death");
    expect(dropped).toEqual({
      type: "dropped",
      bagId: bag.id,
      playerId: "alice",
      position: vec3(4, 0.5, -2),
      reason: "death",
    });
    expect(bag.state).toEqual({ kind: "loose", position: vec3(4, 0.5, -2), expiresAt: 100_000 + MONEY_BAG_LIFETIME * 1000 });

    expect(run.tick(1, { ...idle, now: 100_000 + MONEY_BAG_LIFETIME * 1000 - 1 })).toEqual([]);
    expect(run.tick(1, { ...idle, now: 100_000 + MONEY_BAG_LIFETIME * 1000 })).toEqual([
      { type: "expired", bagId: bag.id },
    ]);
    expect(run.bags.size).toBe(0);
    // Its spawn is free again: the next beat lands a bag.
    expect(advance(run, MONEY_SPAWN_INTERVAL * 2).filter((e) => e.type === "spawned").length).toBeGreaterThan(0);
  });

  it("frees the spawn once its bag has been picked up, so the next beat spawns again", () => {
    const run = new MoneyRun({ ...layout, spawns: [layout.spawns[0]] }, new Rng(1));
    advance(run, MONEY_SPAWN_INTERVAL);
    const bag = [...run.bags.values()][0];
    run.claim(player("alice", "blue", 0), bag.id);
    const events = advance(run, MONEY_SPAWN_INTERVAL, idle, MONEY_SPAWN_INTERVAL * 1000);
    expect(events.filter((e) => e.type === "spawned")).toHaveLength(1);
    expect(run.bags.size).toBe(2);
  });

  it("doubles bags spawned in the late round", () => {
    const run = fresh();
    const roundEndsAt = MONEY_SPAWN_INTERVAL * 1000 + MONEY_LATE_ROUND_MS - 1;
    const [spawned] = advance(run, MONEY_SPAWN_INTERVAL, { ...idle, roundEndsAt });
    const base = MONEY_BAG_VALUES.map((v) => v.value);
    expect(spawned.type).toBe("spawned");
    if (spawned.type === "spawned") expect(base).toContain(spawned.bag.value / 2);
  });

  it("reset clears bags, totals and the cadence", () => {
    const run = fresh();
    advance(run, MONEY_SPAWN_INTERVAL + 10);
    const bag = [...run.bags.values()][0];
    const at = bag.state.kind === "loose" ? bag.state.position : vec3(0, 0, 0);
    run.claim(player("alice", "blue", at.x, at.z), bag.id);
    run.tick(1, { ...idle, now: 1, players: [player("alice", "blue", layout.bankZones.blue.position.x)] });
    expect(run.banked.blue).toBeGreaterThan(0);

    run.reset();
    expect(run.bags.size).toBe(0);
    expect(run.banked).toEqual({ blue: 0, red: 0 });
    expect(advance(run, MONEY_SPAWN_INTERVAL - 1)).toEqual([]);
    expect(advance(run, 1, idle, (MONEY_SPAWN_INTERVAL - 1) * 1000)).toHaveLength(1);
  });

  it("snapshots are copies", () => {
    const run = fresh();
    advance(run, MONEY_SPAWN_INTERVAL);
    const [snap] = run.snapshot();
    if (snap.state.kind === "loose") snap.state.position.x = 999;
    const [real] = run.bags.values();
    expect(real.state.kind === "loose" && real.state.position.x).not.toBe(999);
  });
});
