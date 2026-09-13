import { describe, expect, it } from "vitest";
import {
  GRENADE_EFFECTS,
  PLAYER_MAX_HP,
  SHOP_SIZE,
  WEAPONS,
  aabbFromCenterSize,
  spawnCloud,
  vec3,
  type MapLayout,
  type MatchRules,
  type PickupSpec,
  type PropSpec,
} from "@threejs-shooter/shared";
import { GameRoom, MemoryTransport } from "@threejs-shooter/shared/room";
import { BotDriver } from "./BotDriver";
import { DEFAULT_BOT_PROFILE, type BotProfile } from "./BotProfile";

const DT = 1 / 20;
const RULES: MatchRules = { mode: "deathmatch", scoreLimit: 1_000, roundMs: 60 * 60_000, roundEndMs: 2_000, countdownMs: 0 };

/**
 * A walled 60 x 60 yard, empty but for what a test adds. Blue spawns on the
 * south side, red on the north, 20 m apart with nothing in between.
 */
function yard(props: PropSpec[] = [], walls: MapLayout["walls"] = []): MapLayout {
  const half = 30;
  const wall = (id: string, center: [number, number], size: [number, number]) => ({
    id,
    box: aabbFromCenterSize(vec3(center[0], 1.25, center[1]), vec3(size[0], 2.5, size[1])),
  });
  return {
    seed: 1,
    walls: [
      wall("wall-north", [0, half], [2 * half, 0.5]),
      wall("wall-south", [0, -half], [2 * half, 0.5]),
      wall("wall-east", [half, 0], [0.5, 2 * half]),
      wall("wall-west", [-half, 0], [0.5, 2 * half]),
      ...walls,
    ],
    shop: { id: "shop", position: vec3(0, 0, -50), size: SHOP_SIZE },
    buildings: [],
    cars: [],
    streetLights: [],
    crates: [],
    cones: [],
    trees: [],
    bushes: [],
    props,
    spawnPoints: [
      { position: vec3(0, 1, -10), team: "blue" },
      { position: vec3(0, 1, 10), team: "red" },
    ],
  };
}

function setup(map: MapLayout, profile: Partial<BotProfile> = {}, seed = 5) {
  let now = 500_000;
  const clock = () => now;
  const transport = new MemoryTransport();
  const driver = new BotDriver(transport, { seed, profile: { ...DEFAULT_BOT_PROFILE, ...profile } });
  const room = new GameRoom(driver, { map, clock, seed, matchRules: RULES });
  driver.bind(room, clock);
  const loop = driver.tickable(room);
  const run = (seconds: number, onTick?: (t: number) => void) => {
    const ticks = Math.round(seconds / DT);
    for (let i = 0; i < ticks; i++) {
      now += DT * 1000;
      loop.tick(DT, now);
      onTick?.(i * DT);
    }
  };
  const addPickup = (spec: PickupSpec) => room.pickups.set(spec.id, { spec, expiresAt: now + 60_000 });
  return { room, driver, transport, run, addPickup, clock };
}

/** No enemies: a lone bot on a team of its own; the match stays in warmup, where combat is allowed. */
const soloBot = (map: MapLayout, profile: Partial<BotProfile> = {}) => {
  const world = setup(map, profile);
  const id = world.driver.addBot("Solo")!;
  return { ...world, id, brain: world.driver.brain(id)! };
};

