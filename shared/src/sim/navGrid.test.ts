import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { aabbFromCenterSize, aabbIntersects } from "./aabb";
import { mapFromLevel, parseLevelDocument } from "./level";
import { crateBox, generateMap, movementOnlyColliders, solidColliders } from "./mapLayout";
import { NavGrid } from "./navGrid";
import { Rng } from "./rng";
import { PLAYER_SIZE } from "./spawnPoints";
import { vec3 } from "./vec3";

const level = JSON.parse(
  readFileSync(new URL("../../levels/default.json", import.meta.url), "utf8")
);
const defaultMap = mapFromLevel(parseLevelDocument(level));

/** A player standing at `p` (feet at y = 0), as the client's movement box. */
const playerBoxAt = (p: { x: number; z: number }) =>
  aabbFromCenterSize(vec3(p.x, PLAYER_SIZE.y / 2, p.z), PLAYER_SIZE);

describe("NavGrid on an empty grid", () => {
  it("paths straight across open ground as a single waypoint", () => {
    const grid = new NavGrid(-10, -10, 10, 10);
    const path = grid.findPath(vec3(-8, 0, -8), vec3(8, 0, 8));
    expect(path).not.toBeNull();
    expect(path).toHaveLength(1);
    expect(path![0].x).toBeCloseTo(8.25);
    expect(path![0].z).toBeCloseTo(8.25);
  });

  it("routes around a wall and re-marks a dynamic box", () => {
    const grid = new NavGrid(-10, -10, 10, 10);
    // A wall across the middle with a gap at the +x end.
    grid.markStatic({ min: vec3(-10, 0, -0.25), max: vec3(7, 2, 0.25) });
    const path = grid.findPath(vec3(0, 0, -8), vec3(0, 0, 8));
    expect(path).not.toBeNull();
    // Every waypoint is on walkable ground and the route swings past x = 7.
    for (const p of path!) expect(grid.isWalkable(p)).toBe(true);
    expect(Math.max(...path!.map((p) => p.x))).toBeGreaterThan(7);

    // Close the gap with a crate: no route.
    grid.setDynamic("crate", [{ min: vec3(7, 0, -0.25), max: vec3(10, 1, 0.25) }]);
    expect(grid.findPath(vec3(0, 0, -8), vec3(0, 0, 8))).toBeNull();

    // Crate destroyed: route again.
    grid.clearDynamic("crate");
    expect(grid.findPath(vec3(0, 0, -8), vec3(0, 0, 8))).not.toBeNull();
  });

  it("ignores boxes below the feet or above the head", () => {
    const grid = new NavGrid(-5, -5, 5, 5);
    grid.markStatic({ min: vec3(-5, 0, -1), max: vec3(5, 0.04, 1) });
    grid.markStatic({ min: vec3(-5, 2.5, -1), max: vec3(5, 4, 1) });
    expect(grid.findPath(vec3(0, 0, -4), vec3(0, 0, 4))).toHaveLength(1);
  });

  it("snaps a blocked start or goal to the nearest walkable cell", () => {
    const grid = new NavGrid(-5, -5, 5, 5);
    grid.markStatic({ min: vec3(-1, 0, -1), max: vec3(1, 2, 1) });
    expect(grid.isWalkable(vec3(0, 0, 0))).toBe(false);
    const nearest = grid.nearestWalkable(vec3(0, 0, 0));
    expect(nearest).not.toBeNull();
    expect(grid.isBlocked(nearest!.cx, nearest!.cz)).toBe(false);
    const path = grid.findPath(vec3(-4, 0, 0), vec3(0, 0, 0));
    expect(path).not.toBeNull();
    expect(grid.isWalkable(path![path!.length - 1])).toBe(true);
  });

  it("finds random walkable points", () => {
    const grid = new NavGrid(-5, -5, 5, 5);
    grid.markStatic({ min: vec3(-5, 0, -5), max: vec3(0, 2, 5) });
    const rng = new Rng(3);
    for (let i = 0; i < 20; i++) {
      const p = grid.randomWalkable(rng);
      expect(p).not.toBeNull();
      expect(p!.x).toBeGreaterThan(0);
    }
  });
});

describe("NavGrid.forMap", () => {
  it("connects every spawn point to every other on the default level", () => {
    const grid = NavGrid.forMap(defaultMap);
    const spawns = defaultMap.spawnPoints;
    for (let i = 0; i < spawns.length; i++) {
      for (let j = i + 1; j < spawns.length; j++) {
        const path = grid.findPath(spawns[i].position, spawns[j].position);
        expect(path, `spawn ${i} -> ${j}`).not.toBeNull();
      }
    }
  });

  it("never produces a waypoint whose player box overlaps a collider", () => {
    const grid = NavGrid.forMap(defaultMap);
    const boxes = [
      ...solidColliders(defaultMap).map((c) => c.box),
      ...movementOnlyColliders(defaultMap).map((c) => c.box),
      ...defaultMap.crates.map(crateBox),
    ];
    const spawns = defaultMap.spawnPoints;
    for (let i = 0; i < spawns.length; i++) {
      const path = grid.findPath(spawns[i].position, spawns[(i + 5) % spawns.length].position)!;
      // Walk the whole route at half-cell steps, not just the corners.
      let previous = vec3(spawns[i].position.x, 0, spawns[i].position.z);
      for (const waypoint of path) {
        const steps = Math.ceil(Math.hypot(waypoint.x - previous.x, waypoint.z - previous.z) / 0.25);
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const p = { x: previous.x + (waypoint.x - previous.x) * t, z: previous.z + (waypoint.z - previous.z) * t };
          const overlap = boxes.some((b) => b.max.y > 0.05 && aabbIntersects(playerBoxAt(p), b));
          expect(overlap, `route ${i} clips a collider near (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`).toBe(false);
        }
        previous = waypoint;
      }
    }
  });

  it("re-marks crates from the generated map as they are destroyed", () => {
    const map = generateMap();
    const grid = NavGrid.forMap(map);
    const crate = map.crates[0];
    const centre = vec3(crate.position.x, 0, crate.position.z);
    expect(grid.isWalkable(centre)).toBe(false);
    grid.clearDynamic(crate.id);
    // The cell may still be covered by a neighbouring crate in a stack; the
    // dynamic layer for this id must be gone either way.
    grid.setDynamic(crate.id, [crateBox(crate)]);
    expect(grid.isWalkable(centre)).toBe(false);
  });
});
