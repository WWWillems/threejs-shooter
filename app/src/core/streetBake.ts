import type { AABB, Pavement, Vec3 } from '@threejs-shooter/shared';

/** A lamp pointing straight down, in the units of a three.js spot light. */
export interface BakeLamp {
  position: Vec3;
  /** Linear colour times candela. */
  power: readonly [number, number, number];
  angle: number;
  penumbra: number;
  distance: number;
  /** No live light stands in for it: the street gets its light from the bake alone. */
  unlit?: boolean;
}

/** A glowing upright rectangle: a lit shop window. */
export interface BakePanel {
  position: Vec3;
  /** Which way it faces, unit length, level with the ground. */
  facing: { x: number; z: number };
  /** Linear radiance. */
  glow: readonly [number, number, number];
  /** Square metres. */
  area: number;
  /** Narrows it to a beam: a power of the cosine off its axis. 1, a plain pane, by default. */
  beam?: number;
}

export interface StreetBake {
  /** Edge of the baked square, metres; it is centred on the origin. */
  size: number;
  /** 0..1 per texel: how much of the open sky the street sees from there. */
  contact: { resolution: number; data: Float32Array };
  /** RGB irradiance per cell: `spill` straight from windows and unlit lamps, `bounce` scattered off the street. */
  resolution: number;
  spill: Float32Array;
  bounce: Float32Array;
}

const CONTACT_TEXEL = .25;
const LIGHT_CELL = .5;
/** Share of light the wet street scatters back up. Higher than real asphalt, or it would not show. */
const STREET_ALBEDO = .14;
/** How far bounced light spreads before it has mostly faded, metres. */
const BOUNCE_REACH = 2.6;
/** Lower things (roadblocks, cars) do not stop bounced light. */
const BLOCKS_BOUNCE = 1.9;
/** What is left of the sky underneath something, such as a parked car. */
const UNDERNEATH = .2;

/**
 * Works out the lighting of the empty street once, from the shared map. Pure:
 * no rendering, so it can be tested and costs nothing per frame.
 */
export function bakeStreet(boxes: readonly AABB[], lamps: readonly BakeLamp[], panels: readonly BakePanel[], size: number): StreetBake {
  const resolution = Math.round(size / LIGHT_CELL);
  const spill = new Float32Array(resolution * resolution * 3);
  const direct = new Float32Array(resolution * resolution * 3);
  for (const lamp of lamps) addLamp(lamp.unlit ? spill : direct, resolution, size, lamp, boxes);
  for (const panel of panels) addPanel(spill, resolution, size, panel);
  const lit = direct.map((value, i) => (value + spill[i]) * STREET_ALBEDO);
  return {
    size, contact: bakeContact(boxes, size), resolution, spill,
    bounce: spread(lit, blockedCells(boxes, resolution, size), resolution),
  };
}

/** Ambient occlusion of the ground plane by the map's boxes. */
function bakeContact(boxes: readonly AABB[], size: number): StreetBake['contact'] {
  const resolution = Math.round(size / CONTACT_TEXEL);
  const data = new Float32Array(resolution * resolution).fill(1);
  for (const { min, max } of boxes) {
    const height = max.y;
    const reach = Math.min(height * 3, 9);
    eachCell(resolution, size, min.x - reach, min.z - reach, max.x + reach, max.z + reach, (i, x, z) => {
      const dx = Math.max(min.x - x, 0, x - max.x), dz = Math.max(min.z - z, 0, z - max.z);
      const distance = Math.hypot(dx, dz);
      if (distance === 0) { data[i] = Math.min(data[i], UNDERNEATH); return; }
      if (distance >= reach) return;
      // A wall of this height hides this much of the hemisphere straight ahead...
      const upward = .5 * (1 - distance / Math.hypot(distance, height));
      // ...over the part of the horizon it takes up.
      const towards = Math.atan2(clamp(z, min.z, max.z) - z, clamp(x, min.x, max.x) - x);
      let left = 0, right = 0;
      for (const cx of [min.x, max.x]) for (const cz of [min.z, max.z]) {
        const turn = wrapAngle(Math.atan2(cz - z, cx - x) - towards);
        left = Math.min(left, turn); right = Math.max(right, turn);
      }
      const fade = 1 - (distance / reach) ** 2;
      data[i] *= 1 - upward * Math.min(1, (right - left) / Math.PI) * fade;
    });
  }
  return { resolution, data };
}

