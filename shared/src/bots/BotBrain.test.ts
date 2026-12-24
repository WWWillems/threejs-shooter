import { describe, expect, it } from "vitest";
import {
  GAME_EVENTS,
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
  type Vec3,
} from "@threejs-shooter/shared";
import { GameRoom, MemoryClient, MemoryTransport } from "@threejs-shooter/shared/room";
import { BotDriver } from "./BotDriver";
import { BOT_STYLES, DEFAULT_BOT_PROFILE, profileFor, type BotProfile } from "./BotProfile";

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
    const { room, run, addPickup, id, brain } = soloBot(yard());
    addPickup({ id: "p-arc", kind: "weapon", weaponId: "arc", position: vec3(6, 0.5, -10), amount: WEAPONS.arc.ammoPickup });
    expect(brain.inventory.has("arc")).toBe(false);

    let furthest = -Infinity;
    run(4, () => (furthest = Math.max(furthest, room.players.get(id)!.position!.x)));

    expect(room.pickups.has("p-arc")).toBe(false);
    expect(brain.inventory.has("arc")).toBe(true);
    // Room and bot agree on the claim.
    expect(furthest).toBeGreaterThan(3);
  });

  it("goes for health when hurt and leaves it alone when healthy", () => {
    const hurt = soloBot(yard());
    hurt.room.players.get(hurt.id)!.hp = 20;
    hurt.addPickup({ id: "p-hp", kind: "health", position: vec3(-8, 0.5, -10), amount: 50 });
    hurt.run(4);
    expect(hurt.room.pickups.has("p-hp")).toBe(false);
    expect(hurt.room.players.get(hurt.id)!.hp).toBe(70);

    const healthy = soloBot(yard());
    healthy.addPickup({ id: "p-hp", kind: "health", position: vec3(-8, 0.5, -10), amount: 50 });
    healthy.run(4);
    expect(healthy.room.pickups.has("p-hp")).toBe(true);
    expect(healthy.room.players.get(healthy.id)!.hp).toBe(PLAYER_MAX_HP);
  });

  it("banks ammo for a weapon it does not carry and reloads when quiet", () => {
    const { run, addPickup, brain } = soloBot(yard());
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
    const { room, run, id } = soloBot(yard());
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
    const { room, run, id } = soloBot(map);
    room.players.get(id)!.hp = 20;
    room.pickups.set("p-hp", {
      spec: { id: "p-hp", kind: "health", position: vec3(0, 0.5, 8), amount: 50 },
      expiresAt: Infinity,
    });
    let opened = false;
    let furthest = -Infinity;
    run(10, () => {
      if (room.interactions.states.get("gate")!.open > 0) opened = true;
      furthest = Math.max(furthest, room.players.get(id)!.position!.z);
    });
    expect(opened).toBe(true);
    expect(furthest).toBeGreaterThan(0);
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

describe("a bot and the things it walks past", () => {
  const GATE: PropSpec = { id: "gate", type: "fence-gate", position: vec3(0, 0, 0), rotation: 0, scale: 1 };
  const ALARM: PropSpec = { id: "alarm", type: "alarm-zone", position: vec3(1.8, 0, 0), rotation: 0, scale: 1, team: "red" };
  const WALLS: MapLayout["walls"] = [
    { id: "wall-w", box: aabbFromCenterSize(vec3(-16.1, 1.25, 0), vec3(28, 2.5, 0.5)) },
    { id: "wall-e", box: aabbFromCenterSize(vec3(16.1, 1.25, 0), vec3(28, 2.5, 0.5)) },
  ];
  /** Something the bot wants, on the far side. */
  const lure = (z = 8): PickupSpec => ({ id: "p-hp", kind: "health", position: vec3(0, 0.5, z), amount: 50 });

  /** Send a lone blue bot across the middle, past whatever is there. */
  function cross(props: PropSpec[], profile: Partial<BotProfile>) {
    const world = soloBot(yard(props, WALLS), profile);
    world.room.players.get(world.id)!.hp = 20;
    world.addPickup(lure());
    let rang = false, crouched = false;
    const states = world.room.interactions.states;
    world.run(12, () => {
      rang ||= (states.get("alarm")?.active ?? 0) > 0;
      crouched ||= world.room.players.get(world.id)!.pose?.crouched ?? false;
    });
    expect(world.room.pickups.has("p-hp")).toBe(false);
    return { rang, crouched, states };
  }

  it("creeps past an alarm if it is patient, and sets it off if it is not", () => {
    const beside = { ...ALARM, position: vec3(2.4, 0, 0) };
    expect(cross([beside], { stealth: 1 })).toMatchObject({ rang: false, crouched: true });
    expect(cross([beside], { stealth: 0 }).rang).toBe(true);
  });

  it("switches an alarm to its own side in passing", () => {
    const { states } = cross([{ ...ALARM, position: vec3(1, 0, 0) }], { stealth: 1 });
    expect(states.get("alarm")!.team).toBe("blue");
  });

  it("leaves a gate alone while an alarm holds it shut, and gets through later", () => {
    const world = soloBot(yard([GATE], WALLS));
    world.room.players.get(world.id)!.hp = 20;
    world.addPickup(lure());
    const gate = world.room.interactions.states.get("gate")!;
    gate.active = 5;
    world.run(4.5, () => expect(world.room.players.get(world.id)!.position!.z).toBeLessThan(0));
    let through = false;
    world.run(40, () => (through ||= world.room.players.get(world.id)!.position!.z > 2));
    expect(through).toBe(true);
  });

  it("shuts the gate behind it when it is chased", () => {
    const { id, brain, room, run, addPickup } = soloBot(yard([GATE], WALLS));
    room.players.get(id)!.hp = 20;
    addPickup(lure(16));
    const gate = room.interactions.states.get("gate")!;
    // Whatever it is up to, as far as its hands are concerned somebody is after it.
    Object.defineProperty(brain, "state", { get: () => "retreat", set: () => undefined });
    let through = false, shut = false;
    run(3, () => {
      through ||= room.players.get(id)!.position!.z > 2.5;
      shut ||= through && !gate.targetOpen;
    });
    expect([through, shut]).toEqual([true, true]);
  });

  it("runs an errand to a stash that has something for it", () => {
    const { room, run, brain } = soloBot(yard([{ id: "stash", type: "stash", position: vec3(-22, 0, -22), rotation: 0, scale: 1 }]));
    run(2 * DT);
    const [stashed] = room.pickups.keys();
    expect(room.pickups.get(stashed)!.stash).toBe("stash");
    run(60);
    expect(room.pickups.has(stashed)).toBe(false);
    // The three everybody starts with, and what was in the case.
    expect(brain.inventory.slots.length).toBeGreaterThan(3);
  });
});

const flat = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);

/** A person on blue, moved by hand, against one red bot. */
function duel(map: MapLayout, profile: Partial<BotProfile> = {}, seed = 5) {
  const world = setup(map, { grenadeChance: 0, ...profile }, seed);
  const person = new MemoryClient("me", world.room, world.transport, world.clock).connect();
  person.send(GAME_EVENTS.USER.JOINED, { name: "Me", roomId: "test" });
  const id = world.driver.addBot("Red")!;
  const stand = (position: Vec3, crouched = false) =>
    person.send(GAME_EVENTS.PLAYER.POSITION, { position, rotation: 0, pose: { crouched, grounded: true, reload: 0 } });
  const shoot = (from: Vec3, at: Vec3) => {
    const d = flat(from, at);
    person.send(GAME_EVENTS.WEAPON.SHOOT, {
      weaponType: "rifle",
      action: "shoot",
      data: { ammo: 9, totalAmmo: 9, position: from, direction: { x: (at.x - from.x) / d, y: 0, z: (at.z - from.z) / d } },
    });
  };
  let shots = 0;
  const apply = world.room.applyIntent.bind(world.room);
  world.room.applyIntent = (who, event, payload) => {
    if (who === id && event === GAME_EVENTS.WEAPON.SHOOT) shots += 1;
    apply(who, event, payload);
  };
  // The countdown lasts no time at all, but takes a tick.
  world.run(2 * DT);
  const bot = () => world.room.players.get(id)!;
  return { ...world, id, person, stand, shoot, bot, shots: () => shots, brain: world.driver.brain(id)! };
}

/** A wall across the middle with a gap at the east end. */
const DIVIDER: MapLayout["walls"] = [{ id: "divider", box: aabbFromCenterSize(vec3(-4, 1.25, 0), vec3(52, 2.5, 0.5)) }];

describe("a bot in a firefight", () => {
  it("keeps moving while it shoots", () => {
    const { run, stand, bot, shots } = duel(yard());
    const me = vec3(0, 1, 2);
    let last = { ...bot().position! };
    let still = 0;
    let ticks = 0;
    run(8, () => {
      stand(me);
      bot().hp = PLAYER_MAX_HP;
      ticks += 1;
      if (flat(bot().position!, last) < 0.02) still += 1;
      last = { ...bot().position! };
    });
    expect(shots()).toBeGreaterThan(2);
    expect(still / ticks).toBeLessThan(0.6);
  });

  it("gets out of sight to reload an empty magazine", () => {
    // Between the bot and the person, a few steps to the side of the red spawn.
    const block = { id: "block", box: aabbFromCenterSize(vec3(4, 1.25, 7), vec3(3, 2.5, 1)) };
    const { room, run, stand, bot, brain, driver } = duel(yard([], [block]), { coverChance: 1 });
    run(2, () => stand(vec3(4, 1, -6)));
    for (const slot of brain.inventory.slots) slot.bulletsInMagazine = 0;
    let covered = false;
    run(3, () => {
      stand(vec3(4, 1, -6));
      if (driver.brain(bot().id)!.state !== "cover") return;
      const p = bot().position!;
      if (p.z > 7.5 && Math.abs(p.x - 4) < 2.5) covered = true;
    });
    expect(room.players.get(bot().id)!.status).toBe("alive");
    expect(covered).toBe(true);
    expect(brain.inventory.current.bulletsInMagazine).toBeGreaterThan(0);
  });

  it("answers someone shooting at it from further than it would shoot itself", () => {
    const start = vec3(0, 1, -28);
    const { run, stand, shoot, bot, brain, shots } = duel(yard(), { fireRange: 12, engageRange: 8, reactionMs: 200, coverChance: 0 });
    let noticed = false;
    run(6, (t) => {
      stand(start);
      bot().hp = PLAYER_MAX_HP;
      if (Math.round(t / DT) % 10 === 0) shoot({ ...start, y: 1.3 }, bot().position!);
      if (flat(bot().position!, start) > 14 && shots() > 0) noticed = true;
    });
    expect(brain.state).not.toBe("patrol");
    expect(noticed).toBe(true);
  });

  it("takes turns: no more of a team fire at one person than the profile says", () => {
    const { room, driver, run, transport, clock } = setup(yard(), { grenadeChance: 0, attackers: 1, strafe: 0 });
    const person = new MemoryClient("me", room, transport, clock).connect();
    person.send(GAME_EVENTS.USER.JOINED, { name: "Me", roomId: "test" });
    driver.fill(3);
    const mates = driver.ids.filter((id) => room.players.get(id)!.team === "blue");
    for (const id of mates) driver.removeBot(id);
    let now = 0;
    const fired: { by: string; at: number }[] = [];
    const apply = room.applyIntent.bind(room);
    room.applyIntent = (who, event, payload) => {
      if (who !== "me" && event === GAME_EVENTS.WEAPON.SHOOT) fired.push({ by: who, at: now });
      apply(who, event, payload);
    };
    run(10, (t) => {
      now = t;
      room.players.get("me")!.hp = PLAYER_MAX_HP;
      person.send(GAME_EVENTS.PLAYER.POSITION, { position: vec3(0, 1, 0), rotation: 0 });
    });
    expect(fired.length).toBeGreaterThan(4);
    fired.forEach(({ by, at }, i) => {
      const other = fired.slice(0, i).reverse().find((shot) => shot.by !== by);
      if (other) expect(at - other.at).toBeGreaterThanOrEqual(1.45);
    });
  });
});

describe("a bot that sees nobody", () => {
  it("goes to look where it heard somebody run, and not where nobody could hear them", () => {
    const paces = (seconds: number, x: number) => vec3(x + 4 * Math.abs(((seconds * 2) % 2) - 1), 1, -4);
    const near = duel(yard([], DIVIDER));
    let looked = false;
    near.run(5, (t) => {
      near.stand(paces(t, -2));
      if (near.brain.state === "investigate") looked = true;
    });
    expect(looked).toBe(true);

    // Crouching makes hardly a sound.
    const quiet = duel(yard([], DIVIDER));
    quiet.run(5, (t) => {
      const p = paces(t / 4, -2);
      quiet.stand({ ...p, y: 0.5 }, true);
      if (flat(quiet.bot().position!, p) > 6) expect(quiet.brain.state).not.toBe("investigate");
    });
  });

  it("remembers where an enemy went out of sight and goes after them", () => {
    const { run, stand, bot, brain } = duel(yard([], DIVIDER), { strafe: 0, flank: 0, linger: [0, 1] });
    // In the open for a moment, seen through the gap at the east end, then gone behind the wall.
    run(1.5, () => {
      stand(vec3(25, 1, 3));
      bot().hp = PLAYER_MAX_HP;
    });
    expect(brain.state).toBe("engage");
    const from = { ...bot().position! };
    run(2.5, () => stand(vec3(25, 1, -12)));
    expect(flat(bot().position!, vec3(25, 1, 3))).toBeLessThan(flat(from, vec3(25, 1, 3)));
  });

  it("does not know who runs off with the money behind a wall", () => {
    const { room, run, stand, brain } = duel(yard([], DIVIDER), { curiosity: 0 });
    const spot = vec3(-20, 1, -10);
    const bag = { id: "bag", value: 250, state: { kind: "carried" as const, carrierId: "me" } };
    const observe = room.botObservation.bind(room);
    room.botObservation = () => ({
      ...observe(),
      money: {
        layout: {
          spawns: [{ id: "s", position: vec3(0, 0.5, 5) }],
          bankZones: {
            blue: { team: "blue", position: vec3(-20, 0, -20), radius: 3 },
            red: { team: "red", position: vec3(20, 0, 20), radius: 3 },
          },
        },
        bags: [bag],
      },
    });
    const states = new Set<string>();
    run(4, () => {
      stand(spot);
      if (room.players.get(brain.id)!.position!.z > 1) states.add(brain.state);
    });
    expect(states.size).toBeGreaterThan(0);
    expect(states).not.toContain("intercept");
  });
});

describe("bots together", () => {
  it("do not stand in each other", () => {
    const { room, driver, run } = setup(yard(), { grenadeChance: 0 });
    driver.fill(3);
    // Three to a spawn point: they start out on top of each other.
    let ticks = 0;
    let inside = 0;
    run(10, (t) => {
      for (const p of room.players.values()) p.hp = PLAYER_MAX_HP;
      if (t < 2) return;
      const reds = [...room.players.values()].filter((p) => p.team === "red");
      for (const a of reds) for (const b of reds) {
        if (a.id >= b.id) continue;
        ticks += 1;
        if (flat(a.position!, b.position!) < 0.7) inside += 1;
      }
    });
    expect(inside / ticks).toBeLessThan(0.03);
  });

  it("are all different within a team, and the harder the better", () => {
    const { room, driver } = (() => {
      const transport = new MemoryTransport();
      const driver = new BotDriver(transport, { seed: 3, difficulty: "hard" });
      const room = new GameRoom(driver, { map: yard(), clock: () => 0, seed: 3, matchRules: RULES });
      driver.bind(room, () => 0);
      driver.fill(5);
      return { room, driver };
    })();
    for (const team of ["blue", "red"]) {
      const styles = driver.ids.filter((id) => room.players.get(id)!.team === team).map((id) => driver.brain(id)!.style);
      expect([...styles].sort()).toEqual([...BOT_STYLES].sort());
    }
    for (const style of BOT_STYLES) {
      const [easy, normal, hard] = (["easy", "normal", "hard"] as const).map((level) => profileFor(level, style));
      expect(easy.steadyErrorDeg).toBeGreaterThan(normal.steadyErrorDeg);
      expect(normal.steadyErrorDeg).toBeGreaterThan(hard.steadyErrorDeg);
      expect(easy.reactionMs).toBeGreaterThan(normal.reactionMs);
      expect(normal.reactionMs).toBeGreaterThan(hard.reactionMs);
    }
  });
});
