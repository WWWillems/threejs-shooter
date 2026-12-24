import type { Vec3 } from "../types";
import type { AABB } from "./aabb";
import {
  GROUND_SIZE,
  crateBox,
  movementOnlyColliders,
  pavementOf,
  solidColliders,
  type MapLayout,
} from "./mapLayout";
import { gatePanel, gatePosts, initialInteractions, interactionBoxes, type InteractionState } from "./interactions";
import type { PropSpec } from "./props";
import type { Rng } from "./rng";
import { PLAYER_SIZE } from "./spawnPoints";
import { vec3 } from "./vec3";

/** Side of one grid cell, metres. Half a player width. */
export const NAV_CELL_SIZE = 0.5;
/** A box lower than this does not block walking (kerbs, litter, decals). */
const BODY_MIN_Y = 0.05;
/** A box that starts above head height does not block walking. */
const BODY_MAX_Y = PLAYER_SIZE.y - 0.05;
/** How far (in cells) to look for walkable ground around a blocked point. */
const NEAREST_SEARCH_CELLS = 8;
/** What a closed gate costs a route per cell of its depth, in cells: opening it takes time and makes noise. */
const GATE_TOLL = 4;

export interface NavCell {
  cx: number;
  cz: number;
}

/**
 * A walkability grid over the arena, baked from the same `MapLayout` boxes the
 * client's movement collides against (solid geometry, movement-only obstacles,
 * live crates, interactive props), each inflated by half a player so a path
 * along cell centres never clips a corner. Bots path over it with A*; the
 * dynamic layer is re-marked as crates die and gates open and close.
 *
 * Cells are indexed `cx` (x) and `cz` (z); `toWorld` gives the centre of a
 * cell at foot level, on the pavement where there is one. Pure, no Three.js.
 */
export class NavGrid {
  readonly width: number;
  readonly depth: number;
  readonly cellSize: number;
  private readonly originX: number;
  private readonly originZ: number;
  /** 1 where static geometry blocks. */
  private readonly staticBlocked: Uint8Array;
  /** How many dynamic boxes cover each cell. */
  private readonly dynamicCount: Uint16Array;
  /** Which cells each dynamic id currently marks, to unmark on change. */
  private readonly dynamicCells = new Map<string, number[]>();
  /** The same for the panels of closed gates: nobody can stand there, but a route may lead through. */
  private readonly gateCount: Uint16Array;
  private readonly gateCells = new Map<string, number[]>();
  /** Height of the ground, metres; never blocks, kerbs are stepped over. */
  private ground: (x: number, z: number) => number = () => 0;

  constructor(
    minX: number,
    minZ: number,
    maxX: number,
    maxZ: number,
    cellSize: number = NAV_CELL_SIZE
  ) {
    this.cellSize = cellSize;
    this.originX = minX;
    this.originZ = minZ;
    this.width = Math.max(1, Math.ceil((maxX - minX) / cellSize));
    this.depth = Math.max(1, Math.ceil((maxZ - minZ) / cellSize));
    this.staticBlocked = new Uint8Array(this.width * this.depth);
    this.dynamicCount = new Uint16Array(this.width * this.depth);
    this.gateCount = new Uint16Array(this.width * this.depth);
  }

  /**
   * The grid for a map: static geometry and movement-only obstacles baked
   * in, every crate and interactive prop marked as dynamic entries keyed by
   * their ids so the owner can re-mark them as the room reports changes.
   */
  static forMap(map: MapLayout): NavGrid {
    const half = GROUND_SIZE / 2;
    let minX = -half;
    let minZ = -half;
    let maxX = half;
    let maxZ = half;
    if (map.walls.length > 0) {
      minX = Math.min(...map.walls.map((w) => w.box.min.x));
      minZ = Math.min(...map.walls.map((w) => w.box.min.z));
      maxX = Math.max(...map.walls.map((w) => w.box.max.x));
      maxZ = Math.max(...map.walls.map((w) => w.box.max.z));
    }
    const grid = new NavGrid(minX, minZ, maxX, maxZ);
    grid.ground = pavementOf(map).heightAt;
    for (const collider of solidColliders(map)) grid.markStatic(collider.box);
    for (const obstacle of movementOnlyColliders(map)) grid.markStatic(obstacle.box);
    grid.closeOff(map.spawnPoints.map(({ position }) => position));
    for (const crate of map.crates) grid.setDynamic(crate.id, [crateBox(crate)]);
    const props = new Map(map.props.map((p) => [p.id, p]));
    for (const state of initialInteractions(map.props)) {
      const prop = props.get(state.id);
      if (prop) grid.setProp(prop, state);
    }
    return grid;
  }

  // ---- Marking -----------------------------------------------------------

