import { describe, expect, it } from "vitest";
import { SIGHT_RANGE, aabbFromCenterSize, vec3, type AABB } from "@threejs-shooter/shared";
import { DIRECTIONS, SightHorizon, angleOf } from "./sightHorizon";

const block = (x: number, z: number, width: number, height: number, depth: number): AABB =>
  aabbFromCenterSize(vec3(x, height / 2, z), vec3(width, height, depth));

/** How far one sees towards (x, z). */
function towards({ distances }: SightHorizon, x: number, z: number): number {
  let best = 0;
  for (let i = 1; i < DIRECTIONS; i++) {
    const off = (i: number) => Math.cos(angleOf(i) - Math.atan2(z, x));
    if (off(i) > off(best)) best = i;
  }
  return distances[best];
}

const from = (position: ReturnType<typeof vec3>, blockers: AABB[], ground = 0): SightHorizon => {
  const horizon = new SightHorizon();
  horizon.update(position, ground, blockers);
  return horizon;
};

describe("SightHorizon", () => {
  const me = vec3(0, 1, 0);

  it("reaches as far as anyone can see on open ground", () => {
    expect(from(me, []).distances.every((metres) => metres === SIGHT_RANGE)).toBe(true);
  });

  it("stops on a wall, in every direction round the clock", () => {
    for (const [x, z] of [[10, 0], [-10, 0], [0, 10], [0, -10]]) {
      const horizon = from(me, [block(x, z, 4, 3, 4)]);
      expect(towards(horizon, x, z)).toBeCloseTo(8, 1);
      expect(towards(horizon, -x, -z)).toBe(SIGHT_RANGE);
      expect(horizon.distances.filter((metres) => metres < SIGHT_RANGE).length / DIRECTIONS).toBeCloseTo(2 * Math.atan(2 / 8) / (2 * Math.PI), 2);
    }
  });

  it("goes by the nearest of what is in the way", () => {
    expect(towards(from(me, [block(20, 0, 2, 3, 2), block(5, 0, 2, 3, 2), block(12, 0, 2, 3, 2)]), 1, 0)).toBeCloseTo(4, 1);
  });

  it("looks over low cover and under what hangs high", () => {
    const sign = aabbFromCenterSize(vec3(8, 4, 0), vec3(2, 1, 2));
    expect(towards(from(me, [block(8, 0, 2, 1.2, 2), sign]), 1, 0)).toBe(SIGHT_RANGE);
  });

  it("sees less when crouching right behind that cover", () => {
    const crouched = vec3(0, .5, 0);
    expect(towards(from(crouched, [block(1, 0, .6, 1.4, 4)]), 1, 0)).toBeCloseTo(.7, 1);
  });
});
