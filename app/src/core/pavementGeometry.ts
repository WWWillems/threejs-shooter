import * as THREE from 'three';
import { DROPPED_KERB_HEIGHT, KERB_HEIGHT, KERB_WIDTH, RAMP_DEPTH, RAMP_FLARE, rampHeight, type KerbLoop, type Pavement } from '@threejs-shooter/shared';

/** Roughly how long a kerb stone is, metres. Stretched a little so a whole number fits round every loop. */
const STONE = 1.1;
/** How far the kerb goes down into the street, so no gap shows under it. */
const BURIED = .03;
/** The slabs reach this far under the kerb and the ramps, a hair lower, so no crack can open between them. */
const TUCKED = { under: .02, below: .0015 };
/** The worn edge of a kerb stone. */
const BEVEL = { height: .035, width: .045 };

/** A point on the line where kerb meets street, and which way the pavement is from there. */
interface Station {
  x: number; z: number;
  inX: number; inZ: number;
  height: number;
  /** Metres along the loop. */
  along: number;
  /** A dropped stretch begins here and takes up the next three stations. */
  ramp?: boolean;
}

/**
 * The visible pavement: slabs, a kerb round every edge and ramps where it is
 * dropped. The `kerb` attribute tells the shader what it is looking at: metres
 * into the kerb from the street (negative on the slabs) and which stone.
 */
export function pavementGeometry(pavement: Pavement): THREE.BufferGeometry {
  const build = new Builder();
  const outers: { contour: THREE.Vector2[]; holes: THREE.Vector2[][] }[] = [], holes: THREE.Vector2[][] = [];
  for (const loop of pavement.loops) {
    const line = stations(loop);
    kerb(build, line);
    const contour = slabEdge(build, line);
    if (THREE.ShapeUtils.area(contour) > 0) outers.push({ contour, holes: [] });
    else holes.push(contour);
  }
  for (const hole of holes) {
    // The smallest pavement around it: islands can lie in the yards of others.
    outers.filter(({ contour }) => contains(contour, hole[0]))
      .sort((a, b) => THREE.ShapeUtils.area(a.contour) - THREE.ShapeUtils.area(b.contour))[0]?.holes.push(hole);
  }
  for (const { contour, holes: yards } of outers) {
    const points = [contour, ...yards].flat();
    const first = build.count;
    for (const { x, y } of points) build.vertex(x, KERB_HEIGHT - TUCKED.below, y, 0, 1, 0, -1, 0);
    for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(contour.slice(), yards.map(yard => yard.slice()))) {
      const turn = (points[b].x - points[a].x) * (points[c].y - points[a].y) - (points[b].y - points[a].y) * (points[c].x - points[a].x);
      if (turn < 0) build.triangle(first + a, first + b, first + c);
      else build.triangle(first + a, first + c, first + b);
    }
  }
  return build.geometry();
}

function stations({ edges, corners }: KerbLoop): Station[] {
  const line: Station[] = [];
  let walked = 0;
  const add = (x: number, z: number, inX: number, inZ: number, height = KERB_HEIGHT, ramp?: boolean): void => {
    const last = line[line.length - 1];
    if (last) walked += Math.hypot(x - last.x, z - last.z);
    line.push({ x, z, inX, inZ, height, along: walked, ramp });
  };
  edges.forEach(({ from, to, along, inward, ramps }, i) => {
    const put = (at: number, height?: number, ramp?: boolean) =>
      add(from.x + along.x * at, from.z + along.z * at, inward.x, inward.z, height, ramp);
    put(0);
    for (const { at, halfWidth } of ramps) {
      put(at - halfWidth - RAMP_FLARE, KERB_HEIGHT, true);
      put(at - halfWidth, DROPPED_KERB_HEIGHT);
      put(at + halfWidth, DROPPED_KERB_HEIGHT);
      put(at + halfWidth + RAMP_FLARE);
    }
    add(to.x, to.z, inward.x, inward.z);
    const { centre, radius, outer } = corners[i], next = edges[(i + 1) % edges.length].from;
    const start = Math.atan2(to.z - centre.z, to.x - centre.x);
    const turn = Math.atan2(next.z - centre.z, next.x - centre.x) - start;
    const sweep = turn > Math.PI ? turn - 2 * Math.PI : turn < -Math.PI ? turn + 2 * Math.PI : turn;
    const steps = Math.max(3, Math.ceil(radius * 5));
    for (let step = 1; step < steps; step++) {
      const angle = start + sweep * step / steps, x = Math.cos(angle), z = Math.sin(angle), side = outer ? -1 : 1;
      add(centre.x + x * radius, centre.z + z * radius, x * side, z * side);
    }
  });
  const first = line[0];
  add(first.x, first.z, first.inX, first.inZ);
  return line;
}

