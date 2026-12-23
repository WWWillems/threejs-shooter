import { describe, expect, it } from "vitest";
import { aabbFromCenterSize, type AABB } from "./aabb";
import { GRENADE_EFFECTS } from "./grenade";
import { initialInteractions } from "./interactions";
import type { CrateSpec, MapLayout } from "./mapLayout";
import type { PropSpec, PropType } from "./props";
import { SIGHT_RANGE, SightLines, type SightWorld } from "./sight";
import { vec3 } from "./vec3";

/** Open ground, far away from the shop, with whatever a test puts on it. */
const mapWith = (parts: Partial<MapLayout> = {}): MapLayout => ({
  seed: 1, walls: [], shop: { id: "shop", position: vec3(0, 0, -500), size: vec3(10, 5, 8) },
  buildings: [], cars: [], streetLights: [], crates: [], cones: [], trees: [], bushes: [], props: [],
  spawnPoints: [], ...parts,
});
const wall = (x: number, z: number, width: number, height = 3): { id: string; box: AABB } =>
  ({ id: `wall-${x}-${z}`, box: aabbFromCenterSize(vec3(x, height / 2, z), vec3(width, height, .4)) });
const prop = (type: PropType, x: number, z: number): PropSpec => ({ id: type, type, position: vec3(x, 0, z), rotation: 0, scale: 1 });

const look = (map: MapLayout, world: Partial<SightWorld> = {}): SightLines => {
  const lines = new SightLines(map);
  const states = initialInteractions(map.props);
  lines.refresh({
    crates: map.crates, clouds: [],
    props: map.props.flatMap((spec) => states.filter(({ id }) => id === spec.id).map((state) => ({ spec, state }))),
    ...world,
  });
  return lines;
};

const STANDING = 1, CROUCHED = .5;
const me = vec3(0, STANDING, 0), them = vec3(0, STANDING, -10);

describe("SightLines", () => {
  it("sees across open ground, as far as the range and no further", () => {
    const lines = look(mapWith());
    expect(lines.between(me, them)).toBe(true);
    expect(lines.between(me, vec3(0, STANDING, -SIGHT_RANGE + .1))).toBe(true);
    expect(lines.between(me, vec3(0, STANDING, -SIGHT_RANGE - .1))).toBe(false);
  });

  it("is mutual", () => {
    const lines = look(mapWith({ walls: [wall(3, -5, 6), wall(-4, -8, 5)] }));
    for (let x = -8; x <= 8; x += .37) for (const z of [-3, -6.5, -10]) {
      const other = vec3(x, STANDING, z);
      expect(lines.between(me, other)).toBe(lines.between(other, me));
    }
  });

  it("stops on a wall, until a shoulder is past its end", () => {
    // The wall ends at x = 0, right on the line between the two.
    const lines = look(mapWith({ walls: [wall(-5, -5, 10)] }));
    expect(lines.between(vec3(-3, STANDING, 0), vec3(-3, STANDING, -10))).toBe(false);
    expect(lines.between(vec3(-.6, STANDING, 0), vec3(-.6, STANDING, -10))).toBe(false);
    expect(lines.between(vec3(-.1, STANDING, 0), vec3(-.1, STANDING, -10))).toBe(true);
  });

  it("looks over low cover at someone standing, not at someone crouching right behind it", () => {
    const lines = look(mapWith({ walls: [wall(0, -9, 6, 1.4)] }));
    expect(lines.between(me, them)).toBe(true);
    expect(lines.between(me, vec3(0, CROUCHED, -10))).toBe(false);
  });

  it("goes by the crates that are still there", () => {
    const crates: CrateSpec[] = [{ id: "crate", position: vec3(0, 1, -5), size: 2, rotation: 0 }];
    expect(look(mapWith({ crates })).between(me, them)).toBe(false);
    expect(look(mapWith({ crates }), { crates: [] }).between(me, them)).toBe(true);
  });

  it("sees through a chain-link gate and past a lamp post or a tree trunk", () => {
    expect(look(mapWith({ props: [prop("fence-gate", 0, -5)] })).between(me, them)).toBe(true);
    expect(look(mapWith({ streetLights: [{ id: "lamp", position: vec3(0, 0, -5), rotation: 0, scale: 1 }] })).between(me, them)).toBe(true);
    expect(look(mapWith({ trees: [{ id: "tree", position: vec3(0, 0, -5), rotation: 0, scale: 1 }] })).between(me, them)).toBe(true);
  });

  it("does not see through smoke, but does through gas and thinning smoke", () => {
    const cloud = { kind: "smoke" as const, position: vec3(0, 0, -5), remaining: 5 };
    expect(look(mapWith(), { clouds: [cloud] }).between(me, them)).toBe(false);
    expect(look(mapWith(), { clouds: [{ ...cloud, kind: "gas" }] }).between(me, them)).toBe(true);
    expect(look(mapWith(), { clouds: [{ ...cloud, remaining: .5 }] }).between(me, them)).toBe(true);
    const aside = vec3(GRENADE_EFFECTS.smoke.radius + 2, 0, -5);
    expect(look(mapWith(), { clouds: [{ ...cloud, position: aside }] }).between(me, them)).toBe(true);
  });

  describe("about to see", () => {
    const soon = (lines: SightLines, a = me, b = them) => lines.anyClear(lines.lookouts(a, 2), lines.lookouts(b, 2));

    it("knows who is a step away from coming into view", () => {
      const lines = look(mapWith({ walls: [wall(-5, -5, 10)] }));
      const near = [vec3(-1.5, STANDING, 0), vec3(-1.5, STANDING, -10)] as const;
      expect(lines.between(...near)).toBe(false);
      expect(soon(lines, ...near)).toBe(true);
      expect(soon(lines, vec3(-6, STANDING, 0), vec3(-6, STANDING, -10))).toBe(false);
    });

    it("counts on someone behind low cover to stand up", () => {
      const lines = look(mapWith({ walls: [wall(0, -5, 20, 1.4)] }));
      const crouching = [vec3(0, CROUCHED, 0), vec3(0, CROUCHED, -10)] as const;
      expect(lines.between(...crouching)).toBe(false);
      expect(soon(lines, ...crouching)).toBe(true);
    });

    it("does not step through a wall", () => {
      // Boxed in on every side, a metre away.
      const side = (x: number) => ({ id: `side-${x}`, box: aabbFromCenterSize(vec3(x, 1.5, 0), vec3(.4, 3, 2.4)) });
      const lines = look(mapWith({ walls: [wall(0, -1, 2.4), wall(0, 1, 2.4), side(-1), side(1)] }));
      expect(soon(lines)).toBe(false);
    });
  });
});
