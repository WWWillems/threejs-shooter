/**
 * Pavements: raised slabs with a kerb around them.
 *
 * A level lays them down as plain rectangles. What gets drawn and walked on is
 * their union, so pieces that touch or overlap become one pavement: the kerb
 * runs only where pavement meets street, turns corners on its own and closes
 * behind itself. Nobody has to pick a corner piece or line up an end piece.
 */

/** Height of a pavement above the street, metres. Low enough to step onto without jumping. */
export const KERB_HEIGHT = .15;
/** Width of the kerb stones along the edge, metres. */
export const KERB_WIDTH = .3;
/** What is left of the kerb where it is dropped, so the edge still shows. */
export const DROPPED_KERB_HEIGHT = .025;
/** How far a ramp reaches into the pavement, and how wide the slope is on either side of it. */
export const RAMP_DEPTH = 1.3;
export const RAMP_FLARE = .7;

/** Street corners sweep round; inner corners are tighter. */
const OUTER_RADIUS = 2;
const INNER_RADIUS = .8;
/** Pieces this close together were meant to touch, metres. */
const SNAP = .05;
/** A dropped kerb further than this from any edge has nothing to drop, metres. */
const RAMP_REACH = 1.5;
/** A ramp narrower than this cannot be told from a gap between two stones. */
const NARROWEST_RAMP = .6;

