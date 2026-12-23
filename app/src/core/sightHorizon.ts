import { EYE_HEIGHT, SIGHT_RANGE, type AABB, type Vec3 } from "@threejs-shooter/shared";

/** Directions looked in, evenly around the player. */
export const DIRECTIONS = 1024;
const TURN = Math.PI * 2;
/** Height of the eyes of someone standing on the ground at `y` 0, metres. */
const STANDING_EYES = 1 + EYE_HEIGHT;
/** How far behind an obstacle someone is assumed to stand when judging whether it hides them, metres. */
const STEP_BEHIND = 4;

/**
 * How far the player can see in every direction before something tall enough to
 * hide a standing person is in the way. `SightLines` decides about people; this
 * is the same rule for the ground, to shade it on screen and on the minimap.
 */
export class SightHorizon {
  /** Metres, by direction; entry `i` looks along `angleOf(i)`. */
  readonly distances = new Float32Array(DIRECTIONS).fill(SIGHT_RANGE);
  /** Where it was last taken from. */
  readonly from = { x: 0, z: 0 };

  /** Look around from a player at `position` standing on ground of height `ground`. */
  update(position: Vec3, ground: number, blockers: Iterable<AABB>): void {
    const { x, z } = position, eyes = position.y + EYE_HEIGHT, standing = ground + STANDING_EYES;
    this.from.x = x;
    this.from.z = z;
    this.distances.fill(SIGHT_RANGE);
    for (const { min, max } of blockers) {
      const nearX = Math.max(min.x - x, x - max.x, 0), nearZ = Math.max(min.z - z, z - max.z, 0);
      const near = Math.hypot(nearX, nearZ);
      if (near === 0 || near > SIGHT_RANGE) continue;
      // Crouched, the line of sight climbs to the head of whoever stands behind it.
      const sightLine = eyes + (standing - eyes) * near / (near + STEP_BEHIND);
      if (max.y < sightLine || min.y > sightLine) continue;
      const middle = Math.atan2((min.z + max.z) / 2 - z, (min.x + max.x) / 2 - x);
      let left = 0, right = 0;
      for (const cornerX of [min.x, max.x]) for (const cornerZ of [min.z, max.z]) {
        const aside = wrap(Math.atan2(cornerZ - z, cornerX - x) - middle);
        left = Math.min(left, aside);
        right = Math.max(right, aside);
      }
      for (let i = Math.ceil(indexOf(middle + left)); i <= indexOf(middle + right); i++) {
        const angle = angleOf(i), distance = entry(min.x - x, max.x - x, min.z - z, max.z - z, Math.cos(angle), Math.sin(angle));
        const slot = (i % DIRECTIONS + DIRECTIONS) % DIRECTIONS;
        if (distance < this.distances[slot]) this.distances[slot] = distance;
      }
    }
  }
}

/** Direction of an entry, radians from +X towards +Z. */
export const angleOf = (index: number): number => ((index + .5) / DIRECTIONS - .5) * TURN;
const indexOf = (angle: number): number => (angle / TURN + .5) * DIRECTIONS - .5;
const wrap = (angle: number): number => angle - TURN * Math.round(angle / TURN);

/** Distance along (dx, dz) from the origin to a rectangle. */
function entry(minX: number, maxX: number, minZ: number, maxZ: number, dx: number, dz: number): number {
  const x1 = minX / dx, x2 = maxX / dx, z1 = minZ / dz, z2 = maxZ / dz;
  const enter = Math.max(Math.min(x1, x2), Math.min(z1, z2)), leave = Math.min(Math.max(x1, x2), Math.max(z1, z2));
  return enter > 0 && enter <= leave ? enter : Infinity;
}
