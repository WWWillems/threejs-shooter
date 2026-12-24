import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { aabbFromCenterSize, aabbIntersects } from "./aabb";
import { mapFromLevel, parseLevelDocument } from "./level";
import { crateBox, generateMap, movementOnlyColliders, solidColliders } from "./mapLayout";
import { initialInteractions } from "./interactions";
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

  it("leads through a closed gate if going round takes longer, but not while an alarm holds it", () => {
    const wallWithGate = (west: number) => {
      const grid = new NavGrid(-20, -10, 20, 10);
      grid.markStatic({ min: vec3(west, 0, -0.2), max: vec3(-2, 2, 0.2) });
      grid.markStatic({ min: vec3(2, 0, -0.2), max: vec3(20, 2, 0.2) });
      return grid;
    };
    const gate = { id: "gate", type: "fence-gate", position: vec3(0, 0, 0), rotation: 0, scale: 1 } as const;
    const [shut] = initialInteractions([gate]);
    const furthestWest = (grid: NavGrid) => Math.min(...grid.findPath(vec3(0, 0, -5), vec3(0, 0, 5))!.map(({ x }) => x));

    const longWall = wallWithGate(-17);
    longWall.setProp(gate, shut);
    expect(longWall.isWalkable(gate.position)).toBe(false);
    expect(furthestWest(longWall)).toBeGreaterThan(-2);
    longWall.setProp(gate, { ...shut, active: 5 });
    expect(furthestWest(longWall)).toBeLessThan(-17);
    longWall.setProp(gate, { ...shut, open: 1 });
    expect(longWall.isWalkable(gate.position)).toBe(true);

    // With a way round close by, nobody bothers with the gate.
    const shortWall = wallWithGate(-2.5);
    shortWall.setProp(gate, shut);
    expect(furthestWest(shortWall)).toBeLessThan(-2.5);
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

  it("leaves out every place nobody can get to", () => {
    const grid = NavGrid.forMap(defaultMap);
    for (const crate of defaultMap.crates) grid.clearDynamic(crate.id);
    for (const { id } of defaultMap.props) grid.clearDynamic(id);
    const rng = new Rng(7);
    for (let i = 0; i < 200; i++) {
      const place = grid.randomWalkable(rng)!;
      expect(grid.findPath(defaultMap.spawnPoints[0].position, place), `${place.x}, ${place.z}`).not.toBeNull();
    }
    // The middle of the shop is a closed room.
    expect(grid.isWalkable(defaultMap.shop.position)).toBe(false);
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

  it("can be walked from wherever in a cell a player happens to stand", () => {
    // A bot is hardly ever on the centre of its cell. If its first leg clipped
    // a corner it would refuse to take it, plan the same route again and stay.
    const grid = NavGrid.forMap(defaultMap);
    // Routes lead through closed gates; whoever takes one opens them.
    for (const { id, type } of defaultMap.props) if (type === "fence-gate") grid.clearDynamic(id);
    const rng = new Rng(42);
    const anywhere = () => {
      const { x, z } = grid.randomWalkable(rng)!;
      const jitter = () => rng.range(-0.499, 0.499) * grid.cellSize;
      return vec3(x + jitter(), 0, z + jitter());
    };
    let walked = 0;
    for (let i = 0; i < 300; i++) {
      const from = anywhere();
      const path = grid.findPath(from, anywhere());
      if (!path) continue; // Some cells are cut off by a crate.
      walked++;
      let at = from;
      for (const next of path) {
        const steps = Math.ceil(Math.hypot(next.x - at.x, next.z - at.z) / 0.05);
        for (let s = 1; s <= steps; s++) {
          const p = vec3(at.x + ((next.x - at.x) * s) / steps, 0, at.z + ((next.z - at.z) * s) / steps);
          expect(grid.isWalkable(p), `route ${i} near (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`).toBe(true);
        }
        at = next;
      }
    }
    expect(walked).toBeGreaterThan(50);
  });

  it("puts waypoints at the height of the pavement they are on", () => {
    const grid = NavGrid.forMap(defaultMap);
    const heights = new Set<number>();
    for (const { position } of defaultMap.spawnPoints) {
      for (const p of grid.findPath(position, vec3(15, 0, -20))!) {
        expect(p.y - position.y).toBeCloseTo(grid.groundAt(p.x, p.z));
        heights.add(grid.groundAt(p.x, p.z));
      }
    }
    expect(heights).toContain(0);
    expect(Math.max(...heights)).toBeGreaterThan(0.1);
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