function kerb(build: Builder, line: Station[]): void {
  const length = line[line.length - 1].along, stones = Math.max(1, Math.round(length / STONE)) / length;
  const profile = (height: number): [number, number][] => {
    const bevel = Math.min(BEVEL.height, height * .6);
    return [[0, -BURIED], [.01, height - bevel], [BEVEL.width, height], [KERB_WIDTH, height]];
  };
  for (let part = 0; part < 3; part++) {
    const first = build.count;
    line.forEach(({ x, z, inX, inZ, height, along }) => {
      const cut = profile(height), [from, fromY] = cut[part], [to, toY] = cut[part + 1];
      const steep = Math.hypot(to - from, toY - fromY), out = -(toY - fromY) / steep, up = (to - from) / steep;
      for (const [depth, y] of [cut[part], cut[part + 1]]) {
        build.vertex(x + inX * depth, y, z + inZ * depth, inX * out, up, inZ * out, depth, along * stones);
      }
    });
    for (let i = 0; i < line.length - 1; i++) build.quad(first + i * 2, first + i * 2 + 1, first + i * 2 + 3, first + i * 2 + 2);
  }
}

/** Where the slabs begin behind the kerb. Goes round the ramps, and lays those on the way. */
function slabEdge(build: Builder, line: Station[]): THREE.Vector2[] {
  const edge: THREE.Vector2[] = [];
  const at = ({ x, z, inX, inZ }: Station, depth: number) => new THREE.Vector2(x + inX * depth, z + inZ * depth);
  for (let i = 0; i < line.length - 1; i++) {
    if (!line[i].ramp) { edge.push(at(line[i], KERB_WIDTH - TUCKED.under)); continue; }
    const across = line.slice(i, i + 4), behind = across.map(station => at(station, RAMP_DEPTH));
    const aside = new THREE.Vector2(across[3].x - across[0].x, across[3].z - across[0].z).setLength(TUCKED.under);
    for (const [station, depth, side] of [[0, KERB_WIDTH, 1], [0, RAMP_DEPTH, 1], [3, RAMP_DEPTH, -1], [3, KERB_WIDTH, -1]]) {
      edge.push(at(across[station], depth - TUCKED.under).addScaledVector(aside, side));
    }
    i += 3;
    // Flat triangles, so each has a slope of its own.
    const front = across.map(station => at(station, KERB_WIDTH));
    const face = (...corners: [THREE.Vector2, boolean][]) => {
      const [a, b, c] = corners.map(([{ x, y }, up]) => new THREE.Vector3(x, up ? KERB_HEIGHT : rampHeight(0, 0), y));
      const normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize(), first = build.count;
      const flip = normal.y < 0;
      if (flip) normal.negate();
      for (const { x, y, z } of [a, b, c]) build.vertex(x, y, z, normal.x, normal.y, normal.z, -1, 0);
      build.triangle(first, first + (flip ? 2 : 1), first + (flip ? 1 : 2));
    };
    face([front[1], false], [front[0], true], [behind[0], true]);
    face([front[1], false], [behind[0], true], [behind[1], true]);
    face([front[1], false], [behind[1], true], [behind[2], true]);
    face([front[1], false], [behind[2], true], [front[2], false]);
    face([front[2], false], [behind[2], true], [behind[3], true]);
    face([front[2], false], [behind[3], true], [front[3], true]);
  }
  return edge;
}

function contains(contour: THREE.Vector2[], { x, y }: THREE.Vector2): boolean {
  let inside = false;
  contour.forEach((a, i) => {
    const b = contour[(i + 1) % contour.length];
    if (a.y > y !== b.y > y && x < (b.x - a.x) * (y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  });
  return inside;
}

class Builder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly kerbs: number[] = [];
  private readonly index: number[] = [];

  get count(): number { return this.positions.length / 3; }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, depth: number, stone: number): void {
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.kerbs.push(depth, stone);
  }

  triangle(a: number, b: number, c: number): void { this.index.push(a, b, c); }

  quad(a: number, b: number, c: number, d: number): void { this.index.push(a, b, c, a, c, d); }

  geometry(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute('kerb', new THREE.Float32BufferAttribute(this.kerbs, 2));
    // Metres on the ground, as every texture on it wants. The kerb's face borrows its height.
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(Array.from({ length: this.count }, (_, i) =>
      [this.positions[i * 3], -this.positions[i * 3 + 2] + this.positions[i * 3 + 1]]).flat(), 2));
    geometry.setIndex(this.index);
    return geometry;
  }
}