  markStatic(box: AABB): void {
    this.forEachCoveredCell(box, (index) => {
      this.staticBlocked[index] = 1;
    });
  }

  /**
   * Block every place nobody starting from `starts` could ever walk to: the
   * inside of a closed building, a yard behind a wall. Otherwise the nearest
   * free cell may be in there, and finding out that no route leads to it means
   * searching the whole map. Call before anything dynamic is marked.
   */
  private closeOff(starts: readonly Vec3[]): void {
    const open = starts.flatMap((start) => this.nearestWalkable(start) ?? []);
    if (open.length === 0) return;
    const reached = new Uint8Array(this.width * this.depth);
    for (const { cx, cz } of open) reached[cz * this.width + cx] = 1;
    for (let cell = open.pop(); cell; cell = open.pop()) {
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const cx = cell.cx + dx;
        const cz = cell.cz + dz;
        const index = cz * this.width + cx;
        if (this.isBlocked(cx, cz) || reached[index]) continue;
        reached[index] = 1;
        open.push({ cx, cz });
      }
    }
    for (let index = 0; index < reached.length; index++) if (!reached[index]) this.staticBlocked[index] = 1;
  }

  /**
   * Replace the boxes marked under `id`. An empty list unmarks it (a
   * destroyed crate, a broken stack of tyres).
   */
  setDynamic(id: string, boxes: readonly AABB[]): void {
    this.clearDynamic(id);
    this.mark(id, boxes, this.dynamicCells, this.dynamicCount);
  }

  /** Mark an interactive prop as it is now. Anybody can open a gate, so routes lead through it unless an alarm holds it shut. */
  setProp(prop: PropSpec, state: InteractionState): void {
    if (prop.type !== "fence-gate" || state.active > 0) return this.setDynamic(prop.id, interactionBoxes(prop, state));
    this.setDynamic(prop.id, gatePosts(prop));
    this.mark(prop.id, gatePanel(prop, state), this.gateCells, this.gateCount);
  }

  clearDynamic(id: string): void {
    for (const [marked, count] of [[this.dynamicCells, this.dynamicCount], [this.gateCells, this.gateCount]] as const) {
      for (const index of marked.get(id) ?? []) count[index] -= 1;
      marked.delete(id);
    }
  }

  private mark(id: string, boxes: readonly AABB[], marked: Map<string, number[]>, count: Uint16Array): void {
    const cells: number[] = [];
    for (const box of boxes) {
      this.forEachCoveredCell(box, (index) => {
        count[index] += 1;
        cells.push(index);
      });
    }
    if (cells.length > 0) marked.set(id, cells);
  }

  private forEachCoveredCell(box: AABB, visit: (index: number) => void): void {
    if (box.max.y <= BODY_MIN_Y || box.min.y >= BODY_MAX_Y) return;
    // Inflate by half a player (plus a hair so touching counts): a player
    // centred anywhere inside the inflated box overlaps the collider. A cell
    // is blocked if any part of it lies inside, so every point of an
    // unblocked cell is safe to stand on, not just its centre.
    const inflate = PLAYER_SIZE.x / 2 + 1e-3;
    const minX = box.min.x - inflate;
    const maxX = box.max.x + inflate;
    const minZ = box.min.z - inflate;
    const maxZ = box.max.z + inflate;
    const cx0 = Math.max(0, Math.floor((minX - this.originX) / this.cellSize));
    const cx1 = Math.min(this.width - 1, Math.floor((maxX - this.originX) / this.cellSize));
    const cz0 = Math.max(0, Math.floor((minZ - this.originZ) / this.cellSize));
    const cz1 = Math.min(this.depth - 1, Math.floor((maxZ - this.originZ) / this.cellSize));
    for (let cz = cz0; cz <= cz1; cz++) {
      const cellMinZ = this.originZ + cz * this.cellSize;
      if (cellMinZ >= maxZ || cellMinZ + this.cellSize <= minZ) continue;
      for (let cx = cx0; cx <= cx1; cx++) {
        const cellMinX = this.originX + cx * this.cellSize;
        if (cellMinX >= maxX || cellMinX + this.cellSize <= minX) continue;
        visit(cz * this.width + cx);
      }
    }
  }

  // ---- Queries -----------------------------------------------------------

  inBounds(cx: number, cz: number): boolean {
    return cx >= 0 && cz >= 0 && cx < this.width && cz < this.depth;
  }

  isBlocked(cx: number, cz: number): boolean {
    if (!this.inBounds(cx, cz)) return true;
    const index = cz * this.width + cx;
    return this.staticBlocked[index] === 1 || this.dynamicCount[index] > 0 || this.gateCount[index] > 0;
  }

  /** Whether nothing but a closed gate is in the way there. */
  private isGate(cx: number, cz: number): boolean {
    if (!this.inBounds(cx, cz)) return false;
    const index = cz * this.width + cx;
    return this.gateCount[index] > 0 && this.staticBlocked[index] === 0 && this.dynamicCount[index] === 0;
  }

  toCell(position: Vec3): NavCell {
    return {
      cx: Math.floor((position.x - this.originX) / this.cellSize),
      cz: Math.floor((position.z - this.originZ) / this.cellSize),
    };
  }

  /** Centre of a cell, `y` metres above the ground there. */
  toWorld(cell: NavCell, y = 0): Vec3 {
    const x = this.originX + (cell.cx + 0.5) * this.cellSize;
    const z = this.originZ + (cell.cz + 0.5) * this.cellSize;
    return vec3(x, y + this.ground(x, z), z);
  }

  groundAt(x: number, z: number): number {
    return this.ground(x, z);
  }

  isWalkable(position: Vec3): boolean {
    const { cx, cz } = this.toCell(position);
    return !this.isBlocked(cx, cz);
  }

  /** The closest unblocked cell to `position`, searching outward in rings. Null if none nearby. */
  nearestWalkable(position: Vec3): NavCell | null {
    const start = this.toCell(position);
    if (!this.isBlocked(start.cx, start.cz)) return start;
    for (let r = 1; r <= NEAREST_SEARCH_CELLS; r++) {
      let best: NavCell | null = null;
      let bestDistance = Infinity;
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const cx = start.cx + dx;
          const cz = start.cz + dz;
          if (this.isBlocked(cx, cz)) continue;
          const centre = this.toWorld({ cx, cz });
          const distance = Math.hypot(centre.x - position.x, centre.z - position.z);
          if (distance < bestDistance) {
            bestDistance = distance;
            best = { cx, cz };
          }
        }
      }
      if (best) return best;
    }
    return null;
  }

  /**
   * Whether a player can walk straight from `a` to `b`: every cell the
   * segment passes through is free.
   */
  hasLineOfWalk(a: Vec3, b: Vec3): boolean {
    let { cx, cz } = this.toCell(a);
    const end = this.toCell(b);
    if (this.isBlocked(cx, cz)) return false;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const stepX = Math.sign(dx);
    const stepZ = Math.sign(dz);
    // How far along the segment (0..1) it leaves the current column and row.
    const crossing = (from: number, delta: number, origin: number, cell: number): number =>
      delta === 0 ? Infinity : (origin + (cell + (delta > 0 ? 1 : 0)) * this.cellSize - from) / delta;
    while (cx !== end.cx || cz !== end.cz) {
      const tx = crossing(a.x, dx, this.originX, cx);
      const tz = crossing(a.z, dz, this.originZ, cz);
      if (Math.min(tx, tz) > 1) return true;
      if (Math.abs(tx - tz) < 1e-6) {
        // Through the corner: like A*, not past a blocked cell on either side.
        if (this.isBlocked(cx + stepX, cz) || this.isBlocked(cx, cz + stepZ)) return false;
        cx += stepX;
        cz += stepZ;
      } else if (tx < tz) cx += stepX;
      else cz += stepZ;
      if (this.isBlocked(cx, cz)) return false;
    }
    return true;
  }

  /** A uniformly random walkable point, or null if the grid is fully blocked. */
  randomWalkable(rng: Rng): Vec3 | null {
    for (let attempt = 0; attempt < 200; attempt++) {
      const cx = rng.int(this.width);
      const cz = rng.int(this.depth);
      if (!this.isBlocked(cx, cz)) return this.toWorld({ cx, cz });
    }
    return null;
  }

  /** A random walkable point within `radius` metres of `centre`, or null after a few misses. */
  randomWalkableNear(centre: Vec3, radius: number, rng: Rng): Vec3 | null {
    for (let attempt = 0; attempt < 24; attempt++) {
      const angle = rng.next() * Math.PI * 2;
      const r = Math.sqrt(rng.next()) * radius;
      const point = vec3(centre.x + Math.cos(angle) * r, 0, centre.z + Math.sin(angle) * r);
      const cell = this.toCell(point);
      if (!this.isBlocked(cell.cx, cell.cz)) return this.toWorld(cell);
    }
    return null;
  }

  // ---- Pathfinding -------------------------------------------------------

  /**
   * A* from `from` to `to` over cell centres, 8-connected (no cutting a
   * blocked corner), then string-pulled so the result is the short list of
   * waypoints a bot steers through. The first waypoint is the first turn,
   * not `from`, or the middle of the cell `from` is in if a corner is in the
   * way; the last is `to` snapped to its nearest walkable cell. It may lead
   * through a closed gate, if going round takes longer than opening it. Null
   * when no route exists.
   */
  findPath(from: Vec3, to: Vec3): Vec3[] | null {
    const start = this.nearestWalkable(from);
    const goal = this.nearestWalkable(to);
    if (!start || !goal) return null;
    if (start.cx === goal.cx && start.cz === goal.cz) return [this.toWorld(goal, from.y)];

    const size = this.width * this.depth;
    const startIndex = start.cz * this.width + start.cx;
    const goalIndex = goal.cz * this.width + goal.cx;
    // As exact as the sums compared with it, or routes of equal length keep replacing each other.
    const gScore = new Float64Array(size).fill(Infinity);
    const cameFrom = new Int32Array(size).fill(-1);
    const closed = new Uint8Array(size);
    const open = new MinHeap();
    const shut = (cx: number, cz: number): boolean => this.isBlocked(cx, cz) && !this.isGate(cx, cz);
    gScore[startIndex] = 0;
    open.push(startIndex, this.heuristic(start, goal));

    while (open.size > 0) {
      const current = open.pop();
      if (current === goalIndex) break;
      if (closed[current]) continue;
      closed[current] = 1;
      const cx = current % this.width;
      const cz = (current - cx) / this.width;
      for (const [dx, dz, cost] of NEIGHBOURS) {
        const nx = cx + dx;
        const nz = cz + dz;
        if (shut(nx, nz)) continue;
        // No squeezing diagonally between two blocked cells.
        if (dx !== 0 && dz !== 0 && (shut(cx + dx, cz) || shut(cx, cz + dz))) continue;
        const next = nz * this.width + nx;
        if (closed[next]) continue;
        const tentative = gScore[current] + cost + (this.gateCount[next] > 0 ? GATE_TOLL : 0);
        if (tentative >= gScore[next]) continue;
        gScore[next] = tentative;
        cameFrom[next] = current;
        open.push(next, tentative + this.heuristic({ cx: nx, cz: nz }, goal));
      }
    }
    if (cameFrom[goalIndex] < 0) return null;

    const cells: NavCell[] = [];
    for (let index = goalIndex; index >= 0; index = cameFrom[index]) {
      cells.push({ cx: index % this.width, cz: Math.floor(index / this.width) });
      if (index === startIndex) break;
    }
    cells.reverse();
    const path = this.stringPull(cells, from.y);
    if (!this.hasLineOfWalk(from, path[0])) path.unshift(this.toWorld(start, from.y));
    return path;
  }

  private heuristic(a: NavCell, b: NavCell): number {
    // Octile distance: exact for 8-connected moves with these costs. Weighed a
    // hair more than that, so of many equal routes the search follows one.
    const dx = Math.abs(a.cx - b.cx);
    const dz = Math.abs(a.cz - b.cz);
    return (Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz)) * 1.001;
  }

  /** Greedily skip every waypoint reachable in a straight walk from the previous one. */
  private stringPull(cells: NavCell[], y: number): Vec3[] {
    const points = cells.map((cell) => this.toWorld(cell, y));
    const pulled: Vec3[] = [];
    let anchor = 0;
    while (anchor < points.length - 1) {
      let farthest = anchor + 1;
      for (let candidate = points.length - 1; candidate > anchor + 1; candidate--) {
        if (this.hasLineOfWalk(points[anchor], points[candidate])) {
          farthest = candidate;
          break;
        }
      }
      pulled.push(points[farthest]);
      anchor = farthest;
    }
    return pulled;
  }
}

