import type { Vec3 } from "../types";
import { sweepSegmentAABB, type AABB } from "./aabb";
import { cloudObscures, type Cloud } from "./grenade";
import { interactionBoxes, smokeObscures, type InteractionState } from "./interactions";
import { crateBox, solidColliders, type CrateSpec, type MapLayout } from "./mapLayout";
import type { PropSpec } from "./props";

/** Height of the eyes above a player's `position`, metres. Crouching lowers the position and the eyes with it. */
export const EYE_HEIGHT = 0.7;
/** Furthest anyone can be made out, metres. Just past the corners of the screen. */
export const SIGHT_RANGE = 45;
/** From the middle of a body to its shoulder, metres: someone is seen once a shoulder is out. */
export const SHOULDER_REACH = 0.4;

/** Eyes come up this much when someone crouching stands, or hops, metres. */
const RISE = 0.5;
/** Directions someone could set off in, as unit steps. */
const WAYS = Array.from({ length: 8 }, (_, i) => ({ x: Math.cos((i * Math.PI) / 4), z: Math.sin((i * Math.PI) / 4) }));

/** What can come and go between two players. */
export interface SightWorld {
  crates: Iterable<CrateSpec>;
  props: Iterable<{ spec: PropSpec; state: InteractionState }>;
  clouds: Iterable<Pick<Cloud, "kind" | "position" | "remaining">>;
}

/**
 * Who can see whom. The one definition: the server hides players with it, the
 * client draws with it.
 *
 * Players look all around them, not in a cone. Sight stops on whatever stops a
 * bullet, and on smoke; chain-link lets both through. Lamp posts, tree trunks
 * and signs are too thin to hide anyone. It is mutual: if they can see you, you
 * can see them.
 */
export class SightLines {
  private readonly fixed: AABB[];
  private boxes: AABB[];
  private smoke: ((from: Vec3, to: Vec3) => boolean)[] = [];

  constructor(map: MapLayout) {
    const thin = new Set([
      ...map.streetLights.map(({ id }) => id),
      ...map.trees.map(({ id }) => id),
      ...map.props.filter(({ type }) => type === "signpost").map(({ id }) => `${id}:0`),
    ]);
    this.fixed = solidColliders(map).filter(({ tag }) => !thin.has(tag.id)).map(({ box }) => box);
    this.boxes = this.fixed;
  }

  /** Take stock of the crates, props and smoke that are there now. */
  refresh({ crates, props, clouds }: SightWorld): void {
    this.boxes = [...this.fixed];
    this.smoke = [];
    for (const crate of crates) this.boxes.push(crateBox(crate));
    for (const { spec, state } of props) {
      if (spec.type !== "fence-gate") this.boxes.push(...interactionBoxes(spec, state));
      if (state.active > 0) this.smoke.push((from, to) => smokeObscures(from, to, spec, state));
    }
    for (const cloud of clouds) {
      if (cloud.kind === "smoke") this.smoke.push((from, to) => cloudObscures(from, to, cloud));
    }
  }

  /** Everything solid that can stand in the way, thin things left out. */
  get blockers(): readonly AABB[] {
    return this.boxes;
  }

  /** Whether players at `a` and `b` can see each other: eye to eye, or one to the other's shoulder. */
  between(a: Vec3, b: Vec3): boolean {
    const dx = b.x - a.x, dz = b.z - a.z, apart = Math.hypot(dx, dz);
    if (apart > SIGHT_RANGE) return false;
    const eyeA = eyesOf(a), eyeB = eyesOf(b);
    if (this.clear(eyeA, eyeB)) return true;
    if (apart < 1e-3) return false;
    const sideX = (-dz / apart) * SHOULDER_REACH, sideZ = (dx / apart) * SHOULDER_REACH;
    return [1, -1].some((sign) =>
      this.clear(this.lean(eyeA, sideX * sign, sideZ * sign), eyeB) ||
      this.clear(eyeA, this.lean(eyeB, sideX * sign, sideZ * sign)));
  }

  /** Where the eyes of a player at `position` could be a moment later, having moved up to `metres` any way that is free. */
  lookouts(position: Vec3, metres: number): Vec3[] {
    const eyes = eyesOf(position);
    return [eyes, { ...eyes, y: eyes.y + RISE },
      ...WAYS.map(({ x, z }) => this.lean(eyes, x * metres, z * metres)),
      ...WAYS.map(({ x, z }) => this.lean(eyes, (x * metres) / 2, (z * metres) / 2))];
  }

  /** Whether any of the points in `from` has a free line to any in `to`. */
  anyClear(from: readonly Vec3[], to: readonly Vec3[]): boolean {
    const all = [...from, ...to], xs = all.map(({ x }) => x), zs = all.map(({ z }) => z);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minZ = Math.min(...zs), maxZ = Math.max(...zs);
    const between = this.boxes.filter(({ min, max }) => min.x <= maxX && max.x >= minX && min.z <= maxZ && max.z >= minZ);
    return from.some((a) => to.some((b) => {
      if (Math.hypot(a.x - b.x, a.z - b.z) > SIGHT_RANGE) return false;
      const blocker = between.findIndex((box) => blocks(box, a, b));
      // What stops one line mostly stops the next: try it first.
      if (blocker > 0) between.unshift(...between.splice(blocker, 1));
      return blocker < 0 && !this.smoked(a, b);
    }));
  }

  /** `eye` moved sideways, stopping short of whatever it would run into. */
  private lean(eye: Vec3, x: number, z: number): Vec3 {
    const to = { x: eye.x + x, y: eye.y, z: eye.z + z };
    let free = 1;
    for (const box of this.boxes) {
      if (!apartFrom(box, eye, to)) free = Math.min(free, sweepSegmentAABB(eye, to, box) ?? 1);
    }
    if (free < 1) free = Math.max(0, free - 0.1 / Math.hypot(x, z));
    return { x: eye.x + x * free, y: eye.y, z: eye.z + z * free };
  }

  private clear(from: Vec3, to: Vec3): boolean {
    return !this.boxes.some((box) => blocks(box, from, to)) && !this.smoked(from, to);
  }

  private smoked(from: Vec3, to: Vec3): boolean {
    return this.smoke.some((obscures) => obscures(from, to));
  }
}

const eyesOf = ({ x, y, z }: Vec3): Vec3 => ({ x, y: y + EYE_HEIGHT, z });

const blocks = (box: AABB, from: Vec3, to: Vec3): boolean =>
  !apartFrom(box, from, to) && sweepSegmentAABB(from, to, box) !== null;

/** Quick no: the segment lies entirely to one side of the box. */
const apartFrom = ({ min, max }: AABB, from: Vec3, to: Vec3): boolean =>
  (from.x < min.x && to.x < min.x) || (from.x > max.x && to.x > max.x) ||
  (from.z < min.z && to.z < min.z) || (from.z > max.z && to.z > max.z) ||
  (from.y < min.y && to.y < min.y) || (from.y > max.y && to.y > max.y);
