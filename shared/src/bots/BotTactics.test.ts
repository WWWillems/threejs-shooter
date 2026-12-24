import { describe, expect, it } from "vitest";
import {
  Inventory,
  NavGrid,
  Rng,
  SightLines,
  aabbFromCenterSize,
  generateMap,
  vec3,
  type MapLayout,
  type Vec3,
} from "@threejs-shooter/shared";
import { GameRoom, MemoryTransport } from "@threejs-shooter/shared/room";
import { BotAim } from "./BotAim";
import { BotMemory } from "./BotMemory";
import { DEFAULT_BOT_PROFILE } from "./BotProfile";
import { BotSenses } from "./BotSenses";
import { endangersMate, findCover, pickWeapon, sideRoute, sidestep, type Ground } from "./BotTactics";

/** An empty lot with one tall and one low wall on it. */
const LOT: MapLayout = {
  ...generateMap(),
  walls: [
    { id: "north", box: aabbFromCenterSize(vec3(0, 1.25, 30), vec3(60, 2.5, 0.5)) },
    { id: "south", box: aabbFromCenterSize(vec3(0, 1.25, -30), vec3(60, 2.5, 0.5)) },
    { id: "east", box: aabbFromCenterSize(vec3(30, 1.25, 0), vec3(0.5, 2.5, 60)) },
    { id: "west", box: aabbFromCenterSize(vec3(-30, 1.25, 0), vec3(0.5, 2.5, 60)) },
    { id: "tall", box: aabbFromCenterSize(vec3(-10, 1.25, 0), vec3(4, 2.5, 1)) },
    { id: "low", box: aabbFromCenterSize(vec3(10, 0.7, 0), vec3(4, 1.4, 1)) },
  ],
  buildings: [], cars: [], streetLights: [], crates: [], cones: [], trees: [], bushes: [], props: [],
  shop: { ...generateMap().shop, position: vec3(0, 0, -200) },
  spawnPoints: [
    { position: vec3(0, 1, -20), team: "blue" },
    { position: vec3(0, 1, 20), team: "red" },
  ],
};

function ground(seed = 1): Ground {
  const senses = new BotSenses(LOT);
  senses.beginFrame(new GameRoom(new MemoryTransport(), { map: LOT, seed: 1 }).botObservation());
  return { nav: NavGrid.forMap(LOT), senses, rng: new Rng(seed) };
}

const lines = new SightLines(LOT);
const flat = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);

describe("findCover", () => {
  it("goes round the wall it hides behind", () => {
    const enemy = vec3(-10, 1, -12);
    const shelter = findCover(ground(), vec3(-10, 1, -2), [enemy], [])!;
    expect(lines.between(shelter.position, enemy)).toBe(false);
    expect(shelter.crouch).toBe(false);
    expect(shelter.position.z).toBeGreaterThan(0.5);
  });

  it("ducks behind a low wall", () => {
    const enemy = vec3(10, 1, -12);
    const shelter = findCover(ground(), vec3(10, 1, 3), [enemy], [])!;
    expect(shelter.crouch).toBe(true);
    expect(lines.between(shelter.position, enemy)).toBe(true);
    expect(lines.between({ ...shelter.position, y: 0.5 }, enemy)).toBe(false);
  });

  it("finds nothing in the open", () => {
    expect(findCover(ground(), vec3(0, 1, 15), [vec3(0, 1, 26)], [])).toBeNull();
  });
});

describe("sidestep", () => {
  it("keeps about the distance the bot likes, mostly sideways, with the enemy in view", () => {
    const enemy = vec3(0, 1, 5);
    const from = vec3(0, 1, 5 + DEFAULT_BOT_PROFILE.engageRange);
    let sideways = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const spot = sidestep(ground(seed), from, enemy, DEFAULT_BOT_PROFILE, [], null)!;
      expect(Math.abs(flat(spot, enemy) - DEFAULT_BOT_PROFILE.engageRange)).toBeLessThan(3);
      expect(lines.between(spot, enemy)).toBe(true);
      sideways += Math.abs(spot.x) > Math.abs(spot.z - from.z) ? 1 : 0;
    }
    expect(sideways).toBeGreaterThan(14);
  });
});