/** Beyond this the kerb does nothing to the street, metres. */
export const KERB_REACH = 2;

/** Metres to the nearest kerb per texel, as fine as `contact`: positive on the street, negative on the pavement. */
export function bakeKerbDistance({ loops }: Pavement, size: number): Float32Array {
  const resolution = Math.round(size / CONTACT_TEXEL);
  const data = new Float32Array(resolution * resolution).fill(KERB_REACH);
  const nearest = (i: number, distance: number) => { if (Math.abs(distance) < Math.abs(data[i])) data[i] = distance; };
  for (const { edges, corners } of loops) {
    for (const { from, to, along, inward } of edges) {
      const length = Math.hypot(to.x - from.x, to.z - from.z);
      eachCell(resolution, size, Math.min(from.x, to.x) - KERB_REACH, Math.min(from.z, to.z) - KERB_REACH,
        Math.max(from.x, to.x) + KERB_REACH, Math.max(from.z, to.z) + KERB_REACH, (i, x, z) => {
          const at = (x - from.x) * along.x + (z - from.z) * along.z;
          if (at < 0 || at > length) return;
          nearest(i, -(x - from.x) * inward.x - (z - from.z) * inward.z);
        });
    }
    for (const { centre, tip, radius, outer } of corners) {
      const towards = { x: Math.sign(tip.x - centre.x), z: Math.sign(tip.z - centre.z) }, reach = radius + KERB_REACH;
      eachCell(resolution, size, centre.x - reach, centre.z - reach, centre.x + reach, centre.z + reach, (i, x, z) => {
        // Only the quarter the arc covers; the edges look after the rest.
        if ((x - centre.x) * towards.x < 0 || (z - centre.z) * towards.z < 0) return;
        const beyond = Math.hypot(x - centre.x, z - centre.z) - radius;
        nearest(i, outer ? beyond : -beyond);
      });
    }
  }
  return data;
}

function addLamp(out: Float32Array, resolution: number, size: number, lamp: BakeLamp, boxes: readonly AABB[]): void {
  const { x: lx, y: height, z: lz } = lamp.position;
  const reach = Math.min(lamp.distance, height * Math.tan(Math.min(lamp.angle, 1.5)));
  // Not the box the lamp hangs from: its own pole or wall would cut the pool in half.
  const occluders = boxes.filter(({ min, max }) =>
    max.x > lx - reach && min.x < lx + reach && max.z > lz - reach && min.z < lz + reach
    && !(max.y >= height && max.x - min.x < 1 && max.z - min.z < 1));
  const outer = Math.cos(lamp.angle), inner = Math.cos(lamp.angle * (1 - lamp.penumbra));
  eachCell(resolution, size, lx - reach, lz - reach, lx + reach, lz + reach, (i, x, z) => {
    const distance = Math.hypot(x - lx, height, z - lz);
    const down = height / distance;
    if (down <= outer || distance >= lamp.distance) return;
    const from = { x, y: .05, z };
    if (occluders.some(box => crosses(from, lamp.position, box))) return;
    // three.js: cone edge, inverse square with a soft cut-off, and Lambert's cosine.
    const irradiance = smoothstep(outer, inner, down) * (1 - (distance / lamp.distance) ** 4) ** 2 / distance ** 2 * down;
    for (let c = 0; c < 3; c++) out[i * 3 + c] += lamp.power[c] * irradiance;
  });
}

function addPanel(out: Float32Array, resolution: number, size: number, panel: BakePanel): void {
  const { position, facing } = panel;
  const reach = 9;
  eachCell(resolution, size, position.x - reach, position.z - reach, position.x + reach, position.z + reach, (i, x, z) => {
    const dx = x - position.x, dz = z - position.z;
    const ahead = dx * facing.x + dz * facing.z;
    if (ahead <= 0) return;
    // The panel is not a point: half its area keeps the light finite up close.
    const squared = dx * dx + dz * dz + position.y ** 2;
    const irradiance = panel.area * (ahead / Math.sqrt(squared)) ** (panel.beam ?? 1) * (position.y / Math.sqrt(squared)) / (squared + panel.area / 2);
    for (let c = 0; c < 3; c++) out[i * 3 + c] += panel.glow[c] * irradiance;
  });
}