/** A rectangle of pavement, seen from above. */
export interface PavementSpec {
  id: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** A place where the kerb goes down to the street, for a crossing or a driveway. */
export interface DroppedKerbSpec {
  id: string;
  x: number;
  z: number;
  /** Width of the level part, metres. */
  width: number;
}

interface Point { x: number; z: number }

/** A rounded corner of the outline. */
export interface KerbCorner {
  /** Middle of the arc. */
  centre: Point;
  radius: number;
  /** Where the two straight edges would have met. */
  tip: Point;
  /** The pavement is on the inside of the arc; at an inner corner it is on the outside. */
  outer: boolean;
}

/** A straight stretch between two corners, walked with the pavement on the right-hand side. */
export interface KerbEdge {
  from: Point;
  to: Point;
  /** Unit vector along the edge, and the one that points into the pavement. */
  along: Point;
  inward: Point;
  /** Dropped stretches, in order. Metres from `from` to the middle of each. */
  ramps: { at: number; halfWidth: number }[];
}

/** One closed line of kerb: `corners[i]` comes right after `edges[i]`. */
export interface KerbLoop {
  edges: KerbEdge[];
  corners: KerbCorner[];
}

export interface Pavement {
  loops: KerbLoop[];
  /** Ids of the dropped kerbs that found no edge to drop. */
  unplaced: string[];
  /** Height of the ground at a place: 0 on the street. */
  heightAt(x: number, z: number): number;
}

export function layPavement(pieces: readonly PavementSpec[], dropped: readonly DroppedKerbSpec[] = []): Pavement {
  const alongX = snapTogether(pieces.flatMap(p => [p.minX, p.maxX])), alongZ = snapTogether(pieces.flatMap(p => [p.minZ, p.maxZ]));
  const areas = pieces.map(({ minX, maxX, minZ, maxZ }): Area =>
    ({ minX: alongX(minX), maxX: alongX(maxX), minZ: alongZ(minZ), maxZ: alongZ(maxZ) }));
  const loops = outline(areas).map(roundOff);
  const edges = loops.flatMap(loop => loop.edges), corners = loops.flatMap(loop => loop.corners);
  const paved = (x: number, z: number): boolean => {
    const inside = areas.some(a => x >= a.minX && x <= a.maxX && z >= a.minZ && z <= a.maxZ);
    const corner = corners.find(({ centre, tip, outer }) => outer === inside
      && between(x, centre.x, tip.x) && between(z, centre.z, tip.z));
    if (!corner) return inside;
    return Math.hypot(x - corner.centre.x, z - corner.centre.z) <= corner.radius === corner.outer;
  };
  const unplaced = dropped.filter(spec => !dropKerb(edges, spec, paved)).map(({ id }) => id);
  return {
    loops, unplaced,
    heightAt: (x, z) => {
      if (!paved(x, z)) return 0;
      let height = KERB_HEIGHT;
      for (const { from, along, inward, ramps } of edges) {
        if (!ramps.length) continue;
        const depth = (x - from.x) * inward.x + (z - from.z) * inward.z;
        if (depth < -SNAP || depth > RAMP_DEPTH) continue;
        const at = (x - from.x) * along.x + (z - from.z) * along.z;
        for (const ramp of ramps) height = Math.min(height, rampHeight(Math.abs(at - ramp.at) - ramp.halfWidth, depth));
      }
      return height;
    },
  };
}

/** Height on a ramp, `beside` metres past the end of its level part and `depth` metres in from the kerb face. */
export function rampHeight(beside: number, depth: number): number {
  const up = Math.max(beside / RAMP_FLARE, (depth - KERB_WIDTH) / (RAMP_DEPTH - KERB_WIDTH), 0);
  return DROPPED_KERB_HEIGHT + (KERB_HEIGHT - DROPPED_KERB_HEIGHT) * Math.min(1, up);
}

type Area = Omit<PavementSpec, 'id'>;

/** The corner points of every closed edge of the union, pavement on the right. */
function outline(areas: readonly Area[]): Point[][] {
  const xs = sorted(areas.flatMap(a => [a.minX, a.maxX])), zs = sorted(areas.flatMap(a => [a.minZ, a.maxZ]));
  const covered = (column: number, row: number): boolean => {
    if (column < 0 || row < 0 || column >= xs.length - 1 || row >= zs.length - 1) return false;
    const x = (xs[column] + xs[column + 1]) / 2, z = (zs[row] + zs[row + 1]) / 2;
    return areas.some(a => x > a.minX && x < a.maxX && z > a.minZ && z < a.maxZ);
  };
  // Every side of a covered cell that borders on street, walked clockwise as seen on a map with north (-Z) up.
  const sides = new Map<string, [number, number][]>();
  const side = (fromX: number, fromZ: number, toX: number, toZ: number): void => {
    const key = `${fromX},${fromZ}`;
    sides.set(key, [...sides.get(key) ?? [], [toX, toZ]]);
  };
  for (let row = 0; row < zs.length - 1; row++) for (let column = 0; column < xs.length - 1; column++) {
    if (!covered(column, row)) continue;
    if (!covered(column, row - 1)) side(column, row, column + 1, row);
    if (!covered(column + 1, row)) side(column + 1, row, column + 1, row + 1);
    if (!covered(column, row + 1)) side(column + 1, row + 1, column, row + 1);
    if (!covered(column - 1, row)) side(column, row + 1, column, row);
  }
  const loops: Point[][] = [];
  while (sides.size) {
    const start = sides.keys().next().value!.split(',').map(Number) as [number, number];
    const walked: [number, number][] = [start];
    let heading: [number, number] = [0, 0];
    for (let here = start; ;) {
      const key = here.join(), ways = sides.get(key)!;
      // Two pieces that only touch at a corner stay two: always take the right-hand turn.
      const next = ways.length === 1 ? ways[0] : ways.find(([x, z]) => heading[0] * (z - here[1]) - heading[1] * (x - here[0]) > 0) ?? ways[0];
      if (ways.length === 1) sides.delete(key); else sides.set(key, ways.filter(way => way !== next));
      heading = [next[0] - here[0], next[1] - here[1]];
      if (next[0] === start[0] && next[1] === start[1]) break;
      walked.push(next);
      here = next;
    }
    // Only the points where it turns.
    loops.push(walked.filter(([x, z], i) => {
      const [px, pz] = walked[(i + walked.length - 1) % walked.length], [nx, nz] = walked[(i + 1) % walked.length];
      return (x - px) * (nz - z) !== (z - pz) * (nx - x);
    }).map(([x, z]) => ({ x: xs[x], z: zs[z] })));
  }
  return loops;
}

function roundOff(points: Point[]): KerbLoop {
  const count = points.length;
  const sides = points.map((from, i) => {
    const to = points[(i + 1) % count], length = Math.hypot(to.x - from.x, to.z - from.z);
    return { from, to, length, along: { x: (to.x - from.x) / length, z: (to.z - from.z) / length } };
  });
  const corners = sides.map((side, i): KerbCorner => {
    const next = sides[(i + 1) % count];
    const outer = side.along.x * next.along.z - side.along.z * next.along.x > 0;
    // No more than half of either side, or two corners would run into each other.
    const radius = Math.min(outer ? OUTER_RADIUS : INNER_RADIUS, side.length / 2, next.length / 2);
    return {
      tip: side.to, radius, outer,
      centre: { x: side.to.x + (next.along.x - side.along.x) * radius, z: side.to.z + (next.along.z - side.along.z) * radius },
    };
  });
  const edges = sides.map(({ from, to, along }, i): KerbEdge => {
    const start = corners[(i + count - 1) % count].radius, end = corners[i].radius;
    return {
      from: { x: from.x + along.x * start, z: from.z + along.z * start },
      to: { x: to.x - along.x * end, z: to.z - along.z * end },
      along, inward: { x: -along.z || 0, z: along.x || 0 }, ramps: [],
    };
  });
  return { edges, corners };
}

/** Lowers the nearest kerb, moved along it as far as needed to fit between the corners. */
function dropKerb(edges: readonly KerbEdge[], { x, z, width }: DroppedKerbSpec, paved: (x: number, z: number) => boolean): boolean {
  let best: { edge: KerbEdge; at: number; halfWidth: number } | undefined, nearest = RAMP_REACH;
  for (const edge of edges) {
    const { from, to, along } = edge, length = Math.hypot(to.x - from.x, to.z - from.z);
    const halfWidth = Math.min(width, length - 2 * RAMP_FLARE) / 2;
    if (halfWidth * 2 < NARROWEST_RAMP) continue;
    const margin = halfWidth + RAMP_FLARE;
    const at = Math.min(length - margin, Math.max(margin, (x - from.x) * along.x + (z - from.z) * along.z));
    const distance = Math.hypot(from.x + along.x * at - x, from.z + along.z * at - z);
    if (distance >= nearest) continue;
    // The slope needs level pavement to end on.
    const deep = [-margin, 0, margin].every(aside => paved(
      from.x + along.x * (at + aside) + edge.inward.x * (RAMP_DEPTH + .1), from.z + along.z * (at + aside) + edge.inward.z * (RAMP_DEPTH + .1)));
    if (!deep) continue;
    nearest = distance;
    best = { edge, at, halfWidth };
  }
  if (!best) return false;
  const { edge, at, halfWidth } = best, reach = halfWidth + RAMP_FLARE;
  // Two that overlap would leave no kerb between them.
  if (edge.ramps.some(other => Math.abs(other.at - at) < other.halfWidth + RAMP_FLARE + reach)) return false;
  edge.ramps.push({ at, halfWidth });
  edge.ramps.sort((a, b) => a.at - b.at);
  return true;
}

/** Moves values that nearly coincide onto the lowest of them. */
function snapTogether(values: number[]): (value: number) => number {
  const lowest = new Map<number, number>();
  let last = -Infinity;
  for (const value of sorted(values)) {
    if (value - last > SNAP) last = value;
    lowest.set(value, last);
  }
  return value => lowest.get(value)!;
}

const sorted = (values: number[]): number[] => [...new Set(values)].sort((a, b) => a - b);
const between = (value: number, a: number, b: number): boolean => value > Math.min(a, b) && value < Math.max(a, b);