describe("BotBrain toolkit", () => {
  it("walks to a loot weapon, claims it and puts it in its hands", () => {
    const { room, run, addPickup, id, brain } = soloBot(yard(), { wanderChance: 0 });
    addPickup({ id: "p-arc", kind: "weapon", weaponId: "arc", position: vec3(6, 0.5, -10), amount: WEAPONS.arc.ammoPickup });
    expect(brain.inventory.has("arc")).toBe(false);

    run(4);

    expect(room.pickups.has("p-arc")).toBe(false);
    expect(brain.inventory.has("arc")).toBe(true);
    // Room and bot agree on the claim.
    expect(room.players.get(id)!.position!.x).toBeGreaterThan(3);
  });

  it("goes for health when hurt and leaves it alone when healthy", () => {
    const hurt = soloBot(yard(), { wanderChance: 0 });
    hurt.room.players.get(hurt.id)!.hp = 20;
    hurt.addPickup({ id: "p-hp", kind: "health", position: vec3(-8, 0.5, -10), amount: 50 });
    hurt.run(4);
    expect(hurt.room.pickups.has("p-hp")).toBe(false);
    expect(hurt.room.players.get(hurt.id)!.hp).toBe(70);

    const healthy = soloBot(yard(), { wanderChance: 0 });
    healthy.addPickup({ id: "p-hp", kind: "health", position: vec3(-8, 0.5, -10), amount: 50 });
    healthy.run(4);
    expect(healthy.room.pickups.has("p-hp")).toBe(true);
    expect(healthy.room.players.get(healthy.id)!.hp).toBe(PLAYER_MAX_HP);
  });

  it("banks ammo for a weapon it does not carry and reloads when quiet", () => {
    const { run, addPickup, brain } = soloBot(yard(), { wanderChance: 0 });
    const rifle = brain.inventory.slots[brain.inventory.indexOf("rifle")];
    rifle.totalBullets = 0;
    addPickup({ id: "p-ammo", kind: "ammo", weaponId: "rifle", position: vec3(5, 0.5, -10), amount: 40 });
    addPickup({ id: "p-rockets", kind: "ammo", weaponId: "rocket", position: vec3(-3, 0.5, -10), amount: 4 });
    run(6);
    expect(rifle.totalBullets).toBeGreaterThan(0);
    expect(brain.inventory.banked.get("rocket")).toBe(4);

    // A half-empty magazine with nobody around gets topped up from the reserve.
    brain.inventory.select(brain.inventory.indexOf("rifle"));
    rifle.bulletsInMagazine = 1;
    run(DT);
    expect(rifle.isReloading).toBe(true);
    run(WEAPONS.rifle.reloadTime + 0.1);
    expect(rifle.isReloading).toBe(false);
    expect(rifle.bulletsInMagazine).toBe(WEAPONS.rifle.magazineSize);
  });

  it("lobs a grenade at an enemy in throwing range", () => {
    const { room, driver, run } = setup(yard(), { grenadeChance: 1, aimErrorDeg: 0 });
    const blue = driver.addBot("Blue")!;
    driver.addBot("Red");
    let thrown = 0;
    run(2, () => {
      thrown = Math.max(thrown, room.grenades.size);
    });
    expect(thrown).toBeGreaterThan(0);
    const kinds = new Set([...room.grenades.values()].map((g) => g.kind));
    expect(kinds.size).toBeGreaterThan(0);
    expect(driver.brain(blue)!.inventory.throwables.frag).toBeLessThan(2);
  });

  it("routes around gas instead of walking through it", () => {
    const { room, run, id } = soloBot(yard(), { wanderChance: 0 });
    // A gas cloud right in the path from spawn to the health pickup beyond it.
    room.clouds.set("gas", { ...spawnCloud("gas", { ownerId: "x", position: vec3(0, 0, -4) }, "gas"), remaining: 60 });
    room.players.get(id)!.hp = 20;
    room.pickups.set("p-hp", {
      spec: { id: "p-hp", kind: "health", position: vec3(0, 0.5, 2), amount: 50 },
      expiresAt: Infinity,
    });
    const radius = GRENADE_EFFECTS.gas.radius;
    run(6, () => {
      const p = room.players.get(id)!.position!;
      expect(Math.hypot(p.x - 0, p.z + 4)).toBeGreaterThan(radius - 0.01);
    });
    expect(room.players.get(id)!.hp).toBe(70);
  });

  it("opens a gate that stands between it and where it wants to go", () => {
    // A wall across the yard with a 4 m gap at x = 0 closed by a fence gate.
    const map = yard(
      [{ id: "gate", type: "fence-gate", position: vec3(0, 0, 0), rotation: 0, scale: 1 }],
      [
        { id: "wall-w", box: aabbFromCenterSize(vec3(-16.1, 1.25, 0), vec3(28, 2.5, 0.5)) },
        { id: "wall-e", box: aabbFromCenterSize(vec3(16.1, 1.25, 0), vec3(28, 2.5, 0.5)) },
      ]
    );
    const { room, run, id } = soloBot(map, { wanderChance: 0 });
    room.players.get(id)!.hp = 20;
    room.pickups.set("p-hp", {
      spec: { id: "p-hp", kind: "health", position: vec3(0, 0.5, 8), amount: 50 },
      expiresAt: Infinity,
    });
    let opened = false;
    run(10, () => {
      if (room.interactions.states.get("gate")!.open > 0) opened = true;
    });
    expect(opened).toBe(true);
    expect(room.players.get(id)!.position!.z).toBeGreaterThan(0);
    expect(room.players.get(id)!.hp).toBe(70);
  });

  it("pulls a smoke generator when enemies are in sight", () => {
    const map = yard([{ id: "smoke", type: "smoke-zone", position: vec3(0, 0, -10), rotation: 0, scale: 1 }]);
    const { room, driver, run } = setup(map, { grenadeChance: 0 });
    driver.addBot("Blue");
    driver.addBot("Red");
    let pulled = false;
    run(3, () => {
      if (room.interactions.states.get("smoke")!.active > 0) pulled = true;
    });
    expect(pulled).toBe(true);
  });
});