const NEIGHBOURS: readonly (readonly [number, number, number])[] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, Math.SQRT2],
  [1, -1, Math.SQRT2],
  [-1, 1, Math.SQRT2],
  [-1, -1, Math.SQRT2],
];

/** Binary min-heap of (index, priority) pairs for the A* open set. */
class MinHeap {
  private readonly items: number[] = [];
  private readonly priorities: number[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: number, priority: number): void {
    this.items.push(item);
    this.priorities.push(priority);
    let i = this.items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.priorities[parent] <= this.priorities[i]) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  pop(): number {
    const top = this.items[0];
    const lastItem = this.items.pop()!;
    const lastPriority = this.priorities.pop()!;
    if (this.items.length > 0) {
      this.items[0] = lastItem;
      this.priorities[0] = lastPriority;
      let i = 0;
      for (;;) {
        const left = 2 * i + 1;
        const right = left + 1;
        let smallest = i;
        if (left < this.items.length && this.priorities[left] < this.priorities[smallest]) smallest = left;
        if (right < this.items.length && this.priorities[right] < this.priorities[smallest]) smallest = right;
        if (smallest === i) break;
        this.swap(i, smallest);
        i = smallest;
      }
    }
    return top;
  }

  private swap(a: number, b: number): void {
    [this.items[a], this.items[b]] = [this.items[b], this.items[a]];
    [this.priorities[a], this.priorities[b]] = [this.priorities[b], this.priorities[a]];
  }
}