describe("sideRoute", () => {
  it("picks the side where no teammate is yet", () => {
    const enemy = vec3(0, 1, 0);
    const route = (mate: Vec3) => sideRoute(ground(), vec3(0, 1, 18), enemy, [mate])!;
    expect(route(vec3(9, 1, 6)).x).toBeLessThan(0);
    expect(route(vec3(-9, 1, 6)).x).toBeGreaterThan(0);
  });
});

describe("endangersMate", () => {
  const from = vec3(0, 1, 0);
  const to = vec3(0, 1, 10);
  it("holds fire for a teammate near the line, more so the wilder the aim", () => {
    expect(endangersMate(from, to, [vec3(0.5, 1, 5)], 1)).toBe(true);
    expect(endangersMate(from, to, [vec3(2, 1, 6)], 1)).toBe(false);
    expect(endangersMate(from, to, [vec3(2, 1, 6)], 20)).toBe(true);
  });
  it("does not mind teammates beside, behind or well past the target", () => {
    expect(endangersMate(from, to, [vec3(4, 1, 1), vec3(0, 1, -3), vec3(0, 1, 16)], 10)).toBe(false);
  });
});

describe("pickWeapon", () => {
  it("takes the favourite where it makes sense and never an empty gun", () => {
    const inventory = new Inventory();
    expect(pickWeapon(inventory, 12)).toBe("rifle");
    expect(pickWeapon(inventory, 8, "shotgun")).toBe("shotgun");
    expect(pickWeapon(inventory, 25, "shotgun")).toBe("rifle");
    const shotgun = inventory.slots[inventory.indexOf("shotgun")];
    shotgun.bulletsInMagazine = shotgun.totalBullets = 0;
    expect(pickWeapon(inventory, 8, "shotgun")).toBe("rifle");
  });
});

describe("BotMemory", () => {
  it("trusts its own eyes over hearsay for a moment, and forgets", () => {
    const memory = new BotMemory();
    memory.note("seen", "a", vec3(1, 1, 1), 0);
    memory.note("told", "a", vec3(9, 1, 9), 500);
    expect(memory.recall("a", 500)).toMatchObject({ kind: "seen", position: { x: 1 } });
    memory.note("told", "a", vec3(9, 1, 9), 2000);
    expect(memory.recall("a", 2000)).toMatchObject({ kind: "told", position: { x: 9 } });
    expect(memory.recall("a", 6000)).toBeNull();
  });

  it("takes a noise next to an enemy it knows about for that enemy", () => {
    const memory = new BotMemory();
    memory.note("seen", "a", vec3(0, 1, 0), 0);
    memory.hear(vec3(2, 1, 0), 100);
    expect(memory.contacts(100)).toHaveLength(1);
    memory.hear(vec3(12, 1, 0), 100);
    expect(memory.contacts(100).map(({ kind }) => kind)).toEqual(["seen", "heard"]);
  });
});

describe("BotAim", () => {
  const spread = (aim: BotAim) => Math.max(...Array.from({ length: 200 }, () => Math.abs(aim.error(0)))) * (180 / Math.PI);

  it("starts out wild, settles to its steady error, and flinches", () => {
    const profile = { ...DEFAULT_BOT_PROFILE, aimErrorDeg: 30, steadyErrorDeg: 5, settleMs: 500 };
    const aim = new BotAim(profile, new Rng(2));
    aim.track("a", vec3(0, 1, 0), 0.05);
    expect(spread(aim)).toBeGreaterThan(12);
    for (let i = 0; i < 40; i++) aim.track("a", vec3(0, 1, 0), 0.05);
    expect(spread(aim)).toBeLessThanOrEqual(5.1);
    aim.flinch();
    expect(spread(aim)).toBeGreaterThan(5.1);
  });

  it("aims ahead of somebody running", () => {
    const aim = new BotAim({ ...DEFAULT_BOT_PROFILE, lead: 1 }, new Rng(2));
    for (let i = 0; i <= 20; i++) aim.track("a", vec3(i * 0.3, 1, 0), 0.05);
    const at = aim.point(vec3(6, 1, 9), vec3(6, 1, 0), 90);
    expect(at.x - 6).toBeCloseTo(0.6, 1);
  });
});