function blockedCells(boxes: readonly AABB[], resolution: number, size: number): Uint8Array {
  const blocked = new Uint8Array(resolution * resolution);
  for (const { min, max } of boxes) {
    if (max.y < BLOCKS_BOUNCE || max.x - min.x < LIGHT_CELL && max.z - min.z < LIGHT_CELL) continue;
    eachCell(resolution, size, min.x, min.z, max.x, max.z, i => { blocked[i] = 1; });
  }
  return blocked;
}

/** Lets light seep from cell to cell, fading as it goes, around walls but never through them. */
function spread(source: Float32Array, blocked: Uint8Array, resolution: number): Float32Array {
  const cells = BOUNCE_REACH / LIGHT_CELL;
  // Steady state of a diffusion that loses 1/e of its light every `cells` cells.
  const flow = cells * cells, keep = 1 / (1 + 4 * flow);
  const neighbours = [-1, 1, -resolution, resolution];
  let now = source.slice(), next = new Float32Array(source.length);
  for (let pass = 0; pass < 90; pass++) {
    for (let row = 1; row < resolution - 1; row++) for (let column = 1; column < resolution - 1; column++) {
      const i = row * resolution + column;
      if (blocked[i]) continue;
      for (let c = 0; c < 3; c++) {
        const here = i * 3 + c;
        let around = 0;
        for (let n = 0; n < 4; n++) around += blocked[i + neighbours[n]] ? now[here] : now[here + neighbours[n] * 3];
        next[here] = (source[here] + flow * around) * keep;
      }
    }
    [now, next] = [next, now];
  }
  // Walls sample a little way out, but bilinear reads still touch their own cells.
  for (let row = 1; row < resolution - 1; row++) for (let column = 1; column < resolution - 1; column++) {
    const i = row * resolution + column;
    if (!blocked[i]) continue;
    const open = neighbours.map(step => i + step).filter(j => !blocked[j]);
    for (let c = 0; c < 3; c++) now[i * 3 + c] = open.length ? open.reduce((sum, j) => sum + now[j * 3 + c], 0) / open.length : 0;
  }
  return now;
}

/** Visits the cells whose centres lie in a rectangle; the outermost ring stays neutral for clamped reads. */
function eachCell(resolution: number, size: number, minX: number, minZ: number, maxX: number, maxZ: number, visit: (index: number, x: number, z: number) => void): void {
  const cell = size / resolution, half = size / 2;
  const first = (metres: number) => Math.max(1, Math.ceil((metres + half) / cell - .5));
  const last = (metres: number) => Math.min(resolution - 2, Math.floor((metres + half) / cell - .5));
  for (let row = first(minZ); row <= last(maxZ); row++) {
    for (let column = first(minX); column <= last(maxX); column++) {
      visit(row * resolution + column, (column + .5) * cell - half, (row + .5) * cell - half);
    }
  }
}

/** Does the line between two points pass through the box? */
function crosses(a: Vec3, b: Vec3, box: AABB): boolean {
  let enter = 0, leave = 1;
  for (const axis of ['x', 'y', 'z'] as const) {
    const length = b[axis] - a[axis];
    if (Math.abs(length) < 1e-9) {
      if (a[axis] < box.min[axis] || a[axis] > box.max[axis]) return false;
      continue;
    }
    const t0 = (box.min[axis] - a[axis]) / length, t1 = (box.max[axis] - a[axis]) / length;
    enter = Math.max(enter, Math.min(t0, t1)); leave = Math.min(leave, Math.max(t0, t1));
    if (enter >= leave) return false;
  }
  return true;
}

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const wrapAngle = (angle: number): number => angle > Math.PI ? angle - 2 * Math.PI : angle < -Math.PI ? angle + 2 * Math.PI : angle;
const smoothstep = (low: number, high: number, value: number): number => {
  const t = clamp((value - low) / (high - low), 0, 1);
  return t * t * (3 - 2 * t);
};
